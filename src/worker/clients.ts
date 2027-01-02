import type { PanelClients } from '../shared/api.ts'
import { openContact } from './answers.ts'
import { oneAtATime, type Transaction } from './db/client.ts'
import { giveContact, joinContacts, saveClients } from './db/clients.ts'
import {
  contactByFingerprint,
  contactsOf,
  type ContactData,
  type KnownContact,
} from './db/people.ts'
import { ApiError } from './errors.ts'
import { origin, type Ctx } from './http.ts'
import type { Visitor } from './visitor.ts'

/**
 * Whoever the professional already saw when the agenda opened. They are written down in the panel,
 * and each one gets an invitation: a link that ties that contact to the account they enter with.
 * Without it, the agenda knows them if their e-mail is the one that was written down.
 */

/** Nobody but the professional said anything of them: what is written again corrects it. */
const onlyWritten = (contact: Pick<KnownContact, 'claimed' | 'booked'>) =>
  !contact.claimed && !contact.booked

export async function listClients(c: Ctx): Promise<PanelClients> {
  const s = c.get('s')
  const contacts = await s.db<KnownContact[]>`
    ${contactsOf(s.db, c.get('project'), s.now)} ORDER BY c.updated_at`
  const bookedWith = new Map(
    contacts.filter((contact) => !onlyWritten(contact)).map(({ phone_fp, id }) => [phone_fp, id]),
  )
  const clients = await Promise.all(
    contacts.map(async (contact) => {
      const data = await openContact(c, contact)
      return {
        id: contact.id,
        name: data?.name ?? '',
        phone: data?.phone ?? null,
        email: data?.email ?? null,
        minorName: data?.minorName ?? null,
        pages: contact.came_to,
        entered: contact.claimed,
        link: contact.claimed
          ? null
          : `${origin(c)}/invitacion#${await s.vault.link('invitation', contact.id)}`,
        sameAs:
          (onlyWritten(contact) && contact.phone_fp && bookedWith.get(contact.phone_fp)) || null,
      }
    }),
  )
  const { compare } = new Intl.Collator(c.get('project').settings.locale)
  return { clients: clients.sort((a, b) => compare(a.name, b.name)) }
}

/** Writing the same person twice leaves one. */
export async function addClients(c: Ctx, page: string, people: ContactData[]): Promise<void> {
  const s = c.get('s')
  const project = c.get('project')
  const given = await Promise.all(
    people.map(async (person) => ({
      person,
      emailFp: person.email ? await s.vault.emailFingerprint(project.id, person.email) : null,
      phoneFp: person.phone ? await s.vault.phoneFingerprint(project.id, person.phone) : null,
    })),
  )
  await alone(c, async (tx) => {
    const found = await tx<KnownContact[]>`
      ${contactsOf(tx, project, s.now)}
        AND (c.email_fp = ANY (${given.flatMap((one) => one.emailFp ?? [])})
             OR c.phone_fp = ANY (${given.flatMap((one) => one.phoneFp ?? [])}))`
    const known = await Promise.all(
      found.map(async (contact) => ({
        id: contact.id,
        emailFp: contact.email_fp,
        phoneFp: contact.phone_fp,
        open: onlyWritten(contact),
        data: (await openContact(c, contact))!,
        sealed: contact.data_enc as string | null,
      })),
    )
    const touched = new Set<(typeof known)[number]>()
    for (const { person, emailFp, phoneFp } of given) {
      let same =
        known.find((one) => emailFp !== null && one.emailFp === emailFp) ??
        // A phone proves nothing of whoever typed it to book, and a family may share one.
        known.find(
          (one) =>
            one.open && phoneFp !== null && one.phoneFp === phoneFp && isSame(one.data, person),
        )
      if (!same) {
        same = { id: crypto.randomUUID(), emailFp, phoneFp, open: true, data: person, sealed: null }
        known.push(same)
      }
      if (same.open) {
        same.emailFp = emailFp ?? same.emailFp
        same.phoneFp = phoneFp ?? same.phoneFp
        same.data = { ...same.data, ...person }
        same.sealed = null
      }
      touched.add(same)
    }
    const rows = [...touched].map(async ({ id, emailFp, phoneFp, data, sealed }) => ({
      id,
      email_fp: emailFp,
      phone_fp: phoneFp,
      data_enc: sealed ?? (await seal(c, id, data)),
    }))
    await saveClients(tx, project.id, page, await Promise.all(rows), s.now)
  })
}

/** Somebody who booked as if they were new, and already came. */
export async function markClient(c: Ctx, id: string, page: string): Promise<void> {
  await alone(c, async (tx) => {
    const contact = await contactIn(tx, c, id)
    if (!contact) throw new ApiError(404, 'unknown_client')
    await saveClients(tx, c.get('project').id, page, [contact], c.get('s').now)
  })
}

/** Two contacts of one person. The first is one that nobody entered as. */
export async function joinClients(c: Ctx, from: string, into: string): Promise<void> {
  await alone(c, async (tx) => {
    const [one, other] = [await contactIn(tx, c, from), await contactIn(tx, c, into)]
    if (!one || !other || from === into) throw new ApiError(404, 'unknown_client')
    if (one.claimed) throw new ApiError(409, 'cannot_join')
    await join(c, tx, one, other, true)
  })
}

/**
 * Whoever signed in is the one that was invited. Returns the page they come to. When that account
 * already has data of somebody, they have to say that it is the same person: the link may have been
 * opened in the device of somebody else.
 */
export async function takeInvitation(
  c: Ctx,
  visitor: Visitor,
  token: string,
  confirmed: boolean,
): Promise<string> {
  const s = c.get('s')
  const project = c.get('project')
  const id = await s.vault.readLink('invitation', token)
  const emailFp = await s.vault.emailFingerprint(project.id, visitor.email)
  return alone(c, async (tx) => {
    const invited = id && (await contactIn(tx, c, id))
    // The professional erased it, or the link came cut.
    if (!invited) throw new ApiError(403, 'link_expired')
    const theirs = await contactByFingerprint(tx, project, emailFp, s.now)
    // The main page first.
    const page = invited.came_to.sort()[0] ?? ''
    if (theirs?.id === invited.id) return page
    if (invited.claimed) throw new ApiError(403, 'link_used')
    if (theirs) {
      await join(c, tx, invited, theirs, confirmed)
      return page
    }
    const data = { ...(await openContact(c, invited))!, email: visitor.email }
    await giveContact(
      tx,
      {
        ...invited,
        email_fp: emailFp,
        google_fp: visitor.google?.fp ?? null,
        data_enc: await seal(c, invited.id, data),
      },
      s.now,
    )
    return page
  })
}

/** What the second one says of themselves stays, and the first fills in what is missing. */
async function join(
  c: Ctx,
  tx: Transaction,
  from: KnownContact,
  into: KnownContact,
  confirmed: boolean,
): Promise<void> {
  const [known, theirs] = [(await openContact(c, from))!, (await openContact(c, into))!]
  // An account that comes for itself cannot be the one of a minor too: each has its own history.
  if (known.minorName && !theirs.minorName && into.came_to.length > 0) {
    throw new ApiError(409, 'cannot_join')
  }
  if (!confirmed) throw new ApiError(409, 'another_person')
  await joinContacts(
    tx,
    from.id,
    {
      id: into.id,
      phone_fp: into.phone_fp ?? from.phone_fp,
      data_enc: await seal(c, into.id, { ...known, ...theirs }),
    },
    c.get('s').now,
  )
}

/** In the turn of whoever books, so that nothing read here changes before it is written. */
function alone<T>(c: Ctx, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return c.get('s').db.begin(async (tx) => {
    await oneAtATime(tx, c.get('project').id)
    return work(tx)
  }) as Promise<T>
}

async function contactIn(tx: Transaction, c: Ctx, id: string): Promise<KnownContact | null> {
  const [contact] = await tx<KnownContact[]>`
    ${contactsOf(tx, c.get('project'), c.get('s').now)} AND c.id = ${id}`
  return contact ?? null
}

function isSame(a: ContactData, b: ContactData): boolean {
  const text = ({ name, minorName = '' }: ContactData) => `${name}\n${minorName}`.toLowerCase()
  return text(a) === text(b)
}

function seal(c: Ctx, id: string, data: ContactData): Promise<string> {
  return c.get('s').vault.seal('contact', `contact:${id}`, data)
}

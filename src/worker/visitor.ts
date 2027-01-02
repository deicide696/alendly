import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { DAY, MINUTE } from '../shared/slots.ts'
import { claimContact, contactByFingerprint, type KnownContact } from './db/people.ts'
import { ApiError } from './errors.ts'
import type { Ctx } from './http.ts'

/** `null`: they came in with a code. */
type WithGoogle = {
  name: string
  /** Of the account, when Google does not run its mailbox and so cannot say whose it is today. */
  fp: string | null
} | null

/** Somebody who proved, in this browser, that a mailbox is theirs. */
export interface Visitor {
  email: string
  google: WithGoogle
  /** They asked this device to know them for longer than one visit. */
  remembered: boolean
  /** `null` until they book for the first time. */
  contact: KnownContact | null
}

interface Session {
  email: string
  google: WithGoogle
  /** Erasing the contact, or leaving every device, ends the sessions that name them. */
  contact: { id: string; version: number } | null
  remembered: boolean
  expiresAt: number
}

const COOKIE = 'alendly_visitor'
const VISIT = 60 * MINUTE
const REMEMBERED = 90 * DAY

/** `null` when what they showed is not enough to be that person. */
export async function signInVisitor(
  c: Ctx,
  { email, google }: { email: string; google: WithGoogle },
): Promise<Visitor | null> {
  const contact = await enter(c, email, google)
  if (contact === undefined) return null
  const visitor = { email, google, remembered: false, contact }
  await write(c, {
    ...visitor,
    contact: tie(contact),
    expiresAt: c.get('s').now + VISIT,
  })
  return visitor
}

/** The contact they enter as, or `undefined` when what they showed is not enough for it. */
async function enter(
  c: Ctx,
  email: string,
  google: WithGoogle,
): Promise<KnownContact | null | undefined> {
  const contact = await contactOf(c, email)
  if (!isEnough(c, google, contact)) return undefined
  if (!contact || contact.claimed) return contact
  const google_fp = google?.fp ?? null
  const first = await claimContact(c.get('s').db, contact.id, google_fp)
  // If another account was faster, the contact is of that one.
  return first ? { ...contact, claimed: true, google_fp } : enter(c, email, google)
}

/**
 * An account over a mailbox that Google does not run proves only that it is that account, so it
 * opens what it began itself. That holds while nobody can book by typing an address: somebody else
 * could add theirs to the same contact. An address that the professional wrote down is of the first
 * account that enters with it.
 */
function isEnough(c: Ctx, google: WithGoogle, contact: KnownContact | null): boolean {
  const { googleOnly } = c.get('project').settings
  if (!google) return !googleOnly
  if (!google.fp) return true
  if (!googleOnly) return false
  if (!contact || contact.google_fp === google.fp) return true
  return !contact.claimed && contact.client_of.length > 0
}

/** `null` when nobody signed in. A session that ended is an error, so that the page says so. */
export async function currentVisitor(c: Ctx): Promise<Visitor | null> {
  const sealed = getCookie(c, COOKIE)
  if (!sealed) return null
  const s = c.get('s')
  const session = await s.vault.open<Session>('session', context(c), sealed)
  const contact =
    session && session.expiresAt > s.now ? await enter(c, session.email, session.google) : undefined
  const ended =
    contact === undefined ||
    (session!.contact !== null &&
      (contact?.id !== session!.contact.id || contact.session_version !== session!.contact.version))
  if (ended) {
    forgetVisitor(c)
    throw new ApiError(401, 'session_expired')
  }

  const { email, google, remembered, expiresAt } = session!
  // A device in use does not forget, and a first booking gives the session its contact.
  const renewed = remembered && expiresAt < s.now + REMEMBERED - DAY
  if (renewed || (!session!.contact && contact)) {
    await write(c, {
      ...session!,
      contact: tie(contact),
      expiresAt: renewed ? s.now + REMEMBERED : expiresAt,
    })
  }
  return { email, google, remembered, contact }
}

export async function rememberVisitor(c: Ctx, visitor: Visitor): Promise<void> {
  await write(c, {
    email: visitor.email,
    google: visitor.google,
    contact: tie(visitor.contact),
    remembered: true,
    expiresAt: c.get('s').now + REMEMBERED,
  })
}

export function forgetVisitor(c: Ctx): void {
  deleteCookie(c, COOKIE, { path: '/', secure: true })
}

export async function contactOf(c: Ctx, email: string): Promise<KnownContact | null> {
  const s = c.get('s')
  const project = c.get('project')
  const emailFp = await s.vault.emailFingerprint(project.id, email)
  return contactByFingerprint(s.db, project, emailFp, s.now)
}

function tie(contact: KnownContact | null): Session['contact'] {
  return contact && { id: contact.id, version: contact.session_version }
}

function context(c: Ctx): string {
  return `client:${c.get('project').id}`
}

async function write(c: Ctx, session: Session): Promise<void> {
  const s = c.get('s')
  setCookie(c, COOKIE, await s.vault.seal('session', context(c), session), {
    // No script reads it, not even ours.
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    // The whole site, so that the page knows from the start that somebody comes back.
    path: '/',
    maxAge: Math.floor((session.expiresAt - s.now) / 1000),
  })
}

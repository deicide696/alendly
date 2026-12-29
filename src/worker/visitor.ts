import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { DAY, MINUTE } from '../shared/slots.ts'
import { contactByFingerprint, type Contact } from './db/people.ts'
import { ApiError } from './errors.ts'
import type { Ctx } from './http.ts'

/** Somebody who proved, in this browser, that a mailbox is theirs. */
export interface Visitor {
  email: string
  googleName: string | null
  /** They asked this device to know them for longer than one visit. */
  remembered: boolean
  /** `null` until they book for the first time. */
  contact: Contact | null
}

interface Session {
  email: string
  googleName: string | null
  /** Erasing the contact, or leaving every device, ends the sessions that name them. */
  contact: { id: string; version: number } | null
  remembered: boolean
  expiresAt: number
}

const COOKIE = 'alendly_visitor'
const VISIT = 60 * MINUTE
const REMEMBERED = 90 * DAY

/** Whether the browser brings a session, without reading it: it may have ended. */
export function hasVisitorCookie(c: Ctx): boolean {
  return getCookie(c, COOKIE) !== undefined
}

export async function signInVisitor(
  c: Ctx,
  person: { email: string; googleName?: string },
): Promise<void> {
  await write(c, {
    email: person.email,
    googleName: person.googleName ?? null,
    contact: tie(await contactOf(c, person.email)),
    remembered: false,
    expiresAt: c.get('s').now + VISIT,
  })
}

/** `null` when nobody signed in. A session that ended is an error, so that the page says so. */
export async function currentVisitor(c: Ctx): Promise<Visitor | null> {
  const sealed = getCookie(c, COOKIE)
  if (!sealed) return null
  const s = c.get('s')
  const session = await s.vault.open<Session>('session', context(c), sealed)
  const contact =
    session && session.expiresAt > s.now ? await contactOf(c, session.email) : undefined
  const ended =
    contact === undefined ||
    (session!.contact !== null &&
      (contact?.id !== session!.contact.id || contact.session_version !== session!.contact.version))
  if (ended) {
    forgetVisitor(c)
    throw new ApiError(401, 'session_expired')
  }

  const { email, googleName, remembered, expiresAt } = session!
  // A device in use does not forget, and a first booking gives the session its contact.
  const renewed = remembered && expiresAt < s.now + REMEMBERED - DAY
  if (renewed || (!session!.contact && contact)) {
    await write(c, {
      ...session!,
      contact: tie(contact),
      expiresAt: renewed ? s.now + REMEMBERED : expiresAt,
    })
  }
  return { email, googleName, remembered, contact }
}

export async function rememberVisitor(c: Ctx, visitor: Visitor): Promise<void> {
  await write(c, {
    email: visitor.email,
    googleName: visitor.googleName,
    contact: tie(visitor.contact),
    remembered: true,
    expiresAt: c.get('s').now + REMEMBERED,
  })
}

export function forgetVisitor(c: Ctx): void {
  deleteCookie(c, COOKIE, { path: '/', secure: true })
}

async function contactOf(c: Ctx, email: string): Promise<Contact | null> {
  const s = c.get('s')
  const project = c.get('project')
  const emailFp = await s.vault.emailFingerprint(project.id, email)
  return contactByFingerprint(s.db, project.id, emailFp)
}

function tie(contact: Contact | null): Session['contact'] {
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

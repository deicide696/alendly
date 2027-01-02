import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import type { GoogleAnswer, InvitationAnswer } from '../../shared/api.ts'
import { MINUTE } from '../../shared/slots.ts'
import { openContact, toMe } from '../answers.ts'
import { takeInvitation } from '../clients.ts'
import { normalizeEmail, sameText, toBase64Url } from '../crypto.ts'
import { hostByGoogleAccount } from '../db/agenda.ts'
import {
  contactByPhone,
  createAccessCode,
  forgetDevices,
  tryAccessCode,
  useAccessCode,
} from '../db/people.ts'
import { ApiError, logError } from '../errors.ts'
import { identify, pkce, signInUrl, type GoogleClient } from '../google/auth.ts'
import { googleConfigured } from '../google/session.ts'
import {
  checkTurnstile,
  ip,
  limit,
  openHostSession,
  origin,
  readBody,
  runQueued,
  type App,
  type Ctx,
} from '../http.ts'
import {
  contactOf,
  currentVisitor,
  forgetVisitor,
  rememberVisitor,
  signInVisitor,
} from '../visitor.ts'
import { phoneSchema } from './fields.ts'

/** How a client and the professional say who they are. */
export const accessRoutes = new Hono<App>()

const HOUR = 60 * MINUTE

/** An e-mail, or the phone somebody booked with. */
const mailboxOrPhone = z
  .string()
  .trim()
  .max(200)
  .transform((value, issues): { email: string } | { phone: string } => {
    if (z.email().safeParse(value).success) return { email: normalizeEmail(value) }
    if (phoneSchema.safeParse(value).success) return { phone: value.replaceAll(/\D/g, '') }
    issues.addIssue('neither an e-mail nor a phone')
    return z.NEVER
  })

/** A code by e-mail is one of the ways in that `googleOnly` closes. */
function checkCodes(c: Ctx): void {
  if (c.get('project').settings.googleOnly) throw new ApiError(403, 'google_only')
}

accessRoutes.post('/access/code', async (c) => {
  checkCodes(c)
  const { to, turnstileToken } = await readBody(
    c,
    z.object({ to: mailboxOrPhone, turnstileToken: z.string().max(4000).optional() }),
  )
  const s = c.get('s')
  const project = c.get('project')
  const who = 'email' in to ? to.email : to.phone
  await limit(c, 'code-ip', ip(c), 12, HOUR)
  await limit(c, 'code-pair', `${ip(c)}:${who}`, 5, HOUR)
  // Wider, so that somebody else asking for codes does not keep the owner of the mailbox out.
  await limit(c, 'code-mail', who, 15, HOUR)
  await checkTurnstile(c, turnstileToken)

  // A phone nobody booked with gets a code too, that goes nowhere: the answer tells nothing.
  const id = crypto.randomUUID()
  const address = 'email' in to ? to.email : await mailboxOfPhone(c, to.phone)
  await createAccessCode(s.db, {
    id,
    projectId: project.id,
    emailEnc: await s.vault.seal('code', id, address),
    now: s.now,
  })
  runQueued(c)
  return c.json({ id })
})

/** Where whoever booked with that phone gets their e-mails. */
async function mailboxOfPhone(c: Ctx, phone: string): Promise<string | null> {
  const s = c.get('s')
  const project = c.get('project')
  const phoneFp = await s.vault.phoneFingerprint(project.id, phone)
  const contact = await contactByPhone(s.db, project.id, phoneFp)
  if (!contact) return null
  return (await openContact(c, contact))?.email ?? null
}

accessRoutes.post('/access/verify', async (c) => {
  checkCodes(c)
  const body = await readBody(c, z.object({ id: z.uuid(), code: z.string().regex(/^\d{6}$/) }))
  const s = c.get('s')
  await limit(c, 'verify-ip', ip(c), 40, HOUR)
  const code = await tryAccessCode(s.db, {
    id: body.id,
    projectId: c.get('project').id,
    now: s.now,
  })
  if (!code || !sameText(await s.vault.accessCode(code.id), body.code)) {
    throw new ApiError(401, 'wrong_code')
  }
  const address = await s.vault.open<string | null>('code', code.id, code.email_enc)
  if (!address || !(await useAccessCode(s.db, code.id, s.now))) {
    throw new ApiError(401, 'wrong_code')
  }
  const visitor = await signInVisitor(c, { email: address, google: null })
  return c.json({ me: await toMe(c, visitor!) })
})

accessRoutes.post('/me/remember', async (c) => {
  const visitor = await currentVisitor(c)
  if (!visitor?.contact) throw new ApiError(401, 'session_expired')
  await rememberVisitor(c, visitor)
  return c.json({ ok: true })
})

accessRoutes.post('/me/forget', async (c) => {
  const { everywhere } = await readBody(c, z.object({ everywhere: z.boolean() }))
  if (everywhere) {
    const visitor = await currentVisitor(c)
    if (!visitor) throw new ApiError(401, 'session_expired')
    if (visitor.contact) await forgetDevices(c.get('s').db, visitor.contact.id)
  }
  forgetVisitor(c)
  return c.json({ ok: true })
})

accessRoutes.post('/me/invitation', async (c) => {
  const body = await readBody(
    c,
    // `join`: they said that the data this account already has is theirs too.
    z.object({ token: z.string().max(300), join: z.boolean().default(false) }),
  )
  const visitor = await currentVisitor(c)
  if (!visitor) throw new ApiError(401, 'session_expired')
  const page = await takeInvitation(c, visitor, body.token, body.join)
  const contact = await contactOf(c, visitor.email)
  return c.json({ me: await toMe(c, { ...visitor, contact }), page } satisfies InvitationAnswer)
})

/** Ties the trip to Google to this browser: nobody can hand somebody else an answer of theirs. */
interface Trip {
  state: string
  verifier: string
  for: 'client' | 'host'
  expiresAt: number
}

const TRIP_COOKIE = 'alendly_google'
const TRIP = 10 * MINUTE
const TRIP_PATH = '/api/google/sign-in'

accessRoutes.post('/google/sign-in', async (c) => {
  const body = await readBody(
    c,
    // `choose`: they just left, or said they are somebody else.
    z.object({ for: z.enum(['client', 'host']), choose: z.boolean().default(false) }),
  )
  const s = c.get('s')
  if (!googleConfigured(s)) throw new ApiError(503, 'google_not_configured')
  await limit(c, 'google-ip', ip(c), 60, HOUR)
  const { verifier, challenge } = await pkce()
  const state = toBase64Url(crypto.getRandomValues(new Uint8Array(24)))
  const trip: Trip = { state, verifier, for: body.for, expiresAt: s.now + TRIP }
  setCookie(c, TRIP_COOKIE, await s.vault.seal('session', tripContext(c), trip), {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: TRIP_PATH,
    maxAge: TRIP / 1000,
  })
  const choose = body.choose || body.for === 'host'
  return c.json({ url: signInUrl(s.to, googleClient(c), { state, challenge, choose }) })
})

accessRoutes.post('/google/sign-in/finish', async (c) => {
  const body = await readBody(
    c,
    z.object({ state: z.string().max(100), code: z.string().min(1).max(2000) }),
  )
  const s = c.get('s')
  await limit(c, 'google-ip', ip(c), 60, HOUR)
  const sealed = getCookie(c, TRIP_COOKIE)
  deleteCookie(c, TRIP_COOKIE, { path: TRIP_PATH, secure: true })
  const trip = sealed ? await s.vault.open<Trip>('session', tripContext(c), sealed) : null
  if (!trip || trip.expiresAt <= s.now || !sameText(trip.state, body.state)) {
    throw new ApiError(401, 'sign_in_expired')
  }
  const account = await identify(
    s.runtime.fetch,
    s.to,
    googleClient(c),
    body.code,
    trip.verifier,
  ).catch((error: unknown) => {
    logError('google_sign_in', error)
    throw new ApiError(503, 'google_unavailable')
  })

  if (trip.for === 'host') {
    const host = await hostByGoogleAccount(s.db, c.get('project').id, account.email)
    if (!host) throw new ApiError(403, 'account_not_allowed')
    if (!account.trusted) throw new ApiError(403, 'account_not_trusted')
    await openHostSession(c, host, account.email)
    return c.json({ me: null, person: null } satisfies GoogleAnswer)
  }
  const { name, email, verified, trusted } = account
  const project = c.get('project')
  const fp = trusted ? null : await s.vault.googleFingerprint(project.id, account.id)
  const visitor = verified ? await signInVisitor(c, { email, google: { name, fp } }) : null
  if (visitor) return c.json({ me: await toMe(c, visitor), person: null } satisfies GoogleAnswer)
  if (project.settings.googleOnly) throw new ApiError(403, 'account_not_trusted')
  return c.json({ me: null, person: { name, email } } satisfies GoogleAnswer)
})

function tripContext(c: Ctx): string {
  return `google-sign-in:${c.get('project').id}`
}

function googleClient(c: Ctx): GoogleClient {
  return {
    id: c.env.GOOGLE_CLIENT_ID!,
    secret: c.env.GOOGLE_CLIENT_SECRET!,
    redirectUri: `${origin(c)}/entrar`,
  }
}

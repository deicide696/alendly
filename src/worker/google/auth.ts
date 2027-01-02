import { fromBase64, normalizeEmail, toBase64Url } from '../crypto.ts'
import type { Endpoints } from '../env.ts'
import { ServiceError } from '../errors.ts'
import type { Fetch } from '../services.ts'

/** Reads when the host is busy and writes only the events of their own calendars: never their mail. */
export const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events.freebusy',
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
]

export interface GoogleClient {
  id: string
  secret: string
  redirectUri: string
}

export function consentUrl(
  to: Endpoints,
  client: GoogleClient,
  options: { state: string; challenge: string; loginHint: string },
): string {
  return authUrl(to, client, options, {
    scope: SCOPES.join(' '),
    access_type: 'offline',
    // Without it Google hands a refresh token only the first time.
    prompt: 'consent',
    login_hint: options.loginHint,
  })
}

/**
 * Only who they are. Without `prompt`, Google asks the first time and then lets through whoever has
 * one account open: https://developers.google.com/identity/openid-connect/openid-connect
 */
export function signInUrl(
  to: Endpoints,
  client: GoogleClient,
  options: { state: string; challenge: string; choose: boolean },
): string {
  return authUrl(to, client, options, {
    scope: 'openid email profile',
    ...(options.choose ? { prompt: 'select_account' } : {}),
  })
}

function authUrl(
  to: Endpoints,
  client: GoogleClient,
  options: { state: string; challenge: string },
  asks: Record<string, string>,
): string {
  const url = new URL(to.googleAuth)
  url.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: client.redirectUri,
    response_type: 'code',
    state: options.state,
    code_challenge: options.challenge,
    code_challenge_method: 'S256',
    ...asks,
  }).toString()
  return url.toString()
}

interface TokenAnswer {
  access_token?: string
  refresh_token?: string
  scope?: string
  id_token?: string
  error?: string
}

async function token(
  fetch: Fetch,
  to: Endpoints,
  body: Record<string, string>,
): Promise<TokenAnswer> {
  let response: Response
  try {
    response = await fetch(to.googleToken, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new ServiceError('google_unreachable')
  }
  const answer = (await response.json().catch(() => ({}))) as TokenAnswer
  if (response.ok) return answer
  if (answer.error === 'invalid_grant') throw new ServiceError('google_revoked', true)
  throw new ServiceError(`google_token_${response.status}`)
}

function redeem(
  fetch: Fetch,
  to: Endpoints,
  client: GoogleClient,
  code: string,
  verifier: string,
): Promise<TokenAnswer> {
  return token(fetch, to, {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: client.id,
    client_secret: client.secret,
    redirect_uri: client.redirectUri,
  })
}

export async function exchangeCode(
  ...asked: Parameters<typeof redeem>
): Promise<{ refreshToken: string; email: string }> {
  const answer = await redeem(...asked)
  // Google lets people untick permissions one by one.
  const granted = new Set((answer.scope ?? '').split(' '))
  if (!SCOPES.filter((scope) => scope.startsWith('https:')).every((scope) => granted.has(scope))) {
    throw new ServiceError('google_missing_permissions', true)
  }
  const email = claimsOf(answer.id_token).email
  if (!answer.refresh_token || !email) throw new ServiceError('google_incomplete_answer', true)
  return { refreshToken: answer.refresh_token, email }
}

export interface GoogleAccount {
  /** Stays the same whatever happens to the address. */
  id: string
  email: string
  name: string
  /** They proved once to Google that the mailbox was theirs. */
  verified: boolean
  /** Google runs that mailbox, so its owner is who signed in. */
  trusted: boolean
}

/** Who signed in. The token that comes along is not kept nor used. */
export async function identify(...asked: Parameters<typeof redeem>): Promise<GoogleAccount> {
  const { sub, email, email_verified, name, hd } = claimsOf((await redeem(...asked)).id_token)
  if (!sub || !email) throw new ServiceError('google_incomplete_answer', true)
  // https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
  const gmail = /@gmail\.com$/i.test(email)
  const verified = gmail || email_verified === true
  const trusted = gmail || (verified && Boolean(hd))
  return {
    id: sub,
    email: normalizeEmail(email),
    name: (name ?? '').trim().slice(0, 100),
    verified,
    trusted,
  }
}

interface Claims {
  sub?: string
  email?: string
  email_verified?: boolean
  name?: string
  /** The domain of the company, when Google Workspace runs its mail. */
  hd?: string
}

/** The id token came straight from Google over TLS, so its signature adds nothing here. */
function claimsOf(idToken: string | undefined): Claims {
  try {
    const payload = fromBase64(idToken!.split('.')[1]!)
    return JSON.parse(new TextDecoder().decode(payload)) as Claims
  } catch {
    return {}
  }
}

export async function accessToken(
  fetch: Fetch,
  to: Endpoints,
  client: Pick<GoogleClient, 'id' | 'secret'>,
  refreshToken: string,
): Promise<string> {
  const answer = await token(fetch, to, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: client.id,
    client_secret: client.secret,
  })
  if (!answer.access_token) throw new ServiceError('google_incomplete_answer')
  return answer.access_token
}

export async function revoke(fetch: Fetch, to: Endpoints, refreshToken: string): Promise<void> {
  await fetch(to.googleRevoke, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: refreshToken }),
    signal: AbortSignal.timeout(10_000),
  })
}

export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: toBase64Url(new Uint8Array(digest)) }
}

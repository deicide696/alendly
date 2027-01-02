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
  const url = new URL(to.googleAuth)
  url.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: client.redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    // Without it Google hands a refresh token only the first time.
    prompt: 'consent',
    state: options.state,
    code_challenge: options.challenge,
    code_challenge_method: 'S256',
    login_hint: options.loginHint,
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

export async function exchangeCode(
  fetch: Fetch,
  to: Endpoints,
  client: GoogleClient,
  code: string,
  verifier: string,
): Promise<{ refreshToken: string; email: string }> {
  const answer = await token(fetch, to, {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: client.id,
    client_secret: client.secret,
    redirect_uri: client.redirectUri,
  })
  // Google lets people untick permissions one by one.
  const granted = new Set((answer.scope ?? '').split(' '))
  if (!SCOPES.filter((scope) => scope.startsWith('https:')).every((scope) => granted.has(scope))) {
    throw new ServiceError('google_missing_permissions', true)
  }
  const email = emailOf(answer.id_token)
  if (!answer.refresh_token || !email) throw new ServiceError('google_incomplete_answer', true)
  return { refreshToken: answer.refresh_token, email }
}

/** The id token came straight from Google over TLS, so its signature adds nothing here. */
function emailOf(idToken: string | undefined): string | null {
  const payload = idToken?.split('.')[1]
  if (!payload) return null
  try {
    const claims = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/'))) as {
      email?: string
    }
    return claims.email ?? null
  } catch {
    return null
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
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64Url(new Uint8Array(digest)) }
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

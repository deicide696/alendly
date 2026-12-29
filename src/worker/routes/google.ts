import { Hono } from 'hono'
import { connectionOf, saveConnection } from '../db/agenda.ts'
import { queueUnsynced } from '../db/jobs.ts'
import { ApiError, logError, ServiceError } from '../errors.ts'
import { consentUrl, exchangeCode, pkce, type GoogleClient } from '../google/auth.ts'
import { googleConfigured } from '../google/session.ts'
import { hostOnly, origin, runQueued, type App, type Ctx } from '../http.ts'

const STATE_LIFE = 10 * 60_000

export const googleRoutes = new Hono<App>()

googleRoutes.use(hostOnly)

googleRoutes.get('/start', async (c) => {
  const s = c.get('s')
  const host = c.get('host')
  if (!googleConfigured(s)) throw new ApiError(503, 'google_not_configured')
  const { verifier, challenge } = await pkce()
  const state = await s.vault.seal('session', `google:${host.id}`, {
    verifier,
    expiresAt: s.now + STATE_LIFE,
  })
  return c.redirect(consentUrl(s.to, client(c), { state, challenge, loginHint: c.get('account') }))
})

/** Google sends the host back here, with a code or with a refusal. */
googleRoutes.get('/callback', async (c) => {
  const s = c.get('s')
  const host = c.get('host')
  const back = (result: string) => c.redirect(`/panel?google=${result}#ajustes`)

  const state = await s.vault.open<{ verifier: string; expiresAt: number }>(
    'session',
    // Only the host who started may finish.
    `google:${host.id}`,
    c.req.query('state') ?? '',
  )
  if (!state || state.expiresAt <= s.now) return back('vencido')
  const code = c.req.query('code')
  if (!code) return back('cancelado')

  try {
    const { refreshToken, email } = await exchangeCode(
      s.runtime.fetch,
      s.to,
      client(c),
      code,
      state.verifier,
    )
    const before = await connectionOf(s.db, host.id)
    if (before) s.runtime.tokens.delete(before.refreshTokenEnc)
    await saveConnection(s.db, {
      hostId: host.id,
      email,
      refreshTokenEnc: await s.vault.seal('google', host.id, refreshToken),
      now: s.now,
    })
    await queueUnsynced(s.db, host.id, s.now)
    runQueued(c)
    return back('conectado')
  } catch (error) {
    logError('google_callback', error, { host: host.id })
    const missing = error instanceof ServiceError && error.code === 'google_missing_permissions'
    return back(missing ? 'permisos' : 'error')
  }
})

function client(c: Ctx): GoogleClient {
  return {
    id: c.env.GOOGLE_CLIENT_ID!,
    secret: c.env.GOOGLE_CLIENT_SECRET!,
    redirectUri: `${origin(c)}/api/google/callback`,
  }
}

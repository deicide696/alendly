import { breakConnection, type Connection } from '../db/agenda.ts'
import { ServiceError } from '../errors.ts'
import type { Services } from '../services.ts'
import { accessToken } from './auth.ts'
import { GoogleCalendar } from './calendar.ts'

const TOKEN_LIFE = 50 * 60_000

export function googleConfigured(s: Services): boolean {
  return Boolean(s.env.GOOGLE_CLIENT_ID && s.env.GOOGLE_CLIENT_SECRET)
}

/** The calendar of a connected host. A session that Google cut is marked, and the host is told. */
export async function calendarOf(s: Services, connection: Connection): Promise<GoogleCalendar> {
  const cached = s.runtime.tokens.get(connection.refreshTokenEnc)
  if (cached && cached.expiresAt > s.now) {
    return new GoogleCalendar(s.runtime.fetch, s.to.googleCalendar, cached.value)
  }
  const refreshToken = await s.vault.open<string>(
    'google',
    connection.hostId,
    connection.refreshTokenEnc,
  )
  if (!refreshToken || !googleConfigured(s)) throw new ServiceError('google_not_configured')
  try {
    const value = await accessToken(
      s.runtime.fetch,
      s.to,
      { id: s.env.GOOGLE_CLIENT_ID!, secret: s.env.GOOGLE_CLIENT_SECRET! },
      refreshToken,
    )
    s.runtime.tokens.set(connection.refreshTokenEnc, { value, expiresAt: s.now + TOKEN_LIFE })
    return new GoogleCalendar(s.runtime.fetch, s.to.googleCalendar, value)
  } catch (error) {
    if (error instanceof ServiceError && error.code === 'google_revoked') {
      await breakConnection(s.db, connection, s.now)
    }
    throw error
  }
}

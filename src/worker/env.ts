export interface Env {
  /** The way to the Postgres database, which in Supabase needs no address or key of its own here. */
  HYPERDRIVE: { connectionString: string }
  ASSETS?: { fetch(input: string | URL | Request): Promise<Response> }
  /** Optional Cloudflare rate limiter for the listing of slots, which reads the calendar live. */
  SLOTS_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> }

  ENVIRONMENT?: string
  /** Project served when no project has the hostname of the request. */
  DEFAULT_PROJECT?: string
  /**
   * Address of this installation for the links it sends, over the hostname of the project: a copy
   * for tests must not lead to the real agenda. Empty where one Worker serves several projects.
   */
  PUBLIC_ORIGIN?: string
  TURNSTILE_SITE_KEY?: string
  GOOGLE_CLIENT_ID?: string
  /** Only read when ENVIRONMENT is "development": the fake Google and Resend of `alendly dev`. */
  DEV_SERVICES_ORIGIN?: string

  /** Random text. Everything encrypted or signed hangs from it: never lose it. */
  ALENDLY_SECRET: string
  GOOGLE_CLIENT_SECRET?: string
  RESEND_API_KEY?: string
  TURNSTILE_SECRET_KEY?: string
}

export interface Endpoints {
  googleAuth: string
  googleToken: string
  googleRevoke: string
  googleCalendar: string
  resend: string
  turnstile: string
}

export function endpoints(env: Pick<Env, 'ENVIRONMENT' | 'DEV_SERVICES_ORIGIN'>): Endpoints {
  const dev = env.ENVIRONMENT === 'development' ? env.DEV_SERVICES_ORIGIN : undefined
  return {
    googleAuth: dev ? `${dev}/google/auth` : 'https://accounts.google.com/o/oauth2/v2/auth',
    googleToken: dev ? `${dev}/google/token` : 'https://oauth2.googleapis.com/token',
    googleRevoke: dev ? `${dev}/google/revoke` : 'https://oauth2.googleapis.com/revoke',
    googleCalendar: dev ? `${dev}/google/calendar/v3` : 'https://www.googleapis.com/calendar/v3',
    resend: dev ? `${dev}/resend/emails` : 'https://api.resend.com/emails',
    turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  }
}

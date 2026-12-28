import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { hostById, type EventType, type Host } from './db/agenda.ts'
import { withinLimit } from './db/people.ts'
import { findProject, type Project } from './db/projects.ts'
import type { Env } from './env.ts'
import { ApiError, logError } from './errors.ts'
import { runJobs } from './jobs.ts'
import { createServices, type Runtime, type Services } from './services.ts'

export type App = {
  Bindings: Env
  Variables: { s: Services; project: Project; host: Host; queued?: boolean }
}
export type Ctx = Context<App>

/**
 * Finds the project by the hostname of the request. Once the answer is on its way, does what the
 * request queued and closes its connection to the database.
 */
export function withProject(runtime: Runtime): MiddlewareHandler<App> {
  return async (c, next) => {
    const s = createServices(c.env, runtime)
    try {
      const { hostname } = new URL(c.req.url)
      const project = await findProject(s.db, hostname, c.env.DEFAULT_PROJECT || undefined)
      if (!project) throw new ApiError(404, 'unknown_project')
      c.set('s', s)
      c.set('project', project)
      await next()
    } finally {
      const jobs = c.get('queued') ? runJobs(s, origin(c)) : Promise.resolve(0)
      c.executionCtx.waitUntil(
        jobs.catch((error: unknown) => logError('jobs', error)).then(() => s.db.end()),
      )
    }
  }
}

/** No other site can make a visitor's browser write here. */
export const sameOrigin: MiddlewareHandler<App> = async (c, next) => {
  if (c.req.method !== 'GET' && c.req.header('origin') !== new URL(c.req.url).origin) {
    throw new ApiError(403, 'other_origin')
  }
  await next()
}

export async function readBody<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) throw new ApiError(400, 'invalid_body')
  return parsed.data
}

export function origin(c: Ctx): string {
  return new URL(c.req.url).origin
}

/** Asks for the jobs that the request just queued to be done right after it. */
export function runQueued(c: Ctx): void {
  c.set('queued', true)
}

export async function limit(
  c: Ctx,
  what: string,
  who: string,
  max: number,
  windowMs: number,
): Promise<void> {
  const s = c.get('s')
  const key = await s.vault.rateLimitKey(`${c.get('project').id}:${what}:${who}`)
  if (!(await withinLimit(s.db, key, { max, windowMs }, s.now))) {
    throw new ApiError(429, 'too_many_tries')
  }
}

export function ip(c: Ctx): string {
  return c.req.header('cf-connecting-ip') ?? 'local'
}

export async function checkTurnstile(c: Ctx, token: string | undefined): Promise<void> {
  const { env, runtime, to } = c.get('s')
  if (!env.TURNSTILE_SECRET_KEY) return
  if (!token) throw new ApiError(403, 'robot_check')
  const response = await runtime
    .fetch(to.turnstile, {
      method: 'POST',
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET_KEY,
        response: token,
        remoteip: ip(c),
      }),
      signal: AbortSignal.timeout(8_000),
    })
    .catch(() => null)
  const answer = (await response?.json().catch(() => null)) as { success?: boolean } | null
  if (!answer?.success) throw new ApiError(403, 'robot_check')
}

export type Door = 'public' | 'private'

/** The private door opens only with the current link of the project. */
export async function doorOf(c: Ctx, privateToken: string | undefined): Promise<Door> {
  if (!privateToken) return 'public'
  const project = c.get('project')
  const id = await c.get('s').vault.readLink('private-link', privateToken)
  if (id !== privateLinkId(project)) throw new ApiError(403, 'link_expired')
  return 'private'
}

export function privateLinkId(project: Project): string {
  return `${project.id}:${project.privateLinkVersion}`
}

export function opensThrough(eventType: EventType, door: Door): boolean {
  return eventType.active && (door === 'public' ? eventType.inPublic : eventType.inPrivate)
}

const CLIENT_SESSION = 60 * 60_000
const HOST_SESSION = 12 * 60 * 60_000
const HOST_COOKIE = 'alendly_panel'

export async function openClientSession(c: Ctx, email: string): Promise<string> {
  const s = c.get('s')
  return s.vault.seal('session', `client:${c.get('project').id}`, {
    email,
    expiresAt: s.now + CLIENT_SESSION,
  })
}

/** The e-mail this person proved to be theirs, if they did. */
export async function clientEmail(c: Ctx): Promise<string | null> {
  const token = c.req.header('authorization')?.match(/^Bearer (.+)$/)?.[1]
  if (!token) return null
  const s = c.get('s')
  const session = await s.vault.open<{ email: string; expiresAt: number }>(
    'session',
    `client:${c.get('project').id}`,
    token,
  )
  if (!session || session.expiresAt <= s.now) throw new ApiError(401, 'session_expired')
  return session.email
}

export async function openHostSession(c: Ctx, host: Host): Promise<void> {
  const s = c.get('s')
  const sealed = await s.vault.seal('session', `host:${host.projectId}`, {
    hostId: host.id,
    version: host.sessionVersion,
    expiresAt: s.now + HOST_SESSION,
  })
  setCookie(c, HOST_COOKIE, sealed, {
    httpOnly: true,
    secure: true,
    // Lax, and not Strict, so it comes along when Google sends the host back.
    sameSite: 'Lax',
    path: '/api',
    maxAge: HOST_SESSION / 1000,
  })
}

export function closeHostSession(c: Ctx): void {
  deleteCookie(c, HOST_COOKIE, { path: '/api', secure: true })
}

export const hostOnly: MiddlewareHandler<App> = async (c, next) => {
  const s = c.get('s')
  const project = c.get('project')
  const sealed = getCookie(c, HOST_COOKIE)
  const session = sealed
    ? await s.vault.open<{ hostId: string; version: number; expiresAt: number }>(
        'session',
        `host:${project.id}`,
        sealed,
      )
    : null
  if (!session || session.expiresAt <= s.now) throw new ApiError(401, 'session_expired')
  const host = await hostById(s.db, session.hostId)
  if (!host || host.projectId !== project.id || host.sessionVersion !== session.version) {
    throw new ApiError(401, 'session_expired')
  }
  c.set('host', host)
  await next()
}

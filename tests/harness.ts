import { readFileSync } from 'node:fs'
import { FakeServices } from '../src/dev/fake-services.ts'
import type { PageLinks, PublicEventType, PublicProject } from '../src/shared/api.ts'
import { createApp } from '../src/worker/app.ts'
import type { Database } from '../src/worker/db/client.ts'
import type { Env } from '../src/worker/env.ts'
import { runJobs } from '../src/worker/jobs.ts'
import { createRuntime, withServices, type Runtime } from '../src/worker/services.ts'
import { friday, openDatabase, START } from './database.ts'

export const ORIGIN = 'https://agenda.example.com'

export interface World {
  /** The database as its owner, to look at it and change it by hand. */
  db: Database
  /** The same database, as the role that takes the copies. */
  backupUrl: string
  env: Env
  fake: FakeServices
  runtime: Runtime
  clock: { now: number }
  /** Calls the API as the page does, and waits for what the request left queued. */
  api: (path: string, body?: unknown, options?: CallOptions) => Promise<Answer>
  /** Moves the clock and does what is due, as the cron does. */
  pass: (ms: number) => Promise<void>
}

export interface CallOptions {
  method?: string
  headers?: Record<string, string>
  ip?: string
  origin?: string
}

export interface Answer {
  status: number
  // The tests look inside answers of every shape.
  body: any
  headers: Headers
}

const PAGE = readFileSync('index.html', 'utf8')

/** A whole Alendly over a real Postgres, with the example professional and a clock of its own. */
export async function createWorld(options: { connected?: boolean } = {}): Promise<World> {
  const { db, workerUrl, backupUrl } = await openDatabase()

  const fake = new FakeServices()
  const clock = { now: START }
  const runtime = createRuntime({ fetch: fake.fetch, now: () => clock.now })
  const env: Env = {
    HYPERDRIVE: { connectionString: workerUrl },
    ASSETS: { fetch: async () => new Response(PAGE) },
    ENVIRONMENT: 'development',
    DEV_SERVICES_ORIGIN: 'http://fake',
    DEFAULT_PROJECT: 'ejemplo',
    PUBLIC_ORIGIN: ORIGIN,
    ALENDLY_SECRET: btoa('0123456789abcdef0123456789abcdef'),
    GOOGLE_CLIENT_ID: 'client',
    GOOGLE_CLIENT_SECRET: 'secret',
    RESEND_API_KEY: 'key',
  }
  const app = createApp(runtime)

  const api: World['api'] = async (path, body, call = {}) => {
    const left: Promise<unknown>[] = []
    const response = await app.fetch(
      new Request(`${ORIGIN}${path}`, {
        method: call.method ?? (body === undefined ? 'GET' : 'POST'),
        headers: {
          origin: call.origin ?? ORIGIN,
          'content-type': 'application/json',
          'cf-connecting-ip': call.ip ?? '192.0.2.1',
          ...call.headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'manual',
      }),
      env,
      {
        waitUntil: (promise: Promise<unknown>) => void left.push(promise),
        passThroughOnException: () => undefined,
        props: {},
      } as never,
    )
    await Promise.all(left)
    const text = await response.text()
    return {
      status: response.status,
      body: text.startsWith('{') ? JSON.parse(text) : text,
      headers: response.headers,
    }
  }

  const world: World = {
    db,
    backupUrl,
    env,
    fake,
    runtime,
    clock,
    api,
    pass: async (ms) => {
      clock.now += ms
      while ((await withServices(env, runtime, (s) => runJobs(s))) > 0) {
        /* until nothing is due */
      }
    },
  }
  if (options.connected !== false) await connectGoogle(world)
  return world
}

/** What a page brings written inside, for whoever comes with those cookies. */
export async function openPage(
  w: World,
  path = '/',
  headers: Record<string, string> = {},
): Promise<{ project: PublicProject; headers: Headers }> {
  const page = await w.api(path, undefined, { headers })
  return {
    project: JSON.parse(page.body.match(/id="project">(.*?)<\/script>/)[1]),
    headers: page.headers,
  }
}

/** The trip to Google and back, as one of the people of the fake one. */
export async function googleSignIn(
  w: World,
  who: 'client' | 'host',
  account: string,
): Promise<Answer> {
  const start = await w.api('/api/google/sign-in', { for: who })
  const state = new URL(start.body.url).searchParams.get('state')!
  return w.api('/api/google/sign-in/finish', { state, code: account }, { headers: cookies(start) })
}

/** Signs in to the panel and returns the cookie. */
export async function signInHost(w: World): Promise<Record<string, string>> {
  return cookies(await googleSignIn(w, 'host', 'laura'))
}

/** What the private link of a page carries after the "#". */
export async function privateToken(w: World, page = ''): Promise<string> {
  const { body } = await w.api('/api/panel/state', undefined, { headers: await signInHost(w) })
  return tokenIn(body, page)
}

export function tokenIn(answer: { links: PageLinks[] }, page = ''): string {
  return answer.links.find((links) => links.page === page)!.privateUrl.split('#')[1]!
}

/** The slugs of what a page offers. */
export function kinds(
  answer: { eventTypes: PublicEventType[] | null } | null,
  page = '',
): string[] | undefined {
  return answer?.eventTypes?.filter((type) => type.page === page).map((type) => type.slug)
}

/** Signs a client in with the code of the e-mail, which `to` may name by its phone. */
export async function signInClient(
  w: World,
  email: string,
  to = email,
): Promise<Record<string, string>> {
  const asked = await w.api('/api/access/code', { to })
  const code = lastCode(w, email)
  return cookies(await w.api('/api/access/verify', { id: asked.body.id, code }))
}

/** What the browser would send back after that answer. */
export function cookies(answer: { headers: Headers }): Record<string, string> {
  const kept = answer.headers
    .getSetCookie()
    .filter((cookie) => !/max-age=0/i.test(cookie))
    .map((cookie) => cookie.split(';')[0]!)
  return { cookie: kept.join('; ') }
}

export function lastCode(w: World, email: string): string {
  const mail = w.fake.mails.findLast((m) => m.to === email && m.subject.includes('es tu código'))
  return mail!.subject.split(' ')[0]!
}

export async function connectGoogle(w: World): Promise<void> {
  const headers = await signInHost(w)
  const start = await w.api('/api/google/start', undefined, { headers })
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!
  const back = await w.api(
    `/api/google/callback?code=laura&state=${encodeURIComponent(state)}`,
    undefined,
    { headers },
  )
  if (!back.headers.get('location')?.includes('conectado')) throw new Error('Google no conectó')
}

/** Books as a new person and returns the token of the link in their confirmation. */
export async function bookAsNew(
  w: World,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const body = bookingBody(overrides)
  const answer = await w.api('/api/bookings', body)
  if (answer.status !== 200) throw new Error(JSON.stringify(answer.body))
  return manageToken(w, body.person.email)
}

export function manageToken(w: World, email: string): string {
  const mail = w.fake.mails.findLast((m) => m.to === email && m.text.includes('/cita#'))
  return mail!.text.match(/\/cita#(\S+)/)![1]!
}

export function bookingBody(overrides: Record<string, unknown> = {}) {
  return {
    eventType: 'primera-cita',
    startsAt: friday('10:00'),
    timeZone: 'America/Bogota',
    idempotencyKey: crypto.randomUUID(),
    person: { name: 'Marta Prueba', email: 'marta@example.com', phone: '+57 300 000 0001' },
    consentVersion: '2026-12',
    ...overrides,
  }
}

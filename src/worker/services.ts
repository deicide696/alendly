import { Vault } from './crypto.ts'
import { endpoints, type Database, type Endpoints, type Env } from './env.ts'

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** What outlives a request: the outside world, replaced in the tests. */
export interface Runtime {
  fetch: Fetch
  now: () => number
  /** Google access tokens of this isolate, by the sealed session they came from. */
  tokens: Map<string, { value: string; expiresAt: number }>
}

export interface Services {
  env: Env
  db: Database
  vault: Vault
  to: Endpoints
  runtime: Runtime
  now: number
}

export function createRuntime(overrides: Partial<Runtime> = {}): Runtime {
  return {
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    tokens: new Map(),
    ...overrides,
  }
}

const vaults = new Map<string, Vault>()

export function createServices(env: Env, runtime: Runtime): Services {
  let vault = vaults.get(env.ALENDLY_SECRET)
  if (!vault) vaults.set(env.ALENDLY_SECRET, (vault = new Vault(env.ALENDLY_SECRET)))
  return { env, db: env.DB, vault, to: endpoints(env), runtime, now: runtime.now() }
}

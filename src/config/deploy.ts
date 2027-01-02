import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { ConfigError } from './load.ts'

const DeploySchema = z.strictObject({
  /** The name of the Worker in Cloudflare. */
  worker: z
    .string()
    .regex(/^[a-z0-9]([a-z0-9-]{0,52}[a-z0-9])?$/, 'solo minúsculas, números y guiones'),
  /** Where the agenda answers: a domain of the same Cloudflare account, or one of workers.dev. */
  address: z
    .string()
    .regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/, 'solo el nombre, como agenda.midominio.com, sin https://'),
  googleClientId: z
    .string()
    .endsWith('.apps.googleusercontent.com', 'es el «ID de cliente» de Google Cloud'),
  turnstileSiteKey: z.string().min(1).optional(),
  /** Where the database is, to run next to it. Supabase already says it in its address. */
  region: z
    .string()
    .regex(/^(aws|gcp|azure):[a-z0-9-]+$/, 'como aws:us-east-1')
    .optional(),
  /** The id of a Hyperdrive made by hand. Without it, Alendly makes one and keeps it right. */
  hyperdrive: z
    .string()
    .regex(/^[0-9a-f]{32}$/, 'es el id que dio Cloudflare')
    .optional(),
})

export type Deploy = z.infer<typeof DeploySchema>

/** Reads where and how an agenda is published. It carries no secret. */
export function loadDeploy(path: string): Deploy {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new ConfigError(`No se pudo leer ${path}: ${(error as Error).message}`)
  }
  const parsed = DeploySchema.safeParse(raw)
  if (parsed.success) return parsed.data
  throw new ConfigError(`${path} tiene datos por corregir:\n${z.prettifyError(parsed.error)}`)
}

/**
 * Where Cloudflare finds the database of a connection string. Hyperdrive keeps its own connections,
 * so behind it goes the database itself and not the pooler of Supabase:
 * https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/
 */
export function originOf(databaseUrl: string): { host: string; port: number; database: string } {
  const url = new URL(databaseUrl)
  const database = decodeURIComponent(url.pathname.slice(1)) || 'postgres'
  const project = /^[^.]+\.([a-z0-9]+)$/.exec(decodeURIComponent(url.username))?.[1]
  return url.hostname.endsWith('.pooler.supabase.com') && project
    ? { host: `db.${project}.supabase.co`, port: 5432, database }
    : { host: url.hostname, port: Number(url.port || 5432), database }
}

/** "aws-0-us-east-1.pooler.supabase.com" says where the project of Supabase is. */
export function regionOf(databaseUrl: string): string | undefined {
  const match = /^aws-\d+-([a-z0-9-]+)\.pooler\.supabase\.com$/.exec(new URL(databaseUrl).hostname)
  return match ? `aws:${match[1]}` : undefined
}

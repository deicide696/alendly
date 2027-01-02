import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import { applyConfig } from '../config/apply.ts'
import { loadConfig } from '../config/load.ts'
import { migrate } from '../config/migrate.ts'
import { connect } from '../worker/db/client.ts'

export interface LocalPostgres {
  /** The address of one of its databases, signed in as its owner or as somebody else. */
  url: (database: string, user?: string) => string
  stop: () => Promise<void>
}

/** The only password of a database that lives on this computer and listens to nobody else. */
export const PASSWORD = 'local'

/** The superuser of the server, which in Supabase nobody but them can use. */
const ADMIN = 'supabase_admin'

/**
 * A real Postgres on this computer, of the version Supabase runs, without installing anything. With
 * `keep`, its data is still there the next time.
 */
export async function startPostgres(directory: string, keep: boolean): Promise<LocalPostgres> {
  const databaseDir = resolve(directory)
  if (!keep) rmSync(databaseDir, { recursive: true, force: true })
  mkdirSync(dirname(databaseDir), { recursive: true })
  const port = await freePort()
  const server = new EmbeddedPostgres({
    databaseDir,
    port,
    user: ADMIN,
    password: PASSWORD,
    persistent: keep,
    // Postgres refuses to run as root, which is what a container often is.
    createPostgresUser: process.getuid?.() === 0,
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: [
      ...['-c', 'max_connections=400', '-c', 'listen_addresses=127.0.0.1'],
      // It may be cleaning a database that a test drops, and only the superuser can stop it.
      ...(keep ? [] : ['-c', 'autovacuum=off']),
    ],
    onLog: () => undefined,
  })
  const isNew = !existsSync(join(databaseDir, 'PG_VERSION'))
  if (isNew) await server.initialise()
  await server.start()

  const url: LocalPostgres['url'] = (database, user = 'postgres') =>
    `postgres://${user}:${PASSWORD}@127.0.0.1:${port}/${database}`
  if (isNew) {
    // What a project of Supabase hands over: an owner with these rights and no more.
    const admin = connect(url('postgres', ADMIN))
    await admin.unsafe(
      `CREATE ROLE postgres LOGIN CREATEDB CREATEROLE BYPASSRLS PASSWORD '${PASSWORD}'`,
    )
    await admin.end()
  }
  return { url, stop: () => server.stop() }
}

/**
 * Leaves a database ready to use, with a configuration loaded, and returns the address the Worker
 * signs in with.
 */
export async function prepareDatabase(
  postgres: LocalPostgres,
  name: string,
  configFile: string,
  now: number,
): Promise<string> {
  const { config, files } = loadConfig(configFile)
  const server = connect(postgres.url('postgres'))
  const existing = await server`SELECT 1 FROM pg_database WHERE datname = ${name}`
  if (existing.length === 0) await server`CREATE DATABASE ${server(name)}`
  await server.end()

  const db = connect(postgres.url(name))
  await migrate(db)
  await db.unsafe(`ALTER ROLE alendly_worker LOGIN PASSWORD '${PASSWORD}'`)
  await applyConfig(db, config, files, { now })
  await db.end()
  return postgres.url(name, 'alendly_worker')
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((done) => probe.once('listening', done))
  const { port } = probe.address() as AddressInfo
  await new Promise((done) => probe.close(done))
  return port
}

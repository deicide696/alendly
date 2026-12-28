import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'

export interface LocalPostgres {
  /** The address of one of its databases, signed in as its owner or as somebody else. */
  url: (database: string, user?: string) => string
  stop: () => Promise<void>
}

/** The only password of a database that lives on this computer and listens to nobody else. */
export const PASSWORD = 'local'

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
    user: 'postgres',
    password: PASSWORD,
    persistent: keep,
    // Postgres refuses to run as root, which is what a container often is.
    createPostgresUser: process.getuid?.() === 0,
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'max_connections=400', '-c', 'listen_addresses=127.0.0.1'],
    onLog: () => undefined,
  })
  if (!existsSync(join(databaseDir, 'PG_VERSION'))) await server.initialise()
  await server.start()
  return {
    url: (database, user = 'postgres') =>
      `postgres://${user}:${PASSWORD}@127.0.0.1:${port}/${database}`,
    stop: () => server.stop(),
  }
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((done) => probe.once('listening', done))
  const { port } = probe.address() as AddressInfo
  await new Promise((done) => probe.close(done))
  return port
}

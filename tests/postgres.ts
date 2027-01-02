import type { TestProject } from 'vitest/node'
import { applyConfig } from '../src/config/apply.ts'
import { loadConfig } from '../src/config/load.ts'
import { migrate } from '../src/config/migrate.ts'
import { PASSWORD, startPostgres } from '../src/dev/postgres.ts'
import { connect } from '../src/worker/db/client.ts'
import { START } from './start.ts'

declare module 'vitest' {
  export interface ProvidedContext {
    server: string
  }
}

/** One Postgres for the whole run, with a database ready to copy: the example and nothing else. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const postgres = await startPostgres('node_modules/.cache/alendly/tests', false)
  const server = connect(postgres.url('postgres'))
  await server`CREATE DATABASE example`
  await server.end()

  const db = connect(postgres.url('example'))
  await migrate(db)
  for (const role of ['alendly_worker', 'alendly_backup']) {
    await db.unsafe(`ALTER ROLE ${role} LOGIN PASSWORD '${PASSWORD}'`)
  }
  const { config, files } = loadConfig('config/ejemplo/alendly.json')
  await applyConfig(db, config, files, { now: START })
  await db.end()

  project.provide('server', postgres.url('postgres'))
  return postgres.stop
}

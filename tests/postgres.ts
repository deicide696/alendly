import type { TestProject } from 'vitest/node'
import { PASSWORD, prepareDatabase, startPostgres } from '../src/dev/postgres.ts'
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
  await prepareDatabase(postgres, 'example', 'config/ejemplo/alendly.json', START)
  const db = connect(postgres.url('example'))
  await db.unsafe(`ALTER ROLE alendly_backup LOGIN PASSWORD '${PASSWORD}'`)
  await db.end()

  project.provide('server', postgres.url('postgres'))
  return postgres.stop
}

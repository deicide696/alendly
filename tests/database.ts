import { readFileSync } from 'node:fs'
import { afterAll } from 'vitest'
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler'
import { loadConfig } from '../src/config/load.ts'
import { configToSql } from '../src/config/to-sql.ts'
import type { Database } from '../src/worker/env.ts'

/** Monday, 4 January 2027, 7:00 a. m. in Bogotá. */
export const START = Date.parse('2027-01-04T12:00:00Z')
export const MIN = 60_000

/** 2027-01-08 (Friday) at the given hour of Bogotá. */
export function friday(hour: string): number {
  return Date.parse(`2027-01-08T${hour}:00-05:00`)
}

let opened: Promise<Awaited<ReturnType<typeof getPlatformProxy<{ DB: Database }>>>> | undefined

/** A real local D1, one per test file, with nothing but the example professional. */
export async function openDatabase(): Promise<Database> {
  opened ??= getPlatformProxy<{ DB: Database }>({ persist: false }).then(async (proxy) => {
    const { DB } = proxy.env
    const migration = readFileSync('migrations/0001_initial.sql', 'utf8')
    await DB.batch(unstable_splitSqlQuery(migration).map((sql) => DB.prepare(sql)))
    return proxy
  })
  const db = (await opened).env.DB
  await db.prepare('DELETE FROM projects').run()
  await db.prepare('DELETE FROM rate_limits').run()
  await applyExample(db)
  return db
}

afterAll(async () => {
  await (await opened)?.dispose()
})

export async function applyExample(db: Database, now = START): Promise<void> {
  const { config, files } = loadConfig('config/ejemplo/alendly.json')
  await db.batch(configToSql(config, files, { now }).map((sql) => db.prepare(sql)))
}

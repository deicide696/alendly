import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { oneAtATime, type Database } from '../worker/db/client.ts'
import { HOME } from './home.ts'

const directory = join(HOME, 'migrations')

/** Brings the database up to date and returns the migrations it lacked. All of them enter, or none. */
export async function migrate(db: Database): Promise<string[]> {
  return db.begin(async (tx) => {
    await oneAtATime(tx, 'alendly:migrations')
    await tx`CREATE SCHEMA IF NOT EXISTS alendly`
    await tx`
      CREATE TABLE IF NOT EXISTS alendly.migrations (
        name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`
    const applied = await tx<{ name: string }[]>`SELECT name FROM alendly.migrations`
    const missing = readdirSync(directory)
      .filter((name) => name.endsWith('.sql') && !applied.some((row) => row.name === name))
      .sort()
    for (const name of missing) {
      await tx.unsafe(readFileSync(join(directory, name), 'utf8')).simple()
      await tx`INSERT INTO alendly.migrations (name) VALUES (${name})`
    }
    return missing
  })
}

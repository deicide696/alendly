import { afterEach, inject } from 'vitest'
import { connect, type Database } from '../src/worker/db/client.ts'

export { friday, MIN, START } from './start.ts'

export interface TestDatabase {
  /** As the owner, to look at everything and to change it by hand. */
  db: Database
  /** What the Worker gets: the same database, as the role it signs in with. */
  workerUrl: string
  /** The same, as the role that takes the copies. */
  backupUrl: string
}

let cleanings: (() => Promise<unknown>)[] = []

/** A database of its own for each test, with nothing but the example professional. */
export async function openDatabase(): Promise<TestDatabase> {
  const url = new URL(inject('server'))
  const name = `test_${crypto.randomUUID().replaceAll('-', '')}`
  const server = connect(url.href)
  await server`CREATE DATABASE ${server(name)} TEMPLATE example`
  url.pathname = `/${name}`
  const db = connect(url.href, { max: 4 })
  cleanings.push(async () => {
    await db.end()
    await server`DROP DATABASE ${server(name)} WITH (FORCE)`
    await server.end()
  })
  const as = (role: string) => {
    const signedIn = new URL(url)
    signedIn.username = role
    return signedIn.href
  }
  return { db, workerUrl: as('alendly_worker'), backupUrl: as('alendly_backup') }
}

afterEach(async () => {
  const all = cleanings
  cleanings = []
  await Promise.all(all.map((clean) => clean()))
})

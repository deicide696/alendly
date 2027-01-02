import { connect, type Database } from '../worker/db/client.ts'

/**
 * Works on a database: as its owner, or as `alendly_backup` to take a copy. Outside this computer
 * everything travels encrypted.
 */
export async function withDatabase<T>(url: string, work: (db: Database) => Promise<T>): Promise<T> {
  const { hostname, searchParams } = new URL(url)
  const here = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  const db = connect(url, here || searchParams.has('sslmode') ? {} : { ssl: 'require' })
  try {
    return await work(db)
  } finally {
    await db.end()
  }
}

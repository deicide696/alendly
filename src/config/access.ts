import { createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import type { Vault } from '../worker/crypto.ts'
import type { Database } from '../worker/db/client.ts'

/** What the Worker signs in to the database as. */
export const WORKER_ROLE = 'alendly_worker'

/**
 * Leaves written which ALENDLY_SECRET this database goes with, without telling it. `false` when it
 * goes with another one: what is encrypted there would never open again.
 */
export async function claimDatabase(db: Database, vault: Vault): Promise<boolean> {
  const check = await vault.installationCheck()
  await db`INSERT INTO alendly.installation (key_check) VALUES (${check}) ON CONFLICT DO NOTHING`
  const [row] = await db<{ key_check: string }[]>`SELECT key_check FROM alendly.installation`
  return row!.key_check === check
}

/**
 * Lets the role of the Worker in, with a password that hangs from ALENDLY_SECRET: nobody has to
 * invent it or keep it, and doing this again changes nothing.
 */
export async function openWorkerRole(db: Database, vault: Vault): Promise<string> {
  const password = await vault.databasePassword(WORKER_ROLE)
  await db.unsafe(`ALTER ROLE ${WORKER_ROLE} LOGIN PASSWORD '${scramVerifier(password)}'`)
  return password
}

/**
 * What Postgres keeps of a password (RFC 5803). Handed over like this, the password itself never
 * reaches the logs of the database.
 */
export function scramVerifier(password: string): string {
  const rounds = 4096
  const salt = createHash('sha256').update(`alendly:${password}`).digest().subarray(0, 16)
  const salted = pbkdf2Sync(password, salt, rounds, 32, 'sha256')
  const key = (name: string) => createHmac('sha256', salted).update(name).digest()
  const stored = createHash('sha256').update(key('Client Key')).digest('base64')
  const server = key('Server Key').toString('base64')
  return `SCRAM-SHA-256$${rounds}:${salt.toString('base64')}$${stored}:${server}`
}

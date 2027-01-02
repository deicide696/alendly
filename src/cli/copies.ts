import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { restoreBackup, takeBackup, type Backup } from '../config/backup.ts'
import { CommandError, done, secrets } from './console.ts'
import { withDatabase } from './database.ts'

/** Copies the whole database to a file. */
export async function backup(file: string): Promise<void> {
  await withDatabase(secrets('DATABASE_URL').DATABASE_URL, async (db) => {
    const copy = await takeBackup(db)
    writeFileSync(file, gzipSync(JSON.stringify(copy)), { mode: 0o600 })
    done(`${file}: ${rows(copy)} filas.`)
  })
}

/** Puts a copy back into a new database. */
export async function restore(file: string): Promise<void> {
  let copy: Backup
  try {
    copy = JSON.parse(gunzipSync(readFileSync(file)).toString()) as Backup
  } catch {
    throw new CommandError(`${file} no es una copia de Alendly.`)
  }
  await withDatabase(secrets('DATABASE_URL').DATABASE_URL, async (db) => {
    await restoreBackup(db, copy)
    done(`Quedó la copia del ${copy.takenAt}: ${rows(copy)} filas.`)
  })
}

function rows(copy: Backup): number {
  return Object.values(copy.tables).reduce((sum, table) => sum + table.length, 0)
}

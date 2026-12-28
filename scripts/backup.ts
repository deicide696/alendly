/**
 * Copies the database of DATABASE_URL to a file, or a file back into a new database.
 *
 *   node scripts/backup.ts save <copia.json.gz>
 *   node scripts/backup.ts restore <copia.json.gz>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { restoreBackup, takeBackup, type Backup } from '../src/config/backup.ts'
import { fail, withDatabase } from './database.ts'

const [action, file] = process.argv.slice(2)
if ((action !== 'save' && action !== 'restore') || !file) {
  fail('Uso: backup.ts save|restore <copia.json.gz>')
}

await withDatabase(async (db) => {
  if (action === 'save') {
    const backup = await takeBackup(db)
    writeFileSync(file, gzipSync(JSON.stringify(backup)), { mode: 0o600 })
    console.log(`${file}: ${rows(backup)} filas.`)
  } else {
    const backup = JSON.parse(gunzipSync(readFileSync(file)).toString()) as Backup
    await restoreBackup(db, backup)
    console.log(`Restaurada la copia del ${backup.takenAt}: ${rows(backup)} filas.`)
  }
})

function rows(backup: Backup): number {
  return Object.values(backup.tables).reduce((sum, table) => sum + table.length, 0)
}

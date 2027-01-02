/** Creates the tables of Alendly in the database of DATABASE_URL, or brings them up to date. */
import { migrate } from '../src/config/migrate.ts'
import { withDatabase } from './database.ts'

await withDatabase(async (db) => {
  const applied = await migrate(db)
  console.log(applied.length > 0 ? `Aplicadas: ${applied.join(', ')}` : 'La base ya está al día.')
})

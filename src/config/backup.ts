import type { Database, Transaction } from '../worker/db/client.ts'

/** Every row of Alendly at one moment. What was encrypted in the database is encrypted here too. */
export interface Backup {
  takenAt: string
  /** What the tables looked like: a copy only goes back into the same ones. */
  migrations: string[]
  tables: Record<string, object[]>
}

export async function takeBackup(db: Database): Promise<Backup> {
  // Everybody can keep booking meanwhile: the copy sees the moment it started.
  return db.begin('isolation level repeatable read read only', async (tx) => {
    const tables: Backup['tables'] = {}
    for (const name of await tableNames(tx)) {
      tables[name] = [...(await tx<object[]>`SELECT * FROM ${tx(`alendly.${name}`)}`)]
    }
    return { takenAt: new Date().toISOString(), migrations: await migrationsOf(tx), tables }
  })
}

/** Puts a copy into a database that is up to date and still empty. All of it enters, or nothing. */
export async function restoreBackup(db: Database, backup: Backup): Promise<void> {
  await db.begin(async (tx) => {
    const names = await tableNames(tx)
    const migrations = await migrationsOf(tx)
    if (migrations.join() !== backup.migrations.join()) {
      throw new Error('La copia es de otra versión de Alendly: usa la misma versión que la hizo.')
    }
    if ((await tx`SELECT 1 FROM alendly.projects LIMIT 1`).length > 0) {
      throw new Error('La base ya tiene datos. Una copia solo entra en una base recién creada.')
    }
    // The secret it goes with is the one of the copy, which may come before or after publishing.
    await tx`DELETE FROM alendly.installation`
    for (const name of names) {
      const table = tx(`alendly.${name}`)
      await tx`
        INSERT INTO ${table} OVERRIDING SYSTEM VALUE
        SELECT * FROM jsonb_populate_recordset(NULL::${table}, ${tx.json(backup.tables[name] as never)})`
    }
    await tx`
      SELECT setval(pg_get_serial_sequence('alendly.jobs', 'position'), max(position))
        FROM alendly.jobs HAVING max(position) IS NOT NULL`
  })
}

/** In the order they were created, so that a row always finds the ones it points to. */
async function tableNames(tx: Transaction): Promise<string[]> {
  const rows = await tx<{ name: string }[]>`
    SELECT relname AS name FROM pg_class
     WHERE relnamespace = 'alendly'::regnamespace AND relkind = 'r' AND relname <> 'migrations'
     ORDER BY oid`
  return rows.map((row) => row.name)
}

async function migrationsOf(tx: Transaction): Promise<string[]> {
  const rows = await tx<{ name: string }[]>`SELECT name FROM alendly.migrations ORDER BY name`
  return rows.map((row) => row.name)
}

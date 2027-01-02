import { existsSync } from 'node:fs'
import { connect, type Database } from '../src/worker/db/client.ts'

/**
 * Works on the database of DATABASE_URL: as its owner, or as `alendly_backup` to take a copy. Outside
 * this computer everything travels encrypted.
 */
export async function withDatabase(work: (db: Database) => Promise<void>): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const url = process.env.DATABASE_URL
  if (!url) {
    fail('Falta DATABASE_URL: la cadena de conexión de tu base de datos, en el archivo .env.')
  }
  const { hostname, searchParams } = new URL(url)
  const here = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  const db = connect(url, here || searchParams.has('sslmode') ? {} : { ssl: 'require' })
  try {
    await work(db)
  } catch (error) {
    console.error(explain(error))
    process.exitCode = 1
  } finally {
    await db.end()
  }
}

export function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function explain(error: unknown): string {
  const { code, message } = error as { code?: string; message?: string }
  if (message === 'consent_text_is_final') {
    return 'No se aplicó. Cambiaste el texto de la autorización o su política: dale otra consentVersion, porque el anterior ya lo pudo aceptar alguien.'
  }
  if (code === '3F000' || code === '42P01') {
    return 'La base todavía no tiene las tablas de Alendly: corre primero pnpm db:migrate.'
  }
  if (code === '42501') {
    return `El usuario de DATABASE_URL no puede hacer esto: alendly_backup solo sirve para db:backup, y lo demás va con el dueño de la base. (${message})`
  }
  if (code === '28P01') return 'La base no aceptó el usuario o la clave de DATABASE_URL.'
  return `No se pudo: ${message || code || String(error)}`
}

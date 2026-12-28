import { connect, type Database } from '../src/worker/db/client.ts'

/** The database of DATABASE_URL, as its owner. Outside this computer it always travels encrypted. */
export function databaseOfOwner(): Database {
  const url = process.env.DATABASE_URL
  if (!url) {
    fail('Falta DATABASE_URL: la cadena de conexión de tu base de datos, en el archivo .env.')
  }
  const { hostname, searchParams } = new URL(url)
  const here = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  return connect(url, here || searchParams.has('sslmode') ? {} : { ssl: 'require' })
}

export function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

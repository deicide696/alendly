import { existsSync } from 'node:fs'
import { ConfigError } from '../config/load.ts'
import { MIN_SECRET } from '../worker/crypto.ts'
import { CloudflareError } from './cloudflare.ts'

/** Something whoever runs Alendly can put right. Any other error is ours, and shows whole. */
export class CommandError extends Error {}

export const say = (text: string) => console.log(text)
export const done = (text: string) => console.log(`✓ ${text}`)

/** What each secret is, for whoever has to look for it. */
const SECRETS = {
  DATABASE_URL: 'la cadena de conexión de tu base. En Supabase: Connect › Session pooler',
  ALENDLY_SECRET: `un texto al azar de ${MIN_SECRET} caracteres o más, como el de npx alendly secret`,
  CLOUDFLARE_API_TOKEN: 'una llave de Cloudflare con Workers Scripts, Hyperdrive y Workers Routes',
  GOOGLE_CLIENT_SECRET: 'el secreto del cliente de Google Cloud',
  RESEND_API_KEY: 'la llave de Resend',
  TURNSTILE_SECRET_KEY: 'la llave secreta de Turnstile',
} as const

export type SecretName = keyof typeof SECRETS

/** Reads what is needed from the environment or from `.env`, and says at once all that is missing. */
export function secrets<Name extends SecretName>(...names: Name[]): Record<Name, string> {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const found = names.map((name) => [name, process.env[name]?.trim() ?? ''] as const)
  const missing = found.filter(([, value]) => value === '')
  if (missing.length > 0) {
    throw new CommandError(
      [
        'Falta, en el ambiente o en un archivo .env:',
        ...missing.map(([name]) => `  ${name}: ${SECRETS[name]}`),
      ].join('\n'),
    )
  }
  const values = Object.fromEntries(found) as Record<Name, string>
  check(values)
  return values
}

function check(values: Partial<Record<SecretName, string>>): void {
  const { ALENDLY_SECRET: secret, DATABASE_URL: url } = values
  if (secret !== undefined && secret.length < MIN_SECRET) {
    throw new CommandError(`ALENDLY_SECRET tiene que tener ${MIN_SECRET} caracteres o más.`)
  }
  if (url === undefined) return
  if (url.includes('[YOUR-PASSWORD]')) {
    throw new CommandError('En DATABASE_URL, cambia [YOUR-PASSWORD] por la clave de tu base.')
  }
  if (!URL.canParse(url) || !/^postgres(ql)?:$/.test(new URL(url).protocol)) {
    throw new CommandError(
      'DATABASE_URL no es una cadena de conexión. Empieza por postgresql://, y si la clave tiene símbolos como @, / o #, van codificados.',
    )
  }
  // Supabase offers three strings, and this one opens a new session at each step.
  if (new URL(url).port === '6543') {
    throw new CommandError(
      'DATABASE_URL es la de Transaction pooler. Usa la de Session pooler, que termina en :5432/postgres.',
    )
  }
}

/** Says what went wrong in the words of whoever can fix it. */
export function explain(error: unknown): string {
  if (
    error instanceof CommandError ||
    error instanceof ConfigError ||
    error instanceof CloudflareError
  ) {
    return error.message
  }
  const { code, message } = error as { code?: string; message?: string }
  if (message === 'consent_text_is_final') {
    return 'No se aplicó. Cambiaste el texto de la autorización o su política: dale otra consentVersion, porque el anterior ya lo pudo aceptar alguien.'
  }
  if (code === '3F000' || code === '42P01') {
    return 'La base todavía no tiene las tablas de Alendly: corre primero npx alendly migrate.'
  }
  if (code === '42501') {
    return `El usuario de DATABASE_URL no puede hacer esto: alendly_backup solo sirve para la copia, y lo demás va con el dueño de la base. (${message})`
  }
  if (
    /^(E(NOTFOUND|NETUNREACH|HOSTUNREACH|CONNREFUSED|AI_AGAIN)|CONNECT_TIMEOUT)$/.test(code ?? '')
  ) {
    return 'No se pudo llegar a la base de DATABASE_URL. En Supabase, usa la cadena de Session pooler y mira que el proyecto no esté en pausa.'
  }
  if (code === '28P01') return 'La base no aceptó el usuario o la clave de DATABASE_URL.'
  return `No se pudo: ${message || code || String(error)}`
}

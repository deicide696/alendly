import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { claimDatabase, openWorkerRole, WORKER_ROLE } from '../config/access.ts'
import { applyConfig } from '../config/apply.ts'
import { loadDeploy, originOf, regionOf, type Deploy } from '../config/deploy.ts'
import { loadConfig } from '../config/load.ts'
import { migrate } from '../config/migrate.ts'
import { Vault } from '../worker/crypto.ts'
import { Cloudflare } from './cloudflare.ts'
import { CommandError, done, say, secrets } from './console.ts'
import { withDatabase } from './database.ts'
import { review, type Review } from './status.ts'
import { wrangler, writeWorkerConfig } from './wrangler.ts'

/** Cloudflare makes the certificate of a new address while this waits. */
const PATIENCE = 5 * 60_000

/** Reads the two files of an agenda: where it is published, and the agenda itself, next to it. */
export function readAgenda(path: string) {
  return { deploy: loadDeploy(path), ...loadConfig(join(dirname(path), 'alendly.json')) }
}

/**
 * Publishes an agenda, the first time and every time. Each step finds what is already there and
 * leaves it right, so after a failure it is enough to run it again. What people are using only
 * changes at the end, when everything before went well.
 */
export async function deploy(path: string): Promise<void> {
  const { deploy, config, files } = readAgenda(path)
  const keys = secrets(
    'DATABASE_URL',
    'ALENDLY_SECRET',
    'CLOUDFLARE_API_TOKEN',
    'GOOGLE_CLIENT_SECRET',
    'RESEND_API_KEY',
  )
  const robots = deploy.turnstileSiteKey ? secrets('TURNSTILE_SECRET_KEY') : {}
  const url = keys.DATABASE_URL
  done('Los archivos y las llaves están completos.')

  const cloudflare = new Cloudflare(keys.CLOUDFLARE_API_TOKEN, {
    base: process.env.CLOUDFLARE_API_BASE_URL,
  })
  const account = process.env.CLOUDFLARE_ACCOUNT_ID || (await cloudflare.account())
  await checkAddress(cloudflare, account, deploy)

  await withDatabase(url, async (db) => {
    const applied = await migrate(db)
    const vault = new Vault(keys.ALENDLY_SECRET)
    if (!(await claimDatabase(db, vault))) {
      throw new CommandError(
        'Este ALENDLY_SECRET no es el de esta base de datos. Con otro no se podría abrir nada de lo guardado: usa el mismo de la primera vez.',
      )
    }
    const password = await openWorkerRole(db, vault)
    done(
      applied.length > 0 ? 'La base de datos quedó lista.' : 'La base de datos ya estaba al día.',
    )

    const hyperdrive =
      deploy.hyperdrive ??
      (await cloudflare.hyperdrive(account, `alendly-${deploy.worker}`, {
        ...originOf(url),
        user: WORKER_ROLE,
        password,
      }))
    done('Cloudflare llega a la base de datos.')

    await applyConfig(db, config, files, { now: Date.now() })
    done('La configuración quedó cargada.')

    await upload(
      writeWorkerConfig({
        deploy,
        project: config.slug,
        hyperdrive,
        region: deploy.region ?? regionOf(url),
      }),
      {
        ALENDLY_SECRET: keys.ALENDLY_SECRET,
        GOOGLE_CLIENT_SECRET: keys.GOOGLE_CLIENT_SECRET,
        RESEND_API_KEY: keys.RESEND_API_KEY,
        ...robots,
      },
      { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: keys.CLOUDFLARE_API_TOKEN },
    )
    done(`Publicada en https://${deploy.address}`)

    say('Revisando que todo responda. La primera vez puede tardar unos minutos…')
    tell(
      await review({
        deploy,
        config,
        db,
        googleSecret: keys.GOOGLE_CLIENT_SECRET,
        resendKey: keys.RESEND_API_KEY,
        patience: PATIENCE,
      }),
    )
  })
}

/**
 * Cloudflare hands an address over without asking, and a mistake in deploy.json would take down the
 * site that was there. So an agenda only goes to an address that is its own or that is free.
 */
export async function checkAddress(
  cloudflare: Cloudflare,
  account: string,
  { address, worker }: Deploy,
  answers = (name: string) => lookup(name).then(Boolean, () => false),
): Promise<void> {
  if (address.endsWith('.workers.dev')) return
  const owner = await cloudflare.workerAt(account, address)
  if (owner === worker) return
  const isTaken =
    owner !== undefined ||
    // Where every name answers, answering says nothing.
    ((await answers(address)) &&
      !(await answers(address.replace(/^[^.]+/, `x${randomUUID().slice(0, 8)}`))))
  if (!isTaken) return
  throw new CommandError(
    `En ${address} ya hay otra cosa${owner ? ` (el Worker «${owner}»)` : ''}, y publicar aquí la quitaría. Pon en deploy.json una dirección libre, o borra antes en Cloudflare lo que hay en esa.`,
  )
}

/** Looks at an agenda that is already published. */
export async function status(path: string): Promise<void> {
  const { deploy, config } = readAgenda(path)
  const keys = secrets('DATABASE_URL', 'GOOGLE_CLIENT_SECRET', 'RESEND_API_KEY')
  await withDatabase(keys.DATABASE_URL, async (db) =>
    tell(
      await review({
        deploy,
        config,
        db,
        googleSecret: keys.GOOGLE_CLIENT_SECRET,
        resendKey: keys.RESEND_API_KEY,
        patience: 0,
      }),
    ),
  )
}

function tell({ wrong, left }: Review): void {
  if (left.length > 0) say(['', 'Te falta:', ...left.map((text) => `  - ${text}`)].join('\n'))
  if (wrong.length > 0) {
    throw new CommandError(['', 'Por corregir:', ...wrong.map((text) => `  - ${text}`)].join('\n'))
  }
  if (left.length === 0) done('La página, la base de datos, Google y los correos responden.')
}

/** The secrets go with the same upload, in a file that only this user reads and that goes at once. */
async function upload(
  config: string,
  values: Record<string, string>,
  env: Record<string, string>,
): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'alendly-'))
  const file = join(folder, 'secrets.json')
  try {
    writeFileSync(file, JSON.stringify(values), { mode: 0o600 })
    const child = wrangler(['deploy', '--config', config, '--secrets-file', file], {
      ...env,
      WRANGLER_LOG: 'warn',
    })
    const code = await new Promise((exit, fail) => child.once('exit', exit).once('error', fail))
    if (code !== 0) {
      throw new CommandError('Cloudflare no recibió la agenda: la razón está aquí arriba.')
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

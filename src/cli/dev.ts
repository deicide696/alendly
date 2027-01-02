import { once } from 'node:events'
import { loadConfig } from '../config/load.ts'
import { prepareDatabase, startPostgres } from '../dev/postgres.ts'
import { serveFakeServices } from '../dev/server.ts'
import { CommandError, say } from './console.ts'
import { WORKSPACE, wrangler, writeWorkerConfig } from './wrangler.ts'

const PORT = 8787
const FAKE_PORT = 8788

/**
 * An agenda whole on this computer, without an account anywhere: the page and the panel on 8787, a
 * fake Google and mailbox on 8788, and a Postgres of its own. `fresh` starts from an empty database.
 * Whatever ends it, nothing of it stays running.
 */
export async function dev(path: string, fresh: boolean): Promise<void> {
  const { config } = loadConfig(path)
  const { host } = config.initial
  const opener = { name: host.name, email: host.googleAccounts?.[0] ?? host.email }
  const services = await serveFakeServices(FAKE_PORT, opener).catch(() => {
    throw new CommandError(
      `El puerto ${FAKE_PORT} está ocupado. ¿Quedó abierta otra agenda en este computador?`,
    )
  })
  try {
    const postgres = await startPostgres(`${WORKSPACE}/${fresh ? 'fresh' : 'postgres'}`, !fresh)
    try {
      await serveAgenda(config.slug, await prepareDatabase(postgres, 'alendly', path, Date.now()))
    } finally {
      // A database that already fell on its own never says that it stopped.
      setTimeout(() => process.exit(1), 5_000).unref()
      await postgres.stop()
    }
  } finally {
    services.close()
    services.closeAllConnections()
  }

  async function serveAgenda(slug: string, database: string): Promise<void> {
    const vars = {
      ENVIRONMENT: 'development',
      DEFAULT_PROJECT: slug,
      DEV_SERVICES_ORIGIN: `http://localhost:${FAKE_PORT}`,
      PUBLIC_ORIGIN: `http://localhost:${PORT}`,
      // It protects nothing: this database only holds what you type while trying Alendly.
      ALENDLY_SECRET: 'solo para probar en este computador, nunca publicado',
      GOOGLE_CLIENT_ID: 'fake',
      GOOGLE_CLIENT_SECRET: 'fake',
      RESEND_API_KEY: 'fake',
    }
    const worker = wrangler(
      [
        'dev',
        ...['--config', writeWorkerConfig(), '--port', String(PORT), '--log-level', 'warn'],
        '--show-interactive-dev-session=false',
        ...Object.entries(vars).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
      ],
      // Where it finds the database behind the HYPERDRIVE binding.
      { CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: database },
    )
    const gone = once(worker, 'exit')
    let stopping = false
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.on(signal, () => {
        stopping = true
        worker.kill('SIGTERM')
      })
    }
    // The cron of Cloudflare does not run on its own here.
    const cron = setInterval(() => {
      fetch(`http://localhost:${PORT}/cdn-cgi/local/scheduled`).catch(() => undefined)
    }, 60_000)

    say(`
Página de reserva   http://localhost:${PORT}
Panel               http://localhost:${PORT}/panel   (entra con Google como ${opener.name})
Correos de prueba   http://localhost:${FAKE_PORT}
`)
    await gone
    clearInterval(cron)
    if (!stopping) throw new CommandError('La agenda se cerró sola: la razón está aquí arriba.')
  }
}

import { once } from 'node:events'
import { loadConfig } from '../config/load.ts'
import { prepareDatabase, startPostgres } from '../dev/postgres.ts'
import { serveFakeServices } from '../dev/server.ts'
import { say } from './console.ts'
import { WORKSPACE, wrangler, writeWorkerConfig } from './wrangler.ts'

const PORT = 8787
const FAKE_PORT = 8788

/**
 * An agenda whole on this computer, without an account anywhere: the page and the panel on 8787, a
 * fake Google and mailbox on 8788, and a Postgres of its own. `fresh` starts from an empty database.
 */
export async function dev(path: string, fresh: boolean): Promise<void> {
  const { config } = loadConfig(path)
  const postgres = await startPostgres(`${WORKSPACE}/${fresh ? 'fresh' : 'postgres'}`, !fresh)
  const database = await prepareDatabase(postgres, 'alendly', path, Date.now())
  const { server } = serveFakeServices(FAKE_PORT)
  const vars = {
    ENVIRONMENT: 'development',
    DEFAULT_PROJECT: config.slug,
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
  const stop = () => worker.kill('SIGTERM')
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  // The cron of Cloudflare does not run on its own here.
  const cron = setInterval(() => {
    fetch(`http://localhost:${PORT}/cdn-cgi/local/scheduled`).catch(() => undefined)
  }, 60_000)

  say(`
Página de reserva   http://localhost:${PORT}
Panel               http://localhost:${PORT}/panel   (entra con la cuenta que abre el panel en ${path})
Correos de prueba   http://localhost:${FAKE_PORT}
`)
  await gone
  clearInterval(cron)
  server.close()
  // A database that already fell on its own never says that it stopped.
  setTimeout(() => process.exit(1), 5_000).unref()
  await postgres.stop()
}

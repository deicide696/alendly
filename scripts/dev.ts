/**
 * Alendly whole on this computer, without an account anywhere: the page and the panel on 8787, a fake
 * Google and mailbox on 8788, and a Postgres of its own. `--fresh` starts from an empty database.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { loadConfig } from '../src/config/load.ts'
import { prepareDatabase, startPostgres } from '../src/dev/postgres.ts'
import { serveFakeServices } from '../src/dev/server.ts'

const PORT = 8787
const FAKE_PORT = 8788
const config =
  process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? 'config/ejemplo/alendly.json'
const fresh = process.argv.includes('--fresh')

process.env.WRANGLER_HIDE_BANNER = 'true'
process.env.WRANGLER_SEND_METRICS = 'false'

// Without npx in between, stopping this script stops them too.
const bin = (name: string) => `node_modules/.bin/${name}`
const built = spawnSync(bin('vite'), ['build', '--logLevel', 'warn'], { stdio: 'inherit' })
if (built.status !== 0) process.exit(1)

const postgres = await startPostgres(fresh ? '.dev/fresh' : '.dev/postgres', !fresh)
// Where `wrangler dev` finds the database behind the HYPERDRIVE binding.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = await prepareDatabase(
  postgres,
  'alendly',
  config,
  Date.now(),
)

const { server } = serveFakeServices(FAKE_PORT)
const vars = {
  ENVIRONMENT: 'development',
  DEFAULT_PROJECT: loadConfig(config).config.slug,
  DEV_SERVICES_ORIGIN: `http://localhost:${FAKE_PORT}`,
  PUBLIC_ORIGIN: `http://localhost:${PORT}`,
  // It protects nothing: this database only holds what you type while trying Alendly.
  ALENDLY_SECRET: Buffer.from('solo para desarrollo en local 32').toString('base64'),
  GOOGLE_CLIENT_ID: 'fake',
  GOOGLE_CLIENT_SECRET: 'fake',
  RESEND_API_KEY: 'fake',
}
const children: ChildProcess[] = [
  spawn(bin('vite'), ['build', '--watch', '--logLevel', 'warn'], { stdio: 'inherit' }),
  spawn(
    bin('wrangler'),
    [
      'dev',
      ...['--port', String(PORT), '--log-level', 'warn'],
      '--show-interactive-dev-session=false',
      ...Object.entries(vars).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
    ],
    { stdio: 'inherit' },
  ),
]

// The cron of Cloudflare does not run on its own here.
const cron = setInterval(() => {
  fetch(`http://localhost:${PORT}/cdn-cgi/local/scheduled`).catch(() => undefined)
}, 60_000)

console.log(`
Página de reserva   http://localhost:${PORT}
Panel               http://localhost:${PORT}/panel   (entra con el correo de initial.host.email)
Correos de prueba   http://localhost:${FAKE_PORT}
`)

let stopping = false
const stop = async () => {
  if (stopping) return
  stopping = true
  clearInterval(cron)
  server.close()
  // A database that already fell on its own never says that it stopped.
  setTimeout(() => process.exit(1), 5_000).unref()
  await Promise.all(
    children.map((child) => {
      const gone = new Promise((done) => child.once('exit', done))
      return child.exitCode === null && child.kill('SIGTERM') ? gone : undefined
    }),
  )
  await postgres.stop()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const child of children) child.on('exit', stop)

/**
 * Alendly whole on this computer, without an account anywhere: the page and the panel on 8787, and
 * a fake Google and mailbox on 8788. `--fresh` starts from an empty database.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { rmSync } from 'node:fs'
import { loadConfig } from '../src/config/load.ts'
import { serveFakeServices } from '../src/dev/server.ts'

const PORT = 8787
const FAKE_PORT = 8788
const config =
  process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? 'config/ejemplo/alendly.json'
const fresh = process.argv.includes('--fresh')
const state = fresh ? '.wrangler/fresh' : '.wrangler/state'

process.env.WRANGLER_HIDE_BANNER = 'true'
process.env.WRANGLER_SEND_METRICS = 'false'

// Without npx in between, stopping this script stops them too.
const bin = (name: string) => `node_modules/.bin/${name}`
const run = (command: string, args: string[]) => {
  const { status } = spawnSync(command, args, { stdio: ['ignore', 'ignore', 'inherit'] })
  if (status !== 0) process.exit(status ?? 1)
}
if (fresh) rmSync(state, { recursive: true, force: true })
run(bin('vite'), ['build', '--logLevel', 'warn'])
run(bin('wrangler'), ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state])
run(process.execPath, ['scripts/apply-config.ts', config, '--local', '--persist-to', state])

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
      ...['--port', String(PORT), '--persist-to', state, '--log-level', 'warn'],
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
const stop = () => {
  if (stopping) return
  stopping = true
  clearInterval(cron)
  server.close()
  for (const child of children) child.kill('SIGTERM')
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const child of children) child.on('exit', stop)

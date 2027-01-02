/**
 * Installs the package in a project of its own and uses it as anybody would: the example on this
 * computer, and then publishing it, over a Cloudflare, a Google and a Resend that are not the real
 * ones. Run `pnpm build` before.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn, type SpawnOptions } from 'node:child_process'
import { once } from 'node:events'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPostgres } from '../src/dev/postgres.ts'
import { connect } from '../src/worker/db/client.ts'
import { FakeCloudflare } from '../tests/fake-cloudflare.ts'

const project = mkdtempSync(join(tmpdir(), 'alendly-prueba-'))
// Run as root, the local Postgres is of another user, who has to be able to come in.
chmodSync(project, 0o755)
const agenda = join(project, 'agenda')
const closing: (() => unknown)[] = [() => rmSync(project, { recursive: true, force: true })]

const step = (text: string) => console.log(`\n── ${text}`)
const sh = (command: string, args: string[], cwd = agenda) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })

/** Runs a command of Alendly and returns what it said, all of it. */
async function alendly(args: string[], env: Record<string, string> = {}) {
  const options: SpawnOptions = { cwd: agenda, env: { ...process.env, ...env } }
  const child = spawn('npx', ['alendly', ...args], options)
  let said = ''
  for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (text) => (said += text))
  const [code] = (await once(child, 'close')) as [number | null]
  return { code, said }
}

try {
  step('Instalarlo en un proyecto nuevo')
  const [packed] = JSON.parse(
    sh('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', project], '.'),
  ) as [{ filename: string }]
  mkdirSync(agenda)
  sh('git', ['init', '--quiet'], project)
  sh('npm', ['init', '-y'])
  sh('npm', ['install', '--no-audit', '--no-fund', join(project, packed.filename)])

  step('init, check y secret')
  assert.equal((await alendly(['init'])).code, 0)
  const workflow = readFileSync(join(project, '.github/workflows/agenda.yml'), 'utf8')
  assert.match(workflow, /paths: \['agenda\/\*\*'\]/)
  assert.match(workflow, /working-directory: agenda\n/)
  assert.doesNotMatch(workflow, /CARPETA/)
  assert.ok(existsSync(join(agenda, '.gitignore')))
  // With an agenda of their own, the logo of the example is of no use.
  const logo = join(agenda, 'logo.svg')
  const example = readFileSync(logo)
  rmSync(logo)
  assert.match((await alendly(['init'])).said, /alendly\.json ya estaba/)
  assert.ok(!existsSync(logo))
  writeFileSync(logo, example)
  const secret = (await alendly(['secret'])).said.trim()
  assert.match(secret, /^[\w-]{43}$/)
  const where = {
    worker: 'agenda-prueba',
    address: 'agenda.example.com',
    googleClientId: '1-prueba.apps.googleusercontent.com',
  }
  writeFileSync(join(agenda, 'deploy.json'), JSON.stringify(where))
  assert.match((await alendly(['check'])).said, /agenda «ejemplo».*\n.*agenda\.example\.com/)

  step('dev: la página, las horas y los archivos')
  await tryDev()

  step('deploy: la primera vez, otra vez y con otra llave')
  await tryDeploy(secret)
  console.log('\n✓ El paquete se instala, se prueba y se publica.')
} finally {
  for (const close of closing.reverse()) await close()
}

async function tryDev(): Promise<void> {
  const file = join(agenda, 'alendly.json')
  const config = readFileSync(file, 'utf8')
  writeFileSync(file, config.replace('profesional@example.com', 'otra-persona@example.net'))
  const child = spawn(process.execPath, ['node_modules/alendly/dist/cli/index.js', 'dev'], {
    cwd: agenda,
    stdio: 'inherit',
  })
  const gone = once(child, 'exit')
  const page = await open('http://localhost:8787/')
  assert.match(page, /"slug":"ejemplo"/)
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(page)![1]
  const asset = await fetch(`http://localhost:8787${script}`)
  assert.match(asset.headers.get('cache-control')!, /immutable/)
  const inbox = await fetch('http://localhost:8788/')
  assert.match(await inbox.text(), /Correos de prueba/)
  // Whoever opens the panel has an account in the fake Google, and a wrong call takes nothing down.
  assert.equal((await fetch('http://localhost:8788/google/auth')).status, 400)
  const query = new URLSearchParams({ scope: 'openid', state: 'x', redirect_uri: 'http://x.test' })
  const accounts = await fetch(`http://localhost:8788/google/auth?${query}`)
  assert.match(await accounts.text(), /otra-persona@example\.net/)

  child.kill('SIGTERM')
  await gone
  for (const port of [8787, 8788]) await assert.rejects(fetch(`http://localhost:${port}/`))
  writeFileSync(file, config)
}

async function open(url: string): Promise<string> {
  for (let tries = 0; tries < 60; tries++) {
    const response = await fetch(url).catch(() => null)
    if (response?.ok) return response.text()
    await new Promise((later) => setTimeout(later, 1_000))
  }
  throw new Error(`${url} no respondió`)
}

async function tryDeploy(secret: string): Promise<void> {
  const postgres = await startPostgres(join(project, 'postgres'), false)
  closing.push(() => postgres.stop())
  const owner = connect(postgres.url('postgres'))
  await owner`CREATE DATABASE agenda`
  await owner.end()

  const cloudflare = new FakeCloudflare()
  const api = cloudflare.listen(8790)
  closing.push(() => api.close())
  // The published page, Google and Resend, as they answer when everything is in order.
  const outside = createServer((request, response) => {
    if (request.url!.startsWith('/agenda.example.com')) {
      const isThere = cloudflare.uploads.length > 0
      return response.writeHead(isThere ? 200 : 522).end('{"slug":"ejemplo"}')
    }
    if (request.url!.includes('/token')) {
      return response.writeHead(400).end('{"error":"invalid_grant"}')
    }
    response.writeHead(200).end('{"id":"1"}')
  }).listen(8791, '127.0.0.1')
  closing.push(() => outside.close())
  const redirect = `const real = fetch; globalThis.fetch = (url, init) => {
    const to = new URL(url)
    return real(to.hostname === '127.0.0.1' ? to : 'http://127.0.0.1:8791/' + to.host + to.pathname, init)
  }`

  const keys = {
    DATABASE_URL: postgres.url('agenda'),
    ALENDLY_SECRET: secret,
    CLOUDFLARE_API_TOKEN: 'llave-de-cloudflare',
    GOOGLE_CLIENT_SECRET: 'secreto-de-google',
    RESEND_API_KEY: 'llave-de-resend',
  }
  const env = {
    ...keys,
    CLOUDFLARE_API_BASE_URL: 'http://127.0.0.1:8790/client/v4',
    NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(redirect)}`,
  }

  const missing = await alendly(['deploy'], { ...env, RESEND_API_KEY: '', ALENDLY_SECRET: '' })
  assert.equal(missing.code, 1)
  assert.match(missing.said, /ALENDLY_SECRET: [^]*RESEND_API_KEY: /)

  const first = await alendly(['deploy'], env)
  console.log(first.said)
  assert.equal(first.code, 0)
  assert.match(first.said, /conecta el calendario/)
  for (const value of Object.values(keys))
    assert.ok(!first.said.includes(value), 'mostró una llave')

  const again = await alendly(['deploy'], env)
  assert.equal(again.code, 0, again.said)
  assert.deepEqual(cloudflare.unknown, [])
  const [upload, same] = cloudflare.uploads
  assert.deepEqual(upload, same)
  const bindings = Object.fromEntries(
    upload!.bindings.map(({ name, text, id }) => [name, text ?? id ?? '']),
  )
  assert.partialDeepStrictEqual(bindings, {
    ENVIRONMENT: 'production',
    DEFAULT_PROJECT: 'ejemplo',
    PUBLIC_ORIGIN: 'https://agenda.example.com',
    ALENDLY_SECRET: secret,
    HYPERDRIVE: cloudflare.hyperdrives[0]!.id,
  })
  assert.equal(upload!.observability.logs.invocation_logs, false)
  assert.deepEqual(cloudflare.domains[0], {
    hostname: 'agenda.example.com',
    service: 'agenda-prueba',
  })
  assert.deepEqual(cloudflare.crons, ['* * * * *'])

  // What Hyperdrive was given opens the database, and only to read and write rows.
  assert.equal(cloudflare.hyperdrives.length, 1)
  const { origin, caching } = cloudflare.hyperdrives[0]!
  assert.deepEqual(caching, { disabled: true })
  const { host, port, database, user, password } = origin
  const worker = connect(`postgres://${user}:${password}@${host}:${port}/${database}`)
  assert.equal((await worker`SELECT slug FROM alendly.projects`)[0]!.slug, 'ejemplo')
  await assert.rejects(worker`DROP TABLE alendly.jobs`)
  await worker.end()

  const other = await alendly(['deploy'], { ...env, ALENDLY_SECRET: 'x'.repeat(40) })
  assert.equal(other.code, 1)
  assert.match(other.said, /no es el de esta base de datos/)
  assert.equal(cloudflare.uploads.length, 2)

  const status = await alendly(['status'], env)
  assert.equal(status.code, 0, status.said)
  assert.match((await alendly(['backup', 'copia.json.gz'], env)).said, /copia\.json\.gz: \d+ filas/)
  assert.match((await alendly(['restore', 'copia.json.gz'], env)).said, /ya tiene datos/)
}

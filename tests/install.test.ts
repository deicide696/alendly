import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Cloudflare } from '../src/cli/cloudflare.ts'
import { secrets } from '../src/cli/console.ts'
import { checkAddress } from '../src/cli/deploy.ts'
import { review, type Subject } from '../src/cli/status.ts'
import { claimDatabase, scramVerifier } from '../src/config/access.ts'
import { restoreBackup, takeBackup } from '../src/config/backup.ts'
import { loadDeploy, originOf, regionOf } from '../src/config/deploy.ts'
import { loadConfig } from '../src/config/load.ts'
import { Vault } from '../src/worker/crypto.ts'
import { connect } from '../src/worker/db/client.ts'
import { openDatabase } from './database.ts'
import { FakeCloudflare } from './fake-cloudflare.ts'
import { createWorld } from './harness.ts'

const DEPLOY = {
  worker: 'agenda-prueba',
  address: 'agenda.example.com',
  googleClientId: '1-prueba.apps.googleusercontent.com',
}
/** As Supabase writes the one of Session pooler. */
const pooler = (password: string, port = 5432) =>
  `postgresql://postgres.abcdefghijklmnopqrst:${password}@aws-1-us-east-2.pooler.supabase.com:${port}/postgres`
const POOLER = pooler(encodeURIComponent(`@${randomUUID()}`))

test.each(['README.md', 'docs/instalacion.md'])('%s installs this version', (path) => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
  const named = readFileSync(path, 'utf8').match(/releases\/download\/\S+/g)
  expect(new Set(named)).toEqual(new Set([`releases/download/v${version}/alendly-${version}.tgz`]))
})

describe('deploy.json', () => {
  const load = (content: object) => {
    const path = join(mkdtempSync(join(tmpdir(), 'alendly-')), 'deploy.json')
    writeFileSync(path, JSON.stringify(content))
    return loadDeploy(path)
  }

  test('says where the agenda goes', () => {
    expect(load(DEPLOY)).toEqual(DEPLOY)
  })

  test.each([
    [{ address: 'https://agenda.example.com' }, 'sin https://'],
    [{ worker: 'Mi Agenda' }, 'solo minúsculas'],
    [{ googleClientId: 'GOCSPX-otra-cosa' }, 'ID de cliente'],
    [{ ALENDLY_SECRET: 'x' }, 'ALENDLY_SECRET'],
  ])('refuses %o', (change, reason) => {
    expect(() => load({ ...DEPLOY, ...change })).toThrow(reason)
  })
})

describe('the database of Supabase', () => {
  test('Hyperdrive goes to the database and not to the pooler', () => {
    expect(originOf(POOLER)).toEqual({
      host: 'db.abcdefghijklmnopqrst.supabase.co',
      port: 5432,
      database: 'postgres',
    })
    expect(originOf('postgres://yo:x@db.example.com/agenda')).toEqual({
      host: 'db.example.com',
      port: 5432,
      database: 'agenda',
    })
  })

  test('the Worker runs next to it', () => {
    expect(regionOf(POOLER)).toBe('aws:us-east-2')
    expect(regionOf('postgres://yo:x@db.example.com/agenda')).toBeUndefined()
  })
})

describe('the keys', () => {
  beforeEach(() => {
    vi.stubEnv('DATABASE_URL', POOLER)
    vi.stubEnv('ALENDLY_SECRET', ` ${'x'.repeat(40)}\n`)
    vi.stubEnv('RESEND_API_KEY', '')
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
  })
  afterEach(() => void vi.unstubAllEnvs())

  test('a space around one of them is not part of it', () => {
    expect(secrets('ALENDLY_SECRET').ALENDLY_SECRET).toBe('x'.repeat(40))
  })

  test('says at once all that is missing', () => {
    expect(() => secrets('DATABASE_URL', 'RESEND_API_KEY', 'GOOGLE_CLIENT_SECRET')).toThrow(
      /RESEND_API_KEY: .*\n.*GOOGLE_CLIENT_SECRET: /,
    )
  })

  test.each([
    ['DATABASE_URL', pooler('[YOUR-PASSWORD]'), 'cambia [YOUR-PASSWORD]'],
    ['DATABASE_URL', 'https://abcdefghijklmnopqrst.supabase.co', 'no es una cadena de conexión'],
    ['DATABASE_URL', pooler(randomUUID(), 6543), 'Session pooler'],
    ['ALENDLY_SECRET', 'corta', '40 caracteres'],
  ] as const)('explains a wrong %s', (name, value, reason) => {
    vi.stubEnv(name, value)
    expect(() => secrets(name)).toThrow(reason)
  })
})

describe('the address', () => {
  const at = async (domains: FakeCloudflare['domains'], names: RegExp) => {
    const fake = new FakeCloudflare()
    fake.domains.push(...domains)
    const cloudflare = new Cloudflare('llave', {
      fetch: async (input, init) => {
        const { result } = fake.answer(init!.method!, new URL(input).pathname, Buffer.from(''))
        return Response.json({ success: true, result })
      },
    })
    await checkAddress(cloudflare, 'cuenta', DEPLOY, async (name) => names.test(name))
  }

  test('a free one, or its own, goes ahead', async () => {
    await at([], /^nada$/)
    await at([{ hostname: DEPLOY.address, service: DEPLOY.worker }], /^agenda\./)
  })

  test('never takes it from another site', async () => {
    await expect(at([{ hostname: DEPLOY.address, service: 'mi-sitio' }], /^nada$/)).rejects.toThrow(
      'el Worker «mi-sitio»',
    )
    await expect(at([], /^agenda\./)).rejects.toThrow('ya hay otra cosa')
  })

  test('where every name answers, this one is free too', async () => {
    await at([], /\.example\.com$/)
  })
})

describe('the secret and the database', () => {
  const mine = new Vault('a'.repeat(40))

  test('go together from the first time', async () => {
    const { db } = await openDatabase()
    expect(await claimDatabase(db, mine)).toBe(true)
    expect(await claimDatabase(db, mine)).toBe(true)
    expect(await claimDatabase(db, new Vault('b'.repeat(40)))).toBe(false)
    expect(await claimDatabase(db, mine)).toBe(true)
  })

  test('a copy brings the secret it goes with', async () => {
    const from = await openDatabase()
    await claimDatabase(from.db, mine)
    const copy = await takeBackup(from.db)
    const to = await openDatabase()
    await to.db`TRUNCATE alendly.projects CASCADE`
    await claimDatabase(to.db, new Vault('b'.repeat(40)))
    await restoreBackup(to.db, JSON.parse(JSON.stringify(copy)))
    expect(await claimDatabase(to.db, mine)).toBe(true)
  })

  test('Postgres takes the password without having seen it', async () => {
    const { db, workerUrl } = await openDatabase()
    await db.unsafe(`DROP ROLE IF EXISTS alendly_prueba`)
    const password = randomUUID()
    await db.unsafe(`CREATE ROLE alendly_prueba LOGIN PASSWORD '${scramVerifier(password)}'`)
    const url = new URL(workerUrl)
    url.username = 'alendly_prueba'
    url.password = password
    const right = connect(url.href)
    expect(await right`SELECT current_user AS who`).toEqual([{ who: 'alendly_prueba' }])
    await right.end()
    url.password = randomUUID()
    const wrong = connect(url.href)
    await expect(wrong`SELECT 1`).rejects.toThrow('password authentication failed')
    await wrong.end()
    await db.unsafe(`DROP ROLE alendly_prueba`)
  })
})

describe('the review of what is published', () => {
  const good = (input: string): Response => {
    const { hostname, pathname } = new URL(input)
    if (hostname === DEPLOY.address) return new Response('{"slug":"ejemplo"}')
    if (pathname === '/token') return Response.json({ error: 'invalid_grant' }, { status: 400 })
    if (hostname === 'accounts.google.com') return Response.redirect('https://a.example/v3/signin')
    return Response.json({ id: '1' })
  }
  const look = (db: Subject['db'], answer = good) =>
    review({
      deploy: DEPLOY,
      config: loadConfig('config/ejemplo/alendly.json').config,
      db,
      googleSecret: 'secreto',
      resendKey: 'llave',
      patience: 0,
      fetch: async (input) => answer(input),
    })

  test('says nothing when all is well', async () => {
    const { db } = await createWorld()
    expect(await look(db)).toEqual({ wrong: [], left: [] })
  })

  test('connecting the calendar is left for the professional', async () => {
    const { db } = await createWorld({ connected: false })
    const { wrong, left } = await look(db)
    expect(wrong).toEqual([])
    expect(left).toEqual([expect.stringContaining('conecta el calendario')])
  })

  test('names each thing that is wrong', async () => {
    const { db } = await createWorld()
    const { wrong } = await look(db, (input) => {
      const { hostname, pathname, searchParams } = new URL(input)
      if (hostname === DEPLOY.address) return new Response('otro sitio')
      if (hostname === 'api.resend.com') {
        return Response.json(
          { message: 'The example.com domain is not verified.' },
          { status: 403 },
        )
      }
      if (pathname !== '/o/oauth2/v2/auth') return good(input)
      return searchParams.get('redirect_uri')!.endsWith('/entrar')
        ? good(input)
        : Response.redirect('https://accounts.google.com/signin/oauth/error?x=1')
    })
    expect(wrong).toHaveLength(3)
    expect(wrong.join()).toContain('https://agenda.example.com no responde')
    expect(wrong.join()).toContain('retorno: https://agenda.example.com/api/google/callback')
    expect(wrong.join()).toContain('The example.com domain is not verified.')
  })

  test('a wrong client of Google is said once', async () => {
    const { db } = await createWorld()
    const { wrong } = await look(db, (input) =>
      input.endsWith('/token')
        ? Response.json({ error: 'invalid_client' }, { status: 401 })
        : good(input),
    )
    expect(wrong).toEqual([expect.stringContaining('GOOGLE_CLIENT_SECRET')])
  })
})

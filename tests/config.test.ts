import { randomBytes } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { applyConfig } from '../src/config/apply.ts'
import { ConfigError, loadConfig } from '../src/config/load.ts'
import type { Database } from '../src/worker/db/client.ts'
import { openDatabase, START } from './database.ts'

/** The example, with something changed. */
function changed(change: (config: any) => void): string {
  const directory = mkdtempSync(join(tmpdir(), 'alendly-'))
  cpSync('config/ejemplo', directory, { recursive: true })
  const path = join(directory, 'alendly.json')
  const config = JSON.parse(readFileSync(path, 'utf8'))
  change(config)
  writeFileSync(path, JSON.stringify(config))
  return path
}

const apply = async (db: Database, path: string, resetRules = false) => {
  const { config, files } = loadConfig(path)
  await applyConfig(db, config, files, { now: START, resetRules })
}

test('says what to correct and where', () => {
  const wrong = (change: (config: any) => void) => {
    try {
      loadConfig(changed(change))
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError)
      return (error as Error).message
    }
    throw new Error('the configuration was accepted')
  }
  expect(wrong((c) => (c.settings.brand.colors.primary = 'verde'))).toContain(
    'settings.brand.colors.primary',
  )
  expect(wrong((c) => (c.settings.brand.discreetName = 'Asesoría Laura'))).toContain(
    'forbiddenWords',
  )
  expect(
    wrong((c) => (c.settings.mail.texts = { booked: { title: 'Tu cita de asesoría' } })),
  ).toContain('settings.mail.texts.booked')
  expect(wrong((c) => (c.settings.mail.texts = { booked: { title: 'Hola, {name}' } }))).toContain(
    '{nombre}',
  )
  expect(
    wrong((c) => (c.settings.mail.texts = { booked: { title: 'Ya tienes tu primera cita' } })),
  ).toContain('que es un tipo de cita')
  expect(
    wrong((c) => (c.settings.whatNext = { otra: { title: 'Lo que sigue', steps: ['Uno'] } })),
  ).toContain('no hay un tipo de cita')
  expect(wrong((c) => (c.initial.eventTypes[1].page = 'citas'))).toContain('ya la usa la agenda')
  expect(wrong((c) => (c.settings.brand.logo = 'otro.svg'))).toContain('otro.svg')
  expect(wrong((c) => (c.settings.brand.logo = 'logo.exe'))).toContain('solo se admiten')
  expect(wrong((c) => (c.initial.host.timeZone = 'Bogota'))).toContain('zona horaria')
  expect(wrong((c) => (c.settings.privacidad = {}))).toContain('privacidad')
})

test('applied again, it brings brand and texts up to date and respects the panel', async () => {
  const { db } = await openDatabase()
  await db`UPDATE alendly.event_types SET duration_min = 45 WHERE slug = 'primera-cita'`
  await db`DELETE FROM alendly.schedule_rules WHERE weekday = 5`

  const path = changed((c) => {
    c.settings.texts.welcome = "Texto nuevo con 'comillas'"
    c.initial.eventTypes[0].name = 'Primera conversación'
    c.initial.eventTypes[0].durationMin = 60
  })
  const read = async () => {
    const [row] = await db`
      SELECT name, duration_min,
             (SELECT count(*) FROM alendly.schedule_rules WHERE weekday = 5) AS fridays,
             (SELECT settings #>> '{texts,welcome}' FROM alendly.projects) AS welcome,
             (SELECT count(*) FROM alendly.projects) AS projects,
             (SELECT count(*) FROM alendly.hosts) AS hosts
        FROM alendly.event_types WHERE slug = 'primera-cita'`
    return row
  }
  await apply(db, path)
  expect(await read()).toEqual({
    name: 'Primera conversación',
    duration_min: 45,
    fridays: 0,
    welcome: "Texto nuevo con 'comillas'",
    projects: 1,
    hosts: 1,
  })
  await apply(db, path, true)
  expect(await read()).toMatchObject({ duration_min: 60, fridays: 1 })
})

test('a large logo arrives whole', async () => {
  const { db } = await openDatabase()
  const path = changed((c) => (c.settings.brand.logo = 'grande.png'))
  const image = randomBytes(300_000)
  writeFileSync(join(dirname(path), 'grande.png'), image)
  await apply(db, path)
  const [file] = await db<{ body_base64: string }[]>`SELECT body_base64 FROM alendly.project_files`
  expect(Buffer.from(file!.body_base64, 'base64').equals(image)).toBe(true)
})

test('an authorization text already used needs a new version to change', async () => {
  const { db } = await openDatabase()
  const text = 'Otro texto de autorización, con las mismas veinte letras.'
  await expect(
    apply(
      db,
      changed((c) => (c.settings.privacy.consentText = text)),
    ),
  ).rejects.toThrow()
  await apply(
    db,
    changed((c) => {
      c.settings.privacy.consentText = text
      c.settings.privacy.consentVersion = '2027-01'
    }),
  )
  expect(await db`SELECT version FROM alendly.consent_texts`).toHaveLength(2)
})

test('the file says who enters the panel, and nobody reads it in the page', async () => {
  const { db } = await openDatabase()
  const accounts = async () => {
    const [row] = await db`
      SELECT google_accounts AS accounts,
             (SELECT settings::text FROM alendly.projects) LIKE '%panel@%' AS shown
        FROM alendly.hosts`
    return row
  }
  // Without a list, the mailbox that gets the notices.
  expect(await accounts()).toEqual({ accounts: ['profesional@example.com'], shown: false })
  const named = ['Panel@Example.com', 'laura.panel@gmail.com']
  await apply(
    db,
    changed((c) => (c.initial.host.googleAccounts = named)),
  )
  expect(await accounts()).toEqual({
    accounts: ['panel@example.com', 'laurapanel@gmail.com'],
    shown: false,
  })
})

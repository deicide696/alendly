import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { clean } from '../src/worker/jobs.ts'
import { createServices } from '../src/worker/services.ts'
import { friday, MIN } from './database.ts'
import { bookAsNew, bookingBody, createWorld, signInHost, type World } from './harness.ts'

let w: World
beforeEach(async () => {
  w = await createWorld()
})
afterEach(() => vi.restoreAllMocks())

const person = { name: 'Marta Prueba', email: 'marta@example.com', phone: '+57 300 000 0001' }
const everything = async () => {
  const { results } = await w.db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'",
    )
    .all<{ name: string }>()
  const tables = await Promise.all(
    results.map(({ name }) => w.db.prepare(`SELECT * FROM "${name}"`).all()),
  )
  return JSON.stringify(tables.map((t) => t.results))
}

test('nothing in the database tells who came', async () => {
  const token = await bookAsNew(w, { minorName: 'Niña Prueba', guardian: true })
  const dump = await everything()
  expect(dump).toContain('primera-cita')
  for (const secret of [
    'Marta',
    'marta@example.com',
    '300 000',
    'Niña',
    'meet.google',
    'fake-refresh',
    token,
  ]) {
    expect(dump).not.toContain(secret)
  }
})

test('nor do the logs, when everything fails', async () => {
  const lines: unknown[] = []
  for (const way of ['log', 'error', 'warn'] as const) {
    vi.spyOn(console, way).mockImplementation((...args) => void lines.push(...args))
  }
  w.fake.failing = { google: 500, mail: 500 }
  await w.api('/api/bookings', bookingBody())
  w.fake.failing = { mail: 500 }
  await w.api('/api/bookings', bookingBody())
  await w.api('/api/access/code', { email: person.email, purpose: 'client' })
  await w.pass(60 * MIN)
  expect(lines.length).toBeGreaterThan(3)
  expect(lines.join('\n')).not.toMatch(/marta|300 000|meet\.google|@/i)
})

test('what leaves for a mailbox or a calendar never says what the appointment is about', async () => {
  const token = await bookAsNew(w)
  await w.api('/api/manage/move', { token, startsAt: friday('08:00') })
  await w.pass(friday('08:00') - 1440 * MIN - w.clock.now)
  await w.api('/api/bookings', bookingBody({ startsAt: friday('08:00') + 4 * 1440 * MIN }))
  const { body } = await w.api('/api/panel/appointments', undefined, {
    headers: await signInHost(w),
  })
  await w.api(
    `/api/panel/appointments/${body.appointments[0].id}/cancel`,
    {},
    { headers: await signInHost(w) },
  )
  const texts = [
    ...w.fake.mails.map((m) => `${m.subject} ${m.text} ${m.html}`),
    ...[...w.fake.events.values()].map((e) => `${e.summary} ${e.description}`),
  ]
  expect(texts.length).toBeGreaterThan(8)
  for (const text of texts)
    expect(text).not.toMatch(/asesor|primera cita|seguimiento|psic|terapia/i)
  // The host reads the name in the panel, not in the e-mail.
  const toHost = w.fake.mails.filter((m) => m.to === 'profesional@example.com')
  expect(toHost.map((m) => m.text).join()).not.toContain('Marta')
})

test('twelve months after the last appointment, who came is erased', async () => {
  await bookAsNew(w)
  const sweep = async (when: string) => {
    w.clock.now = Date.parse(when)
    await clean(createServices(w.env, w.runtime))
    return w.db
      .prepare(
        `SELECT (SELECT count(*) FROM contacts) AS contacts,
                (SELECT count(*) FROM bookings WHERE details_enc IS NOT NULL) AS details,
                (SELECT count(*) FROM bookings) AS bookings,
                (SELECT count(*) FROM consents WHERE contact_id IS NULL) AS anonymous`,
      )
      .first()
  }
  expect(await sweep('2028-01-08T12:00:00Z')).toEqual({
    contacts: 1,
    details: 1,
    bookings: 1,
    anonymous: 0,
  })
  expect(await sweep('2028-01-08T18:00:00Z')).toEqual({
    contacts: 0,
    details: 0,
    bookings: 1,
    anonymous: 1,
  })
})

test('the hourly cleaning takes away codes, counters and old jobs', async () => {
  await w.api('/api/access/code', { email: person.email, purpose: 'client' })
  w.clock.now += 8 * 1440 * MIN
  await clean(createServices(w.env, w.runtime))
  for (const table of ['access_codes', 'rate_limits', 'jobs']) {
    expect(await w.db.prepare(`SELECT count(*) AS n FROM ${table}`).first('n')).toBe(0)
  }
})

import { beforeEach, describe, expect, test } from 'vitest'
import { friday, MIN, START } from './database.ts'
import {
  bookAsNew,
  bookingBody,
  createWorld,
  signInClient,
  lastCode,
  signInHost,
  type World,
} from './harness.ts'

let w: World
let headers: Record<string, string>
beforeEach(async () => {
  w = await createWorld()
  headers = await signInHost(w)
})

const get = async (path: string) => (await w.api(`/api/panel${path}`, undefined, { headers })).body
const send = (path: string, body: unknown = {}, method = 'POST') =>
  w.api(`/api/panel${path}`, body, { headers, method })
const appointments = async () => (await get('/appointments')).appointments

test('is closed without the session of a host', async () => {
  expect((await w.api('/api/panel/state')).status).toBe(401)
  const client = await signInClient(w, 'marta@example.com')
  expect((await w.api('/api/panel/state', undefined, { headers: client })).status).toBe(401)
  // The session of a client, put in the cookie of the host, opens nothing either.
  const cookie = `alendly_panel=${client.authorization!.slice(7)}`
  expect((await w.api('/api/panel/state', undefined, { headers: { cookie } })).status).toBe(401)
})

test('signing out closes every open panel', async () => {
  const other = await signInHost(w)
  await send('/logout')
  expect((await w.api('/api/panel/state', undefined, { headers: other })).status).toBe(401)
})

test('the session lasts twelve hours', async () => {
  w.clock.now += 12 * 60 * MIN
  expect((await w.api('/api/panel/state', undefined, { headers })).status).toBe(401)
})

test('shows who comes, and past appointments apart', async () => {
  await bookAsNew(w, { minorName: 'Niña Prueba', guardian: true })
  expect(await appointments()).toEqual([
    expect.objectContaining({
      eventType: 'Primera cita',
      startsAt: friday('10:00'),
      status: 'confirmed',
      person: {
        name: 'Marta Prueba',
        email: 'marta@example.com',
        phone: '+57 300 000 0001',
        minorName: 'Niña Prueba',
        companionEmail: null,
      },
    }),
  ])
  await w.pass(friday('12:00') - START)
  headers = await signInHost(w)
  expect(await appointments()).toEqual([])
  expect((await get('/appointments?view=past')).appointments).toHaveLength(1)
})

test('the host moves and cancels without waiting for the notice, and the client is told', async () => {
  await bookAsNew(w)
  const [{ id }] = await appointments()
  const tomorrow = Date.parse('2027-01-04T19:00:00Z') // today at 14:00, two hours from now
  const { body } = await send(`/appointments/${id}/slots`, {
    month: '2027-01',
    timeZone: 'America/Bogota',
  })
  expect(body.days['2027-01-04']).toContain(tomorrow)
  expect((await send(`/appointments/${id}/move`, { startsAt: tomorrow })).status).toBe(200)
  expect(w.fake.mails.at(-1)!.subject).toMatch(/cambió/)
  expect((await send(`/appointments/${id}/move`, { startsAt: friday('15:00') })).status).toBe(409)
  expect((await send(`/appointments/${id}/cancel`)).status).toBe(200)
  expect(w.fake.mails.at(-1)).toMatchObject({
    to: 'marta@example.com',
    subject: expect.stringMatching(/^Cita cancelada/),
  })
  expect((await appointments())[0]).toMatchObject({ status: 'canceled', canceledBy: 'host' })
})

test('hours and closed days change what the page offers', async () => {
  const schedule = {
    weekly: { 5: [{ start: '16:00', end: '18:00' }] },
    overrides: { '2027-01-15': [], '2027-01-16': [{ start: '09:00', end: '10:00' }] },
  }
  expect((await send('/schedule', schedule, 'PUT')).status).toBe(200)
  const { body } = await w.api('/api/slots', {
    eventType: 'primera-cita',
    month: '2027-01',
    timeZone: 'America/Bogota',
  })
  expect(Object.keys(body.days)).toEqual(['2027-01-08', '2027-01-16', '2027-01-22', '2027-01-29'])
  expect(await get('/state')).toMatchObject(schedule)

  const crossed = {
    weekly: {
      1: [
        { start: '09:00', end: '12:00' },
        { start: '11:00', end: '13:00' },
      ],
    },
    overrides: {},
  }
  expect((await send('/schedule', crossed, 'PUT')).status).toBe(400)
})

test('the rules of a type change what the page offers', async () => {
  const state = await get('/state')
  const type = state.eventTypes.find((t: { slug: string }) => t.slug === 'primera-cita')
  const { id, slug: _, name: __, inPublic: ___, inPrivate: ____, ...rules } = type
  const put = (changes: object) => send(`/event-types/${id}`, { ...rules, ...changes }, 'PUT')
  expect((await put({ maxDaysAhead: 3 })).status).toBe(200)
  const january = { eventType: 'primera-cita', month: '2027-01', timeZone: 'America/Bogota' }
  expect(Object.keys((await w.api('/api/slots', january)).body.days).at(-1)).toBe('2027-01-06')
  expect((await put({ active: false })).status).toBe(200)
  expect((await w.api('/api/slots', january)).status).toBe(404)
  expect((await put({ durationMin: 0 })).status).toBe(400)
  expect((await send('/event-types/otro', { ...rules }, 'PUT')).status).toBe(404)
})

test('the limits of appointments ahead are the host’s to set', async () => {
  expect((await send('/limits', { public: 2, private: 4 }, 'PUT')).status).toBe(200)
  await bookAsNew(w)
  await w.api('/api/bookings', bookingBody({ startsAt: friday('08:00') }))
  expect(await appointments()).toHaveLength(2)
  expect((await send('/limits', { public: 0, private: 4 }, 'PUT')).status).toBe(400)
})

test('the calendar of the appointments always blocks', async () => {
  await send('/calendars', { ids: ['familia@group.calendar.google.com'] }, 'PUT')
  const { calendars } = await get('/calendars')
  expect(calendars.map((c: { blocks: boolean }) => c.blocks)).toEqual([true, true])
  await send('/calendars', { ids: [] }, 'PUT')
  expect((await get('/calendars')).calendars[1].blocks).toBe(false)
})

test('erases a person on request, once they have no appointment ahead', async () => {
  await bookAsNew(w)
  const [{ id, contactId }] = await appointments()
  expect((await send(`/contacts/${contactId}/erase`)).body.error).toBe('has_appointments')
  await send(`/appointments/${id}/cancel`)
  expect((await send(`/contacts/${contactId}/erase`)).status).toBe(200)
  expect((await appointments())[0]).toMatchObject({ id, contactId: null, person: null })
  expect(await w.db.prepare('SELECT count(*) AS n FROM contacts').first('n')).toBe(0)
})

describe('another project', () => {
  test('sees nothing of this one', async () => {
    const token = await bookAsNew(w)
    const [{ id }] = await appointments()
    // The same database, now with a second agenda at another address.
    const settings = await w.db.prepare('SELECT settings FROM projects').first<string>('settings')
    await w.db
      .prepare(
        'INSERT INTO projects (id, slug, hostname, settings, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind('otro', 'otro', 'otra.example.com', settings, START)
      .run()
    await w.db
      .prepare(
        `INSERT INTO hosts (id, project_id, slug, name, email, time_zone, calendar)
         VALUES ('h2', 'otro', 'h2', 'Otro', 'otro@example.com', 'America/Bogota', 'none')`,
      )
      .run()
    w.env.DEFAULT_PROJECT = 'otro'
    expect((await w.api('/api/manage', { token })).status).toBe(404)
    expect((await w.api('/api/panel/state', undefined, { headers })).status).toBe(401)
    const { body } = await w.api('/api/access/code', { email: 'otro@example.com', purpose: 'host' })
    const code = lastCode(w, 'otro@example.com')
    const entered = await w.api('/api/access/verify', { id: body.id, code, purpose: 'host' })
    headers = { cookie: entered.headers.get('set-cookie')!.split(';')[0]! }
    expect(await appointments()).toEqual([])
    expect((await send(`/appointments/${id}/cancel`)).status).toBe(404)
  })
})

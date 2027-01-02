import { beforeEach, describe, expect, test, vi } from 'vitest'
import { hostById } from '../src/worker/db/agenda.ts'
import type { Booking } from '../src/worker/db/bookings.ts'
import { aboutBooking } from '../src/worker/host-notice.ts'
import { openDetails } from '../src/worker/jobs.ts'
import type { About } from '../src/worker/mail/messages.ts'
import { withServices } from '../src/worker/services.ts'
import { friday, MIN } from './database.ts'
import { bookAsNew, createWorld, signInHost, type World } from './harness.ts'

const FAMILY = 'familia@group.calendar.google.com'
const DAY = 1440 * MIN
let w: World

beforeEach(async () => {
  w = await createWorld()
})

/** Books a moment after whatever was booked before. */
const book = (changes?: Record<string, unknown>): Promise<string> => {
  w.clock.now += 1000
  return bookAsNew(w, changes)
}

/** What the e-mail about the last thing that happened would say. */
const about = (): Promise<About> =>
  withServices(w.env, w.runtime, async (s) => {
    const [booking] = await s.db<Booking[]>`
      SELECT * FROM alendly.bookings ORDER BY updated_at DESC LIMIT 1`
    const host = await hostById(s.db, booking!.host_id)
    return aboutBooking(s, booking!, host!, await openDetails(s, booking!))
  })

const other = { name: 'Zoe Prueba', email: 'zoe@example.com', phone: '+57 300 000 0002' }
const at = (start: string, end: string) => ({
  start: { dateTime: `2027-01-08T${start}:00-05:00` },
  end: { dateTime: `2027-01-08T${end}:00-05:00` },
})
const readFamily = () => w.db`
  UPDATE alendly.google_connections SET busy_calendar_ids = ${['primary', FAMILY]}`

describe('who comes', () => {
  test('a new person, with what they wrote', async () => {
    await book({ minorName: 'Niña Prueba', guardian: true, timeZone: 'Europe/Madrid' })
    expect(await about()).toEqual({
      person: {
        name: 'Marta Prueba',
        email: 'marta@example.com',
        phone: '+57 300 000 0001',
        minorName: 'Niña Prueba',
      },
      kind: 'Primera cita',
      clientTimeZone: 'Europe/Madrid',
      history: { past: 0, last: null, before: false },
      day: [],
    })
  })

  test('how many times they came to that page, and when was the last one', async () => {
    await book()
    await w.pass(7 * DAY)
    await book({ startsAt: friday('10:00') + 7 * DAY })
    // The one they just booked has not been yet.
    expect((await about()).history).toEqual({ past: 1, last: friday('10:00'), before: false })
    await w.pass(7 * DAY)
    await book({ eventType: 'primera-de-equipo', startsAt: friday('10:00') + 14 * DAY })
    expect((await about()).history).toEqual({ past: 0, last: null, before: false })
  })

  test('somebody the professional wrote down came before, to that page alone', async () => {
    const people = [{ name: 'Marta', email: 'marta@example.com' }]
    await w.api('/api/panel/clients', { page: '', people }, { headers: await signInHost(w) })
    await book()
    expect((await about()).history).toEqual({ past: 0, last: null, before: true })
    await book({ eventType: 'primera-de-equipo', startsAt: friday('08:00') })
    expect((await about()).history.before).toBe(false)
  })

  test('nobody, once their data was erased', async () => {
    await book()
    await w.db`UPDATE alendly.bookings SET contact_id = NULL, details_enc = NULL`
    expect(await about()).toMatchObject({ person: null, history: { past: 0, last: null } })
  })
})

describe('the rest of the day', () => {
  test('has the other appointments by their kind, never by their name', async () => {
    await book({ person: other, startsAt: friday('08:00') })
    await book({
      person: { ...other, email: 'ana@example.com', phone: '+57 300 000 0003' },
      startsAt: friday('08:00') + 3 * DAY,
    })
    await book()
    const { day } = await about()
    expect(day).toEqual([
      {
        startsAt: friday('08:00'),
        endsAt: friday('08:50'),
        title: 'Primera cita',
        allDay: false,
      },
    ])
  })

  test('has what their calendars have, in order and with its title', async () => {
    await readFamily()
    const shared = { id: 'almuerzo', summary: 'Almuerzo  con\nla familia', ...at('13:00', '14:00') }
    w.fake.listed = {
      primary: [
        { id: 'tarde', summary: 'Odontología', ...at('16:00', '17:00') },
        shared,
        { id: 'secreto', summary: 'Sorpresa', visibility: 'private', ...at('15:00', '15:30') },
        {
          id: 'libre',
          summary: 'Recordatorio',
          transparency: 'transparent',
          ...at('09:00', '09:30'),
        },
        {
          id: 'rechazado',
          summary: 'Reunión',
          attendees: [{ self: true, responseStatus: 'declined' }],
          ...at('11:00', '12:00'),
        },
        {
          id: 'aceptado',
          summary: 'Clase',
          attendees: [{ responseStatus: 'declined' }, { self: true, responseStatus: 'accepted' }],
          ...at('07:00', '07:45'),
        },
      ],
      [FAMILY]: [shared],
    }
    await book()
    const { day } = await about()
    expect(day!.map(({ startsAt, title }) => [startsAt, title])).toEqual([
      [friday('07:00'), 'Clase'],
      [friday('13:00'), 'Almuerzo con la familia'],
      [friday('15:00'), ''],
      [friday('16:00'), 'Odontología'],
    ])
  })

  test('cuts what comes from the day before, and says what takes all of it', async () => {
    w.fake.listed = {
      primary: [
        {
          id: 'festivo',
          summary: 'Viaje',
          start: { date: '2027-01-07' },
          end: { date: '2027-01-10' },
        },
        {
          id: 'noche',
          summary: 'Vuelo',
          start: { dateTime: '2027-01-07T22:00:00-05:00' },
          end: { dateTime: '2027-01-08T06:00:00-05:00' },
        },
        { id: 'ayer', summary: 'Ayer', start: { date: '2027-01-07' }, end: { date: '2027-01-08' } },
      ],
    }
    await book()
    const midnight = friday('00:00')
    expect((await about()).day).toEqual([
      { startsAt: midnight, endsAt: friday('06:00'), title: 'Vuelo', allDay: false },
      { startsAt: midnight, endsAt: midnight + DAY, title: 'Viaje', allDay: true },
    ])
  })

  test('only says the hours of a calendar that is not theirs', async () => {
    await readFamily()
    w.fake.listed = { primary: null }
    w.fake.busy = [{ start: '2027-01-08T19:00:00.000Z', end: '2027-01-08T20:00:00.000Z' }]
    await book({ person: other, startsAt: friday('08:00') })
    await w.db`UPDATE alendly.bookings SET synced_revision = 0`
    w.fake.events.clear()
    await book({ startsAt: friday('10:00') })
    w.fake.events.clear()
    expect((await about()).day!.map(({ startsAt, title }) => [startsAt, title])).toEqual([
      [friday('08:00'), 'Primera cita'],
      [friday('14:00'), ''],
    ])
  })

  test('is unknown when Google does not answer, and the e-mail leaves anyway', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const inner = w.runtime.fetch
    w.runtime.fetch = async (input, init) =>
      input.includes('/events?') && init?.method === 'GET'
        ? new Response('', { status: 503 })
        : inner(input, init)
    await book()
    expect((await about()).day).toBeNull()
    expect(w.fake.mails.filter((m) => m.to === 'profesional@example.com')).toHaveLength(1)
    await w.db`UPDATE alendly.google_connections SET status = 'broken'`
    expect((await about()).day).toBeNull()
    vi.restoreAllMocks()
  })

  test('is only of Alendly when the host has no calendar', async () => {
    await w.db`UPDATE alendly.hosts SET calendar = 'none'`
    w.fake.listed = { primary: [{ id: 'x', summary: 'Nadie lo lee', ...at('16:00', '17:00') }] }
    await book({ person: other, startsAt: friday('08:00') })
    await book()
    expect((await about()).day!.map(({ title }) => title)).toEqual(['Primera cita'])
  })

  test('does not matter once the appointment is canceled', async () => {
    const token = await book()
    await w.pass(MIN)
    await w.api('/api/manage/cancel', { token })
    expect(await about()).toMatchObject({ person: { name: 'Marta Prueba' }, day: null })
  })
})

test('the e-mail leaves once, even if the day changed before the next try', async () => {
  const inner = w.runtime.fetch
  let lost = true
  w.runtime.fetch = async (input, init) => {
    const answer = await inner(input, init)
    if (lost && String(init?.body).includes('Nueva cita')) throw new Error('the answer got lost')
    return answer
  }
  await book()
  lost = false
  w.fake.listed = { primary: [{ id: 'x', summary: 'Odontología', ...at('16:00', '17:00') }] }
  await w.pass(2 * MIN)
  const notices = w.fake.mails.filter((m) => m.to === 'profesional@example.com')
  expect(notices.map((m) => m.text).join()).toContain('Es lo único que tienes ese día.')
  expect(
    await w.db`SELECT kind FROM alendly.jobs WHERE last_error IS NOT NULL AND done_at IS NULL`,
  ).toHaveLength(0)
})

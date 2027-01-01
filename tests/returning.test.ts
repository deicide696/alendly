import { beforeEach, describe, expect, test } from 'vitest'
import { friday, MIN } from './database.ts'
import {
  bookAsNew,
  bookingBody,
  cookies,
  createWorld,
  googleSignIn,
  openPage,
  signInClient,
  signInHost,
  type World,
} from './harness.ts'

const EMAIL = 'marta@example.com'
const DAY = 1440 * MIN
const WEEK = 7 * DAY
type Headers = Record<string, string>
let w: World

beforeEach(async () => {
  w = await createWorld()
})

const me = async (headers: Headers) => (await openPage(w, '/', headers)).project.me
const kinds = (answer: { eventTypes: { slug: string }[] } | null) =>
  answer?.eventTypes.map((type) => type.slug)
const NEW = ['primera-cita', 'cita-para-dos']
const THEIRS = ['seguimiento', 'cita-para-dos']

/** What the page sends for somebody it knows, without the private link. */
const visit = (changes: object = {}) => {
  const { person: _, consentVersion: __, ...body } = bookingBody({ eventType: 'seguimiento' })
  return { ...body, ...changes }
}
const book = (headers: Headers, changes: object = {}) =>
  w.api('/api/bookings', visit(changes), { headers })

/** Marta, the day after her first appointment. */
async function afterTheFirst(): Promise<string> {
  const token = await bookAsNew(w)
  w.clock.now = friday('10:00') + DAY
  return token
}

async function privateToken(): Promise<string> {
  const { body } = await w.api('/api/panel/state', undefined, { headers: await signInHost(w) })
  return body.privateUrl.split('#')[1]
}

describe('whoever already came', () => {
  test('enters with Google and books what the private link opens, without it', async () => {
    await afterTheFirst()
    const answer = await googleSignIn(w, 'client', 'marta')
    expect(kinds(answer.body.me)).toEqual(THEIRS)
    expect(answer.body.me.canBook.public).toBe(true)
    const headers = cookies(answer)
    const { project } = await openPage(w, '/', headers)
    expect(kinds(project.me)).toEqual(THEIRS)
    // If they leave, the page goes back to what it offers to anybody.
    expect(project.eventTypes?.map((type) => type.slug)).toEqual(NEW)

    const month = { eventType: 'seguimiento', month: '2027-01', timeZone: 'America/Bogota' }
    expect((await w.api('/api/slots', month, { headers })).body.days['2027-01-15']).toContain(
      friday('10:00') + WEEK,
    )
    expect(kinds((await w.api('/api/event-types', {}, { headers })).body)).toEqual(THEIRS)
    const booked = await book(headers, { startsAt: friday('10:00') + WEEK })
    expect(booked.body).toMatchObject({ outcome: 'booked', appointment: { bookAgain: '/' } })
  })

  test('may have as many appointments ahead as with the link', async () => {
    await afterTheFirst()
    const headers = await signInClient(w, EMAIL)
    for (const day of [3, 4, 5, 6]) {
      const { body } = await book(headers, { startsAt: friday('08:00') + day * DAY })
      expect(body.outcome).toBe('booked')
    }
    expect((await me(headers))?.canBook).toEqual({ public: false, private: false })
    expect((await book(headers, { startsAt: friday('08:00') + WEEK })).body.error).toBe(
      'limit_reached',
    )
  })

  test('still books from a page left open since before', async () => {
    await afterTheFirst()
    const headers = await signInClient(w, EMAIL)
    const old = { eventType: 'primera-cita', startsAt: friday('10:00') + WEEK }
    expect((await book(headers, old)).body.outcome).toBe('booked')
  })

  test('gets what anybody does when there is nothing apart for them', async () => {
    await w.db`UPDATE alendly.event_types SET in_private = false`
    await afterTheFirst()
    const known = await me(await signInClient(w, EMAIL))
    expect(kinds(known)).toEqual(NEW)
    expect(known?.canBook.public).toBe(true)
  })

  test('enters by an old private link too, and it does not become the new one', async () => {
    const door = await privateToken()
    await afterTheFirst()
    await w.api('/api/panel/private-link', {}, { headers: await signInHost(w) })
    const headers = await signInClient(w, EMAIL)
    const types = { privateToken: door }
    expect((await w.api('/api/event-types', types)).body.error).toBe('link_expired')
    expect(kinds((await w.api('/api/event-types', types, { headers })).body)).toEqual(THEIRS)
    const { body } = await book(headers, { ...types, startsAt: friday('10:00') + WEEK })
    expect(body.appointment.bookAgain).toBe('/')
  })
})

describe('nobody else', () => {
  const closed = async (headers: Headers) => {
    expect(kinds(await me(headers))).toEqual(NEW)
    const startsAt = w.clock.now + 2 * DAY
    expect((await book(headers, { startsAt })).body.error).toBe('unknown_event_type')
  }

  test('before the appointment is over', async () => {
    await bookAsNew(w)
    const headers = await signInClient(w, EMAIL)
    w.clock.now = friday('10:49')
    await closed(await signInClient(w, EMAIL))
    w.clock.now = friday('10:50')
    expect(kinds(await me(await signInClient(w, EMAIL)))).toEqual(THEIRS)
    // That other visit ended days ago. It is told, and the next time it is nobody.
    const month = { eventType: 'primera-cita', month: '2027-01', timeZone: 'America/Bogota' }
    const ended = await w.api('/api/slots', month, { headers })
    expect(ended).toMatchObject({ status: 401, body: { error: 'session_expired' } })
    expect(cookies(ended).cookie).toBe('')
  })

  test('with an appointment that was canceled', async () => {
    const token = await bookAsNew(w)
    await w.api('/api/manage/cancel', { token })
    w.clock.now = friday('10:00') + DAY
    await closed(await signInClient(w, EMAIL))
  })

  test('by writing the address of somebody who came', async () => {
    await afterTheFirst()
    const startsAt = friday('10:00') + WEEK
    const typed = bookingBody({ eventType: 'seguimiento', startsAt })
    expect((await w.api('/api/bookings', typed)).body.error).toBe('unknown_event_type')
    const headers = cookies(await googleSignIn(w, 'client', 'laura'))
    expect((await w.api('/api/bookings', typed, { headers })).body.error).toBe('unknown_event_type')
    await closed(headers)
  })

  test('once the link they booked with is changed, unless they came', async () => {
    const door = await privateToken()
    const headers = await signInClient(w, EMAIL)
    const person = { name: 'Marta Prueba', phone: '3000000001' }
    await book(headers, { privateToken: door, person, consentVersion: '2026-12' })
    expect(kinds(await me(headers))).toEqual(THEIRS)
    await w.api('/api/panel/private-link', {}, { headers: await signInHost(w) })
    await closed(headers)
    w.clock.now = friday('10:00') + DAY
    expect(kinds(await me(await signInClient(w, EMAIL)))).toEqual(THEIRS)
  })
})

describe('the usual day and hour', () => {
  /** Two weeks at the same hour, and the day after the second. */
  async function everyFriday(second: object = {}): Promise<Headers> {
    await afterTheFirst()
    const startsAt = friday('10:00') + WEEK
    for (const at of [startsAt, startsAt + WEEK]) {
      await book(await signInClient(w, EMAIL), { startsAt: at, ...second })
      w.clock.now = at + DAY
    }
    return signInClient(w, EMAIL)
  }

  test('is the one that repeats, and brings its next dates', async () => {
    const usual = (await me(await everyFriday()))?.usual
    expect(usual?.eventType).toBe('seguimiento')
    const next = friday('10:00') + 3 * WEEK
    expect(usual?.times.slice(0, 3)).toEqual([next, next + WEEK, next + 2 * WEEK])
    // As far as an answer with the slots goes.
    expect(usual!.times.at(-1)).toBeGreaterThan(w.clock.now + 62 * DAY)
  })

  test('counts what is ahead, and starts at the first date that is not over', async () => {
    await afterTheFirst()
    const headers = await signInClient(w, EMAIL)
    for (const weeks of [2, 3]) await book(headers, { startsAt: friday('10:00') + weeks * WEEK })
    expect((await me(headers))?.usual?.times[0]).toBe(friday('10:00') + WEEK)
  })

  test('is none after a single appointment', async () => {
    await afterTheFirst()
    expect((await me(await signInClient(w, EMAIL)))?.usual).toBeNull()
  })

  test('is none of a kind that is closed', async () => {
    const headers = await everyFriday()
    await w.db`UPDATE alendly.event_types SET active = false WHERE slug = 'seguimiento'`
    expect((await me(headers))?.usual).toBeNull()
  })

  test('keeps its hour where they live when the clocks change there', async () => {
    const headers = await everyFriday({ timeZone: 'Europe/Madrid' })
    const hours = (await me(headers))?.usual?.times.map((at) =>
      new Intl.DateTimeFormat('es', { timeZone: 'Europe/Madrid', timeStyle: 'short' }).format(at),
    )
    // From the last Sunday of March it is another hour in Bogotá, and the same one in Madrid.
    expect(new Set(hours)).toEqual(new Set(['16:00']))
  })
})

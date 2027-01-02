import { beforeEach, describe, expect, test } from 'vitest'
import type { MeAnswer } from '../src/shared/api.ts'
import { friday, MIN } from './database.ts'
import {
  bookAsNew,
  bookingBody,
  createWorld,
  kinds,
  lastCode,
  manageToken,
  openPage,
  privateToken,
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

const me = async (headers: Headers) => (await openPage(w, '/', headers)).project.me!
const standing = (known: MeAnswer, page: string) => known.pages.find((p) => p.page === page)!
/** What the page sends for somebody it knows. */
const visit = (changes: object = {}) => {
  const { person: _, consentVersion: __, ...body } = bookingBody()
  return { ...body, ...changes }
}
const book = (headers: Headers, changes: object = {}) =>
  w.api('/api/bookings', visit(changes), { headers })
const team = (changes: object = {}) => ({ eventType: 'primera-de-equipo', ...changes })

describe('a service with its own page', () => {
  test('has its own first and next appointments, apart from the main page', async () => {
    const { project } = await openPage(w, '/equipos')
    expect(kinds(project)).toEqual(['primera-cita', 'cita-para-dos'])
    expect(kinds(project, 'equipos')).toEqual(['primera-de-equipo'])

    await bookAsNew(w, team())
    w.clock.now = friday('10:00') + DAY
    const headers = await signInClient(w, EMAIL)
    const known = await me(headers)
    // A client of one is as new as anybody in the other.
    expect(kinds(known)).toEqual(['primera-cita', 'cita-para-dos'])
    expect(kinds(known, 'equipos')).toEqual(['seguimiento-de-equipo'])
    expect(known.pages.map(({ page, came }) => [page, came])).toEqual([
      ['', false],
      ['equipos', true],
    ])
    const startsAt = friday('10:00') + WEEK
    expect((await book(headers, { eventType: 'seguimiento', startsAt })).body.error).toBe(
      'unknown_event_type',
    )
    const next = await book(headers, { eventType: 'seguimiento-de-equipo', startsAt })
    expect(next.body).toMatchObject({ outcome: 'booked', appointment: { bookAgain: '/equipos' } })
  })

  test('has its own private link, which opens nothing of the other', async () => {
    const [main, teams] = [await privateToken(w), await privateToken(w, 'equipos')]
    const offers = async (token: string) => {
      const { body } = await w.api('/api/event-types', { privateToken: token })
      return body.eventTypes.map(({ page, slug }: { page: string; slug: string }) => [page, slug])
    }
    expect(await offers(main)).toEqual([
      ['', 'seguimiento'],
      ['', 'cita-para-dos'],
    ])
    expect(await offers(teams)).toEqual([['equipos', 'seguimiento-de-equipo']])

    const month = { month: '2027-01', timeZone: 'America/Bogota' }
    const slots = async (eventType: string, token: string) =>
      (await w.api('/api/slots', { ...month, eventType, privateToken: token })).status
    expect(await slots('seguimiento-de-equipo', teams)).toBe(200)
    expect(await slots('seguimiento-de-equipo', main)).toBe(404)
    expect(await slots('seguimiento', teams)).toBe(404)

    // Nobody makes the link of one from the link of the other.
    const forged = teams.replace(':equipos', '')
    expect((await w.api('/api/event-types', { privateToken: forged })).body.error).toBe(
      'link_expired',
    )
    await w.api('/api/panel/private-link', {}, { headers: await signInHost(w) })
    for (const token of [main, teams]) {
      expect((await w.api('/api/event-types', { privateToken: token })).status).toBe(403)
    }
  })

  test('counts its own appointments ahead', async () => {
    await bookAsNew(w)
    const headers = await signInClient(w, EMAIL)
    expect(standing(await me(headers), 'equipos').canBook.public).toBe(true)
    const first = team({ startsAt: friday('08:00') })
    expect((await book(headers, first)).body.outcome).toBe('booked')
    const known = await me(headers)
    for (const page of ['', 'equipos']) {
      expect(standing(known, page).canBook).toEqual({ public: false, private: true })
    }
    const second = team({ startsAt: friday('08:00') + 4 * DAY })
    expect((await book(headers, second)).body.error).toBe('limit_reached')
  })

  test('tells the appointment of that page to whoever types again', async () => {
    await bookAsNew(w, { startsAt: friday('08:00') })
    await bookAsNew(w, team({ startsAt: friday('10:00') }))
    await w.api('/api/bookings', bookingBody(team({ startsAt: friday('10:00') + 4 * DAY })))
    const mail = w.fake.mails.findLast((m) => m.to === EMAIL)!
    expect(mail.subject).toMatch(/^Ya tienes una cita: viernes 8 de enero, 10:00/)
  })

  test('has its own usual hour', async () => {
    await w.db`UPDATE alendly.projects SET max_future_private = 20`
    const headers = await signInClient(w, EMAIL)
    const first = { person: { name: 'Marta', phone: '3000000001' }, consentVersion: '2026-12' }
    const [main, teams] = [await privateToken(w), await privateToken(w, 'equipos')]
    for (const week of [0, 1, 2, 3]) {
      const at = (hour: string) => friday(hour) + week * WEEK
      const alone = { eventType: 'seguimiento', privateToken: main, startsAt: at('08:00') }
      expect((await book(headers, { ...first, ...alone })).body.outcome).toBe('booked')
      if (week % 2) continue
      const both = { eventType: 'seguimiento-de-equipo', privateToken: teams }
      const answer = await book(headers, { ...first, ...both, startsAt: at('10:00') })
      expect(answer.body.outcome).toBe('booked')
    }
    const known = await me(headers)
    expect(standing(known, '').usual).toMatchObject({ eventType: 'seguimiento' })
    expect(standing(known, 'equipos').usual).toMatchObject({ eventType: 'seguimiento-de-equipo' })
  })

  test('is not named in any e-mail of the client, not even in an address', async () => {
    await bookAsNew(w, team())
    const token = manageToken(w, EMAIL)
    const { body } = await w.api('/api/manage/cancel', { token })
    expect(body.appointment.bookAgain).toBe('/equipos')
    const headers = await signInClient(w, EMAIL)
    const door = await privateToken(w, 'equipos')
    const startsAt = friday('10:00') + 4 * DAY
    const next = { eventType: 'seguimiento-de-equipo', privateToken: door, startsAt }
    const booked = await book(headers, next)
    expect(booked.body.appointment.bookAgain).toBe(`/privado#${door}`)
    await w.api('/api/manage/cancel', { token: booked.body.appointment.token })

    const canceled = w.fake.mails.filter((m) => /^Cita cancelada/.test(m.subject) && m.to === EMAIL)
    expect(canceled).toHaveLength(2)
    expect(canceled[0]!.text).toContain(`/cita#${token}`)
    const received = w.fake.mails.filter((m) => m.to === EMAIL)
    for (const mail of received) expect(JSON.stringify(mail)).not.toMatch(/equipo/i)
    for (const event of w.fake.events.values()) expect(JSON.stringify(event)).not.toMatch(/equipo/i)
    expect(lastCode(w, EMAIL)).toMatch(/^\d{6}$/)
  })
})

describe('an appointment for a minor', () => {
  const minor = { minorName: 'Niña Prueba', guardian: true }
  const inPanel = async () => {
    const path = `/api/panel/appointments?from=${w.clock.now}&to=${w.clock.now + 60 * DAY}`
    const { body } = await w.api(path, undefined, { headers: await signInHost(w) })
    return body.appointments.map(
      (a: { eventType: string; person: { minorName: string | null } }) => [
        a.eventType,
        a.person.minorName,
      ],
    )
  }

  test('is asked the first time, and the next ones are for the same minor', async () => {
    await bookAsNew(w, minor)
    w.clock.now = friday('10:00') + DAY
    const headers = await signInClient(w, EMAIL)
    expect(await me(headers)).toMatchObject({
      person: { minorName: 'Niña Prueba' },
      needsConsent: false,
    })
    const startsAt = friday('10:00') + WEEK
    const next = await book(headers, { eventType: 'seguimiento', startsAt })
    expect(next.body.outcome).toBe('booked')
    // The adult comes to the other service as themselves, and the minor stays where they were.
    const other = await book(headers, team({ startsAt: startsAt + DAY * 3 }))
    expect(other.body.outcome).toBe('booked')
    expect((await me(headers)).person?.minorName).toBe('Niña Prueba')
    expect(await inPanel()).toEqual([
      ['Cita de seguimiento', 'Niña Prueba'],
      ['Primera sesión de equipo', null],
    ])
  })

  test('asks the guardian again when the text they accepted changes', async () => {
    await bookAsNew(w, minor)
    w.clock.now = friday('10:00') + DAY
    await w.db`
      INSERT INTO alendly.consent_texts SELECT project_id, '2027-02', body || '.', policy_url, created_at
        FROM alendly.consent_texts`
    await w.db`
      UPDATE alendly.projects
         SET settings = jsonb_set(settings, '{privacy,consentVersion}', '"2027-02"')`
    const headers = await signInClient(w, EMAIL)
    expect((await me(headers)).needsConsent).toBe(true)
    const next = { eventType: 'seguimiento', startsAt: friday('10:00') + WEEK }
    expect((await book(headers, next)).body.error).toBe('consent_missing')
    const accepted = { ...next, consentVersion: '2027-02' }
    expect((await book(headers, accepted)).body.error).toBe('guardian_missing')
    const booked = await book(headers, { ...accepted, guardian: true })
    expect(booked.body.outcome).toBe('booked')
    const given = await w.db`
      SELECT given_as FROM alendly.consents WHERE version = '2027-02'`
    expect(given).toEqual([{ given_as: 'guardian' }])
  })

  test('is not covered by what the adult accepted for themselves', async () => {
    await bookAsNew(w)
    const headers = await signInClient(w, EMAIL)
    await w.api('/api/manage/cancel', { token: manageToken(w, EMAIL) })
    const unauthorized = await book(headers, { ...minor, startsAt: friday('08:00') })
    expect(unauthorized.body.error).toBe('consent_missing')
  })

  test('is asked again to whoever canceled before coming', async () => {
    await bookAsNew(w, minor)
    await w.api('/api/manage/cancel', { token: manageToken(w, EMAIL) })
    const headers = await signInClient(w, EMAIL)
    expect((await me(headers)).person?.minorName).toBe('Niña Prueba')
    expect((await book(headers, { startsAt: friday('08:00') })).body.outcome).toBe('booked')
    expect((await me(headers)).person?.minorName).toBeNull()
    expect(await inPanel()).toContainEqual(['Primera cita', null])
  })
})

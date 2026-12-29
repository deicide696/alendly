import { beforeEach, describe, expect, test } from 'vitest'
import { friday, MIN } from './database.ts'
import {
  bookAsNew,
  bookingBody,
  createWorld,
  lastCode,
  openPage,
  signInClient,
  signInHost,
  type World,
} from './harness.ts'

const EMAIL = 'marta@example.com'
const DAY = 1440 * MIN
let w: World

beforeEach(async () => {
  w = await createWorld()
})

async function privateToken(): Promise<string> {
  const { body } = await w.api('/api/panel/state', undefined, { headers: await signInHost(w) })
  return body.privateUrl.split('#')[1]
}

describe('the link in the e-mail', () => {
  test('shows the appointment, moves it and cancels it', async () => {
    const token = await bookAsNew(w)
    const { body } = await w.api('/api/manage', { token })
    expect(body.appointment).toMatchObject({
      startsAt: friday('10:00'),
      status: 'confirmed',
      canChange: true,
      meetUrl: expect.stringMatching(/^https:\/\/meet\.google\.com\//),
    })

    // Its own time does not get in the way of moving half an hour.
    const month = { month: '2027-01', timeZone: 'America/Bogota', manageToken: token }
    const free = (await w.api('/api/slots', month)).body.days['2027-01-08']
    expect(free).toContain(friday('10:30'))

    const moved = await w.api('/api/manage/move', { token, startsAt: friday('10:30') })
    expect(moved.body.appointment.startsAt).toBe(friday('10:30'))
    const [event] = w.fake.events.values()
    expect(event!.start.dateTime).toBe('2027-01-08T15:30:00.000Z')
    expect(w.fake.mails.at(-2)!.subject).toMatch(/^Tu cita con Laura Ejemplo cambió/)
    expect(w.fake.mails.at(-1)).toMatchObject({ to: 'profesional@example.com' })

    const canceled = await w.api('/api/manage/cancel', { token })
    expect(canceled.body.appointment).toMatchObject({ status: 'canceled', meetUrl: null })
    expect([...w.fake.events.values()][0]!.status).toBe('cancelled')
    // Again, from a page that was left open: the same answer and no more e-mails.
    const mails = w.fake.mails.length
    expect((await w.api('/api/manage/cancel', { token })).status).toBe(200)
    expect(w.fake.mails).toHaveLength(mails)
    expect((await w.api('/api/manage/move', { token, startsAt: friday('08:00') })).body.error).toBe(
      'already_canceled',
    )
  })

  test('stops changing 24 hours before, and says so before the click', async () => {
    const token = await bookAsNew(w)
    w.clock.now = friday('10:00') - DAY + MIN
    expect((await w.api('/api/manage', { token })).body.appointment.canChange).toBe(false)
    const monday = Date.parse('2027-01-11T15:00:00Z')
    expect((await w.api('/api/manage/move', { token, startsAt: monday })).body.error).toBe(
      'too_late',
    )
    expect((await w.api('/api/manage/cancel', { token })).body.error).toBe('too_late')
  })

  test('opens one appointment only, and cannot be made up', async () => {
    const token = await bookAsNew(w)
    const id = token.split('.')[0]
    for (const fake of ['', id, `${id}.AAAA`, `${crypto.randomUUID()}.${token.split('.')[1]}`]) {
      expect((await w.api('/api/manage', { token: fake })).status).toBe(404)
    }
    expect(
      (await w.api('/api/slots', { month: '2027-01', timeZone: 'UTC', privateToken: token }))
        .status,
    ).toBe(403)
  })

  test('a move to somebody else’s time is refused', async () => {
    const token = await bookAsNew(w)
    await bookAsNew(w, {
      startsAt: friday('08:00'),
      person: { name: 'Otra', email: 'otra@example.com', phone: '3000000002' },
    })
    const answer = await w.api('/api/manage/move', { token, startsAt: friday('08:30') })
    expect(answer.body.error).toBe('slot_taken')
  })

  test('to move it, its own time counts as free and what the host has beside it does not', async () => {
    const token = await bookAsNew(w)
    w.fake.busy = [{ start: '2027-01-08T15:50:00.000Z', end: '2027-01-08T16:05:00.000Z' }]
    const { body } = await w.api('/api/slots', {
      month: '2027-01',
      timeZone: 'America/Bogota',
      manageToken: token,
    })
    expect(body.days['2027-01-08']).toContain(friday('09:30'))
    expect(body.days['2027-01-08']).not.toContain(friday('10:30'))
  })
})

describe('coming back', () => {
  test('by the private link, with a code and without typing anything again', async () => {
    await bookAsNew(w)
    const door = await privateToken()
    const types = await w.api('/api/event-types', { privateToken: door })
    expect(types.body.eventTypes.map((t: { slug: string }) => t.slug)).toEqual([
      'seguimiento',
      'cita-para-dos',
    ])

    const request = {
      eventType: 'seguimiento',
      startsAt: friday('08:00'),
      timeZone: 'America/Bogota',
      privateToken: door,
    }
    const noCode = await w.api('/api/bookings', { ...request, idempotencyKey: crypto.randomUUID() })
    expect(noCode.body.error).toBe('session_expired')

    const headers = await signInClient(w, EMAIL)
    const { me } = (await openPage(w, '/privado', headers)).project
    expect(me).toMatchObject({ person: { name: 'Marta Prueba' }, needsConsent: false })
    const booked = await w.api(
      '/api/bookings',
      { ...request, idempotencyKey: crypto.randomUUID() },
      { headers },
    )
    expect(booked.body).toMatchObject({
      outcome: 'booked',
      appointment: { eventType: { slug: 'seguimiento' }, startsAt: friday('08:00') },
    })
    const forMinor = {
      ...request,
      startsAt: friday('11:30'),
      minorName: 'Niña Prueba',
      guardian: true,
    }
    const unauthorized = await w.api(
      '/api/bookings',
      { ...forMinor, idempotencyKey: crypto.randomUUID() },
      { headers },
    )
    expect(unauthorized.body.error).toBe('consent_missing')
    const after = await openPage(w, '/privado', headers)
    expect(after.project.me?.appointments).toHaveLength(2)
  })

  test('up to four appointments ahead, and then it says why not', async () => {
    const door = await privateToken()
    const headers = await signInClient(w, EMAIL)
    const book = (day: number, extra: object = {}) =>
      w.api(
        '/api/bookings',
        {
          ...bookingBody({
            eventType: 'seguimiento',
            privateToken: door,
            startsAt: friday('08:00') + day * DAY,
            person: { name: 'Marta Prueba', phone: '3000000001' },
          }),
          ...extra,
        },
        { headers },
      )
    for (const day of [0, 3, 4, 5]) expect((await book(day)).body.outcome).toBe('booked')
    expect((await book(6)).body.error).toBe('limit_reached')
  })

  test('who types another address is somebody else, whoever this browser knows', async () => {
    const door = await privateToken()
    const headers = await signInClient(w, EMAIL)
    const person = { name: 'Otra', email: 'otra@example.com', phone: '3000000002' }
    const typed = await w.api('/api/bookings', bookingBody({ person }), { headers })
    expect(typed.body).toEqual({ outcome: 'sent' })
    expect((await openPage(w, '/', headers)).project.me?.appointments).toHaveLength(0)
    const inPrivate = bookingBody({ eventType: 'seguimiento', privateToken: door, person })
    expect((await w.api('/api/bookings', inPrivate, { headers })).status).toBe(401)
  })

  test('whoever came through it books again through it, and never learns the new one', async () => {
    const door = await privateToken()
    const headers = await signInClient(w, EMAIL)
    const { body } = await w.api(
      '/api/bookings',
      bookingBody({
        eventType: 'seguimiento',
        privateToken: door,
        person: { name: 'Marta Prueba', phone: '3000000001' },
      }),
      { headers },
    )
    expect(body.appointment.bookAgain).toBe(`/privado#${door}`)
    await w.api('/api/panel/private-link', {}, { headers: await signInHost(w) })
    expect(await privateToken()).not.toBe(door)
    await w.api('/api/manage/cancel', { token: body.appointment.token })
    const mail = w.fake.mails.findLast((m) => m.to === EMAIL)!
    expect(mail.subject).toMatch(/^Cita cancelada/)
    expect(mail.text).toContain(`/privado#${door}`)
  })

  test('a new private link closes the old one', async () => {
    const door = await privateToken()
    const headers = await signInHost(w)
    const { body } = await w.api('/api/panel/private-link', {}, { headers })
    expect((await w.api('/api/event-types', { privateToken: door })).body.error).toBe(
      'link_expired',
    )
    const fresh = body.privateUrl.split('#')[1]
    expect((await w.api('/api/event-types', { privateToken: fresh })).status).toBe(200)
  })

  test('a code works once and for ten minutes', async () => {
    const ask = async () => {
      const { body } = await w.api('/api/access/code', { to: EMAIL })
      return { id: body.id, code: lastCode(w, EMAIL) }
    }
    const verify = (body: object) => w.api('/api/access/verify', body)
    const first = await ask()
    expect((await verify(first)).status).toBe(200)
    expect((await verify(first)).status).toBe(401)
    const late = await ask()
    w.clock.now += 10 * MIN
    expect((await verify(late)).status).toBe(401)
  })

  test('a session ends after an hour', async () => {
    const headers = await signInClient(w, EMAIL)
    w.clock.now += 60 * MIN
    expect((await openPage(w, '/', headers)).project.me).toBeNull()
  })
})

describe('the address in the e-mails', () => {
  const link = () => w.fake.mails.at(-1)!.text.match(/https?:\S+\/cita#/)![0]
  // Two days before, when the appointment can still be changed.
  const remind = () => w.pass(friday('10:00') - 2 * DAY - w.clock.now)

  test('is the one of the project, also when nobody is visiting', async () => {
    w.env.PUBLIC_ORIGIN = ''
    await w.db`UPDATE alendly.projects SET hostname = 'agenda.real.example'`
    await bookAsNew(w)
    await remind()
    expect(link()).toBe('https://agenda.real.example/cita#')
  })

  test('is the one of this installation when it has its own', async () => {
    await w.db`UPDATE alendly.projects SET hostname = 'agenda.real.example'`
    w.env.PUBLIC_ORIGIN = 'https://pruebas.example'
    await bookAsNew(w)
    await remind()
    expect(link()).toBe('https://pruebas.example/cita#')
  })
})

describe('the reminder', () => {
  const reminders = () => w.fake.mails.filter((m) => m.subject.startsWith('Recordatorio'))

  test('leaves twice: with time to change the appointment, and shortly before', async () => {
    await bookAsNew(w)
    await w.pass(friday('10:00') - 2 * DAY - w.clock.now - MIN)
    expect(reminders()).toHaveLength(0)
    await w.pass(MIN)
    expect(reminders()).toHaveLength(1)
    expect(reminders()[0]!.text).toContain('/cita#')
    await w.pass(2 * DAY - 120 * MIN)
    expect(reminders()).toHaveLength(2)
    expect(reminders()[1]!.text).toContain('meet.google.com')
    // By now it is too late to change it online: the link would only say so.
    expect(reminders()[1]!.text).not.toContain('/cita#')
    await w.pass(DAY)
    expect(reminders()).toHaveLength(2)
  })

  test('follows a move and dies with a cancellation', async () => {
    const token = await bookAsNew(w)
    await w.api('/api/manage/move', { token, startsAt: friday('08:00') })
    await w.pass(friday('10:00') - DAY - w.clock.now)
    expect(reminders().map((m) => m.subject)).toEqual([
      'Recordatorio: cita con Laura Ejemplo, viernes 8 de enero, 8:00 a. m.',
    ])
    const other = await bookAsNew(w, {
      startsAt: Date.parse('2027-01-12T15:00:00Z'),
      person: { name: 'Otra', email: 'otra@example.com', phone: '3000000002' },
    })
    await w.api('/api/manage/cancel', { token: other })
    await w.pass(5 * DAY)
    expect(reminders()).toHaveLength(1)
  })
})

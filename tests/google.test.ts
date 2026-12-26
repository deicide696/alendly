import { beforeEach, describe, expect, test } from 'vitest'
import { friday, MIN } from './database.ts'
import {
  bookAsNew,
  bookingBody,
  connectGoogle,
  createWorld,
  signInHost,
  type World,
} from './harness.ts'

const january = { eventType: 'primera-cita', month: '2027-01', timeZone: 'America/Bogota' }
const DAY = 1440 * MIN
let w: World

beforeEach(async () => {
  w = await createWorld()
})

const event = () => [...w.fake.events.values()][0]!
const subjects = (to: string) => w.fake.mails.filter((m) => m.to === to).map((m) => m.subject)

describe('when Google fails', () => {
  test('no slot is offered nor booked on a calendar nobody could read', async () => {
    w.fake.failing.google = 500
    expect((await w.api('/api/slots', january)).body.error).toBe('calendar_unavailable')
    expect((await w.api('/api/bookings', bookingBody())).status).toBe(503)
  })

  test('a calendar that answers with an error is not taken as free', async () => {
    const inner = w.runtime.fetch
    w.runtime.fetch = async (input, init) =>
      input.includes('/freeBusy')
        ? Response.json({ calendars: { primary: { errors: [{ reason: 'notFound' }], busy: [] } } })
        : inner(input, init)
    expect((await w.api('/api/slots', january)).status).toBe(503)
  })

  test('a cut session closes the agenda and writes to the host once', async () => {
    w.fake.revoked = true
    w.runtime.tokens.clear()
    expect((await w.api('/api/slots', january)).status).toBe(503)
    expect((await w.api('/api/slots', january)).status).toBe(503)
    await w.pass(MIN)
    const notices = subjects('profesional@example.com').filter((s) => s.includes('Google Calendar'))
    expect(notices).toEqual(['Vuelve a conectar tu Google Calendar'])

    w.fake.revoked = false
    await connectGoogle(w)
    expect((await w.api('/api/slots', january)).status).toBe(200)
  })

  test('an event that could not be written is tried again until it is', async () => {
    const inner = w.runtime.fetch
    let down = true
    w.runtime.fetch = async (input, init) =>
      down && input.includes('/events') ? new Response('', { status: 503 }) : inner(input, init)
    await w.api('/api/bookings', bookingBody())
    expect(w.fake.events.size).toBe(0)
    expect(subjects('marta@example.com')).toEqual([]) // waits for the Meet link

    down = false
    await w.pass(2 * MIN)
    expect(w.fake.events.size).toBe(1)
    expect(subjects('marta@example.com')).toHaveLength(1)
    expect(w.fake.mails.find((m) => m.to === 'marta@example.com')!.text).toContain(
      'meet.google.com',
    )
  })

  test('after ten minutes the confirmation leaves without the Meet link', async () => {
    w.fake.failing = {}
    w.fake.meetIsLate = true
    await w.api('/api/bookings', bookingBody())
    expect(subjects('marta@example.com')).toEqual([])
    for (let i = 0; i < 11; i++) await w.pass(MIN)
    expect(subjects('marta@example.com')).toHaveLength(1)
    expect(w.fake.invitations).toBe(1)
  })

  test('mail that cannot leave is tried again, and what never leaves shows in the panel', async () => {
    w.fake.failing.mail = 500
    await w.api('/api/bookings', bookingBody())
    w.fake.failing.mail = undefined
    await w.pass(2 * MIN)
    expect(subjects('marta@example.com')).toHaveLength(1)

    w.fake.failing.mail = 422 // the address cannot receive
    const person = { name: 'Otra', email: 'otra@example.com', phone: '3000000002' }
    await w.api('/api/bookings', bookingBody({ startsAt: friday('08:00'), person }))
    w.fake.failing.mail = undefined
    const headers = await signInHost(w)
    const state = async () => (await w.api('/api/panel/state', undefined, { headers })).body
    expect((await state()).failedJobs).toBe(2)
    await w.api('/api/panel/jobs/retry', {}, { headers })
    expect((await state()).failedJobs).toBe(0)
    expect(subjects('otra@example.com')).toHaveLength(1)
  })
})

describe('what the host does in Google Calendar', () => {
  test('a deleted event cancels the appointment and tells the client', async () => {
    const token = await bookAsNew(w)
    event().status = 'cancelled'
    await w.pass(friday('10:00') - DAY - w.clock.now)
    expect((await w.api('/api/manage', { token })).body.appointment.status).toBe('canceled')
    expect(subjects('marta@example.com').at(-1)).toMatch(/^Cita cancelada/)
    expect(subjects('marta@example.com').some((s) => s.startsWith('Recordatorio'))).toBe(false)
  })

  test('a moved event moves the appointment', async () => {
    const token = await bookAsNew(w)
    event().start.dateTime = '2027-01-08T16:00:00.000Z'
    event().end.dateTime = '2027-01-08T16:50:00.000Z'
    await w.pass(friday('10:00') - DAY - w.clock.now)
    expect((await w.api('/api/manage', { token })).body.appointment.startsAt).toBe(friday('11:00'))
    expect(subjects('marta@example.com').at(-1)).toMatch(/cambió/)
  })
})

describe('connecting', () => {
  const start = async (headers: Record<string, string>) => {
    const { headers: answer } = await w.api('/api/google/start', undefined, { headers })
    return new URL(answer.get('location')!)
  }
  const back = async (query: string, headers: Record<string, string>) =>
    (await w.api(`/api/google/callback?${query}`, undefined, { headers })).headers.get('location')

  test('asks for the calendar only', async () => {
    const url = await start(await signInHost(w))
    const scopes = url.searchParams.get('scope')!
    expect(scopes).toContain('calendar.events.freebusy')
    expect(scopes).not.toMatch(/gmail|drive|contacts/)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  })

  test('needs the session that started it, within ten minutes', async () => {
    const headers = await signInHost(w)
    const state = encodeURIComponent((await start(headers)).searchParams.get('state')!)
    expect(await back(`code=x&state=mentira`, headers)).toContain('google=vencido')
    expect(await back(`error=access_denied&state=${state}`, headers)).toContain('google=cancelado')
    expect((await w.api(`/api/google/callback?code=x&state=${state}`)).status).toBe(401)
    w.clock.now += 10 * MIN
    expect(await back(`code=x&state=${state}`, headers)).toContain('google=vencido')
  })

  test('a permission left unticked is not a connection', async () => {
    const headers = await signInHost(w)
    w.fake.grantedScopes = 'openid email'
    const state = encodeURIComponent((await start(headers)).searchParams.get('state')!)
    expect(await back(`code=x&state=${state}`, headers)).toContain('google=permisos')
  })

  test('writes the appointments that were waiting for a calendar', async () => {
    const headers = await signInHost(w)
    await w.db.prepare("UPDATE hosts SET calendar = 'none'").run()
    await w.db.prepare('DELETE FROM google_connections').run()
    await w.api('/api/bookings', bookingBody())
    expect(w.fake.events.size).toBe(0)
    expect(subjects('marta@example.com')).toHaveLength(1)
    await w.db.prepare("UPDATE hosts SET calendar = 'google'").run()
    await connectGoogle(w)
    expect(w.fake.events.size).toBe(1)
    await w.api('/api/panel/google/disconnect', {}, { headers })
    expect((await w.api('/api/slots', january)).status).toBe(503)
  })
})

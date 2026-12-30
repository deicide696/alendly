import { beforeEach, describe, expect, test } from 'vitest'
import { friday, MIN } from './database.ts'
import {
  bookAsNew,
  bookingBody,
  createWorld,
  openPage,
  ORIGIN,
  signInClient,
  type World,
} from './harness.ts'

let w: World
beforeEach(async () => {
  w = await createWorld()
})

const january = { eventType: 'primera-cita', month: '2027-01', timeZone: 'America/Bogota' }
const slots = async (body: object = january) => (await w.api('/api/slots', body)).body.days
const count = async (table: string) =>
  (await w.db`SELECT * FROM ${w.db(`alendly.${table}`)}`).length

describe('looking for a time', () => {
  test('offers only what the public door opens', async () => {
    const { body } = await w.api('/api/event-types', {})
    expect(body.eventTypes.map((t: { slug: string }) => t.slug)).toEqual([
      'primera-cita',
      'cita-para-dos',
    ])
    const hidden = await w.api('/api/slots', { ...january, eventType: 'seguimiento' })
    expect(hidden.status).toBe(404)
  })

  test('gives 24 hours of notice, skips closed days and hides what Google has busy', async () => {
    w.fake.busy = [{ start: '2027-01-08T13:00:00.000Z', end: '2027-01-08T15:00:00.000Z' }]
    const days = await slots()
    expect(Object.keys(days)[0]).toBe('2027-01-05')
    expect(days['2027-01-09']).toBeUndefined() // Saturday
    // Friday opens at 8:00, busy until 10:00.
    expect(days['2027-01-08'][0]).toBe(friday('10:00'))
  })

  test('answers with the month and the next one, as far as the event type goes', async () => {
    const december = await slots({ ...january, month: '2026-12' })
    expect(Object.keys(december)[0]).toBe('2027-01-05')
    // Thirty days from Monday 4 January, and nothing after.
    expect(Object.keys(await slots()).at(-1)).toBe('2027-02-02')
    await w.db`UPDATE alendly.event_types SET max_days_ahead = 200`
    expect(Object.keys(await slots()).at(-1)).toBe('2027-02-26')
  })

  test('refuses what is not a month or a time zone', async () => {
    expect((await w.api('/api/slots', { ...january, month: '2027-13' })).status).toBe(400)
    expect((await w.api('/api/slots', { ...january, timeZone: 'Marte/Norte' })).status).toBe(400)
  })
})

describe('booking for the first time', () => {
  test('sends the confirmation with the Meet link and invites through Google', async () => {
    const { body } = await w.api('/api/bookings', bookingBody())
    expect(body).toEqual({ outcome: 'sent' })
    const [event] = w.fake.events.values()
    expect(event).toMatchObject({
      summary: 'Cita con Laura Ejemplo',
      start: { dateTime: '2027-01-08T15:00:00.000Z' },
      end: { dateTime: '2027-01-08T15:50:00.000Z' },
      attendees: [{ email: 'marta@example.com' }],
    })
    const mail = w.fake.mails.find((m) => m.to === 'marta@example.com')!
    expect(mail.subject).toBe('Tu cita con Laura Ejemplo: viernes 8 de enero, 10:00 a. m.')
    expect(mail.text).toContain(event!.hangoutLink)
    expect((await slots())['2027-01-08']).not.toContain(friday('10:00'))
  })

  test('a repeated request answers the same and books once', async () => {
    const body = bookingBody()
    const [a, b] = [await w.api('/api/bookings', body), await w.api('/api/bookings', body)]
    expect(b.body).toEqual(a.body)
    expect(await count('bookings')).toBe(1)
    expect(w.fake.mails.filter((m) => m.to === 'marta@example.com')).toHaveLength(1)
  })

  test('a slot that somebody else just took says so', async () => {
    await bookAsNew(w)
    const other = bookingBody({
      person: { name: 'Otra', email: 'otra@example.com', phone: '3000000002' },
    })
    expect(await w.api('/api/bookings', other)).toMatchObject({
      status: 409,
      body: { error: 'slot_taken' },
    })
  })

  test('times outside the agenda are never booked', async () => {
    for (const startsAt of [
      friday('10:10'), // not on a step
      friday('15:00'), // closed on Friday afternoon
      Date.parse('2027-01-04T14:00:00Z'), // less than 24 hours away
      Date.parse('2027-03-05T15:00:00Z'), // more than 30 days away
    ]) {
      expect((await w.api('/api/bookings', bookingBody({ startsAt }))).status).toBe(409)
    }
  })

  test('needs the authorization, and the text that is in force', async () => {
    const without = await w.api('/api/bookings', bookingBody({ consentVersion: undefined }))
    expect(without.body.error).toBe('consent_missing')
    const old = await w.api('/api/bookings', bookingBody({ consentVersion: '2020-01' }))
    expect(old.body.error).toBe('consent_changed')
    expect(await count('bookings')).toBe(0)
  })

  test('60 people at the same moment, each over a connection of their own, and one gets it', async () => {
    const answers = await Promise.all(
      Array.from({ length: 60 }, (_, i) => {
        const email = `persona${i}@example.com`
        const person = { name: 'Marta Prueba', email, phone: '+57 300 000 0001' }
        return w.api('/api/bookings', bookingBody({ person }), { ip: `192.0.2.${i}` })
      }),
    )
    expect(answers.filter((answer) => answer.body.outcome === 'sent')).toHaveLength(1)
    expect(answers.filter((answer) => answer.body.error === 'slot_taken')).toHaveLength(59)
    expect(await count('bookings')).toBe(1)
    expect(await count('contacts')).toBe(1)
    expect(w.fake.events.size).toBe(1)
    // Every request closed what it opened.
    expect(
      await w.db`
        SELECT pid FROM pg_stat_activity
         WHERE usename = 'alendly_worker' AND datname = current_database()`,
    ).toHaveLength(0)
  })

  test('for a minor, the guardian authorizes each time', async () => {
    const minor = { minorName: 'Niña Prueba' }
    expect((await w.api('/api/bookings', bookingBody(minor))).body.error).toBe('guardian_missing')
    await bookAsNew(w, { ...minor, guardian: true })
    expect(await w.db`SELECT given_as, version FROM alendly.consents`).toEqual([
      { given_as: 'guardian', version: '2026-12' },
    ])
  })

  test('a companion is invited only where the type allows it', async () => {
    const companion = { companionEmail: 'pareja@example.com' }
    expect((await w.api('/api/bookings', bookingBody(companion))).status).toBe(400)
    await bookAsNew(w, { ...companion, eventType: 'cita-para-dos' })
    const [event] = w.fake.events.values()
    expect(event!.attendees.map((a) => a.email)).toEqual([
      'marta@example.com',
      'pareja@example.com',
    ])
  })

  test('without a calendar connected there is nothing to offer, and it says so', async () => {
    const alone = await createWorld({ connected: false })
    expect(await alone.api('/api/slots', january)).toMatchObject({
      status: 503,
      body: { error: 'calendar_unavailable' },
    })
  })
})

describe('nobody learns who is a client', () => {
  test('booking with an address at its limit looks the same from the page', async () => {
    await bookAsNew(w)
    const tuesday = friday('08:00') + 4 * 1440 * MIN
    const wednesday = tuesday + 1440 * MIN
    const known = await w.api('/api/bookings', bookingBody({ startsAt: tuesday }))
    const person = { name: 'Nueva', email: 'nueva@example.com', phone: '3000000003' }
    const stranger = await w.api('/api/bookings', bookingBody({ startsAt: wednesday, person }))
    expect([known.status, known.body]).toEqual([stranger.status, stranger.body])
    // Both slots look taken alike, and only the mailbox knows the difference.
    const days = await slots()
    expect(days['2027-01-12']).not.toContain(tuesday)
    expect(days['2027-01-13']).not.toContain(wednesday)
    const mail = w.fake.mails.findLast((m) => m.to === 'marta@example.com')!
    expect(mail.subject).toBe('Ya tienes una cita con Laura Ejemplo')
    expect(w.fake.events.size).toBe(2)
  })

  test('a held slot opens again after two hours', async () => {
    await bookAsNew(w)
    await w.api('/api/bookings', bookingBody({ startsAt: friday('08:00') }))
    await w.pass(120 * MIN)
    expect((await slots())['2027-01-08']).toContain(friday('08:00'))
  })

  test('asking for a code answers the same with any address or phone', async () => {
    await bookAsNew(w)
    for (const [known, unknown] of [
      ['marta@example.com', 'nadie@example.com'],
      ['300 000 0001', '300 999 9999'],
    ]) {
      const one = await w.api('/api/access/code', { to: known })
      const other = await w.api('/api/access/code', { to: unknown })
      expect(Object.keys(one.body)).toEqual(['id'])
      expect(Object.keys(other.body)).toEqual(['id'])
      expect(other.status).toBe(one.status)
    }
  })

  test('somebody who types a known address changes nothing of what is stored', async () => {
    await bookAsNew(w)
    await w.api(
      '/api/bookings',
      bookingBody({
        startsAt: friday('08:00'),
        person: { name: 'Impostor', email: 'marta@example.com', phone: '3009999999' },
      }),
    )
    const { project } = await openPage(w, '/', await signInClient(w, 'marta@example.com'))
    expect(project.me?.person).toEqual({ name: 'Marta Prueba', phoneHint: '••• 0001' })
  })
})

describe('abuse', () => {
  test('another site cannot make a browser write here', async () => {
    const answer = await w.api('/api/bookings', bookingBody(), { origin: 'https://otra.example' })
    expect(answer).toMatchObject({ status: 403, body: { error: 'other_origin' } })
  })

  test('codes have a limit, and a stranger cannot use up the one of somebody else', async () => {
    const ask = (ip: string) => w.api('/api/access/code', { to: 'marta@example.com' }, { ip })
    const { id } = (await ask('192.0.2.1')).body
    const code = w.fake.mails.at(-1)!.subject.slice(0, 6)
    for (let i = 0; i < 5; i++) expect((await ask('192.0.2.66')).status).toBe(200)
    expect((await ask('192.0.2.66')).body.error).toBe('too_many_tries')
    const verified = await w.api('/api/access/verify', { id, code })
    expect(verified.status).toBe(200)
    expect((await ask('192.0.2.1')).status).toBe(200)
    w.clock.now += 60 * MIN
    expect((await ask('192.0.2.66')).status).toBe(200)
  })

  test('one connection gets twenty bookings an hour', async () => {
    const ip = '198.51.100.7'
    const wrong = bookingBody({ startsAt: friday('15:00') })
    for (let i = 0; i < 20; i++) {
      const body = { ...wrong, idempotencyKey: crypto.randomUUID() }
      expect((await w.api('/api/bookings', body, { ip })).status).toBe(409)
    }
    expect((await w.api('/api/bookings', wrong, { ip })).status).toBe(429)
  })

  test('a code allows five tries', async () => {
    const { body } = await w.api('/api/access/code', { to: 'marta@example.com' })
    const right = w.fake.mails.at(-1)!.subject.slice(0, 6)
    const wrong = right === '000000' ? '000001' : '000000'
    const verify = (code: string) => w.api('/api/access/verify', { id: body.id, code })
    for (let i = 0; i < 5; i++) expect((await verify(wrong)).status).toBe(401)
    expect((await verify(right)).status).toBe(401)
  })

  test('with Turnstile on, a request without its proof stops before everything else', async () => {
    w.env.TURNSTILE_SECRET_KEY = 'secret'
    const answered = { success: false }
    const inner = w.runtime.fetch
    w.runtime.fetch = async (input, init) =>
      input.includes('turnstile') ? Response.json(answered) : inner(input, init)

    expect((await w.api('/api/bookings', bookingBody())).body.error).toBe('robot_check')
    const proven = bookingBody({ turnstileToken: 'token' })
    expect((await w.api('/api/bookings', proven)).body.error).toBe('robot_check')
    answered.success = true
    expect((await w.api('/api/bookings', proven)).status).toBe(200)
  })

  test('the limiter of Cloudflare stops whoever sweeps the agenda', async () => {
    w.env.SLOTS_LIMITER = { limit: async () => ({ success: false }) }
    expect((await w.api('/api/slots', january)).status).toBe(429)
  })
})

describe('the page', () => {
  const html =
    '<!doctype html><html lang="es"><head><title>Alendly</title><link rel="stylesheet" href="/assets/a.css"></head><body><div id="app"></div></body></html>'

  beforeEach(() => {
    w.env.ASSETS = { fetch: async () => new Response(html) }
  })

  test('comes with the brand in it and lets no foreign code run', async () => {
    const { body, headers } = await w.api('/')
    expect(body).toContain('<title>Laura Ejemplo, asesora</title>')
    expect(body).toContain('--primary:#1f4d3f')
    expect(headers.get('content-security-policy')).toMatch(
      /default-src 'none'.*frame-ancestors 'none'/,
    )
    expect(headers.get('x-robots-tag')).toBe('noindex')
    expect(headers.get('referrer-policy')).toBe('no-referrer')
  })

  test('brings what it offers, and nothing of the e-mails', async () => {
    const { project } = await openPage(w)
    expect(project.eventTypes?.map((type) => type.slug)).toEqual(['primera-cita', 'cita-para-dos'])
    expect(project.settings).not.toHaveProperty('mail')
    expect((await openPage(w, '/panel')).project.eventTypes).toBeNull()
  })

  test('says whose it is before its script arrives, and discreetly in a chat', async () => {
    const { body } = await w.api('/')
    expect(body).toMatch(/<div id="app">.*Laura Ejemplo, asesora.*Cargando/)
    expect(body).toContain('<meta property="og:title" content="Agenda de Laura Ejemplo">')
    expect(body).toContain('<link rel="icon" href="/brand/logo.svg">')
    for (const file of ['/favicon.ico', '/robots.txt']) {
      expect((await w.api(file)).status).toBe(404)
    }
  })

  test('a text of the project cannot open a tag', async () => {
    const texts = w.db.json({ welcome: '</script><script>alert(1)</script>' })
    await w.db`
      UPDATE alendly.projects SET settings = jsonb_set(
        settings || jsonb_build_object('texts', settings -> 'texts' || ${texts}::jsonb),
        '{brand,name}', ${w.db.json('<b>"x"</b>')})`
    const { body } = await w.api('/')
    expect(body).not.toContain('<script>alert')
    expect(body).toContain('<title>&lt;b>&quot;x&quot;&lt;/b></title>')
  })

  test('the brand comes after the styles of Alendly, so it wins', async () => {
    const { body } = await w.api('/')
    expect(body.indexOf('--font-heading')).toBeGreaterThan(body.indexOf('/assets/a.css'))
  })

  test('an unknown address is not served without a default project', async () => {
    w.env.DEFAULT_PROJECT = ''
    expect((await w.api('/')).status).toBe(404)
    await w.db`UPDATE alendly.projects SET hostname = ${new URL(ORIGIN).hostname}`
    expect((await w.api('/')).status).toBe(200)
  })

  test('says it is out of service when the database does not answer', async () => {
    w.env.HYPERDRIVE = { connectionString: 'postgres://nobody@127.0.0.1:1/none' }
    const page = await w.api('/')
    expect(page.status).toBe(503)
    expect(page.body).toContain('no está disponible')
    expect(await w.api('/api/event-types', {})).toMatchObject({
      status: 500,
      body: { error: 'unexpected' },
    })
  })

  test('the logo is served with its own fence', async () => {
    const { headers } = await w.api('/brand/logo.svg')
    expect(headers.get('content-type')).toBe('image/svg+xml')
    expect(headers.get('content-security-policy')).toContain('sandbox')
    expect((await w.api('/brand/otro.svg')).status).toBe(404)
  })
})

import { beforeEach, describe, expect, test } from 'vitest'
import { friday, MIN } from './database.ts'
import {
  bookAsNew,
  bookingBody,
  cookies,
  createWorld,
  googleSignIn,
  lastCode,
  manageToken,
  openPage,
  signInClient,
  type World,
} from './harness.ts'

const DAY = 1440 * MIN
type Headers = Record<string, string>
let w: World

const googleOnly = (on: boolean) => w.db`
  UPDATE alendly.projects SET settings = jsonb_set(settings, '{googleOnly}', ${w.db.json(on)})`
const project = async (headers: Headers = {}) => (await openPage(w, '/', headers)).project
/** What the page sends for somebody who signed in and never booked. */
const first = (changes: object = {}) =>
  bookingBody({ person: { name: 'Julián Prueba', phone: '300 000 0002' }, ...changes })
const book = (headers: Headers, body: object = first()) => w.api('/api/bookings', body, { headers })
const enter = async (account: string) => cookies(await googleSignIn(w, 'client', account))

beforeEach(async () => {
  w = await createWorld()
  await googleOnly(true)
})

describe('only with Google', () => {
  test('nobody gets a code, nor enters with one from before', async () => {
    await googleOnly(false)
    const asked = await w.api('/api/access/code', { to: 'marta@example.com' })
    const code = { id: asked.body.id, code: lastCode(w, 'marta@example.com') }
    await googleOnly(true)
    const closed = { status: 403, body: { error: 'google_only' } }
    expect(await w.api('/api/access/verify', code)).toMatchObject(closed)
    const sent = w.fake.mails.length
    expect(await w.api('/api/access/code', { to: 'marta@example.com' })).toMatchObject(closed)
    expect(await w.api('/api/access/code', { to: '300 000 0001' })).toMatchObject(closed)
    expect(w.fake.mails).toHaveLength(sent)
  })

  test('nobody books by typing who they are', async () => {
    expect(await book({}, bookingBody())).toMatchObject({
      status: 403,
      body: { error: 'google_only' },
    })
    expect(await book({})).toMatchObject({ status: 401, body: { error: 'session_expired' } })
    // Not even beside a session: the address is the one of the account.
    expect((await book(await enter('marta'), bookingBody())).status).toBe(403)
    expect(await w.db`SELECT 1 FROM alendly.bookings`).toHaveLength(0)
  })

  test('a session that began with a code ends, and one with Google goes on', async () => {
    await googleOnly(false)
    await bookAsNew(w)
    const withCode = await signInClient(w, 'marta@example.com')
    const withGoogle = await enter('marta')
    await googleOnly(true)
    expect((await project(withCode)).me).toBeNull()
    expect((await book(withCode, first({ startsAt: friday('08:00') }))).status).toBe(401)
    expect((await project(withGoogle)).me?.appointments).toHaveLength(1)
  })

  test('the page knows, and does not load what checks for robots', async () => {
    w.env.TURNSTILE_SITE_KEY = 'llave'
    expect(await project()).toMatchObject({
      settings: { googleOnly: true },
      turnstileSiteKey: null,
    })
    await googleOnly(false)
    expect((await project()).turnstileSiteKey).toBe('llave')
  })

  test('whoever signs in books, and the link of the e-mail still changes the appointment', async () => {
    const answer = await book(await enter('marta'))
    expect(answer.body.outcome).toBe('booked')
    const token = manageToken(w, 'marta@example.com')
    const moved = await w.api('/api/manage/move', { token, startsAt: friday('08:00') })
    expect(moved.body.appointment.startsAt).toBe(friday('08:00'))
    expect((await w.api('/api/manage/cancel', { token })).body.appointment.status).toBe('canceled')
  })
})

describe('a Google account over a mailbox that Google does not run', () => {
  test('enters, books and comes back as any other', async () => {
    const answer = await googleSignIn(w, 'client', 'julian')
    expect(answer.body).toMatchObject({
      me: { emailHint: 'ju•••@example.org', googleName: 'Julián Prueba', person: null },
      person: null,
    })
    const headers = cookies(answer)
    expect((await book(headers)).body.outcome).toBe('booked')
    expect((await project(headers)).me?.appointments).toHaveLength(1)

    w.clock.now = friday('10:00') + DAY
    const again = await googleSignIn(w, 'client', 'julian')
    expect(again.body.me).toMatchObject({ person: { name: 'Julián Prueba' }, needsConsent: false })
    const {
      person: _,
      consentVersion: __,
      ...visit
    } = first({ startsAt: friday('08:00') + 7 * DAY })
    expect((await book(cookies(again), visit)).body.outcome).toBe('booked')
    expect(await w.db`SELECT 1 FROM alendly.contacts`).toHaveLength(1)
  })

  test('opens nothing of another account with the same address', async () => {
    // Both entered before any of them booked.
    w.fake.accounts.otro = { ...w.fake.accounts.julian!, name: 'Otra persona' }
    const late = await enter('otro')
    await book(await enter('julian'))
    expect((await project(late)).me).toBeNull()
    expect((await book(late, first({ startsAt: friday('08:00') }))).body.error).toBe(
      'session_expired',
    )
    const answer = await googleSignIn(w, 'client', 'otro')
    expect(answer).toMatchObject({ status: 403, body: { error: 'account_not_trusted' } })
    expect(answer.headers.getSetCookie().join()).not.toContain('alendly_visitor')
  })

  test('does not enter if its owner never proved the address', async () => {
    w.fake.accounts.julian!.email_verified = false
    expect((await googleSignIn(w, 'client', 'julian')).body.error).toBe('account_not_trusted')
  })

  test('does not open what somebody booked by typing that address', async () => {
    await googleOnly(false)
    await bookAsNew(w, {
      person: { name: 'Julián', email: 'julian@example.org', phone: '3000000002' },
    })
    await googleOnly(true)
    expect((await googleSignIn(w, 'client', 'julian')).body.error).toBe('account_not_trusted')
  })

  test('only fills in the form once there is one again', async () => {
    const headers = await enter('julian')
    await book(headers)
    await googleOnly(false)
    expect((await project(headers)).me).toBeNull()
    expect((await googleSignIn(w, 'client', 'julian')).body).toEqual({
      me: null,
      person: { name: 'Julián Prueba', email: 'julian@example.org' },
    })
  })

  test('is known by a fingerprint, never by the number Google gives it', async () => {
    w.fake.accounts.julian!.sub = '108204268033311374519'
    await book(await enter('julian'))
    await book(await enter('marta'), first({ startsAt: friday('08:00') }))
    const rows = await w.db<{ google_fp: string | null }[]>`
      SELECT google_fp FROM alendly.contacts ORDER BY google_fp`
    expect(rows.map((row) => typeof row.google_fp)).toEqual(['string', 'object'])
    expect(rows[0]!.google_fp).not.toContain('108204268033311374519')
  })
})

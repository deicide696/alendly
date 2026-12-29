import { beforeEach, describe, expect, test } from 'vitest'
import { withServices } from '../src/worker/services.ts'
import { friday, MIN } from './database.ts'
import {
  bookAsNew,
  bookingBody,
  cookies,
  createWorld,
  googleSignIn,
  lastCode,
  signInClient,
  signInHost,
  type Answer,
  type World,
} from './harness.ts'

const EMAIL = 'marta@example.com'
const DAY = 1440 * MIN
let w: World

beforeEach(async () => {
  w = await createWorld()
})

const me = (headers: Record<string, string>) => w.api('/api/me', undefined, { headers })
const post = (path: string, headers: Record<string, string>, body: object = {}) =>
  w.api(path, body, { headers })
/** What the page sends for somebody it knows. */
const visit = (changes: object = {}) => {
  const { person: _, consentVersion: __, ...body } = bookingBody({ startsAt: friday('08:00') })
  return { ...body, ...changes }
}

describe('a client with Google', () => {
  test('books the first time with a phone and the authorization', async () => {
    const answer = await googleSignIn(w, 'client', 'marta')
    expect(answer.body).toEqual({ signedIn: true, person: null })
    const headers = cookies(answer)
    expect((await me(headers)).body).toEqual({
      emailHint: 'ma•••@example.com',
      person: null,
      googleName: 'Marta Nuñez Prueba',
      remembered: false,
      needsConsent: true,
      canBook: { public: true, private: true },
      appointments: [],
    })

    const person = { name: 'Marta Prueba', phone: '300 000 0001' }
    expect((await post('/api/bookings', headers, visit({ person }))).body.error).toBe(
      'consent_missing',
    )
    const withoutPhone = visit({ person: { name: 'Marta Prueba' }, consentVersion: '2026-12' })
    expect((await post('/api/bookings', headers, withoutPhone)).status).toBe(400)
    const booked = await post(
      '/api/bookings',
      headers,
      visit({ person, consentVersion: '2026-12' }),
    )
    expect(booked.body.outcome).toBe('booked')
    expect(w.fake.mails.some((m) => m.to === EMAIL && m.subject.startsWith('Tu cita con'))).toBe(
      true,
    )
    expect((await me(headers)).body).toMatchObject({
      person: { name: 'Marta Prueba', phoneHint: '••• 0001' },
      needsConsent: false,
      canBook: { public: false, private: true },
    })
  })

  test('is the same person who typed the form before, and only confirms', async () => {
    const token = await bookAsNew(w)
    await w.api('/api/manage/cancel', { token })
    const headers = cookies(await googleSignIn(w, 'client', 'marta'))
    const answer = await me(headers)
    expect(answer.body).toMatchObject({ person: { name: 'Marta Prueba' }, needsConsent: false })
    expect(JSON.stringify(answer.body)).not.toMatch(/marta@example\.com|300 000|3000000/)
    expect((await post('/api/bookings', headers, visit())).body.outcome).toBe('booked')
    expect(await w.db`SELECT id FROM alendly.contacts`).toHaveLength(1)
  })

  test('a mailbox that Google does not run proves nothing: it only fills in the form', async () => {
    const answer = await googleSignIn(w, 'client', 'julian')
    expect(answer.body).toEqual({
      signedIn: false,
      person: { name: 'Julián Prueba', email: 'julian@example.org' },
    })
    expect((await me(cookies(answer))).status).toBe(401)
  })

  test('Gmail is one mailbox however it is written', async () => {
    const written = { name: 'Marta', email: 'Marta.Prueba+citas@gmail.com', phone: '3000000001' }
    await bookAsNew(w, { person: { ...written, email: written.email.toLowerCase() } })
    w.fake.accounts.gmail = { email: 'martaprueba@gmail.com', email_verified: true, name: 'M' }
    const headers = cookies(await googleSignIn(w, 'client', 'gmail'))
    expect((await me(headers)).body.appointments).toHaveLength(1)
  })
})

describe('the trip to Google', () => {
  test('asks who they are and nothing else', async () => {
    const { body } = await w.api('/api/google/sign-in', { for: 'client' })
    const asked = new URL(body.url).searchParams
    expect(asked.get('scope')).toBe('openid email profile')
    expect(asked.get('redirect_uri')).toBe('https://agenda.example.com/entrar')
    expect(asked.get('prompt')).toBe('select_account')
    expect(asked.get('code_challenge_method')).toBe('S256')
    expect(asked.has('access_type')).toBe(false)
  })

  test('ends in the browser that began it, once and within ten minutes', async () => {
    const start = await w.api('/api/google/sign-in', { for: 'client' })
    const state = new URL(start.body.url).searchParams.get('state')!
    const finish = (headers: Record<string, string>, sent = state) =>
      post('/api/google/sign-in/finish', headers, { state: sent, code: 'marta' })
    const expired = { status: 401, body: { error: 'sign_in_expired' } }
    expect(await finish({})).toMatchObject(expired)
    expect(await finish(cookies(start), 'mentira')).toMatchObject(expired)
    const other = await w.api('/api/google/sign-in', { for: 'client' })
    expect(await finish(cookies(other))).toMatchObject(expired)
    const done = await finish(cookies(start))
    expect(done.headers.getSetCookie().join()).toContain('alendly_google=;')
    w.clock.now += 10 * MIN
    expect(await finish(cookies(start))).toMatchObject(expired)
  })

  test('says so when Google does not answer, or the code is no good', async () => {
    expect((await googleSignIn(w, 'client', 'nadie')).body.error).toBe('google_unavailable')
    w.fake.failing = { google: 500 }
    expect((await googleSignIn(w, 'client', 'marta')).body.error).toBe('google_unavailable')
    delete w.env.GOOGLE_CLIENT_ID
    expect((await w.api('/api/google/sign-in', { for: 'client' })).body.error).toBe(
      'google_not_configured',
    )
  })
})

describe('the panel', () => {
  test('opens only for the accounts of the configuration', async () => {
    expect((await googleSignIn(w, 'host', 'marta')).body.error).toBe('account_not_allowed')
    await w.db`UPDATE alendly.hosts SET google_accounts = '{julian@example.org,marta@example.com}'`
    // Enabled, but Google does not vouch for that mailbox.
    expect((await googleSignIn(w, 'host', 'julian')).body.error).toBe('account_not_trusted')
    expect((await googleSignIn(w, 'host', 'laura')).body.error).toBe('account_not_allowed')
    const headers = cookies(await googleSignIn(w, 'host', 'marta'))
    const state = await w.api('/api/panel/state', undefined, { headers })
    expect(state.body.host).toMatchObject({ email: 'profesional@example.com', account: EMAIL })
  })

  test('closes at once for an account that was taken out', async () => {
    const headers = await signInHost(w)
    await w.db`UPDATE alendly.hosts SET google_accounts = '{marta@example.com}'`
    expect((await w.api('/api/panel/state', undefined, { headers })).status).toBe(401)
  })

  test('is not for a client, and the host is not one in their page', async () => {
    const client = cookies(await googleSignIn(w, 'client', 'laura'))
    expect((await w.api('/api/panel/state', undefined, { headers: client })).status).toBe(401)
    expect((await me(await signInHost(w))).status).toBe(401)
  })
})

describe('with a code', () => {
  test('a phone is enough: the code goes to the mailbox they booked with', async () => {
    await bookAsNew(w)
    for (const phone of ['300 000 0001', '(300) 000-0001', '+57 3000000001']) {
      const before = w.fake.mails.length
      const headers = await signInClient(w, EMAIL, phone)
      expect(w.fake.mails).toHaveLength(before + 1)
      expect((await me(headers)).body.person.name).toBe('Marta Prueba')
    }
  })

  test('a phone nobody booked with sends nothing and opens nothing', async () => {
    const before = w.fake.mails.length
    const { body } = await w.api('/api/access/code', { to: '300 999 9999' })
    expect(w.fake.mails).toHaveLength(before)
    const code = await withServices(w.env, w.runtime, (s) => s.vault.accessCode(body.id))
    expect((await w.api('/api/access/verify', { id: body.id, code })).status).toBe(401)
  })

  test('a phone of two people writes to the one who booked last', async () => {
    await bookAsNew(w)
    w.clock.now += MIN
    const other = { name: 'Otra Prueba', email: 'otra@example.com', phone: '3000000001' }
    await bookAsNew(w, { startsAt: friday('08:00'), person: other })
    const headers = await signInClient(w, 'otra@example.com', '3000000001')
    expect((await me(headers)).body.person.name).toBe('Otra Prueba')
  })

  test('neither a word nor a few digits', async () => {
    for (const to of ['marta', '12345', '-------', '']) {
      expect((await w.api('/api/access/code', { to })).status).toBe(400)
    }
  })
})

describe('what somebody known changes', () => {
  test('the name alone, or the phone too, and it is kept', async () => {
    const door = (
      await w.api('/api/panel/state', undefined, { headers: await signInHost(w) })
    ).body.privateUrl.split('#')[1]
    await bookAsNew(w)
    const headers = await signInClient(w, EMAIL)
    const book = (day: number, person: object) =>
      post(
        '/api/bookings',
        headers,
        visit({
          eventType: 'seguimiento',
          privateToken: door,
          startsAt: friday('08:00') + day * DAY,
          person,
        }),
      )
    expect((await book(3, { name: 'Marta Nueva' })).body.outcome).toBe('booked')
    expect((await me(headers)).body.person).toEqual({ name: 'Marta Nueva', phoneHint: '••• 0001' })
    await book(4, { name: 'Marta Nueva', phone: '300 000 0777' })
    expect((await me(headers)).body.person.phoneHint).toBe('••• 0777')
    // The new phone finds them, and the old one no longer does.
    await signInClient(w, EMAIL, '3000000777')
    const before = w.fake.mails.length
    await w.api('/api/access/code', { to: '3000000001' })
    expect(w.fake.mails).toHaveLength(before)
  })
})

describe('a device that remembers', () => {
  const remember = async (headers: Record<string, string>) =>
    cookies(await post('/api/me/remember', headers))
  const maxAge = (answer: Answer) =>
    Number(answer.headers.getSetCookie()[0]?.match(/Max-Age=(\d+)/)?.[1])

  test('lasts ninety days from the last visit, and only if they asked', async () => {
    await bookAsNew(w)
    const visitOnly = await signInClient(w, EMAIL)
    let headers = await remember(visitOnly)
    w.clock.now += 60 * DAY
    expect((await me(visitOnly)).body.error).toBe('session_expired')
    const again = await me(headers)
    expect(again.body.remembered).toBe(true)
    expect(maxAge(again)).toBe(90 * 86_400)
    headers = cookies(again)
    w.clock.now += 89 * DAY
    expect((await me(headers)).status).toBe(200)
    w.clock.now += DAY
    const ended = await me(headers)
    expect(ended.body.error).toBe('session_expired')
    // The next page does not believe that somebody is coming back.
    expect(ended.headers.getSetCookie()[0]).toMatch(/^alendly_visitor=;/)
  })

  test('is a cookie that no script reads', async () => {
    await bookAsNew(w)
    const answer = await post('/api/me/remember', await signInClient(w, EMAIL))
    const [cookie] = answer.headers.getSetCookie()
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) {
      expect(cookie).toContain(part)
    }
    expect(cookie).not.toMatch(/marta/i)
  })

  test('needs somebody who already booked', async () => {
    expect((await post('/api/me/remember', {})).status).toBe(401)
    const headers = cookies(await googleSignIn(w, 'client', 'marta'))
    expect((await post('/api/me/remember', headers)).status).toBe(401)
  })

  test('forgets here, or everywhere', async () => {
    await bookAsNew(w)
    const one = await remember(await signInClient(w, EMAIL))
    const two = await remember(await signInClient(w, EMAIL))
    const visitOnly = await signInClient(w, EMAIL)
    const here = await post('/api/me/forget', one, { everywhere: false })
    expect(cookies(here).cookie).toBe('')
    expect((await me(two)).status).toBe(200)
    await post('/api/me/forget', two, { everywhere: true })
    for (const headers of [one, two, visitOnly]) expect((await me(headers)).status).toBe(401)
  })

  test('forgets who was erased, even if they come back', async () => {
    const token = await bookAsNew(w)
    const headers = await remember(await signInClient(w, EMAIL))
    await w.api('/api/manage/cancel', { token })
    const host = await signInHost(w)
    const [contact] = await w.db<{ id: string }[]>`SELECT id FROM alendly.contacts`
    expect((await post(`/api/panel/contacts/${contact!.id}/erase`, host)).status).toBe(200)
    await bookAsNew(w, { startsAt: friday('08:00') })
    expect((await me(headers)).body.error).toBe('session_expired')
  })

  test('the page knows from the start that somebody comes back, and not who', async () => {
    w.env.ASSETS = {
      fetch: async () => new Response('<html lang="es"><head></head><body></body></html>'),
    } as never
    const page = async (headers: Record<string, string>) => {
      const { body } = await w.api('/', undefined, { headers })
      return JSON.parse(body.match(/id="project">(.*?)<\/script>/)[1])
    }
    expect(await page({})).toMatchObject({ google: true, visitor: false })
    const known = await page(await signInClient(w, EMAIL))
    expect(known.visitor).toBe(true)
    expect(JSON.stringify(known)).not.toMatch(/marta/i)
  })
})

test('the last code is of the mailbox that asked', async () => {
  await w.api('/api/access/code', { to: ' MARTA@example.com ' })
  expect(lastCode(w, EMAIL)).toMatch(/^\d{6}$/)
})

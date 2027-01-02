import { beforeEach, describe, expect, test } from 'vitest'
import type { MeAnswer, PanelClient } from '../src/shared/api.ts'
import { clean } from '../src/worker/jobs.ts'
import { withServices } from '../src/worker/services.ts'
import { MIN } from './database.ts'
import {
  bookingBody,
  cookies,
  createWorld,
  googleSignIn,
  kinds,
  openPage,
  signInClient,
  signInHost,
  type World,
} from './harness.ts'

const DAY = 1440 * MIN
const NEW = ['primera-cita', 'cita-para-dos']
const THEIRS = ['seguimiento', 'cita-para-dos']
const MARTA = { name: 'Marta', phone: '300 000 0001' }
const SESSION = 'session_expired'
type Headers = Record<string, string>
let w: World

const googleOnly = (on: boolean) => w.db`
  UPDATE alendly.projects SET settings = jsonb_set(settings, '{googleOnly}', ${w.db.json(on)})`

beforeEach(async () => {
  w = await createWorld()
  await googleOnly(true)
})

const panel = async (path: string, body?: unknown) =>
  w.api(`/api/panel/clients${path}`, body, { headers: await signInHost(w) })
const list = async (): Promise<PanelClient[]> => (await panel('')).body.clients
/** The professional writes somebody down. Returns what the panel shows of everybody. */
const write = async (people: object | object[], page = ''): Promise<PanelClient[]> =>
  (await panel('', { page, people: [people].flat() })).body.clients
const tokenOf = (client: PanelClient | undefined) => client!.link!.split('#')[1]!
const enter = async (account: string) => cookies(await googleSignIn(w, 'client', account))
const open = (headers: Headers, token: string, more: object = {}) =>
  w.api('/api/me/invitation', { token, ...more }, { headers })
const me = async (headers: Headers) => (await openPage(w, '/', headers)).project.me!
const came = (known: MeAnswer, page = '') => known.pages.find((one) => one.page === page)!.came
const book = (headers: Headers, changes: object = {}) => {
  const body = bookingBody({ person: { name: 'Marta Prueba', phone: '300 000 0001' }, ...changes })
  return w.api('/api/bookings', body, { headers })
}

describe('the list', () => {
  test('is of the professional alone', async () => {
    const headers = await enter('marta')
    for (const body of [undefined, { page: '', people: [MARTA] }]) {
      expect((await w.api('/api/panel/clients', body, { headers })).status).toBe(401)
    }
  })

  test('shows whom they wrote down, by name, with an invitation for each', async () => {
    const clients = await write([
      { name: 'Óscar', email: 'Oscar@Example.com', minorName: 'Niño Prueba' },
      { name: 'Zoe', phone: '300 000 0009' },
      MARTA,
    ])
    expect(clients.map(({ name }) => name)).toEqual(['Marta', 'Óscar', 'Zoe'])
    expect(clients[1]).toEqual({
      id: expect.any(String),
      name: 'Óscar',
      phone: null,
      email: 'oscar@example.com',
      minorName: 'Niño Prueba',
      pages: [''],
      entered: false,
      link: expect.stringMatching(/^https:\/\/agenda\.example\.com\/invitacion#\S+\.\S+$/),
      sameAs: null,
    })
    expect(new Set(clients.map(({ link }) => link)).size).toBe(3)
  })

  test('keeps one of each, with what was written last', async () => {
    const [first] = await write(MARTA)
    // The same phone, with the code of the country, and now the e-mail too.
    const [again, ...more] = await write(
      { ...MARTA, phone: '+57 300 0000001', email: 'marta@example.com' },
      'equipos',
    )
    expect(more).toEqual([])
    expect(again).toMatchObject({ id: first!.id, link: first!.link, email: 'marta@example.com' })
    expect(again!.pages.sort()).toEqual(['', 'equipos'])
    expect(await write({ name: 'Marta Gómez', email: 'marta@example.com' })).toMatchObject([
      { id: first!.id, name: 'Marta Gómez', phone: '+57 300 0000001' },
    ])
    // Also within one list.
    expect(await write([{ name: 'Zoe', phone: '3000000009' }, MARTA, MARTA])).toHaveLength(3)
  })

  test('tells apart a family with one phone, and two people with one name', async () => {
    const people = [
      MARTA,
      { ...MARTA, name: 'Elena' },
      { ...MARTA, minorName: 'Niña Prueba' },
      { name: 'Marta', email: 'una@example.com' },
      { name: 'Marta', email: 'otra@example.com' },
    ]
    expect(await write(people)).toHaveLength(5)
    expect(await write(people)).toHaveLength(5)
  })

  test('takes only whom it can use', async () => {
    for (const body of [
      { page: '', people: [{ name: 'Marta' }] },
      { page: '', people: [] },
      { page: 'otra', people: [MARTA] },
      { people: [MARTA] },
    ]) {
      expect((await panel('', body)).status).toBe(400)
    }
    await w.db`
      UPDATE alendly.projects
         SET settings = jsonb_set(settings, '{privacy,minors}', '"not_accepted"')`
    expect((await panel('', { page: '', people: [{ ...MARTA, minorName: 'Niña' }] })).status).toBe(
      400,
    )
    expect(await list()).toEqual([])
  })

  test('is not readable in the database, and goes with the rest of the old data', async () => {
    await write({ ...MARTA, email: 'marta@example.com', minorName: 'Niña Prueba' })
    const rows = JSON.stringify(await w.db`SELECT * FROM alendly.contacts`)
    expect(rows).not.toMatch(/marta|300 000|niña/i)
    w.clock.now += 400 * DAY
    await withServices(w.env, w.runtime, clean)
    expect(await list()).toEqual([])
  })

  test('erases somebody, and their invitation with them', async () => {
    const [marta] = await write(MARTA)
    await w.api(`/api/panel/contacts/${marta!.id}/erase`, {}, { headers: await signInHost(w) })
    expect(await open(await enter('marta'), tokenOf(marta))).toMatchObject({
      status: 403,
      body: { error: 'link_expired' },
    })
  })
})

describe('the invitation', () => {
  test('makes whoever opens it a client from the first visit', async () => {
    const [marta] = await write(MARTA)
    const headers = await enter('marta')
    expect(kinds(await me(headers))).toEqual(NEW)
    const answer = await open(headers, tokenOf(marta))
    expect(answer.body.page).toBe('')
    expect(answer.body.me).toMatchObject({
      emailHint: 'ma•••@example.com',
      person: { name: 'Marta', phoneHint: '••• 0001', minorName: null },
      needsConsent: true,
    })
    expect(kinds(answer.body.me)).toEqual(THEIRS)
    expect(await list()).toMatchObject([
      { id: marta!.id, email: 'marta@example.com', entered: true, link: null },
    ])

    const { person: _, ...visit } = bookingBody({ eventType: 'seguimiento' })
    const booked = await w.api('/api/bookings', visit, { headers })
    expect(booked.body.outcome).toBe('booked')
    // From then on Google is enough, on any device.
    expect(kinds(await me(await enter('marta')))).toEqual(THEIRS)
    expect(await w.db`SELECT 1 FROM alendly.contacts`).toHaveLength(1)
  })

  test('opens once: then it is of that account alone', async () => {
    const token = tokenOf((await write(MARTA))[0])
    // Also when Google does not run the mailbox of that account.
    const headers = await enter('julian')
    await open(headers, token)
    expect((await open(headers, token)).body).toMatchObject({ page: '', me: { appointments: [] } })
    expect(kinds(await me(await enter('julian')))).toEqual(THEIRS)
    const other = await enter('marta')
    expect(await open(other, token)).toMatchObject({ status: 403, body: { error: 'link_used' } })
    expect((await me(other)).person).toBeNull()
  })

  test('says nothing to whoever did not sign in, nor to who changes it', async () => {
    const token = tokenOf((await write(MARTA))[0])
    expect(await open({}, token)).toMatchObject({ status: 401, body: { error: SESSION } })
    const headers = await enter('marta')
    for (const bad of [`${token.slice(0, -1)}-`, token.replace(/^./, 'z'), 'x']) {
      expect((await open(headers, bad)).body.error).toBe('link_expired')
    }
    expect((await list())[0]!.entered).toBe(false)
  })

  test('leads to the page they come to', async () => {
    const [marta] = await write(MARTA, 'equipos')
    const { body } = await open(await enter('marta'), tokenOf(marta))
    expect(body.page).toBe('equipos')
    expect([came(body.me), came(body.me, 'equipos')]).toEqual([false, true])
  })

  test('asks before joining an account that already has data of somebody', async () => {
    const headers = await enter('marta')
    await book(headers, { person: { name: 'Marta Prueba', phone: '300 000 0007' } })
    const token = tokenOf((await write(MARTA)).find(({ entered }) => !entered))
    expect(await open(headers, token)).toMatchObject({
      status: 409,
      body: { error: 'another_person' },
    })
    expect(kinds(await me(headers))).toEqual(NEW)

    const { body } = await open(headers, token, { join: true })
    expect(kinds(body.me)).toEqual(THEIRS)
    // What they said of themselves stays.
    expect(body.me).toMatchObject({
      person: { name: 'Marta Prueba', phoneHint: '••• 0007' },
      needsConsent: false,
      appointments: [{}],
    })
    expect(await list()).toHaveLength(1)
    expect(kinds(await me(headers))).toEqual(THEIRS)
  })

  test('of somebody without a phone leaves it to be asked', async () => {
    const [marta] = await write({ name: 'Marta', email: 'otra@example.com' })
    const headers = await enter('marta')
    expect((await open(headers, tokenOf(marta))).body.me.person.phoneHint).toBeNull()
    const { person: _, ...visit } = bookingBody({ eventType: 'seguimiento' })
    expect((await w.api('/api/bookings', visit, { headers })).body.error).toBe('invalid_body')
    expect((await book(headers, { eventType: 'seguimiento' })).body.outcome).toBe('booked')
    expect((await me(headers)).person?.phoneHint).toBe('••• 0001')
  })
})

describe('whoever enters without the invitation', () => {
  test('is known by the e-mail that was written down', async () => {
    await write({ ...MARTA, email: 'marta@example.com' })
    const answer = await googleSignIn(w, 'client', 'marta')
    expect(kinds(answer.body.me)).toEqual(THEIRS)
    expect(await list()).toMatchObject([{ entered: true, link: null }])
  })

  test('with an address that Google does not run, is the first account to enter', async () => {
    await write({ name: 'Julián', email: 'julian@example.org' })
    w.fake.accounts.otro = { ...w.fake.accounts.julian!, name: 'Otra persona' }
    expect(kinds(await me(await enter('julian')))).toEqual(THEIRS)
    expect((await googleSignIn(w, 'client', 'otro')).body.error).toBe('account_not_trusted')
  })

  test('is known in a visit that began before they were written down', async () => {
    const headers = await enter('julian')
    await write({ name: 'Julián', email: 'julian@example.org' })
    expect(kinds(await me(headers))).toEqual(THEIRS)
    expect(await list()).toMatchObject([{ entered: true }])
    expect(kinds(await me(await enter('julian')))).toEqual(THEIRS)
  })

  test('books as anybody with that phone, and only the professional is told', async () => {
    const [written] = await write({ ...MARTA, name: 'Marta Gómez' })
    const headers = await enter('marta')
    const answer = await book(headers)
    expect(answer.body.outcome).toBe('booked')
    expect(kinds(await me(headers))).toEqual(NEW)
    const clients = await list()
    const booked = clients.find(({ entered }) => entered)!
    expect(clients.find(({ id }) => id === written!.id)).toMatchObject({ sameAs: booked.id })
    expect(booked.sameAs).toBeNull()

    const { body } = await panel(`/${written!.id}/join`, { into: booked.id })
    expect(body.clients).toMatchObject([{ id: booked.id, name: 'Marta Prueba', pages: [''] }])
    expect(kinds(await me(headers))).toEqual(THEIRS)
  })

  test('does not become a client by typing the name and the phone of one', async () => {
    const headers = await enter('julian')
    await book(headers, { person: MARTA })
    await write(MARTA)
    expect(kinds(await me(headers))).toEqual(NEW)
    expect(await list()).toHaveLength(2)
  })

  test('is a client once the professional says so', async () => {
    const headers = await enter('marta')
    await book(headers)
    const [marta] = await list()
    expect(marta!.pages).toEqual([])
    const { body } = await panel(`/${marta!.id}/came`, { page: '' })
    expect(body.clients).toMatchObject([{ pages: [''], entered: true }])
    expect(kinds(await me(headers))).toEqual(THEIRS)
    expect((await panel(`/${marta!.id}/came`, { page: 'otra' })).status).toBe(400)
    expect((await panel('/nadie/came', { page: '' })).body.error).toBe('unknown_client')
    expect((await panel(`/${marta!.id}/join`, { into: marta!.id })).status).toBe(404)
  })
})

describe('a minor', () => {
  const daughter = { ...MARTA, minorName: 'Niña Prueba' }

  test('is known from the list, and their guardian says who they are once', async () => {
    const [written] = await write(daughter)
    const headers = await enter('marta')
    const { body } = await open(headers, tokenOf(written))
    expect(body.me).toMatchObject({ person: { minorName: 'Niña Prueba' }, needsConsent: true })
    const { person: _, ...visit } = bookingBody({ eventType: 'seguimiento' })
    const send = (more: object) => w.api('/api/bookings', { ...visit, ...more }, { headers })
    expect((await send({})).body.error).toBe('guardian_missing')
    expect((await send({ guardian: true })).body.outcome).toBe('booked')
    expect(await w.db`SELECT given_as FROM alendly.consents`).toEqual([{ given_as: 'guardian' }])
    expect((await me(headers)).needsConsent).toBe(false)
  })

  test('does not mix with an adult who comes with the same account', async () => {
    const headers = await enter('marta')
    await book(headers)
    const [adult] = await list()
    await panel(`/${adult!.id}/came`, { page: '' })
    const minor = (await write(daughter)).find(({ minorName }) => minorName)!
    const closed = { status: 409, body: { error: 'cannot_join' } }
    expect(await open(headers, tokenOf(minor), { join: true })).toMatchObject(closed)
    expect(await panel(`/${minor.id}/join`, { into: adult!.id })).toMatchObject(closed)
    // Nor do two people who entered, each with their account.
    await open(await enter('julian'), tokenOf(minor))
    expect(await panel(`/${minor.id}/join`, { into: adult!.id })).toMatchObject(closed)
    expect(await list()).toHaveLength(2)
  })
})

test('with codes too, the list shows nothing to whoever types an address', async () => {
  await googleOnly(false)
  await write([
    { ...MARTA, email: 'marta@example.com' },
    { name: 'Zoe', phone: '300 000 0009' },
  ])
  const typed = { eventType: 'seguimiento' }
  expect((await w.api('/api/bookings', bookingBody(typed))).body.error).toBe('unknown_event_type')
  expect((await w.api('/api/bookings', bookingBody())).body).toEqual({ outcome: 'sent' })
  // Nobody can write to somebody of whom there is only a phone, and the answer is the same.
  const sent = w.fake.mails.length
  expect((await w.api('/api/access/code', { to: '300 000 0009' })).status).toBe(200)
  expect(w.fake.mails).toHaveLength(sent)

  expect((await list()).map(({ entered }) => entered)).toEqual([false, false])
  const known = await me(await signInClient(w, 'marta@example.com', '300 000 0001'))
  expect(kinds(known)).toEqual(THEIRS)
  expect(known).toMatchObject({ person: { name: 'Marta' }, appointments: [{}] })
  expect((await list()).map(({ entered }) => entered)).toEqual([true, false])
})

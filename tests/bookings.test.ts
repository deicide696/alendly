import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { listEventTypes, type EventType } from '../src/worker/db/agenda.ts'
import {
  book,
  bookingById,
  cancel,
  HOLD,
  move,
  type NewBooking,
} from '../src/worker/db/bookings.ts'
import { connect, type Database } from '../src/worker/db/client.ts'
import { friday, MIN, openDatabase, START } from './database.ts'

/** The database as the owner sees it. */
let owner: Database
/** As the Worker does, with enough connections for many people to come at once. */
let db: Database
let project: string
let types: EventType[]
let host: string

beforeEach(async () => {
  const { db: opened, workerUrl } = await openDatabase()
  owner = opened
  db = connect(workerUrl, { max: 60 })
  project = (await owner<{ id: string }[]>`SELECT id FROM alendly.projects`)[0]!.id
  host = (await owner<{ id: string }[]>`SELECT id FROM alendly.hosts`)[0]!.id
  types = await listEventTypes(db, project)
})

afterEach(() => db.end())

function input(overrides: Partial<NewBooking> = {}): NewBooking {
  const person = crypto.randomUUID()
  return {
    id: crypto.randomUUID(),
    projectId: project,
    eventType: types[0]!,
    freeHosts: [host],
    startsAt: friday('10:00'),
    contact: {
      id: person,
      emailFp: person,
      phoneFp: person,
      googleFp: null,
      dataEnc: 'x',
      update: false,
      claimed: true,
    },
    detailsEnc: 'x',
    clientTimeZone: 'America/Bogota',
    privateLinkVersion: null,
    idempotencyKey: crypto.randomUUID(),
    consent: { version: '2026-12', givenAs: 'self' },
    maxFuture: 1,
    onLimit: 'refuse',
    reminders: [1440],
    now: START,
    ...overrides,
  }
}

const rows = (table: string, where: Record<string, string> = {}) => {
  const [column, value] = Object.entries(where)[0] ?? []
  return owner`
    SELECT * FROM ${owner(`alendly.${table}`)}
    ${column ? owner`WHERE ${owner(column)} = ${value!}` : owner``}`.then((found) => found.length)
}
const confirmed = () => rows('bookings', { status: 'confirmed' })
const settled = async (all: Promise<unknown>[]) => {
  const results = await Promise.allSettled(all)
  return {
    ok: results.filter((r) => r.status === 'fulfilled').length,
    errors: results.flatMap((r) => (r.status === 'rejected' ? [String(r.reason.message)] : [])),
  }
}

async function addHost(slug: string, priority = 2): Promise<string> {
  const id = crypto.randomUUID()
  await owner`
    INSERT INTO alendly.hosts
      (id, project_id, slug, name, email, google_accounts, time_zone, calendar)
    VALUES (${id}, ${project}, ${slug}, ${slug}, ${`${slug}@example.com`}, '{}', 'America/Bogota',
            'none')`
  await owner`
    INSERT INTO alendly.event_type_hosts (event_type_id, host_id, priority)
    VALUES (${types[0]!.id}, ${id}, ${priority})`
  return id
}

describe('at the same time', () => {
  test('60 people want the same slot and one gets it', async () => {
    const { ok, errors } = await settled(Array.from({ length: 60 }, () => book(db, input())))
    expect(ok).toBe(1)
    expect(new Set(errors)).toEqual(new Set(['slot_taken']))
    expect(await confirmed()).toBe(1)
    // The 59 who lost leave no contact, authorization or e-mail behind.
    expect(await rows('contacts')).toBe(1)
    expect(await rows('consents')).toBe(1)
    expect(await rows('jobs', { kind: 'mail_booked' })).toBe(1)
  })

  test('with two hosts, two get it', async () => {
    const other = await addHost('otra')
    const { ok } = await settled(
      Array.from({ length: 60 }, () => book(db, input({ freeHosts: [host, other] }))),
    )
    expect(ok).toBe(2)
  })

  test('one host is never booked twice through two event types', async () => {
    const pair = types.find((type) => type.slug === 'cita-para-dos')!
    const { ok } = await settled(
      Array.from({ length: 30 }, (_, i) =>
        book(
          db,
          input({
            eventType: i % 2 ? pair : types[0]!,
            startsAt: friday('10:00') + (i % 3) * 30 * MIN,
          }),
        ),
      ),
    )
    expect(ok).toBeGreaterThan(0)
    const overlaps = await owner`
      SELECT a.id FROM alendly.bookings a JOIN alendly.bookings b
          ON a.id < b.id AND a.host_id = b.host_id
         AND a.blocked_from < b.blocked_to AND a.blocked_to > b.blocked_from`
    expect(overlaps).toHaveLength(0)
  })

  test('the same request sent 30 times is one booking', async () => {
    const same = { idempotencyKey: crypto.randomUUID(), contact: input().contact, maxFuture: 5 }
    const results = await Promise.all(
      Array.from({ length: 30 }, () => book(db, input(same)).catch((e: Error) => e.message)),
    )
    expect(await confirmed()).toBe(1)
    const ids = results.flatMap((r) =>
      typeof r === 'object' && r.kind === 'booked' ? [r.booking.id] : [],
    )
    expect(ids).toHaveLength(30)
    expect(new Set(ids).size).toBe(1)
  })

  test('one person asking for 10 slots at once stays within their limit', async () => {
    const { contact } = input()
    const { ok, errors } = await settled(
      Array.from({ length: 10 }, (_, i) =>
        book(
          db,
          input({
            contact: { ...contact, id: crypto.randomUUID() },
            startsAt: friday('08:00') + i * 120 * MIN,
            maxFuture: 4,
          }),
        ),
      ),
    )
    expect(ok).toBe(4)
    expect(new Set(errors)).toEqual(new Set(['limit_reached']))
  })

  test('moving two bookings to the same hole leaves one of them where it was', async () => {
    const a = await book(db, input({ startsAt: friday('08:00') }))
    const b = await book(db, input({ startsAt: friday('10:00') }))
    if (a.kind !== 'booked' || b.kind !== 'booked') throw new Error()
    const options = { by: 'client' as const, reminders: [], now: START }
    const { ok, errors } = await settled([
      move(db, a.booking, friday('12:00'), options),
      move(db, b.booking, friday('12:00'), options),
    ])
    expect(ok).toBe(1)
    expect(errors).toEqual(['slot_taken'])
  })
})

describe('the database has the last word', () => {
  const raw = (id: string, from: number, to: number) => db`
    INSERT INTO alendly.bookings (id, project_id, event_type_id, host_id, starts_at, ends_at,
      blocked_from, blocked_to, status, client_time_zone, idempotency_key, change_id, created_at,
      updated_at)
    VALUES (${id}, ${project}, ${types[0]!.id}, ${host}, ${from}, ${to}, ${from}, ${to},
      'confirmed', 'UTC', ${id}, ${id}, ${START}, ${START})`

  test('a constraint refuses an overlap written by hand', async () => {
    await raw('a', 1000, 2000)
    await expect(raw('b', 1999, 3000)).rejects.toThrow('bookings_no_overlap')
    await raw('c', 2000, 3000)
    await expect(
      db`UPDATE alendly.bookings SET blocked_from = 1500 WHERE id = 'c'`,
    ).rejects.toThrow('bookings_no_overlap')
  })

  test('60 overlaps written by hand at the same time leave one', async () => {
    const { ok } = await settled(
      Array.from({ length: 60 }, (_, i) => raw(`r${i}`, 1000 + i, 2000 + i)),
    )
    expect(ok).toBe(1)
    expect(await confirmed()).toBe(1)
  })

  test('a canceled booking frees its time, and cannot come back over another', async () => {
    await raw('a', 1000, 2000)
    await db`UPDATE alendly.bookings SET status = 'canceled' WHERE id = 'a'`
    await raw('b', 1000, 2000)
    await expect(
      db`UPDATE alendly.bookings SET status = 'confirmed' WHERE id = 'a'`,
    ).rejects.toThrow('bookings_no_overlap')
  })

  test('the text of an authorization never changes', async () => {
    await expect(owner`UPDATE alendly.consent_texts SET body = 'otro'`).rejects.toThrow(
      'consent_text_is_final',
    )
  })
})

describe('buffers', () => {
  test('two bookings keep the time between them', async () => {
    await book(db, input({ startsAt: friday('08:00') })) // 50 minutes and 15 after
    await expect(book(db, input({ startsAt: friday('09:00') }))).rejects.toThrow('slot_taken')
    await book(db, input({ startsAt: friday('09:05') }))
    expect(await confirmed()).toBe(2)
  })
})

describe('turns', () => {
  test('are shared out one by one', async () => {
    const other = await addHost('otra')
    for (let i = 0; i < 10; i++) {
      await book(
        db,
        input({
          freeHosts: [host, other],
          startsAt: friday('08:00') + i * 1440 * MIN,
          now: START + i,
        }),
      )
    }
    const turns = await owner`SELECT count(*) AS n FROM alendly.bookings GROUP BY host_id`
    expect(turns.map((turn) => turn.n)).toEqual([5, 5])
  })

  test('priority goes first, and the backup takes what is left', async () => {
    const main = await addHost('titular', 3)
    const both = { freeHosts: [host, main] }
    const first = await book(db, input(both))
    const second = await book(db, input(both))
    expect([first, second]).toMatchObject([
      { booking: { host_id: main } },
      { booking: { host_id: host } },
    ])
  })

  test('in equal shares, whoever is 3 ahead waits', async () => {
    const other = await addHost('otra')
    await owner`UPDATE alendly.event_types SET assignment = 'equal'`
    for (let i = 0; i < 3; i++) {
      await book(db, input({ startsAt: friday('08:00') + i * 1440 * MIN }))
    }
    const next = { startsAt: friday('08:00') + 5 * 1440 * MIN }
    await expect(book(db, input(next))).rejects.toThrow('slot_taken')
    const booked = await book(db, input({ ...next, freeHosts: [host, other] }))
    expect(booked.kind === 'booked' && booked.booking.host_id).toBe(other)
  })
})

describe('changes', () => {
  test('a move keeps the host, replaces the reminder and queues its notices', async () => {
    const booked = await book(db, input())
    if (booked.kind !== 'booked') throw new Error()
    const moved = await move(db, booked.booking, friday('08:00'), {
      by: 'client',
      reminders: [1440],
      now: START + 1,
    })
    expect(moved).toMatchObject({ starts_at: friday('08:00'), revision: 2, host_id: host })
    const reminders = await owner`
      SELECT revision, run_at FROM alendly.jobs WHERE kind = 'reminder' ORDER BY revision`
    expect(reminders.at(-1)).toEqual({ revision: 2, run_at: friday('08:00') - 1440 * MIN })
  })

  test('a move over something stale does nothing', async () => {
    const booked = await book(db, input())
    if (booked.kind !== 'booked') throw new Error()
    const options = { by: 'client' as const, reminders: [], now: START }
    await move(db, booked.booking, friday('08:00'), options)
    await expect(move(db, booked.booking, friday('12:00'), options)).rejects.toThrow(
      'booking_changed',
    )
    expect(await rows('jobs', { kind: 'mail_moved' })).toBe(1)
  })

  test('canceling twice writes to people once and frees the slot', async () => {
    const booked = await book(db, input())
    if (booked.kind !== 'booked') throw new Error()
    await cancel(db, booked.booking, { by: 'client', now: START })
    await cancel(db, booked.booking, { by: 'client', now: START })
    expect(await rows('jobs', { kind: 'mail_canceled' })).toBe(1)
    expect(await bookingById(db, booked.booking.id)).toMatchObject({ status: 'canceled' })
    await book(db, input())
  })
})

describe('somebody unproven who is at their limit', () => {
  test('makes no booking, and the slot stays busy for a while', async () => {
    const { contact } = input()
    await book(db, input({ contact }))
    const again = input({
      contact: { ...contact, id: crypto.randomUUID() },
      startsAt: friday('08:00'),
      onLimit: 'hold',
    })
    expect(await book(db, again)).toEqual({ kind: 'held' })
    expect(await confirmed()).toBe(1)
    expect(await rows('jobs', { kind: 'mail_limit' })).toBe(1)
    expect(await rows('consents')).toBe(1)

    const slot = { startsAt: friday('08:00') }
    await expect(book(db, input(slot))).rejects.toThrow('slot_taken')
    await book(db, input({ ...slot, now: START + HOLD }))
    expect(await confirmed()).toBe(2)
  })
})

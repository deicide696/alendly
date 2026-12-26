import { beforeEach, describe, expect, test } from 'vitest'
import { listEventTypes, type EventType } from '../src/worker/db/agenda.ts'
import {
  book,
  bookingById,
  cancel,
  HOLD,
  move,
  type NewBooking,
} from '../src/worker/db/bookings.ts'
import type { Database } from '../src/worker/env.ts'
import { friday, MIN, openDatabase, START } from './database.ts'

let db: Database
let project: string
let types: EventType[]
let host: string

beforeEach(async () => {
  db = await openDatabase()
  project = (await db.prepare('SELECT id FROM projects').first<string>('id'))!
  host = (await db.prepare('SELECT id FROM hosts').first<string>('id'))!
  types = await listEventTypes(db, project)
})

function input(overrides: Partial<NewBooking> = {}): NewBooking {
  const person = crypto.randomUUID()
  return {
    id: crypto.randomUUID(),
    projectId: project,
    eventType: types[0]!,
    freeHosts: [host],
    startsAt: friday('10:00'),
    contact: { id: person, emailFp: person, dataEnc: 'x', update: false },
    detailsEnc: 'x',
    clientTimeZone: 'America/Bogota',
    idempotencyKey: crypto.randomUUID(),
    consent: { version: '2026-12', givenAs: 'self' },
    maxFuture: 1,
    onLimit: 'refuse',
    reminders: [1440],
    now: START,
    ...overrides,
  }
}

const count = async (sql: string) => (await db.prepare(sql).first<number>('n'))!
const confirmed = () => count("SELECT count(*) AS n FROM bookings WHERE status = 'confirmed'")
const settled = async (all: Promise<unknown>[]) => {
  const results = await Promise.allSettled(all)
  return {
    ok: results.filter((r) => r.status === 'fulfilled').length,
    errors: results.flatMap((r) => (r.status === 'rejected' ? [String(r.reason.message)] : [])),
  }
}

async function addHost(slug: string, priority = 2): Promise<string> {
  const id = crypto.randomUUID()
  await db.batch([
    db
      .prepare(
        `INSERT INTO hosts (id, project_id, slug, name, email, time_zone, calendar)
         VALUES (?1, ?2, ?3, ?3, ?3 || '@example.com', 'America/Bogota', 'none')`,
      )
      .bind(id, project, slug),
    db
      .prepare('INSERT INTO event_type_hosts (event_type_id, host_id, priority) VALUES (?, ?, ?)')
      .bind(types[0]!.id, id, priority),
  ])
  return id
}

describe('at the same time', () => {
  test('60 people want the same slot and one gets it', async () => {
    const { ok, errors } = await settled(Array.from({ length: 60 }, () => book(db, input())))
    expect(ok).toBe(1)
    expect(new Set(errors)).toEqual(new Set(['slot_taken']))
    expect(await confirmed()).toBe(1)
    // The 59 who lost leave no contact, authorization or e-mail behind.
    expect(await count('SELECT count(*) AS n FROM contacts')).toBe(1)
    expect(await count('SELECT count(*) AS n FROM consents')).toBe(1)
    expect(await count("SELECT count(*) AS n FROM jobs WHERE kind = 'mail_booked'")).toBe(1)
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
    const overlaps = await count(
      `SELECT count(*) AS n FROM bookings a JOIN bookings b
         ON a.id < b.id AND a.host_id = b.host_id
        AND a.blocked_from < b.blocked_to AND a.blocked_to > b.blocked_from`,
    )
    expect(overlaps).toBe(0)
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
  const raw = (id: string, from: number, to: number, status = 'confirmed') =>
    db
      .prepare(
        `INSERT INTO bookings (id, project_id, event_type_id, host_id, starts_at, ends_at,
           blocked_from, blocked_to, status, held_until, client_time_zone, idempotency_key,
           change_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5, ?6, ?7, ?8, 'UTC', ?1, ?1, ?9, ?9)`,
      )
      .bind(
        id,
        project,
        types[0]!.id,
        host,
        from,
        to,
        status,
        status === 'held' ? START + 100 : null,
        START,
      )
      .run()

  test('a trigger refuses an overlap written by hand', async () => {
    await raw('a', 1000, 2000)
    await expect(raw('b', 1999, 3000)).rejects.toThrow('slot_taken')
    await raw('c', 2000, 3000)
    await expect(
      db.prepare("UPDATE bookings SET blocked_from = 1500 WHERE id = 'c'").run(),
    ).rejects.toThrow('slot_taken')
  })

  test('a canceled booking frees its time, and cannot come back over another', async () => {
    await raw('a', 1000, 2000)
    await db.prepare("UPDATE bookings SET status = 'canceled' WHERE id = 'a'").run()
    await raw('b', 1000, 2000)
    await expect(
      db.prepare("UPDATE bookings SET status = 'confirmed' WHERE id = 'a'").run(),
    ).rejects.toThrow('slot_taken')
  })

  test('the text of an authorization never changes', async () => {
    await expect(db.prepare("UPDATE consent_texts SET body = 'otro'").run()).rejects.toThrow(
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
    const { results } = await db
      .prepare('SELECT count(*) AS n FROM bookings GROUP BY host_id')
      .all<{ n: number }>()
    expect(results.map((r) => r.n)).toEqual([5, 5])
  })

  test('priority goes first, and the backup takes what is left', async () => {
    const main = await addHost('titular', 3)
    const both = { freeHosts: [host, main] }
    await book(db, input(both))
    await book(db, input(both))
    const order = await db
      .prepare('SELECT host_id FROM bookings ORDER BY rowid')
      .all<{ host_id: string }>()
    expect(order.results.map((r) => r.host_id)).toEqual([main, host])
  })

  test('in equal shares, whoever is 3 ahead waits', async () => {
    const other = await addHost('otra')
    await db.prepare("UPDATE event_types SET assignment = 'equal'").run()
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
    const { results } = await db
      .prepare("SELECT revision, run_at FROM jobs WHERE kind = 'reminder' ORDER BY revision")
      .all()
    expect(results.at(-1)).toEqual({ revision: 2, run_at: friday('08:00') - 1440 * MIN })
  })

  test('a move over something stale does nothing', async () => {
    const booked = await book(db, input())
    if (booked.kind !== 'booked') throw new Error()
    const options = { by: 'client' as const, reminders: [], now: START }
    await move(db, booked.booking, friday('08:00'), options)
    await expect(move(db, booked.booking, friday('12:00'), options)).rejects.toThrow(
      'booking_changed',
    )
    expect(await count("SELECT count(*) AS n FROM jobs WHERE kind = 'mail_moved'")).toBe(1)
  })

  test('canceling twice writes to people once and frees the slot', async () => {
    const booked = await book(db, input())
    if (booked.kind !== 'booked') throw new Error()
    await cancel(db, booked.booking, { by: 'client', now: START })
    await cancel(db, booked.booking, { by: 'client', now: START })
    expect(await count("SELECT count(*) AS n FROM jobs WHERE kind = 'mail_canceled'")).toBe(1)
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
    expect(await count("SELECT count(*) AS n FROM jobs WHERE kind = 'mail_limit'")).toBe(1)
    expect(await count('SELECT count(*) AS n FROM consents')).toBe(1)

    const slot = { startsAt: friday('08:00') }
    await expect(book(db, input(slot))).rejects.toThrow('slot_taken')
    await book(db, input({ ...slot, now: START + HOLD }))
    expect(await confirmed()).toBe(2)
  })
})

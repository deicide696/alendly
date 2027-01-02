import { MINUTE } from '../../shared/slots.ts'
import { ApiError } from '../errors.ts'
import type { EventType } from './agenda.ts'
import { oneAtATime, type Database, type Transaction } from './client.ts'

export type BookingStatus = 'confirmed' | 'canceled' | 'held'

export interface Booking {
  id: string
  project_id: string
  event_type_id: string
  host_id: string
  contact_id: string | null
  starts_at: number
  ends_at: number
  blocked_from: number
  blocked_to: number
  status: BookingStatus
  canceled_by: 'client' | 'host' | 'calendar' | null
  moved_by: 'client' | 'host' | 'calendar' | null
  /** Of the private link it came through; `null` for the public page. */
  private_link_version: number | null
  client_time_zone: string
  details_enc: string | null
  meeting_enc: string | null
  revision: number
  synced_revision: number
  updated_at: number
}

/** What a booking keeps encrypted. */
export interface BookingDetails {
  name: string
  email: string
  phone: string
  /** The minor the appointment is for, when a guardian books it. */
  minorName?: string
  companionEmail?: string
}

/** A slot held without an appointment is free again after this long. */
export const HOLD = 120 * MINUTE

export interface NewBooking {
  id: string
  projectId: string
  eventType: EventType
  /** Hosts whose hours and calendar were just read as free at that time. */
  freeHosts: string[]
  startsAt: number
  contact: {
    id: string
    emailFp: string
    phoneFp: string
    googleFp: string | null
    dataEnc: string
    update: boolean
    /** Whoever books proved to be them. */
    claimed: boolean
  }
  detailsEnc: string
  clientTimeZone: string
  privateLinkVersion: number | null
  idempotencyKey: string
  consent: { version: string; givenAs: 'self' | 'guardian' } | null
  maxFuture: number
  /**
   * What to do when the person already has all the bookings they may have. 'refuse' tells them, so
   * it is only for somebody who proved the mailbox is theirs. 'hold' makes no appointment but keeps
   * the slot busy for a while and writes to the mailbox: the page behaves as always, and nobody
   * learns from it whether that address belongs to a client.
   */
  onLimit: 'refuse' | 'hold'
  reminders: number[]
  now: number
}

export type BookResult = { kind: 'booked'; booking: Booking } | { kind: 'held' }

/**
 * Books in one transaction. The bookings of a project are written one at a time, so the host in
 * turn, the free slot and the limit are decided on what is really there: two requests at the same
 * moment can never both win.
 */
export async function book(db: Database, input: NewBooking): Promise<BookResult> {
  const { eventType: et, contact, now } = input
  const endsAt = input.startsAt + et.durationMin * MINUTE
  const blockedFrom = input.startsAt - et.bufferBeforeMin * MINUTE
  const blockedTo = endsAt + et.bufferAfterMin * MINUTE

  const booking = await writeBookings(db, input.projectId, now, async (tx) => {
    const results = await Promise.all([
      contact.update
        ? tx`
            UPDATE alendly.contacts
               SET data_enc = ${contact.dataEnc}, phone_fp = ${contact.phoneFp}, updated_at = ${now}
             WHERE id = ${contact.id}`
        : tx`
            INSERT INTO alendly.contacts
              (id, project_id, email_fp, phone_fp, google_fp, data_enc, claimed, created_at,
               updated_at)
            VALUES (${contact.id}, ${input.projectId}, ${contact.emailFp}, ${contact.phoneFp},
                    ${contact.googleFp}, ${contact.dataEnc}, ${contact.claimed}, ${now}, ${now})
            ON CONFLICT DO NOTHING`,
      tx`
        WITH
        person AS (
          SELECT id FROM alendly.contacts
           WHERE project_id = ${input.projectId} AND email_fp = ${contact.emailFp}),
        future AS (
          SELECT count(*) < ${input.maxFuture}::int AS fits
            FROM alendly.bookings b JOIN alendly.event_types t ON t.id = b.event_type_id
           WHERE b.contact_id = (SELECT id FROM person) AND t.page = ${et.page}
             AND b.status = 'confirmed' AND b.starts_at > ${now}),
        load AS (
          SELECT eh.host_id, eh.priority, et.assignment,
                 count(b.id) AS total, max(b.created_at) AS last_at
            FROM alendly.event_types et
            JOIN alendly.event_type_hosts eh ON eh.event_type_id = et.id
            JOIN alendly.hosts h ON h.id = eh.host_id AND h.active
            LEFT JOIN alendly.bookings b
              ON b.event_type_id = et.id AND b.host_id = eh.host_id
             AND b.status = 'confirmed' AND b.created_at >= et.rotation_since
           WHERE et.id = ${et.id} AND et.project_id = ${input.projectId} AND et.active
           GROUP BY eh.host_id, eh.priority, et.assignment),
        ranked AS (SELECT load.*, total - min(total) OVER () AS ahead FROM load)
        INSERT INTO alendly.bookings (
          id, project_id, event_type_id, host_id, contact_id, starts_at, ends_at,
          blocked_from, blocked_to, status, held_until, client_time_zone, private_link_version,
          details_enc, idempotency_key, change_id, created_at, updated_at)
        SELECT ${input.id}, ${input.projectId}, ${et.id}, r.host_id,
               CASE WHEN fits THEN (SELECT id FROM person) END,
               ${input.startsAt}::bigint, ${endsAt}::bigint,
               ${blockedFrom}::bigint, ${blockedTo}::bigint,
               CASE WHEN fits THEN 'confirmed' ELSE 'held' END,
               CASE WHEN NOT fits THEN ${now + HOLD}::bigint END,
               ${input.clientTimeZone}, ${input.privateLinkVersion}::int,
               CASE WHEN fits THEN ${input.detailsEnc} END,
               ${input.idempotencyKey}, ${input.id}, ${now}::bigint, ${now}::bigint
          FROM ranked r, future
         WHERE r.host_id = ANY (${input.freeHosts})
           AND (fits OR ${input.onLimit === 'hold'}::boolean)
           AND (r.assignment = 'availability' OR r.ahead < 3)
           AND NOT EXISTS (
             SELECT 1 FROM alendly.bookings b
              WHERE b.host_id = r.host_id AND b.status <> 'canceled'
                AND b.blocked_to > ${blockedFrom} AND b.blocked_from < ${blockedTo})
         ORDER BY CASE WHEN r.assignment = 'equal' THEN r.total END,
                  r.priority DESC, r.last_at NULLS FIRST, random()
         LIMIT 1
        ON CONFLICT (project_id, idempotency_key) DO NOTHING`,
      ...(input.consent
        ? [
            tx`
              INSERT INTO alendly.consents
                (id, project_id, contact_id, booking_id, version, given_as, created_at)
              SELECT gen_random_uuid(), project_id, contact_id, id, ${input.consent.version},
                     ${input.consent.givenAs}, created_at
                FROM alendly.bookings WHERE id = ${input.id} AND status = 'confirmed'`,
          ]
        : []),
      queueAfterChange(tx, input.id, input.id, ['calendar', 'mail_booked', 'host_booked']),
      queueReminders(tx, input.id, input.id, input.reminders),
      // About the next appointment they have, which is why there was no room for another.
      tx`
        INSERT INTO alendly.jobs (id, project_id, kind, booking_id, run_at)
        SELECT gen_random_uuid(), held.project_id, 'mail_limit', b.id, held.updated_at
          FROM alendly.bookings held
          JOIN alendly.contacts c
            ON c.project_id = held.project_id AND c.email_fp = ${contact.emailFp}
          JOIN alendly.bookings b
            ON b.contact_id = c.id AND b.status = 'confirmed' AND b.starts_at > ${now}
          JOIN alendly.event_types t ON t.id = b.event_type_id AND t.page = ${et.page}
         WHERE held.id = ${input.id} AND held.status = 'held'
         ORDER BY b.starts_at LIMIT 1`,
      // A first contact whose slot was already gone leaves nothing behind.
      tx`
        DELETE FROM alendly.contacts WHERE id = ${contact.id} AND created_at = ${now}
           AND NOT EXISTS (SELECT 1 FROM alendly.bookings WHERE contact_id = ${contact.id})`,
      bookingByKey(tx, input.projectId, input.idempotencyKey),
    ])
    return (results.at(-1) as Booking[])[0]
  })
  if (booking) return booking.status === 'held' ? { kind: 'held' } : { kind: 'booked', booking }

  if (input.onLimit === 'refuse') {
    const taken = await countFuture(db, input.projectId, contact.emailFp, et.page, now)
    if (taken >= input.maxFuture) throw new ApiError(409, 'limit_reached')
  }
  throw new ApiError(409, 'slot_taken')
}

/** What the same request already did, if it came before. */
export async function bookingOfRequest(
  db: Database,
  projectId: string,
  idempotencyKey: string,
): Promise<Booking | null> {
  const [booking] = await bookingByKey(db, projectId, idempotencyKey)
  return booking ?? null
}

function bookingByKey(db: Database | Transaction, projectId: string, idempotencyKey: string) {
  return db<Booking[]>`
    SELECT * FROM alendly.bookings
     WHERE project_id = ${projectId} AND idempotency_key = ${idempotencyKey}`
}

async function countFuture(
  db: Database,
  projectId: string,
  emailFp: string,
  page: string,
  now: number,
): Promise<number> {
  const [row] = await db<{ n: number }[]>`
    SELECT count(*) AS n
      FROM alendly.bookings b
      JOIN alendly.contacts c ON c.id = b.contact_id
      JOIN alendly.event_types t ON t.id = b.event_type_id
     WHERE c.project_id = ${projectId} AND c.email_fp = ${emailFp} AND t.page = ${page}
       AND b.status = 'confirmed' AND b.starts_at > ${now}`
  return row!.n
}

/** Moves a booking, which keeps its host. */
export async function move(
  db: Database,
  booking: Booking,
  startsAt: number,
  options: { by: 'client' | 'host' | 'calendar'; reminders: number[]; now: number },
): Promise<Booking> {
  const changeId = crypto.randomUUID()
  const shift = startsAt - booking.starts_at
  const kinds =
    options.by === 'calendar'
      ? ['mail_moved']
      : options.by === 'host'
        ? ['calendar', 'mail_moved']
        : ['calendar', 'mail_moved', 'host_moved']

  const moved = await writeBookings(db, booking.project_id, options.now, async (tx) => {
    const [[row]] = await Promise.all([
      tx<Booking[]>`
        UPDATE alendly.bookings
           SET starts_at = starts_at + ${shift}, ends_at = ends_at + ${shift},
               blocked_from = blocked_from + ${shift}, blocked_to = blocked_to + ${shift},
               revision = revision + 1, change_id = ${changeId}, updated_at = ${options.now},
               moved_by = ${options.by},
               synced_revision = CASE WHEN ${options.by === 'calendar'}::boolean
                                      THEN revision + 1 ELSE synced_revision END
         WHERE id = ${booking.id} AND status = 'confirmed' AND revision = ${booking.revision}
        RETURNING *`,
      queueAfterChange(tx, booking.id, changeId, kinds),
      queueReminders(tx, booking.id, changeId, options.reminders),
    ])
    return row
  })
  if (!moved) throw new ApiError(409, 'booking_changed')
  return moved
}

/** Cancels once: a second call finds nothing to do and answers the same. */
export async function cancel(
  db: Database,
  booking: Booking,
  options: { by: 'client' | 'host' | 'calendar'; now: number },
): Promise<void> {
  const changeId = crypto.randomUUID()
  const kinds =
    options.by === 'calendar'
      ? ['mail_canceled']
      : options.by === 'host'
        ? ['calendar', 'mail_canceled']
        : ['calendar', 'mail_canceled', 'host_canceled']
  await db.begin((tx) => [
    tx`
      UPDATE alendly.bookings
         SET status = 'canceled', canceled_by = ${options.by}, revision = revision + 1,
             change_id = ${changeId}, updated_at = ${options.now}
       WHERE id = ${booking.id} AND status = 'confirmed'`,
    queueAfterChange(tx, booking.id, changeId, kinds),
  ])
}

/** Jobs of a change, queued in its own transaction and only if the change happened. */
function queueAfterChange(tx: Transaction, bookingId: string, changeId: string, kinds: string[]) {
  return tx`
    INSERT INTO alendly.jobs (id, project_id, kind, booking_id, host_id, revision, run_at)
    SELECT gen_random_uuid(), b.project_id, k.kind, b.id, b.host_id, b.revision, b.updated_at
      FROM alendly.bookings b, unnest(${kinds}::text[]) WITH ORDINALITY AS k (kind, turn)
     WHERE b.id = ${bookingId} AND b.change_id = ${changeId} AND b.status <> 'held'
     ORDER BY k.turn`
}

/** One reminder per lead time, in minutes, that is still ahead. */
function queueReminders(tx: Transaction, bookingId: string, changeId: string, leads: number[]) {
  return tx`
    INSERT INTO alendly.jobs (id, project_id, kind, booking_id, host_id, revision, run_at)
    SELECT gen_random_uuid(), b.project_id, 'reminder', b.id, b.host_id, b.revision,
           b.starts_at - lead * ${MINUTE}::bigint
      FROM alendly.bookings b, unnest(${leads}::bigint[]) AS lead
     WHERE b.id = ${bookingId} AND b.change_id = ${changeId} AND b.status = 'confirmed'
       AND b.starts_at - lead * ${MINUTE}::bigint > b.updated_at`
}

/**
 * A transaction that takes up time of a host. One at a time in each project, and with the held slots
 * whose time ran out already gone.
 */
async function writeBookings<T>(
  db: Database,
  projectId: string,
  now: number,
  write: (tx: Transaction) => Promise<T>,
): Promise<T> {
  try {
    return (await db.begin(async (tx) => {
      const [, , result] = await Promise.all([
        // Sent right away, so they go before whatever write() sends.
        oneAtATime(tx, projectId).execute(),
        tx`
          DELETE FROM alendly.bookings
           WHERE project_id = ${projectId} AND status = 'held' AND held_until <= ${now}`.execute(),
        write(tx),
      ])
      return result
    })) as T
  } catch (error) {
    // The constraint of the bookings table has the last word.
    if ((error as { constraint_name?: string }).constraint_name === 'bookings_no_overlap') {
      throw new ApiError(409, 'slot_taken')
    }
    throw error
  }
}

export async function bookingById(db: Database, id: string): Promise<Booking | null> {
  const [booking] = await db<Booking[]>`
    SELECT * FROM alendly.bookings WHERE id = ${id} AND status <> 'held'`
  return booking ?? null
}

export async function bookingsOfContact(
  db: Database,
  contactId: string,
  now: number,
): Promise<Booking[]> {
  return db<Booking[]>`
    SELECT * FROM alendly.bookings
     WHERE contact_id = ${contactId} AND status = 'confirmed' AND ends_at > ${now}
     ORDER BY starts_at LIMIT 50`
}

export type PastTime = Pick<Booking, 'event_type_id' | 'starts_at' | 'client_time_zone'>

/** When somebody's last appointments of each page were, the ones ahead too. */
export async function lastTimes(db: Database, contactId: string): Promise<PastTime[]> {
  return db<PastTime[]>`
    SELECT event_type_id, starts_at, client_time_zone FROM (
      SELECT b.*, row_number() OVER (PARTITION BY t.page ORDER BY b.starts_at DESC) AS turn
        FROM alendly.bookings b JOIN alendly.event_types t ON t.id = b.event_type_id
       WHERE b.contact_id = ${contactId} AND b.status = 'confirmed') AS last
     WHERE turn <= 6 ORDER BY starts_at DESC`
}

export interface History {
  /** Their appointments of that page that already were. */
  past: number
  last: number | null
  /** The professional wrote them down as somebody who already came. */
  before: boolean
}

export async function historyOf(
  db: Database,
  contactId: string | null,
  page: string,
  now: number,
): Promise<History> {
  const [history] = await db<History[]>`
    SELECT count(b.id) AS past, max(b.starts_at) AS last, ${page} = ANY (c.client_of) AS before
      FROM alendly.contacts c
      LEFT JOIN (alendly.bookings b
                 JOIN alendly.event_types t ON t.id = b.event_type_id AND t.page = ${page})
        ON b.contact_id = c.id AND b.status = 'confirmed' AND b.ends_at <= ${now}
     WHERE c.id = ${contactId}
     GROUP BY c.id`
  return history ?? { past: 0, last: null, before: false }
}

export async function bookingsOfHost(
  db: Database,
  hostId: string,
  range: { from: number; to: number; order: 'ASC' | 'DESC' },
): Promise<Booking[]> {
  return db<Booking[]>`
    SELECT * FROM alendly.bookings
     WHERE host_id = ${hostId} AND status <> 'held'
       AND ends_at > ${range.from} AND starts_at < ${range.to}
     ORDER BY starts_at ${range.order === 'ASC' ? db`ASC` : db`DESC`} LIMIT 500`
}

export async function saveMeeting(
  db: Database,
  id: string,
  revision: number,
  meetingEnc: string | null,
): Promise<void> {
  await db`
    UPDATE alendly.bookings
       SET synced_revision = greatest(synced_revision, ${revision}),
           meeting_enc = coalesce(${meetingEnc}, meeting_enc)
     WHERE id = ${id}`
}

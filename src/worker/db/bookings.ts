import { MINUTE } from '../../shared/slots.ts'
import type { Database } from '../env.ts'
import { ApiError } from '../errors.ts'
import type { EventType } from './agenda.ts'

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
  contact: { id: string; emailFp: string; dataEnc: string; update: boolean }
  detailsEnc: string
  clientTimeZone: string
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
 * Books in one transaction. The host in turn, the free slot and the limit are all decided inside a
 * single INSERT, so two requests at the same time can never both win.
 */
export async function book(db: Database, input: NewBooking): Promise<BookResult> {
  const { eventType: et, contact, now } = input
  const endsAt = input.startsAt + et.durationMin * MINUTE

  const statements = [
    contact.update
      ? db
          .prepare('UPDATE contacts SET data_enc = ?, updated_at = ? WHERE id = ?')
          .bind(contact.dataEnc, now, contact.id)
      : db
          .prepare(
            `INSERT INTO contacts (id, project_id, email_fp, data_enc, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5) ON CONFLICT DO NOTHING`,
          )
          .bind(contact.id, input.projectId, contact.emailFp, contact.dataEnc, now),
    db
      .prepare(
        `WITH
         person AS (SELECT id FROM contacts WHERE project_id = ?2 AND email_fp = ?3),
         future AS (
           SELECT count(*) AS n FROM bookings
            WHERE contact_id = (SELECT id FROM person) AND status = 'confirmed' AND starts_at > ?4),
         load AS (
           SELECT eh.host_id, eh.priority, et.assignment,
                  count(b.id) AS total, max(b.created_at) AS last_at
             FROM event_types et
             JOIN event_type_hosts eh ON eh.event_type_id = et.id
             JOIN hosts h ON h.id = eh.host_id AND h.active = 1
             LEFT JOIN bookings b
               ON b.event_type_id = et.id AND b.host_id = eh.host_id
              AND b.status = 'confirmed' AND b.created_at >= et.rotation_since
            WHERE et.id = ?5 AND et.project_id = ?2 AND et.active = 1
            GROUP BY eh.host_id),
         ranked AS (SELECT load.*, total - min(total) OVER () AS ahead FROM load)
         INSERT INTO bookings (
           id, project_id, event_type_id, host_id, contact_id, starts_at, ends_at,
           blocked_from, blocked_to, status, held_until, client_time_zone, details_enc,
           idempotency_key, change_id, created_at, updated_at)
         SELECT ?1, ?2, ?5, r.host_id,
                CASE WHEN future.n < ?11 THEN (SELECT id FROM person) END,
                ?6, ?7, ?8, ?9,
                CASE WHEN future.n < ?11 THEN 'confirmed' ELSE 'held' END,
                CASE WHEN future.n < ?11 THEN NULL ELSE ?12 END,
                ?13,
                CASE WHEN future.n < ?11 THEN ?14 END,
                ?15, ?1, ?4, ?4
           FROM ranked r, future
          WHERE r.host_id IN (SELECT value FROM json_each(?10))
            AND (future.n < ?11 OR ?16)
            AND (r.assignment = 'availability' OR r.ahead < 3)
            AND NOT EXISTS (
              SELECT 1 FROM bookings b
               WHERE b.host_id = r.host_id AND b.status <> 'canceled'
                 AND b.blocked_to > ?8 AND b.blocked_from < ?9
                 AND (b.held_until IS NULL OR b.held_until > ?4))
          ORDER BY CASE WHEN r.assignment = 'equal' THEN r.total END,
                   r.priority DESC, r.last_at, random()
          LIMIT 1
         ON CONFLICT (project_id, idempotency_key) DO NOTHING`,
      )
      .bind(
        input.id,
        input.projectId,
        contact.emailFp,
        now,
        et.id,
        input.startsAt,
        endsAt,
        input.startsAt - et.bufferBeforeMin * MINUTE,
        endsAt + et.bufferAfterMin * MINUTE,
        JSON.stringify(input.freeHosts),
        input.maxFuture,
        now + HOLD,
        input.clientTimeZone,
        input.detailsEnc,
        input.idempotencyKey,
        input.onLimit === 'hold' ? 1 : 0,
      ),
    ...queueAfterChange(db, input.id, input.id, ['calendar', 'mail_booked', 'host_booked'], now),
    ...queueReminders(db, input.id, input.id, input.reminders, now),
    db
      .prepare(
        `INSERT INTO jobs (id, project_id, kind, contact_id, run_at)
         SELECT ?1, b.project_id, 'mail_limit', c.id, ?2
           FROM bookings b JOIN contacts c ON c.project_id = b.project_id AND c.email_fp = ?3
          WHERE b.id = ?4 AND b.status = 'held'`,
      )
      .bind(crypto.randomUUID(), now, contact.emailFp, input.id),
    // A first contact whose slot was already gone leaves nothing behind.
    db
      .prepare(
        `DELETE FROM contacts WHERE id = ?1 AND created_at = ?2
            AND NOT EXISTS (SELECT 1 FROM bookings WHERE contact_id = ?1)`,
      )
      .bind(contact.id, now),
    db
      .prepare('SELECT * FROM bookings WHERE project_id = ? AND idempotency_key = ?')
      .bind(input.projectId, input.idempotencyKey),
  ]
  if (input.consent) {
    statements.splice(
      2,
      0,
      db
        .prepare(
          `INSERT INTO consents (id, project_id, contact_id, booking_id, version, given_as, created_at)
           SELECT ?1, project_id, contact_id, id, ?2, ?3, ?4 FROM bookings
            WHERE id = ?5 AND status = 'confirmed'`,
        )
        .bind(crypto.randomUUID(), input.consent.version, input.consent.givenAs, now, input.id),
    )
  }

  const results = await batchOrSlotTaken(db, statements)
  const booking = results.at(-1)!.results[0] as unknown as Booking | undefined
  if (booking) return booking.status === 'held' ? { kind: 'held' } : { kind: 'booked', booking }

  if (input.onLimit === 'refuse') {
    const taken = await countFuture(db, input.projectId, contact.emailFp, now)
    if (taken >= input.maxFuture) throw new ApiError(409, 'limit_reached')
  }
  throw new ApiError(409, 'slot_taken')
}

async function countFuture(
  db: Database,
  projectId: string,
  emailFp: string,
  now: number,
): Promise<number> {
  const n = await db
    .prepare(
      `SELECT count(*) AS n FROM bookings b JOIN contacts c ON c.id = b.contact_id
        WHERE c.project_id = ? AND c.email_fp = ? AND b.status = 'confirmed' AND b.starts_at > ?`,
    )
    .bind(projectId, emailFp, now)
    .first<number>('n')
  return n ?? 0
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
  const { now } = options
  const kinds =
    options.by === 'calendar'
      ? ['mail_moved']
      : options.by === 'host'
        ? ['calendar', 'mail_moved']
        : ['calendar', 'mail_moved', 'host_moved']

  const results = await batchOrSlotTaken(db, [
    db
      .prepare(
        `UPDATE bookings
            SET starts_at = starts_at + ?2, ends_at = ends_at + ?2,
                blocked_from = blocked_from + ?2, blocked_to = blocked_to + ?2,
                revision = revision + 1, change_id = ?3, updated_at = ?4,
                synced_revision = CASE WHEN ?5 THEN revision + 1 ELSE synced_revision END
          WHERE id = ?1 AND status = 'confirmed' AND revision = ?6`,
      )
      .bind(booking.id, shift, changeId, now, options.by === 'calendar' ? 1 : 0, booking.revision),
    ...queueAfterChange(db, booking.id, changeId, kinds, now),
    ...queueReminders(db, booking.id, changeId, options.reminders, now),
    db.prepare('SELECT * FROM bookings WHERE id = ?').bind(booking.id),
  ])
  if (results[0]!.meta.changes === 0) throw new ApiError(409, 'booking_changed')
  return results.at(-1)!.results[0] as unknown as Booking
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
  await db.batch([
    db
      .prepare(
        `UPDATE bookings
            SET status = 'canceled', canceled_by = ?2, revision = revision + 1,
                change_id = ?3, updated_at = ?4
          WHERE id = ?1 AND status = 'confirmed'`,
      )
      .bind(booking.id, options.by, changeId, options.now),
    ...queueAfterChange(db, booking.id, changeId, kinds, options.now),
  ])
}

/** Jobs of a change, queued in its own transaction and only if the change happened. */
function queueAfterChange(
  db: Database,
  bookingId: string,
  changeId: string,
  kinds: string[],
  now: number,
) {
  return kinds.map((kind) =>
    db
      .prepare(
        `INSERT INTO jobs (id, project_id, kind, booking_id, host_id, revision, run_at)
         SELECT ?1, project_id, ?2, id, host_id, revision, ?3 FROM bookings
          WHERE id = ?4 AND change_id = ?5 AND status <> 'held'`,
      )
      .bind(crypto.randomUUID(), kind, now, bookingId, changeId),
  )
}

/** One reminder per lead time that is still ahead. */
function queueReminders(
  db: Database,
  bookingId: string,
  changeId: string,
  leads: number[],
  now: number,
) {
  return leads.map((lead) =>
    db
      .prepare(
        `INSERT INTO jobs (id, project_id, kind, booking_id, host_id, revision, run_at)
         SELECT ?1, project_id, 'reminder', id, host_id, revision, starts_at - ?2 FROM bookings
          WHERE id = ?3 AND change_id = ?4 AND status = 'confirmed' AND starts_at - ?2 > ?5`,
      )
      .bind(crypto.randomUUID(), lead * MINUTE, bookingId, changeId, now),
  )
}

async function batchOrSlotTaken(db: Database, statements: Parameters<Database['batch']>[0]) {
  try {
    return await db.batch(statements)
  } catch (error) {
    // The triggers of the bookings table have the last word.
    if (error instanceof Error && error.message.includes('slot_taken')) {
      throw new ApiError(409, 'slot_taken')
    }
    throw error
  }
}

export async function bookingById(db: Database, id: string): Promise<Booking | null> {
  return db.prepare("SELECT * FROM bookings WHERE id = ? AND status <> 'held'").bind(id).first()
}

export async function bookingsOfContact(
  db: Database,
  contactId: string,
  now: number,
): Promise<Booking[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM bookings WHERE contact_id = ? AND status = 'confirmed' AND ends_at > ?
        ORDER BY starts_at LIMIT 50`,
    )
    .bind(contactId, now)
    .all<Booking>()
  return results
}

export async function bookingsOfHost(
  db: Database,
  hostId: string,
  range: { from: number; to: number; order: 'ASC' | 'DESC' },
): Promise<Booking[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM bookings
        WHERE host_id = ? AND status <> 'held' AND ends_at > ? AND starts_at < ?
        ORDER BY starts_at ${range.order} LIMIT 500`,
    )
    .bind(hostId, range.from, range.to)
    .all<Booking>()
  return results
}

export async function saveMeeting(
  db: Database,
  id: string,
  revision: number,
  meetingEnc: string | null,
): Promise<void> {
  await db
    .prepare(
      `UPDATE bookings SET synced_revision = max(synced_revision, ?2),
              meeting_enc = coalesce(?3, meeting_enc) WHERE id = ?1`,
    )
    .bind(id, revision, meetingEnc)
    .run()
}

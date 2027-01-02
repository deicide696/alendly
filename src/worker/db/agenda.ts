import type { EventRules, Hours, Overrides, Weekly } from '../../shared/config.ts'
import type { HostCalendar } from '../../shared/slots.ts'
import { mailbox } from '../crypto.ts'
import { oneAtATime, type Database } from './client.ts'

export interface EventType extends EventRules {
  id: string
  slug: string
  page: string
  name: string
  description: string
  price: string
  active: boolean
  inPublic: boolean
  inPrivate: boolean
  allowCompanion: boolean
}

interface EventTypeRow {
  id: string
  slug: string
  page: string
  name: string
  description: string
  price_label: string
  active: boolean
  in_public: boolean
  in_private: boolean
  allow_companion: boolean
  duration_min: number
  step_min: number
  buffer_before_min: number
  buffer_after_min: number
  min_notice_min: number
  change_notice_min: number
  max_days_ahead: number
}

function toEventType(row: EventTypeRow): EventType {
  return {
    id: row.id,
    slug: row.slug,
    page: row.page,
    name: row.name,
    description: row.description,
    price: row.price_label,
    active: row.active,
    inPublic: row.in_public,
    inPrivate: row.in_private,
    allowCompanion: row.allow_companion,
    durationMin: row.duration_min,
    stepMin: row.step_min,
    bufferBeforeMin: row.buffer_before_min,
    bufferAfterMin: row.buffer_after_min,
    minNoticeMin: row.min_notice_min,
    changeNoticeMin: row.change_notice_min,
    maxDaysAhead: row.max_days_ahead,
  }
}

export async function listEventTypes(db: Database, projectId: string): Promise<EventType[]> {
  const rows = await db<EventTypeRow[]>`
    SELECT * FROM alendly.event_types WHERE project_id = ${projectId} ORDER BY position, name`
  return rows.map(toEventType)
}

export async function eventTypeById(db: Database, id: string): Promise<EventType> {
  const [row] = await db<EventTypeRow[]>`SELECT * FROM alendly.event_types WHERE id = ${id}`
  return toEventType(row!)
}

export async function saveEventType(
  db: Database,
  projectId: string,
  id: string,
  rules: EventRules & { active: boolean; price: string },
): Promise<boolean> {
  const { count } = await db`
    UPDATE alendly.event_types
       SET duration_min = ${rules.durationMin}, step_min = ${rules.stepMin},
           buffer_before_min = ${rules.bufferBeforeMin}, buffer_after_min = ${rules.bufferAfterMin},
           min_notice_min = ${rules.minNoticeMin}, change_notice_min = ${rules.changeNoticeMin},
           max_days_ahead = ${rules.maxDaysAhead}, active = ${rules.active},
           price_label = ${rules.price}
     WHERE id = ${id} AND project_id = ${projectId}`
  return count > 0
}

export interface Host {
  id: string
  projectId: string
  name: string
  email: string
  timeZone: string
  calendar: 'google' | 'none'
  googleAccounts: string[]
  sessionVersion: number
}

interface HostRow {
  id: string
  project_id: string
  name: string
  email: string
  time_zone: string
  calendar: 'google' | 'none'
  google_accounts: string[]
  session_version: number
}

function toHost(row: HostRow): Host {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    email: row.email,
    timeZone: row.time_zone,
    calendar: row.calendar,
    googleAccounts: row.google_accounts,
    sessionVersion: row.session_version,
  }
}

export async function hostById(db: Database, id: string): Promise<Host | null> {
  const [row] = await db<HostRow[]>`SELECT * FROM alendly.hosts WHERE id = ${id} AND active`
  return row ? toHost(row) : null
}

export async function hostByGoogleAccount(
  db: Database,
  projectId: string,
  email: string,
): Promise<Host | null> {
  const [row] = await db<HostRow[]>`
    SELECT * FROM alendly.hosts
     WHERE project_id = ${projectId} AND ${mailbox(email)} = ANY (google_accounts) AND active
     ORDER BY id LIMIT 1`
  return row ? toHost(row) : null
}

/** Signs the host out everywhere. */
export async function endHostSessions(db: Database, hostId: string): Promise<void> {
  await db`UPDATE alendly.hosts SET session_version = session_version + 1 WHERE id = ${hostId}`
}

export interface Connection {
  hostId: string
  email: string
  refreshTokenEnc: string
  status: 'active' | 'broken'
  calendarId: string
  busyCalendarIds: string[]
}

interface ConnectionRow {
  host_id: string
  email: string
  refresh_token_enc: string
  status: 'active' | 'broken'
  calendar_id: string
  busy_calendar_ids: string[]
}

function toConnection(row: ConnectionRow): Connection {
  return {
    hostId: row.host_id,
    email: row.email,
    refreshTokenEnc: row.refresh_token_enc,
    status: row.status,
    calendarId: row.calendar_id,
    busyCalendarIds: row.busy_calendar_ids,
  }
}

export async function connectionOf(db: Database, hostId: string): Promise<Connection | null> {
  const [row] = await db<ConnectionRow[]>`
    SELECT * FROM alendly.google_connections WHERE host_id = ${hostId}`
  return row ? toConnection(row) : null
}

export async function saveConnection(
  db: Database,
  connection: { hostId: string; email: string; refreshTokenEnc: string; now: number },
): Promise<void> {
  await db`
    INSERT INTO alendly.google_connections AS g (host_id, email, refresh_token_enc, connected_at)
    VALUES (${connection.hostId}, ${connection.email}, ${connection.refreshTokenEnc},
            ${connection.now})
    ON CONFLICT (host_id) DO UPDATE SET
      -- Another account has other calendars, so the choice starts over.
      calendar_id = CASE WHEN g.email = excluded.email THEN g.calendar_id ELSE 'primary' END,
      busy_calendar_ids =
        CASE WHEN g.email = excluded.email THEN g.busy_calendar_ids ELSE '["primary"]' END,
      email = excluded.email, refresh_token_enc = excluded.refresh_token_enc,
      status = 'active', connected_at = excluded.connected_at, broken_at = NULL`
}

export async function saveBusyCalendars(
  db: Database,
  hostId: string,
  calendarIds: string[],
): Promise<void> {
  await db`
    UPDATE alendly.google_connections SET busy_calendar_ids = ${db.json(calendarIds)}
     WHERE host_id = ${hostId}`
}

export async function deleteConnection(db: Database, hostId: string): Promise<void> {
  await db`DELETE FROM alendly.google_connections WHERE host_id = ${hostId}`
}

/** Marks the connection as cut and queues one e-mail to the host, only the first time. */
export async function breakConnection(
  db: Database,
  connection: Connection,
  now: number,
): Promise<void> {
  // Only the session that failed: the host may have just connected again.
  await db`
    WITH cut AS (
      UPDATE alendly.google_connections SET status = 'broken', broken_at = ${now}
       WHERE host_id = ${connection.hostId} AND status = 'active'
         AND refresh_token_enc = ${connection.refreshTokenEnc}
      RETURNING host_id, broken_at)
    INSERT INTO alendly.jobs (id, project_id, kind, host_id, run_at)
    SELECT gen_random_uuid(), h.project_id, 'host_broken', h.id, cut.broken_at
      FROM cut JOIN alendly.hosts h ON h.id = cut.host_id`
}

export interface BookableHost extends HostCalendar {
  calendar: 'google' | 'none'
  connection: Connection | null
}

/** The hosts of an event type with their hours and our own bookings, but not their calendar yet. */
export async function bookableHosts(
  db: Database,
  eventTypeId: string,
  range: { from: number; to: number; now: number },
  /** A booking looking for another time: only its host counts, and it does not block itself. */
  moving?: { id: string; host_id: string },
): Promise<BookableHost[]> {
  const host = moving?.host_id ?? null
  const hosts = db`
    SELECT h.id FROM alendly.event_type_hosts eh JOIN alendly.hosts h ON h.id = eh.host_id
     WHERE eh.event_type_id = ${eventTypeId} AND h.active
       AND (${host}::text IS NULL OR h.id = ${host})`
  const [hostRows, ruleRows, overrideRows, connectionRows, busyRows] = await Promise.all([
    db<HostRow[]>`SELECT * FROM alendly.hosts WHERE id IN (${hosts})`,
    db<RuleRow[]>`SELECT * FROM alendly.schedule_rules WHERE host_id IN (${hosts})`,
    db<OverrideRow[]>`SELECT * FROM alendly.date_overrides WHERE host_id IN (${hosts})`,
    db<ConnectionRow[]>`SELECT * FROM alendly.google_connections WHERE host_id IN (${hosts})`,
    db<{ host_id: string; blocked_from: number; blocked_to: number }[]>`
      SELECT host_id, blocked_from, blocked_to FROM alendly.bookings
       WHERE host_id IN (${hosts}) AND status <> 'canceled' AND id <> ${moving?.id ?? ''}
         AND blocked_to > ${range.from} AND blocked_from < ${range.to}
         AND (held_until IS NULL OR held_until > ${range.now})`,
  ])

  return hostRows.map((row) => {
    const mine = <T extends { host_id: string }>(rows: T[]) =>
      rows.filter((x) => x.host_id === row.id)
    const connection = mine(connectionRows)[0]
    return {
      hostId: row.id,
      timeZone: row.time_zone,
      calendar: row.calendar,
      connection: connection ? toConnection(connection) : null,
      weekly: toWeekly(mine(ruleRows)),
      overrides: toOverrides(mine(overrideRows)),
      busy: mine(busyRows).map((b) => ({ start: b.blocked_from, end: b.blocked_to })),
    }
  })
}

interface RuleRow {
  host_id: string
  weekday: number
  start_time: string
  end_time: string
}

interface OverrideRow {
  host_id: string
  day: string
  hours: Hours[]
}

function toWeekly(rows: RuleRow[]): Record<number, Hours[]> {
  const weekly: Record<number, Hours[]> = {}
  for (const row of [...rows].sort((a, b) => a.start_time.localeCompare(b.start_time))) {
    ;(weekly[row.weekday] ??= []).push({ start: row.start_time, end: row.end_time })
  }
  return weekly
}

function toOverrides(rows: OverrideRow[]): Overrides {
  return Object.fromEntries(rows.map((row) => [row.day, row.hours]))
}

export async function scheduleOf(
  db: Database,
  hostId: string,
): Promise<{ weekly: Record<number, Hours[]>; overrides: Overrides }> {
  const [rules, overrides] = await Promise.all([
    db<RuleRow[]>`SELECT * FROM alendly.schedule_rules WHERE host_id = ${hostId}`,
    db<OverrideRow[]>`
      SELECT * FROM alendly.date_overrides WHERE host_id = ${hostId} ORDER BY day`,
  ])
  return { weekly: toWeekly(rules), overrides: toOverrides(overrides) }
}

export async function saveSchedule(
  db: Database,
  hostId: string,
  schedule: { weekly: Weekly; overrides: Overrides },
): Promise<void> {
  const rules = Object.entries(schedule.weekly).flatMap(([weekday, hours]) =>
    (hours ?? []).map((h) => ({
      host_id: hostId,
      weekday: Number(weekday),
      start_time: h.start,
      end_time: h.end,
    })),
  )
  const overrides = Object.entries(schedule.overrides).map(([day, hours]) => ({
    host_id: hostId,
    day,
    hours: db.json(hours),
  }))
  await db.begin((tx) => [
    oneAtATime(tx, hostId),
    tx`DELETE FROM alendly.schedule_rules WHERE host_id = ${hostId}`,
    tx`DELETE FROM alendly.date_overrides WHERE host_id = ${hostId}`,
    ...(rules.length > 0 ? [tx`INSERT INTO alendly.schedule_rules ${tx(rules)}`] : []),
    ...(overrides.length > 0 ? [tx`INSERT INTO alendly.date_overrides ${tx(overrides)}`] : []),
  ])
}

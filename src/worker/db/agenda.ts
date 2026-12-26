import type { EventRules, Hours, Overrides, Weekly } from '../../shared/config.ts'
import type { HostCalendar } from '../../shared/slots.ts'
import type { Database } from '../env.ts'

export interface EventType extends EventRules {
  id: string
  slug: string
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
  name: string
  description: string
  price_label: string
  active: number
  in_public: number
  in_private: number
  allow_companion: number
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
    name: row.name,
    description: row.description,
    price: row.price_label,
    active: row.active === 1,
    inPublic: row.in_public === 1,
    inPrivate: row.in_private === 1,
    allowCompanion: row.allow_companion === 1,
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
  const { results } = await db
    .prepare('SELECT * FROM event_types WHERE project_id = ? ORDER BY position, name')
    .bind(projectId)
    .all<EventTypeRow>()
  return results.map(toEventType)
}

export async function eventTypeById(db: Database, id: string): Promise<EventType> {
  const row = await db.prepare('SELECT * FROM event_types WHERE id = ?').bind(id).first()
  return toEventType(row as unknown as EventTypeRow)
}

export async function saveEventType(
  db: Database,
  projectId: string,
  id: string,
  rules: EventRules & { active: boolean; price: string },
): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE event_types
          SET duration_min = ?3, step_min = ?4, buffer_before_min = ?5, buffer_after_min = ?6,
              min_notice_min = ?7, change_notice_min = ?8, max_days_ahead = ?9, active = ?10,
              price_label = ?11
        WHERE id = ?1 AND project_id = ?2`,
    )
    .bind(
      id,
      projectId,
      rules.durationMin,
      rules.stepMin,
      rules.bufferBeforeMin,
      rules.bufferAfterMin,
      rules.minNoticeMin,
      rules.changeNoticeMin,
      rules.maxDaysAhead,
      rules.active ? 1 : 0,
      rules.price,
    )
    .run()
  return meta.changes > 0
}

export interface Host {
  id: string
  projectId: string
  name: string
  email: string
  timeZone: string
  calendar: 'google' | 'none'
  sessionVersion: number
}

interface HostRow {
  id: string
  project_id: string
  name: string
  email: string
  time_zone: string
  calendar: 'google' | 'none'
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
    sessionVersion: row.session_version,
  }
}

export async function hostById(db: Database, id: string): Promise<Host | null> {
  const row = await db
    .prepare('SELECT * FROM hosts WHERE id = ? AND active = 1')
    .bind(id)
    .first<HostRow>()
  return row ? toHost(row) : null
}

export async function hostByEmail(
  db: Database,
  projectId: string,
  email: string,
): Promise<Host | null> {
  const row = await db
    .prepare('SELECT * FROM hosts WHERE project_id = ? AND email = ? AND active = 1')
    .bind(projectId, email)
    .first<HostRow>()
  return row ? toHost(row) : null
}

/** Signs the host out everywhere. */
export async function endHostSessions(db: Database, hostId: string): Promise<void> {
  await db
    .prepare('UPDATE hosts SET session_version = session_version + 1 WHERE id = ?')
    .bind(hostId)
    .run()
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
  busy_calendar_ids: string
}

function toConnection(row: ConnectionRow): Connection {
  return {
    hostId: row.host_id,
    email: row.email,
    refreshTokenEnc: row.refresh_token_enc,
    status: row.status,
    calendarId: row.calendar_id,
    busyCalendarIds: JSON.parse(row.busy_calendar_ids) as string[],
  }
}

export async function connectionOf(db: Database, hostId: string): Promise<Connection | null> {
  const row = await db
    .prepare('SELECT * FROM google_connections WHERE host_id = ?')
    .bind(hostId)
    .first<ConnectionRow>()
  return row ? toConnection(row) : null
}

export async function saveConnection(
  db: Database,
  connection: { hostId: string; email: string; refreshTokenEnc: string; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO google_connections (host_id, email, refresh_token_enc, connected_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (host_id) DO UPDATE SET
         -- Another account has other calendars, so the choice starts over.
         calendar_id = CASE WHEN email = excluded.email THEN calendar_id ELSE 'primary' END,
         busy_calendar_ids =
           CASE WHEN email = excluded.email THEN busy_calendar_ids ELSE '["primary"]' END,
         email = excluded.email, refresh_token_enc = excluded.refresh_token_enc,
         status = 'active', connected_at = excluded.connected_at, broken_at = NULL`,
    )
    .bind(connection.hostId, connection.email, connection.refreshTokenEnc, connection.now)
    .run()
}

export async function saveBusyCalendars(
  db: Database,
  hostId: string,
  calendarIds: string[],
): Promise<void> {
  await db
    .prepare('UPDATE google_connections SET busy_calendar_ids = ? WHERE host_id = ?')
    .bind(JSON.stringify(calendarIds), hostId)
    .run()
}

export async function deleteConnection(db: Database, hostId: string): Promise<void> {
  await db.prepare('DELETE FROM google_connections WHERE host_id = ?').bind(hostId).run()
}

/** Marks the connection as cut and queues one e-mail to the host, only the first time. */
export async function breakConnection(
  db: Database,
  connection: Connection,
  now: number,
): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO jobs (id, project_id, kind, host_id, run_at)
         SELECT ?1, h.project_id, 'host_broken', h.id, ?2
           FROM hosts h JOIN google_connections g ON g.host_id = h.id
          WHERE h.id = ?3 AND g.status = 'active' AND g.refresh_token_enc = ?4`,
      )
      .bind(crypto.randomUUID(), now, connection.hostId, connection.refreshTokenEnc),
    // Only the session that failed: the host may have just connected again.
    db
      .prepare(
        `UPDATE google_connections SET status = 'broken', broken_at = ?1
          WHERE host_id = ?2 AND status = 'active' AND refresh_token_enc = ?3`,
      )
      .bind(now, connection.hostId, connection.refreshTokenEnc),
  ])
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
  const ofType = `SELECT eh.host_id FROM event_type_hosts eh JOIN hosts h ON h.id = eh.host_id
                   WHERE eh.event_type_id = ?1 AND h.active = 1 AND (?2 IS NULL OR h.id = ?2)`
  const host = moving?.host_id ?? null
  const [hosts, rules, overrides, connections, bookings] = await db.batch([
    db.prepare(`SELECT * FROM hosts WHERE id IN (${ofType})`).bind(eventTypeId, host),
    db.prepare(`SELECT * FROM schedule_rules WHERE host_id IN (${ofType})`).bind(eventTypeId, host),
    db.prepare(`SELECT * FROM date_overrides WHERE host_id IN (${ofType})`).bind(eventTypeId, host),
    db
      .prepare(`SELECT * FROM google_connections WHERE host_id IN (${ofType})`)
      .bind(eventTypeId, host),
    db
      .prepare(
        `SELECT host_id, blocked_from, blocked_to FROM bookings
          WHERE host_id IN (${ofType}) AND status <> 'canceled' AND id <> ?6
            AND blocked_to > ?3 AND blocked_from < ?4
            AND (held_until IS NULL OR held_until > ?5)`,
      )
      .bind(eventTypeId, host, range.from, range.to, range.now, moving?.id ?? ''),
  ])

  const connectionRows = connections!.results as unknown as ConnectionRow[]
  const ruleRows = rules!.results as unknown as RuleRow[]
  const overrideRows = overrides!.results as unknown as OverrideRow[]
  const busyRows = bookings!.results as {
    host_id: string
    blocked_from: number
    blocked_to: number
  }[]

  return (hosts!.results as unknown as HostRow[]).map((row) => {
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
  hours: string
}

function toWeekly(rows: RuleRow[]): Record<number, Hours[]> {
  const weekly: Record<number, Hours[]> = {}
  for (const row of [...rows].sort((a, b) => a.start_time.localeCompare(b.start_time))) {
    ;(weekly[row.weekday] ??= []).push({ start: row.start_time, end: row.end_time })
  }
  return weekly
}

function toOverrides(rows: OverrideRow[]): Overrides {
  return Object.fromEntries(rows.map((row) => [row.day, JSON.parse(row.hours) as Hours[]]))
}

export async function scheduleOf(
  db: Database,
  hostId: string,
): Promise<{ weekly: Record<number, Hours[]>; overrides: Overrides }> {
  const [rules, overrides] = await db.batch([
    db.prepare('SELECT * FROM schedule_rules WHERE host_id = ?').bind(hostId),
    db.prepare('SELECT * FROM date_overrides WHERE host_id = ? ORDER BY day').bind(hostId),
  ])
  return {
    weekly: toWeekly(rules!.results as unknown as RuleRow[]),
    overrides: toOverrides(overrides!.results as unknown as OverrideRow[]),
  }
}

export async function saveSchedule(
  db: Database,
  hostId: string,
  schedule: { weekly: Weekly; overrides: Overrides },
): Promise<void> {
  const rules = Object.entries(schedule.weekly).flatMap(([weekday, hours]) =>
    (hours ?? []).map((h) =>
      db
        .prepare(
          'INSERT INTO schedule_rules (host_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)',
        )
        .bind(hostId, Number(weekday), h.start, h.end),
    ),
  )
  const overrides = Object.entries(schedule.overrides).map(([day, hours]) =>
    db
      .prepare('INSERT INTO date_overrides (host_id, day, hours) VALUES (?, ?, ?)')
      .bind(hostId, day, JSON.stringify(hours)),
  )
  await db.batch([
    db.prepare('DELETE FROM schedule_rules WHERE host_id = ?').bind(hostId),
    db.prepare('DELETE FROM date_overrides WHERE host_id = ?').bind(hostId),
    ...rules,
    ...overrides,
  ])
}

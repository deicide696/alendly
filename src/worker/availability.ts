import { DateTime } from 'luxon'
import type { SlotsAnswer } from '../shared/api.ts'
import { byClientDay, DAY, MINUTE, openSlots, without, type HostCalendar } from '../shared/slots.ts'
import { bookableHosts, type BookableHost, type EventType } from './db/agenda.ts'
import type { Booking } from './db/bookings.ts'
import { CalendarUnavailable, logError } from './errors.ts'
import { calendarOf } from './google/session.ts'
import type { Services } from './services.ts'

/**
 * The open slots of an event type between two moments, with the calendars read live.
 * `moving` is a booking looking for another time: see bookableHosts().
 */
export async function availability(
  s: Services,
  eventType: EventType,
  range: { from: number; to: number },
  moving?: Booking,
  options: { ignoreNotice?: boolean } = {},
): Promise<Map<number, string[]>> {
  const rules = options.ignoreNotice ? { ...eventType, minNoticeMin: 0 } : eventType
  const from = Math.max(range.from, s.now + rules.minNoticeMin * MINUTE)
  const to = Math.min(range.to, s.now + rules.maxDaysAhead * DAY)
  if (from >= to) return new Map()

  // Buffers and long events reach over the edges of the range.
  const wide = { from: from - DAY, to: to + DAY, now: s.now }
  const hosts = await bookableHosts(s.db, eventType.id, wide, moving)
  const read = await Promise.all(hosts.map((host) => withCalendar(s, host, wide, moving)))
  const readable = read.filter((host) => host !== null)
  if (hosts.length > 0 && readable.length === 0) throw new CalendarUnavailable('no_calendar')
  return openSlots(rules, readable, range.from, range.to, s.now)
}

/**
 * What a calendar shows of the month somebody looks at, and of the next one: turning the page, or
 * a month with nothing left, takes no other trip. Google does not answer for much more than that.
 */
export async function slotsAhead(
  s: Services,
  eventType: EventType,
  { month, timeZone }: { month: string; timeZone: string },
  moving?: Booking,
  options?: { ignoreNotice?: boolean },
): Promise<SlotsAnswer> {
  const start = DateTime.fromFormat(month, 'yyyy-MM', { zone: timeZone })
  const range = { from: start.toMillis(), to: start.plus({ months: 2 }).toMillis() }
  const slots = await availability(s, eventType, range, moving, options)
  return { days: byClientDay(slots, timeZone) }
}

/** `null` when nobody knows what the calendar of this host has: then the host offers nothing. */
async function withCalendar(
  s: Services,
  host: BookableHost,
  range: { from: number; to: number },
  moving: Booking | undefined,
): Promise<HostCalendar | null> {
  if (host.calendar === 'none') return host
  if (host.connection?.status !== 'active') return null
  try {
    const calendar = await calendarOf(s, host.connection)
    const busy = await calendar.busy(host.connection.busyCalendarIds, range.from, range.to)
    // Google also counts the event of the booking that moves, and gives it no name: only its own
    // minutes are taken out, so whatever else the host has around it keeps blocking.
    const others = moving ? without(busy, { start: moving.starts_at, end: moving.ends_at }) : busy
    return { ...host, busy: [...host.busy, ...others] }
  } catch (error) {
    logError('availability', error, { host: host.hostId })
    return null
  }
}

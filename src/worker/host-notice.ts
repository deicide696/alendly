import { DateTime } from 'luxon'
import { connectionOf, listEventTypes, type Host } from './db/agenda.ts'
import { bookingsOfHost, historyOf, type Booking, type BookingDetails } from './db/bookings.ts'
import { logError, ServiceError } from './errors.ts'
import { eventIdOf, type ListedEvent } from './google/calendar.ts'
import { calendarOf } from './google/session.ts'
import type { About, Busy } from './mail/messages.ts'
import type { Services } from './services.ts'

/**
 * What the professional needs to get ready: who comes, whether they have come before and what else
 * there is that day. It is read when the e-mail leaves and never kept.
 */
export async function aboutBooking(
  s: Services,
  booking: Booking,
  host: Host,
  person: BookingDetails | null,
): Promise<About> {
  const kinds = new Map((await listEventTypes(s.db, booking.project_id)).map((t) => [t.id, t]))
  const kind = kinds.get(booking.event_type_id)!
  const title = (other: Booking) => kinds.get(other.event_type_id)!.name
  const [history, day] = await Promise.all([
    historyOf(s.db, booking.contact_id, kind.page, s.now),
    booking.status === 'confirmed' ? restOfDay(s, booking, host, title) : null,
  ])
  return { person, kind: kind.name, clientTimeZone: booking.client_time_zone, history, day }
}

/** `null` when nobody knows: an agenda with something missing would pass for a free day. */
async function restOfDay(
  s: Services,
  booking: Booking,
  host: Host,
  title: (other: Booking) => string,
): Promise<Busy[] | null> {
  const start = DateTime.fromMillis(booking.starts_at, { zone: host.timeZone }).startOf('day')
  const day = { from: start.toMillis(), to: start.plus({ days: 1 }).toMillis() }
  const ours = await bookingsOfHost(s.db, host.id, { ...day, order: 'ASC' })
  let theirs: ListedEvent[] = []
  if (host.calendar === 'google') {
    try {
      theirs = await listed(s, host, day)
    } catch (error) {
      logError('host_notice', error, { host: host.id })
      return null
    }
  }

  const known = new Set([booking, ...ours].map(({ id }) => eventIdOf(id)))
  return [
    ...ours
      .filter((other) => other.status === 'confirmed' && other.id !== booking.id)
      .map((other) => ({ start: other.starts_at, end: other.ends_at, title: title(other) })),
    ...theirs.filter((event) => !known.has(event.id)),
  ]
    .map(({ start, end, title }) => {
      const [startsAt, endsAt] = [Math.max(start, day.from), Math.min(end, day.to)]
      return { startsAt, endsAt, title, allDay: startsAt === day.from && endsAt === day.to }
    })
    .filter((busy) => busy.endsAt > busy.startsAt)
    .sort((a, b) => a.startsAt - b.startsAt || a.endsAt - b.endsAt)
}

/** What takes up the time of the host in the calendars that close their agenda. */
async function listed(
  s: Services,
  host: Host,
  day: { from: number; to: number },
): Promise<ListedEvent[]> {
  const connection = await connectionOf(s.db, host.id)
  // A broken one has its own e-mail.
  if (connection?.status !== 'active') throw new ServiceError('google_not_connected')
  const calendar = await calendarOf(s, connection)
  const read = await Promise.all(
    connection.busyCalendarIds.map((id) =>
      calendar.events(id, { ...day, timeZone: host.timeZone }),
    ),
  )
  // Whoever invites themselves to two calendars has the same event in both.
  const once = new Map<string, ListedEvent>()
  for (const event of read.flat()) {
    const key = `${event.id} ${event.start} ${event.end}`
    if (!once.get(key)?.title) once.set(key, event)
  }
  return [...once.values()]
}

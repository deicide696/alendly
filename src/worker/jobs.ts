import type { ProjectSettings } from '../shared/config.ts'
import { MINUTE } from '../shared/slots.ts'
import { connectionOf, eventTypeById, hostById, type Host } from './db/agenda.ts'
import {
  bookingById,
  cancel,
  move,
  saveMeeting,
  type Booking,
  type BookingDetails,
} from './db/bookings.ts'
import { claimJobs, finishJob, postponeJob, retryJob, type Job } from './db/jobs.ts'
import { accessCodeById, eraseOldContacts, sweep } from './db/people.ts'
import { projectById, projectIds, projectOrigin } from './db/projects.ts'
import { discreetDoorPath } from './doors.ts'
import { ApiError, logError, ServiceError } from './errors.ts'
import { eventIdOf } from './google/calendar.ts'
import { calendarOf } from './google/session.ts'
import { aboutBooking } from './host-notice.ts'
import { messages, type About, type Appointment, type Message } from './mail/messages.ts'
import { sendMail } from './mail/send.ts'
import type { Services } from './services.ts'

/** How long an e-mail waits for the Meet link before it leaves without it. */
const MEET_PATIENCE = 10 * MINUTE

/**
 * Does what is due. It runs right after each request that queues something and once a minute, so
 * whatever failed or was left halfway is picked up by itself.
 */
export async function runJobs(s: Services, requestOrigin?: string, limit = 10): Promise<number> {
  const jobs = await claimJobs(s.db, s.now, limit)
  for (const job of jobs) {
    try {
      const wait = await runJob(s, job, requestOrigin)
      if (wait) await postponeJob(s.db, job.id, s.now + wait)
      else await finishJob(s.db, job.id, s.now)
    } catch (error) {
      logError('job', error, { job: job.id, kind: job.kind })
      const known = error instanceof ServiceError
      await retryJob(
        s.db,
        job,
        { code: known ? error.code : 'unexpected', final: known && error.final },
        s.now,
      )
    }
  }
  return jobs.length
}

/** The hourly cleaning: old contacts, spent codes and slots that were only held. */
export async function clean(s: Services): Promise<void> {
  await sweep(s.db, s.now)
  for (const id of await projectIds(s.db)) {
    const project = await projectById(s.db, id)
    if (!project) continue
    const { retentionMonths } = project.settings.privacy
    const erased = await eraseOldContacts(s.db, { id, retentionMonths }, s.now)
    if (erased > 0) console.log(JSON.stringify({ place: 'clean', project: id, erased }))
  }
}

/** Returns how long to wait before trying again, or nothing when it is done. */
async function runJob(
  s: Services,
  job: Job,
  requestOrigin: string | undefined,
): Promise<number | void> {
  const project = await projectById(s.db, job.project_id)
  if (!project) return
  const { settings } = project
  const origin = s.env.PUBLIC_ORIGIN || (await projectOrigin(s.db, project.id)) || requestOrigin
  // An e-mail whose links lead nowhere is worse than one that waits.
  if (!origin) throw new ServiceError('address_not_configured')
  const text = messages(settings)

  switch (job.kind) {
    case 'mail_code': {
      const code = await accessCodeById(s.db, job.access_code_id!)
      if (!code || code.expires_at <= s.now) return
      const email = await s.vault.open<string | null>('code', code.id, code.email_enc)
      if (!email) return
      const digits = await s.vault.accessCode(code.id)
      return sendMail(s, settings, email, text.code(digits), job.id)
    }

    case 'mail_limit': {
      const next = await bookingById(s.db, job.booking_id!)
      if (next?.status !== 'confirmed' || next.starts_at <= s.now) return
      const known = await readBooking(s, next, origin)
      if (!known) return
      const { details, appointment } = known
      return sendMail(s, settings, details.email, text.limit(details.name, appointment), job.id)
    }

    case 'host_broken': {
      const host = await hostById(s.db, job.host_id!)
      const connection = host && (await connectionOf(s.db, host.id))
      if (!host || connection?.status !== 'broken') return
      return sendMail(s, settings, host.email, text.hostBroken(`${origin}/panel`), job.id)
    }
  }

  const booking = await bookingById(s.db, job.booking_id!)
  const host = booking && (await hostById(s.db, booking.host_id))
  if (!booking || !host) return
  if (job.kind === 'calendar') return syncCalendar(s, settings, booking, host)
  // Something newer happened to the booking, and it has its own e-mails.
  if (job.revision !== booking.revision) return

  const hostMail: Partial<
    Record<Job['kind'], (a: Appointment, url: string, about: About) => Message>
  > = {
    host_booked: text.hostBooked,
    host_moved: text.hostMoved,
    host_canceled: text.hostCanceled,
  }
  const toHost = hostMail[job.kind]
  if (toHost) {
    const appointment = appointmentOf(booking, host.timeZone)
    const about = await aboutBooking(s, booking, host, await openDetails(s, booking))
    return sendMail(s, settings, host.email, toHost(appointment, `${origin}/panel`, about), job.id)
  }

  if (job.kind === 'mail_canceled') {
    const known = await readBooking(s, booking, origin)
    if (!known) return
    const { details, appointment, page } = known
    const by = booking.canceled_by === 'client' ? 'client' : 'host'
    const message = text.canceled(
      details.name,
      appointment,
      `${origin}${await discreetDoorPath(s.vault, booking, page)}`,
      by,
    )
    return sendMail(s, settings, details.email, message, job.id)
  }

  if (booking.status !== 'confirmed') return
  if (job.kind === 'reminder') {
    if (booking.starts_at <= s.now) return
    if (await changedInCalendar(s, settings, booking, host, job.attempts)) return
  } else if (host.calendar === 'google' && booking.synced_revision < booking.revision) {
    if (s.now - booking.updated_at < MEET_PATIENCE) return MINUTE / 2
  }

  const known = await readBooking(s, booking, origin)
  if (!known) return
  const { details, appointment } = known
  const { name } = details
  const message =
    job.kind === 'reminder'
      ? text.reminder(name, appointment)
      : job.kind === 'mail_moved'
        ? text.moved(name, appointment, booking.moved_by === 'client' ? 'client' : 'host')
        : text.booked(name, appointment)
  return sendMail(s, settings, details.email, message, job.id)
}

export function appointmentOf(booking: Booking, timeZone: string): Appointment {
  return {
    startsAt: booking.starts_at,
    durationMin: Math.round((booking.ends_at - booking.starts_at) / MINUTE),
    timeZone,
  }
}

/** `null` once the data of the client was erased. */
async function readBooking(
  s: Services,
  booking: Booking,
  origin: string,
): Promise<{ details: BookingDetails; appointment: Appointment; page: string } | null> {
  const details = await openDetails(s, booking)
  if (!details) return null
  const meeting = await openMeeting(s, booking)
  const token = await s.vault.link('manage-link', booking.id)
  const { slug, page, changeNoticeMin } = await eventTypeById(s.db, booking.event_type_id)
  const changeUntil = booking.starts_at - changeNoticeMin * MINUTE
  return {
    details,
    page,
    appointment: {
      ...appointmentOf(booking, booking.client_time_zone),
      eventType: slug,
      ...(booking.status === 'confirmed'
        ? {
            meetUrl: meeting?.meetUrl,
            manageUrl: `${origin}/cita#${token}`,
            // A link that can no longer change anything only frustrates whoever opens it.
            ...(changeUntil > s.now ? { changeUntil } : {}),
          }
        : {}),
    },
  }
}

export async function openDetails(s: Services, booking: Booking): Promise<BookingDetails | null> {
  if (!booking.details_enc) return null
  return s.vault.open<BookingDetails>('booking', `details:${booking.id}`, booking.details_enc)
}

export async function openMeeting(
  s: Services,
  booking: Booking,
): Promise<{ meetUrl: string } | null> {
  if (!booking.meeting_enc) return null
  return s.vault.open<{ meetUrl: string }>('booking', `meeting:${booking.id}`, booking.meeting_enc)
}

/** Leaves the calendar as the booking says: created, moved or gone. Doing it twice changes nothing. */
async function syncCalendar(
  s: Services,
  settings: ProjectSettings,
  booking: Booking,
  host: Host,
): Promise<number | void> {
  if (host.calendar === 'none' || booking.synced_revision >= booking.revision) return
  const connection = await connectionOf(s.db, host.id)
  // Connecting again queues what is missing.
  if (connection?.status !== 'active') throw new ServiceError('google_not_connected', true)
  const calendar = await calendarOf(s, connection)
  const eventId = eventIdOf(booking.id)

  if (booking.status === 'canceled') {
    await calendar.remove(connection.calendarId, eventId)
    return saveMeeting(s.db, booking.id, booking.revision, null)
  }

  const details = await openDetails(s, booking)
  if (!details) return
  const start = new Date(booking.starts_at)
  const end = new Date(booking.ends_at)
  let event = await calendar.event(connection.calendarId, eventId)
  // Writing an event again would make Google write to the guests again.
  if (event?.status !== 'confirmed' || Date.parse(event.start?.dateTime ?? '') !== +start) {
    const guests = [details.email, ...(details.companionEmail ? [details.companionEmail] : [])]
    event = await calendar.put(connection.calendarId, eventId, {
      ...messages(settings).event,
      start: { dateTime: start.toISOString(), timeZone: host.timeZone },
      end: { dateTime: end.toISOString(), timeZone: host.timeZone },
      attendees: guests.map((email) => ({ email })),
      visibility: 'private',
      guestsCanInviteOthers: false,
      guestsCanSeeOtherGuests: false,
      reminders: { useDefault: true },
    })
  }
  // Google makes the Meet link apart, and sometimes a moment later.
  if (!event.hangoutLink && s.now - booking.updated_at < MEET_PATIENCE) return MINUTE / 2
  const meetingEnc = event.hangoutLink
    ? await s.vault.seal('booking', `meeting:${booking.id}`, { meetUrl: event.hangoutLink })
    : null
  await saveMeeting(s.db, booking.id, booking.revision, meetingEnc)
}

/**
 * The host may have moved or deleted the event in Google. Then the booking follows it, and the
 * reminder of the old time is not sent.
 */
async function changedInCalendar(
  s: Services,
  settings: ProjectSettings,
  booking: Booking,
  host: Host,
  attempts: number,
): Promise<boolean> {
  if (host.calendar === 'none' || booking.synced_revision === 0) return false
  const connection = await connectionOf(s.db, host.id)
  if (connection?.status !== 'active') return false
  let event
  try {
    const calendar = await calendarOf(s, connection)
    event = await calendar.event(connection.calendarId, eventIdOf(booking.id))
  } catch (error) {
    // Better a reminder of what Alendly knows than none.
    if (attempts >= 3) return false
    throw error
  }
  if (!event || event.status === 'cancelled') {
    await cancel(s.db, booking, { by: 'calendar', now: s.now })
    return true
  }
  const startsAt = Date.parse(event.start?.dateTime ?? '')
  if (Number.isNaN(startsAt) || startsAt === booking.starts_at) return false
  try {
    const { reminders } = settings.mail
    await move(s.db, booking, startsAt, { by: 'calendar', reminders, now: s.now })
  } catch (error) {
    if (error instanceof ApiError) throw new ServiceError('calendar_conflict', true)
    throw error
  }
  return true
}

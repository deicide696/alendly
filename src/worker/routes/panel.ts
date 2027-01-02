import { Hono } from 'hono'
import { z } from 'zod'
import type { PanelAppointment, PanelCalendars, PageLinks, PanelState } from '../../shared/api.ts'
import { EventRulesSchema, OverridesSchema, WeeklySchema } from '../../shared/config.ts'
import { DAY, isTimeZone } from '../../shared/slots.ts'
import { availability, slotsAhead } from '../availability.ts'
import {
  connectionOf,
  deleteConnection,
  endHostSessions,
  eventTypeById,
  listEventTypes,
  saveBusyCalendars,
  saveEventType,
  saveSchedule,
  scheduleOf,
} from '../db/agenda.ts'
import { bookingById, bookingsOfHost, cancel, move, type Booking } from '../db/bookings.ts'
import { countFailedJobs, retryFailedJobs } from '../db/jobs.ts'
import { eraseContact } from '../db/people.ts'
import { rotatePrivateLink, saveLimits, type Project } from '../db/projects.ts'
import { pagesOf, privateLinkId } from '../doors.ts'
import { ApiError, logError } from '../errors.ts'
import { revoke } from '../google/auth.ts'
import { calendarOf, googleConfigured } from '../google/session.ts'
import {
  closeHostSession,
  hostOnly,
  origin,
  readBody,
  runQueued,
  type App,
  type Ctx,
} from '../http.ts'
import { openDetails, openMeeting } from '../jobs.ts'
import { clientRoutes } from './clients.ts'

export const panelRoutes = new Hono<App>()

panelRoutes.use(hostOnly)
panelRoutes.route('/clients', clientRoutes)

panelRoutes.get('/state', async (c) => {
  const s = c.get('s')
  const host = c.get('host')
  const project = c.get('project')
  const [connection, schedule, eventTypes, failedJobs] = await Promise.all([
    connectionOf(s.db, host.id),
    scheduleOf(s.db, host.id),
    listEventTypes(s.db, project.id),
    countFailedJobs(s.db, project.id),
  ])
  const state: PanelState = {
    host: {
      name: host.name,
      email: host.email,
      account: c.get('account'),
      timeZone: host.timeZone,
      calendar: host.calendar,
    },
    google: {
      configured: googleConfigured(s),
      status: connection?.status ?? 'none',
      email: connection?.email ?? null,
    },
    links: await linksOf(c, project, pagesOf(eventTypes)),
    limits: { public: project.maxFuturePublic, private: project.maxFuturePrivate },
    weekly: schedule.weekly,
    overrides: schedule.overrides,
    eventTypes: eventTypes.map(({ description: _, allowCompanion: __, ...type }) => type),
    failedJobs,
  }
  return c.json(state)
})

panelRoutes.get('/appointments', async (c) => {
  const s = c.get('s')
  const past = c.req.query('view') === 'past'
  const range = past
    ? { from: s.now - 90 * DAY, to: s.now, order: 'DESC' as const }
    : { from: s.now, to: s.now + 400 * DAY, order: 'ASC' as const }
  const [bookings, types] = await Promise.all([
    bookingsOfHost(s.db, c.get('host').id, range),
    listEventTypes(s.db, c.get('project').id),
  ])
  const appointments = await Promise.all(
    bookings.map(async (booking): Promise<PanelAppointment> => {
      const [details, meeting] = await Promise.all([
        openDetails(s, booking),
        openMeeting(s, booking),
      ])
      return {
        id: booking.id,
        contactId: booking.contact_id,
        eventType: types.find((type) => type.id === booking.event_type_id)?.name ?? '',
        startsAt: booking.starts_at,
        endsAt: booking.ends_at,
        status: booking.status === 'canceled' ? 'canceled' : 'confirmed',
        canceledBy: booking.canceled_by,
        person: details && {
          name: details.name,
          email: details.email,
          phone: details.phone,
          minorName: details.minorName ?? null,
          companionEmail: details.companionEmail ?? null,
        },
        meetUrl: meeting?.meetUrl ?? null,
      }
    }),
  )
  return c.json({ appointments })
})

panelRoutes.post('/appointments/:id/slots', async (c) => {
  const body = await readBody(
    c,
    z.object({
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      timeZone: z.string().refine(isTimeZone),
    }),
  )
  const s = c.get('s')
  const booking = await ownBooking(c)
  const eventType = await eventTypeById(s.db, booking.event_type_id)
  return c.json(await slotsAhead(s, eventType, body, booking, { ignoreNotice: true }))
})

panelRoutes.post('/appointments/:id/move', async (c) => {
  const { startsAt } = await readBody(c, z.object({ startsAt: z.int().positive() }))
  const s = c.get('s')
  const booking = await ownBooking(c)
  if (booking.starts_at === startsAt) return c.json({ ok: true })
  if (booking.status !== 'confirmed') throw new ApiError(409, 'already_canceled')
  const eventType = await eventTypeById(s.db, booking.event_type_id)
  const range = { from: startsAt, to: startsAt + 1 }
  const free = await availability(s, eventType, range, booking, { ignoreNotice: true })
  if (!free.has(startsAt)) throw new ApiError(409, 'slot_taken')
  const { reminders } = c.get('project').settings.mail
  await move(s.db, booking, startsAt, { by: 'host', reminders, now: s.now })
  runQueued(c)
  return c.json({ ok: true })
})

panelRoutes.post('/appointments/:id/cancel', async (c) => {
  const s = c.get('s')
  const booking = await ownBooking(c)
  if (booking.ends_at <= s.now) throw new ApiError(409, 'too_late')
  await cancel(s.db, booking, { by: 'host', now: s.now })
  runQueued(c)
  return c.json({ ok: true })
})

panelRoutes.put('/schedule', async (c) => {
  const body = await readBody(
    c,
    z.object({
      weekly: WeeklySchema,
      overrides: OverridesSchema.refine((days) => Object.keys(days).length <= 200),
    }),
  )
  await saveSchedule(c.get('s').db, c.get('host').id, body)
  return c.json({ ok: true })
})

panelRoutes.put('/event-types/:id', async (c) => {
  const rules = await readBody(
    c,
    EventRulesSchema.extend({ active: z.boolean(), price: z.string().trim().max(40) }),
  )
  const s = c.get('s')
  if (!(await saveEventType(s.db, c.get('project').id, c.req.param('id'), rules))) {
    throw new ApiError(404, 'unknown_event_type')
  }
  return c.json({ ok: true })
})

panelRoutes.put('/limits', async (c) => {
  const count = z.int().min(1).max(50)
  const limits = await readBody(c, z.object({ public: count, private: count }))
  await saveLimits(c.get('s').db, c.get('project').id, limits)
  return c.json({ ok: true })
})

panelRoutes.post('/private-link', async (c) => {
  const project = c.get('project')
  const { db } = c.get('s')
  const privateLinkVersion = await rotatePrivateLink(db, project.id)
  const pages = pagesOf(await listEventTypes(db, project.id))
  return c.json({ links: await linksOf(c, { ...project, privateLinkVersion }, pages) })
})

panelRoutes.get('/calendars', async (c) => {
  const s = c.get('s')
  const connection = await connectionOf(s.db, c.get('host').id)
  if (connection?.status !== 'active') throw new ApiError(409, 'google_not_connected')
  let calendars
  try {
    calendars = await (await calendarOf(s, connection)).calendars()
  } catch (error) {
    logError('calendars', error, { host: connection.hostId })
    throw new ApiError(503, 'calendar_unavailable')
  }
  const answer: PanelCalendars = {
    calendars: calendars.map((calendar) => ({
      ...calendar,
      blocks:
        connection.busyCalendarIds.includes(calendar.id) ||
        (calendar.primary && connection.busyCalendarIds.includes('primary')),
    })),
  }
  return c.json(answer)
})

panelRoutes.put('/calendars', async (c) => {
  const { ids } = await readBody(c, z.object({ ids: z.array(z.string().max(300)).max(49) }))
  // The calendar that receives the appointments always counts.
  await saveBusyCalendars(c.get('s').db, c.get('host').id, [...new Set(['primary', ...ids])])
  return c.json({ ok: true })
})

panelRoutes.post('/google/disconnect', async (c) => {
  const s = c.get('s')
  const connection = await connectionOf(s.db, c.get('host').id)
  if (connection) {
    await deleteConnection(s.db, connection.hostId)
    s.runtime.tokens.delete(connection.refreshTokenEnc)
    const refreshToken = await s.vault.open<string>(
      'google',
      connection.hostId,
      connection.refreshTokenEnc,
    )
    if (refreshToken) {
      // Alendly already forgot it; that Google also does is a courtesy that may fail.
      await revoke(s.runtime.fetch, s.to, refreshToken).catch((error: unknown) =>
        logError('google_revoke', error, { host: connection.hostId }),
      )
    }
  }
  return c.json({ ok: true })
})

panelRoutes.post('/contacts/:id/erase', async (c) => {
  const s = c.get('s')
  if (!(await eraseContact(s.db, c.get('project').id, c.req.param('id'), s.now))) {
    throw new ApiError(409, 'has_appointments')
  }
  return c.json({ ok: true })
})

panelRoutes.post('/jobs/retry', async (c) => {
  const s = c.get('s')
  await retryFailedJobs(s.db, c.get('project').id, s.now)
  runQueued(c)
  return c.json({ ok: true })
})

panelRoutes.post('/logout', async (c) => {
  await endHostSessions(c.get('s').db, c.get('host').id)
  closeHostSession(c)
  return c.json({ ok: true })
})

async function ownBooking(c: Ctx): Promise<Booking> {
  const booking = await bookingById(c.get('s').db, c.req.param('id')!)
  if (!booking || booking.host_id !== c.get('host').id) {
    throw new ApiError(404, 'unknown_appointment')
  }
  return booking
}

async function linksOf(c: Ctx, project: Project, pages: string[]): Promise<PageLinks[]> {
  const { vault } = c.get('s')
  return Promise.all(
    pages.map(async (page) => ({
      page,
      publicUrl: `${origin(c)}/${page}`,
      privateUrl: `${origin(c)}/privado#${await vault.link('private-link', privateLinkId(project, page))}`,
    })),
  )
}

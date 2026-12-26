import { Hono } from 'hono'
import { DateTime } from 'luxon'
import { z } from 'zod'
import {
  CODE_DIGITS,
  type BookingAnswer,
  type MeAnswer,
  type MyAppointment,
  type PublicEventType,
  type SlotsAnswer,
} from '../../shared/api.ts'
import { byClientDay, isTimeZone, MINUTE } from '../../shared/slots.ts'
import { availability } from '../availability.ts'
import { normalizeEmail, sameText } from '../crypto.ts'
import { eventTypeById, hostByEmail, listEventTypes, type EventType } from '../db/agenda.ts'
import {
  book,
  bookingById,
  bookingsOfContact,
  cancel,
  move,
  type Booking,
  type BookingDetails,
} from '../db/bookings.ts'
import {
  contactByFingerprint,
  createAccessCode,
  hasConsent,
  tryAccessCode,
  useAccessCode,
} from '../db/people.ts'
import { ApiError } from '../errors.ts'
import {
  checkTurnstile,
  clientEmail,
  doorOf,
  ip,
  limit,
  openClientSession,
  openHostSession,
  opensThrough,
  readBody,
  runQueued,
  type App,
  type Ctx,
} from '../http.ts'
import { openMeeting } from '../jobs.ts'

const HOUR = 60 * MINUTE

const timeZone = z.string().refine(isTimeZone)
const token = z.string().max(300)
const email = z
  .email()
  .max(200)
  .transform((value) => normalizeEmail(value))
const name = z.string().trim().min(2).max(100)
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

export const publicRoutes = new Hono<App>()

publicRoutes.post('/event-types', async (c) => {
  const body = await readBody(c, z.object({ privateToken: token.optional() }))
  const door = await doorOf(c, body.privateToken)
  const types = await listEventTypes(c.get('s').db, c.get('project').id)
  return c.json({
    eventTypes: types.filter((type) => opensThrough(type, door)).map(toPublic),
  })
})

publicRoutes.post('/slots', async (c) => {
  const body = await readBody(
    c,
    z.object({
      eventType: z.string().max(80).optional(),
      month,
      timeZone,
      privateToken: token.optional(),
      manageToken: token.optional(),
    }),
  )
  const s = c.get('s')
  const allowed = await c.env.SLOTS_LIMITER?.limit({ key: ip(c) })
  if (allowed?.success === false) throw new ApiError(429, 'too_many_tries')

  let eventType: EventType
  let moving: Booking | undefined
  if (body.manageToken) {
    moving = await managed(c, body.manageToken)
    eventType = await eventTypeById(s.db, moving.event_type_id)
  } else {
    eventType = await findEventType(c, body.eventType, body.privateToken)
  }

  const start = DateTime.fromFormat(body.month, 'yyyy-MM', { zone: body.timeZone })
  const range = { from: start.toMillis(), to: start.plus({ months: 1 }).toMillis() }
  const slots = await availability(s, eventType, range, moving)
  const answer: SlotsAnswer = { days: byClientDay(slots, body.timeZone) }
  return c.json(answer)
})

const BookingSchema = z.object({
  eventType: z.string().max(80),
  startsAt: z.int().positive(),
  timeZone,
  idempotencyKey: z.uuid(),
  privateToken: token.optional(),
  person: z
    .object({
      name,
      email: email.optional(),
      phone: z
        .string()
        .trim()
        .regex(/^\+?[\d\s()-]{7,20}$/),
    })
    .optional(),
  minorName: name.optional(),
  companionEmail: email.optional(),
  consentVersion: z.string().max(40).optional(),
  guardian: z.boolean().optional(),
  turnstileToken: z.string().max(4000).optional(),
})

publicRoutes.post('/bookings', async (c) => {
  const body = await readBody(c, BookingSchema)
  const s = c.get('s')
  const project = c.get('project')
  const { privacy, mail } = project.settings
  const verified = await clientEmail(c)

  // The same request, sent again by a bad connection, gets the same answer.
  const before = await s.db
    .prepare('SELECT * FROM bookings WHERE project_id = ? AND idempotency_key = ?')
    .bind(project.id, body.idempotencyKey)
    .first<Booking>()
  if (before) return c.json(await answerFor(c, before, verified !== null))

  await limit(c, 'book', ip(c), 20, HOUR)
  if (!verified) await checkTurnstile(c, body.turnstileToken)
  const door = await doorOf(c, body.privateToken)
  if (door === 'private' && !verified) throw new ApiError(401, 'session_expired')
  const eventType = await findEventType(c, body.eventType, body.privateToken)

  const address = verified ?? body.person?.email
  if (!address) throw new ApiError(400, 'invalid_body')
  const emailFp = await s.vault.emailFingerprint(project.id, address)
  // Only somebody who proved the mailbox is theirs may use, or change, what is stored.
  const known = verified ? await contactByFingerprint(s.db, project.id, emailFp) : null
  const stored = known
    ? await s.vault.open<{ name: string; phone: string }>(
        'contact',
        `contact:${known.id}`,
        known.data_enc,
      )
    : null
  const person = body.person ?? stored
  if (!person) throw new ApiError(400, 'invalid_body')

  // A guardian answers for a minor each time, not once and for all.
  const consented =
    known && !body.minorName ? await hasConsent(s.db, known.id, privacy.consentVersion) : false
  if (body.consentVersion === undefined && !consented) throw new ApiError(400, 'consent_missing')
  if (body.consentVersion !== undefined && body.consentVersion !== privacy.consentVersion) {
    throw new ApiError(409, 'consent_changed')
  }
  if (body.minorName && (privacy.minors !== 'guardian' || !body.guardian)) {
    throw new ApiError(400, 'guardian_missing')
  }
  if (body.companionEmail && !eventType.allowCompanion) throw new ApiError(400, 'invalid_body')

  const range = { from: body.startsAt, to: body.startsAt + 1 }
  const freeHosts = (await availability(s, eventType, range)).get(body.startsAt)
  if (!freeHosts) throw new ApiError(409, 'slot_taken')

  const id = crypto.randomUUID()
  const contactId = known?.id ?? crypto.randomUUID()
  const contactData = { name: person.name, email: address, phone: person.phone }
  const details: BookingDetails = {
    ...contactData,
    ...(body.minorName ? { minorName: body.minorName } : {}),
    ...(body.companionEmail && body.companionEmail !== address
      ? { companionEmail: body.companionEmail }
      : {}),
  }
  const result = await book(s.db, {
    id,
    projectId: project.id,
    eventType,
    freeHosts,
    startsAt: body.startsAt,
    contact: {
      id: contactId,
      emailFp,
      dataEnc: await s.vault.seal('contact', `contact:${contactId}`, contactData),
      update: known !== null,
    },
    detailsEnc: await s.vault.seal('booking', `details:${id}`, details),
    clientTimeZone: body.timeZone,
    idempotencyKey: body.idempotencyKey,
    consent:
      body.consentVersion !== undefined
        ? { version: body.consentVersion, givenAs: body.minorName ? 'guardian' : 'self' }
        : null,
    maxFuture: door === 'private' ? project.maxFuturePrivate : project.maxFuturePublic,
    onLimit: verified ? 'refuse' : 'hold',
    reminders: mail.reminders,
    now: s.now,
  })
  runQueued(c)
  if (result.kind === 'held' || !verified) return c.json({ outcome: 'sent' } as BookingAnswer)
  return c.json(await answerFor(c, result.booking, true))
})

publicRoutes.post('/access/code', async (c) => {
  const body = await readBody(
    c,
    z.object({
      email,
      purpose: z.enum(['client', 'host']),
      turnstileToken: z.string().max(4000).optional(),
    }),
  )
  const s = c.get('s')
  const project = c.get('project')
  await limit(c, 'code-ip', ip(c), 12, HOUR)
  await limit(c, 'code-pair', `${ip(c)}:${body.email}`, 5, HOUR)
  // Wider, so that somebody else asking for codes does not keep the owner of the mailbox out.
  await limit(c, 'code-mail', body.email, 15, HOUR)
  await checkTurnstile(c, body.turnstileToken)

  // The answer never says whether that address belongs to somebody here.
  const id = crypto.randomUUID()
  if (body.purpose === 'client' || (await hostByEmail(s.db, project.id, body.email))) {
    await createAccessCode(s.db, {
      id,
      projectId: project.id,
      purpose: body.purpose,
      emailFp: await s.vault.emailFingerprint(project.id, body.email),
      emailEnc: await s.vault.seal('code', id, body.email),
      now: s.now,
    })
    runQueued(c)
  }
  return c.json({ id })
})

publicRoutes.post('/access/verify', async (c) => {
  const body = await readBody(
    c,
    z.object({
      id: z.uuid(),
      code: z.string().regex(/^\d{6,8}$/),
      purpose: z.enum(['client', 'host']),
    }),
  )
  const s = c.get('s')
  const project = c.get('project')
  await limit(c, 'verify-ip', ip(c), 40, HOUR)
  const code = await tryAccessCode(s.db, {
    id: body.id,
    projectId: project.id,
    purpose: body.purpose,
    now: s.now,
  })
  if (!code || !sameText(await s.vault.accessCode(code.id, CODE_DIGITS[body.purpose]), body.code)) {
    throw new ApiError(401, 'wrong_code')
  }
  const address = await s.vault.open<string>('code', code.id, code.email_enc)
  if (!address || !(await useAccessCode(s.db, code.id, s.now))) {
    throw new ApiError(401, 'wrong_code')
  }
  if (body.purpose === 'client') return c.json({ session: await openClientSession(c, address) })

  const host = await hostByEmail(s.db, project.id, address)
  if (!host) throw new ApiError(401, 'wrong_code')
  await openHostSession(c, host)
  return c.json({ ok: true })
})

publicRoutes.get('/me', async (c) => {
  const address = await clientEmail(c)
  if (!address) throw new ApiError(401, 'session_expired')
  const s = c.get('s')
  const project = c.get('project')
  const emailFp = await s.vault.emailFingerprint(project.id, address)
  const contact = await contactByFingerprint(s.db, project.id, emailFp)
  if (!contact) {
    return c.json({ person: null, needsConsent: true, appointments: [] } as MeAnswer)
  }
  const [data, consented, bookings, types] = await Promise.all([
    s.vault.open<{ name: string; phone: string }>(
      'contact',
      `contact:${contact.id}`,
      contact.data_enc,
    ),
    hasConsent(s.db, contact.id, project.settings.privacy.consentVersion),
    bookingsOfContact(s.db, contact.id, s.now),
    listEventTypes(s.db, project.id),
  ])
  const answer: MeAnswer = {
    person: data ? { name: data.name, phone: data.phone } : null,
    needsConsent: !consented,
    appointments: await Promise.all(
      bookings.map((booking) =>
        toAppointment(
          c,
          booking,
          types.find((type) => type.id === booking.event_type_id)!,
        ),
      ),
    ),
  }
  return c.json(answer)
})

const manageBody = z.object({ token })

publicRoutes.post('/manage', async (c) => {
  const body = await readBody(c, manageBody)
  const booking = await managed(c, body.token)
  return c.json({ appointment: await toAppointment(c, booking) })
})

publicRoutes.post('/manage/move', async (c) => {
  const body = await readBody(c, manageBody.extend({ startsAt: z.int().positive() }))
  const s = c.get('s')
  const booking = await managed(c, body.token)
  const eventType = await eventTypeById(s.db, booking.event_type_id)
  if (booking.starts_at === body.startsAt) {
    return c.json({ appointment: await toAppointment(c, booking, eventType) })
  }
  checkChange(booking, eventType, s.now)
  const range = { from: body.startsAt, to: body.startsAt + 1 }
  const free = await availability(s, eventType, range, booking)
  if (!free.has(body.startsAt)) throw new ApiError(409, 'slot_taken')
  const moved = await move(s.db, booking, body.startsAt, {
    by: 'client',
    reminders: c.get('project').settings.mail.reminders,
    now: s.now,
  })
  runQueued(c)
  return c.json({ appointment: await toAppointment(c, moved, eventType) })
})

publicRoutes.post('/manage/cancel', async (c) => {
  const body = await readBody(c, manageBody)
  const s = c.get('s')
  const booking = await managed(c, body.token)
  const eventType = await eventTypeById(s.db, booking.event_type_id)
  if (booking.status === 'confirmed') {
    checkChange(booking, eventType, s.now)
    await cancel(s.db, booking, { by: 'client', now: s.now })
    runQueued(c)
  }
  const after = await bookingById(s.db, booking.id)
  return c.json({ appointment: await toAppointment(c, after!, eventType) })
})

async function managed(c: Ctx, manageToken: string): Promise<Booking> {
  const s = c.get('s')
  const id = await s.vault.readLink('manage-link', manageToken)
  const booking = id ? await bookingById(s.db, id) : null
  if (!booking || booking.project_id !== c.get('project').id) {
    throw new ApiError(404, 'unknown_appointment')
  }
  return booking
}

function canChange(booking: Booking, eventType: EventType, now: number): boolean {
  return (
    booking.status === 'confirmed' && booking.starts_at - now >= eventType.changeNoticeMin * MINUTE
  )
}

function checkChange(booking: Booking, eventType: EventType, now: number): void {
  if (booking.status !== 'confirmed') throw new ApiError(409, 'already_canceled')
  if (!canChange(booking, eventType, now)) throw new ApiError(409, 'too_late')
}

async function findEventType(
  c: Ctx,
  slug: string | undefined,
  privateToken: string | undefined,
): Promise<EventType> {
  const door = await doorOf(c, privateToken)
  const types = await listEventTypes(c.get('s').db, c.get('project').id)
  const eventType = types.find((type) => type.slug === slug && opensThrough(type, door))
  if (!eventType) throw new ApiError(404, 'unknown_event_type')
  return eventType
}

async function answerFor(c: Ctx, booking: Booking, verified: boolean): Promise<BookingAnswer> {
  if (!verified || booking.status === 'held') return { outcome: 'sent' }
  return { outcome: 'booked', appointment: await toAppointment(c, booking) }
}

async function toAppointment(c: Ctx, booking: Booking, known?: EventType): Promise<MyAppointment> {
  const s = c.get('s')
  const eventType = known ?? (await eventTypeById(s.db, booking.event_type_id))
  const meeting = booking.status === 'confirmed' ? await openMeeting(s, booking) : null
  return {
    token: await s.vault.link('manage-link', booking.id),
    eventType: toPublic(eventType),
    startsAt: booking.starts_at,
    endsAt: booking.ends_at,
    status: booking.status === 'canceled' ? 'canceled' : 'confirmed',
    meetUrl: meeting?.meetUrl ?? null,
    canChange: canChange(booking, eventType, s.now),
  }
}

function toPublic(type: EventType): PublicEventType {
  return {
    slug: type.slug,
    name: type.name,
    description: type.description,
    price: type.price,
    durationMin: type.durationMin,
    allowCompanion: type.allowCompanion,
    maxDaysAhead: type.maxDaysAhead,
    changeNoticeMin: type.changeNoticeMin,
  }
}

import { Hono } from 'hono'
import { z } from 'zod'
import type { BookingAnswer } from '../../shared/api.ts'
import { isTimeZone, MINUTE } from '../../shared/slots.ts'
import { canChange, openContact, toAppointment, toPublic } from '../answers.ts'
import { availability, slotsAhead } from '../availability.ts'
import { eventTypeById, listEventTypes, type EventType } from '../db/agenda.ts'
import {
  book,
  bookingById,
  bookingOfRequest,
  cancel,
  move,
  type Booking,
  type BookingDetails,
} from '../db/bookings.ts'
import { hasConsent } from '../db/people.ts'
import { doorOf, maxFuture, offeredTo, opens, readPrivateLink, type Door } from '../doors.ts'
import { ApiError } from '../errors.ts'
import { checkTurnstile, ip, limit, readBody, runQueued, type App, type Ctx } from '../http.ts'
import { currentVisitor, type Visitor } from '../visitor.ts'
import { emailSchema, nameSchema, phoneSchema } from './fields.ts'

const HOUR = 60 * MINUTE

const timeZone = z.string().refine(isTimeZone)
const token = z.string().max(300)
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

export const publicRoutes = new Hono<App>()

publicRoutes.post('/event-types', async (c) => {
  const body = await readBody(c, z.object({ privateToken: token.optional() }))
  const [visitor, link, all] = await Promise.all([
    currentVisitor(c),
    readPrivateLink(c, body.privateToken),
    listEventTypes(c.get('s').db, c.get('project').id),
  ])
  const types = link ? all.filter((type) => type.page === link.page) : all
  // The page of that link is gone.
  if (link && types.length === 0) throw new ApiError(403, 'link_expired')
  return c.json({ eventTypes: offeredTo(visitor, types, link).map(toPublic) })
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
    eventType = (await findEventType(c, body, await currentVisitor(c))).eventType
  }

  return c.json(await slotsAhead(s, eventType, body, moving))
})

const BookingSchema = z.object({
  eventType: z.string().max(80),
  startsAt: z.int().positive(),
  timeZone,
  idempotencyKey: z.uuid(),
  privateToken: token.optional(),
  person: z
    .object({
      name: nameSchema,
      email: emailSchema.optional(),
      phone: phoneSchema.optional(),
    })
    .optional(),
  minorName: nameSchema.optional(),
  companionEmail: emailSchema.optional(),
  consentVersion: z.string().max(40).optional(),
  guardian: z.boolean().optional(),
  turnstileToken: z.string().max(4000).optional(),
})

publicRoutes.post('/bookings', async (c) => {
  const body = await readBody(c, BookingSchema)
  const s = c.get('s')
  const project = c.get('project')
  const { privacy, mail, googleOnly } = project.settings
  const typed = body.person?.email
  if (googleOnly && typed) throw new ApiError(403, 'google_only')
  // Whoever types an address books as anybody would, even if this browser knows somebody else.
  const visitor = typed ? null : await currentVisitor(c)
  if (googleOnly && !visitor) throw new ApiError(401, 'session_expired')

  // The same request, sent again by a bad connection, gets the same answer.
  const before = await bookingOfRequest(s.db, project.id, body.idempotencyKey)
  if (before) return c.json(await answerFor(c, before, visitor !== null))

  await limit(c, 'book', ip(c), 20, HOUR)
  if (!visitor) await checkTurnstile(c, body.turnstileToken)
  const { eventType, door } = await findEventType(c, body, visitor)
  if (door !== 'public' && !visitor) throw new ApiError(401, 'session_expired')

  const address = visitor?.email ?? typed
  // Only somebody who proved the mailbox is theirs may use, or change, what is stored.
  const known = visitor?.contact ?? null
  const stored = known ? await openContact(c, known) : null
  const personName = body.person?.name ?? stored?.name
  const phone = body.person?.phone ?? stored?.phone
  if (!address || !personName || !phone) throw new ApiError(400, 'invalid_body')

  // Whether it is for a minor is asked with the first appointment: after it, it is known.
  const asked = door === 'public' && !eventType.allowCompanion
  const minorName =
    body.minorName ?? (asked || eventType.allowCompanion ? undefined : stored?.minorName)
  const consented =
    known && !body.minorName
      ? await hasConsent(s.db, known.id, privacy.consentVersion, minorName !== undefined)
      : false
  if (body.consentVersion === undefined && !consented) throw new ApiError(400, 'consent_missing')
  if (body.consentVersion !== undefined && body.consentVersion !== privacy.consentVersion) {
    throw new ApiError(409, 'consent_changed')
  }
  // Whoever authorizes for a minor says each time that they are the guardian. The name may have been
  // written down by the professional, and then nobody said it before.
  const asGuardian = minorName !== undefined && body.consentVersion !== undefined
  if (asGuardian && (privacy.minors !== 'guardian' || !body.guardian)) {
    throw new ApiError(400, 'guardian_missing')
  }
  if (body.companionEmail && !eventType.allowCompanion) throw new ApiError(400, 'invalid_body')

  const range = { from: body.startsAt, to: body.startsAt + 1 }
  const freeHosts = (await availability(s, eventType, range)).get(body.startsAt)
  if (!freeHosts) throw new ApiError(409, 'slot_taken')

  const id = crypto.randomUUID()
  const contactId = known?.id ?? crypto.randomUUID()
  const person = { name: personName, email: address, phone }
  // Whoever never came may have said it by mistake, and answers again.
  const answersAgain = asked && !known?.came_to.length
  const theirMinor = body.minorName ?? (answersAgain ? undefined : stored?.minorName)
  const contactData = { ...person, ...(theirMinor ? { minorName: theirMinor } : {}) }
  const details: BookingDetails = {
    ...person,
    ...(minorName ? { minorName } : {}),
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
      emailFp: await s.vault.emailFingerprint(project.id, address),
      phoneFp: await s.vault.phoneFingerprint(project.id, phone),
      googleFp: visitor?.google?.fp ?? null,
      dataEnc: await s.vault.seal('contact', `contact:${contactId}`, contactData),
      update: known !== null,
      claimed: visitor !== null,
    },
    detailsEnc: await s.vault.seal('booking', `details:${id}`, details),
    clientTimeZone: body.timeZone,
    privateLinkVersion: door === 'link' ? project.privateLinkVersion : null,
    idempotencyKey: body.idempotencyKey,
    consent:
      body.consentVersion !== undefined
        ? { version: body.consentVersion, givenAs: asGuardian ? 'guardian' : 'self' }
        : null,
    maxFuture: maxFuture(project, door),
    onLimit: visitor ? 'refuse' : 'hold',
    reminders: mail.reminders,
    now: s.now,
  })
  runQueued(c)
  if (result.kind === 'held' || !visitor) return c.json({ outcome: 'sent' } as BookingAnswer)
  return c.json(await answerFor(c, result.booking, true))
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

function checkChange(booking: Booking, eventType: EventType, now: number): void {
  if (booking.status !== 'confirmed') throw new ApiError(409, 'already_canceled')
  if (!canChange(booking, eventType, now)) throw new ApiError(409, 'too_late')
}

async function findEventType(
  c: Ctx,
  asked: { eventType?: string | undefined; privateToken?: string | undefined },
  visitor: Visitor | null,
): Promise<{ eventType: EventType; door: Door }> {
  const [types, link] = await Promise.all([
    listEventTypes(c.get('s').db, c.get('project').id),
    readPrivateLink(c, asked.privateToken),
  ])
  const eventType = types.find((type) => type.slug === asked.eventType)
  const door = eventType && doorOf(eventType.page, visitor, link)
  if (!door || !opens(eventType, door)) throw new ApiError(404, 'unknown_event_type')
  return { eventType, door }
}

async function answerFor(c: Ctx, booking: Booking, verified: boolean): Promise<BookingAnswer> {
  if (!verified || booking.status === 'held') return { outcome: 'sent' }
  return { outcome: 'booked', appointment: await toAppointment(c, booking) }
}

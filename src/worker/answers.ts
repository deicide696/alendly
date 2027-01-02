import type { MeAnswer, MyAppointment, PublicEventType } from '../shared/api.ts'
import { MINUTE } from '../shared/slots.ts'
import { eventTypeById, listEventTypes, type EventType } from './db/agenda.ts'
import { bookingsOfContact, type Booking } from './db/bookings.ts'
import { hasConsent, type Contact } from './db/people.ts'
import { doorPath } from './doors.ts'
import type { Ctx } from './http.ts'
import { openMeeting } from './jobs.ts'
import type { Visitor } from './visitor.ts'

/** What clients get to see of an event type, of an appointment and of themselves. */

export function toPublic(type: EventType): PublicEventType {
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

export function canChange(booking: Booking, eventType: EventType, now: number): boolean {
  return (
    booking.status === 'confirmed' && booking.starts_at - now >= eventType.changeNoticeMin * MINUTE
  )
}

export async function toAppointment(
  c: Ctx,
  booking: Booking,
  known?: EventType,
): Promise<MyAppointment> {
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
    bookAgain: await doorPath(s.vault, booking),
  }
}

export async function toMe(c: Ctx, visitor: Visitor): Promise<MeAnswer> {
  const s = c.get('s')
  const project = c.get('project')
  const { contact } = visitor
  const [data, consented, bookings, types] = contact
    ? await Promise.all([
        openContact(c, contact),
        hasConsent(s.db, contact.id, project.settings.privacy.consentVersion),
        bookingsOfContact(s.db, contact.id, s.now),
        listEventTypes(s.db, project.id),
      ])
    : [null, false, [], []]
  const ahead = bookings.filter((booking) => booking.starts_at > s.now).length
  return {
    emailHint: maskEmail(visitor.email),
    person: data && {
      name: data.name,
      phoneHint: `••• ${data.phone.replaceAll(/\D/g, '').slice(-4)}`,
    },
    googleName: visitor.googleName,
    remembered: visitor.remembered,
    needsConsent: !consented,
    canBook: {
      public: ahead < project.maxFuturePublic,
      private: ahead < project.maxFuturePrivate,
    },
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
}

export function openContact(c: Ctx, contact: Contact) {
  return c
    .get('s')
    .vault.open<{ name: string; phone: string }>(
      'contact',
      `contact:${contact.id}`,
      contact.data_enc,
    )
}

/** Enough to know which of their addresses it is, and useless to anybody else. */
function maskEmail(address: string): string {
  const [local = '', domain = ''] = address.split('@')
  return `${local.slice(0, local.length > 3 ? 2 : 1)}•••@${domain}`
}

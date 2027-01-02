import { DateTime } from 'luxon'
import type { MeAnswer, MyAppointment, MyPage, PublicEventType } from '../shared/api.ts'
import { DAY, MINUTE } from '../shared/slots.ts'
import { eventTypeById, listEventTypes, type EventType } from './db/agenda.ts'
import { bookingsOfContact, lastTimes, type Booking, type PastTime } from './db/bookings.ts'
import { hasConsent, type Contact } from './db/people.ts'
import { doorOf, doorPath, maxFuture, offeredTo, pagesOf } from './doors.ts'
import type { Ctx } from './http.ts'
import { openMeeting } from './jobs.ts'
import type { Visitor } from './visitor.ts'

/** What clients get to see of an event type, of an appointment and of themselves. */

export function toPublic(type: EventType): PublicEventType {
  return {
    slug: type.slug,
    page: type.page,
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
    bookAgain: await doorPath(s.vault, booking, eventType.page),
  }
}

export async function toMe(
  c: Ctx,
  visitor: Visitor,
  reading = listEventTypes(c.get('s').db, c.get('project').id),
): Promise<MeAnswer> {
  const s = c.get('s')
  const project = c.get('project')
  const { contact } = visitor
  const { consentVersion } = project.settings.privacy
  const [types, [data, consented], bookings, last] = await Promise.all([
    reading,
    contact
      ? openContact(c, contact).then(async (known) => {
          const forMinor = Boolean(known?.minorName)
          return [known, await hasConsent(s.db, contact.id, consentVersion, forMinor)] as const
        })
      : [null, false],
    contact ? bookingsOfContact(s.db, contact.id, s.now) : [],
    contact?.came_to.length ? lastTimes(s.db, contact.id) : [],
  ])
  const theirs = offeredTo(visitor, types)
  const typeOf = (booking: Booking) => types.find((type) => type.id === booking.event_type_id)!
  return {
    emailHint: maskEmail(visitor.email),
    person: data && {
      name: data.name,
      phoneHint: `••• ${data.phone.replaceAll(/\D/g, '').slice(-4)}`,
      minorName: data.minorName ?? null,
    },
    googleName: visitor.google?.name ?? null,
    remembered: visitor.remembered,
    needsConsent: !consented,
    eventTypes: theirs.map(toPublic),
    pages: pagesOf(types).map((page) => {
      const door = doorOf(page, visitor, null)
      const ahead = bookings.filter((b) => b.starts_at > s.now && typeOf(b).page === page).length
      return {
        page,
        came: door === 'returning',
        canBook: {
          public: ahead < maxFuture(project, door),
          private: ahead < maxFuture(project, 'link'),
        },
        usual: usualTime(
          last,
          theirs.filter((type) => type.page === page),
          s.now,
        ),
      }
    }),
    appointments: await Promise.all(
      bookings.map((booking) => toAppointment(c, booking, typeOf(booking))),
    ),
  }
}

const WEEK = 7 * DAY

/** Twice at the same hour of the same weekday is a habit. Once is not. */
function usualTime(last: PastTime[], eventTypes: EventType[], now: number): MyPage['usual'] {
  const habits = new Map<string, { slug: string; latest: DateTime; times: number }>()
  for (const { event_type_id, starts_at, client_time_zone: zone } of last) {
    const slug = eventTypes.find((type) => type.id === event_type_id)?.slug
    if (!slug) continue
    const latest = DateTime.fromMillis(starts_at, { zone })
    const habit = `${slug} ${latest.toFormat('c HH:mm')}`
    const known = habits.get(habit) ?? { slug, latest, times: 0 }
    habits.set(habit, { ...known, times: known.times + 1 })
  }
  const [usual] = [...habits.values()].sort((a, b) => b.times - a.times)
  if (!usual || usual.times < 2) return null
  const over = Math.floor((now - usual.latest.toMillis()) / WEEK)
  // The first may be over, and the rest reach as far as an answer of /slots: two months.
  const times = Array.from({ length: 11 }, (_, i) =>
    usual.latest.plus({ weeks: over + i }).toMillis(),
  )
  return { eventType: usual.slug, times: times.filter((at) => at > now) }
}

export function openContact(c: Ctx, contact: Contact) {
  return c
    .get('s')
    .vault.open<{ name: string; phone: string; minorName?: string }>(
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

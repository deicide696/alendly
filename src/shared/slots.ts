import { DateTime, IANAZone } from 'luxon'
import type { EventRules, Hours } from './config.ts'

export const MINUTE = 60_000
export const DAY = 1440 * MINUTE

export type SlotRules = Pick<
  EventRules,
  'durationMin' | 'stepMin' | 'bufferBeforeMin' | 'bufferAfterMin' | 'minNoticeMin' | 'maxDaysAhead'
>

export interface Interval {
  start: number
  end: number
}

export interface HostCalendar {
  hostId: string
  timeZone: string
  /** 1 = Monday … 7 = Sunday. */
  weekly: Partial<Record<number, Hours[]>>
  /** Dates with their own hours ('2027-01-06'). An empty list is a closed day. */
  overrides: Record<string, Hours[]>
  /** Busy in the calendar plus our own bookings with their buffers. */
  busy: Interval[]
}

const zones = new Set<string>()

export function isTimeZone(name: string): boolean {
  // Only the names that exist are remembered, so the set cannot grow without end.
  if (zones.has(name)) return true
  if (!IANAZone.isValidZone(name)) return false
  zones.add(name)
  return true
}

/** The moment of a clock time, given when the day starts and when the next one does. */
function at(day: DateTime, next: DateTime, time: string): number {
  const [hour = 0, minute = 0] = time.split(':').map(Number)
  // Only a day when the clock changes needs the time zone, which is slow to ask.
  if (next.toMillis() - day.toMillis() === DAY) {
    return day.toMillis() + (hour * 60 + minute) * MINUTE
  }
  return day.set({ hour, minute }).toMillis()
}

/** Every open slot that starts in [from, to), with the hosts who are free at that time. */
export function openSlots(
  rules: SlotRules,
  hosts: HostCalendar[],
  from: number,
  to: number,
  now: number,
): Map<number, string[]> {
  const earliest = Math.max(from, now + rules.minNoticeMin * MINUTE)
  const latest = Math.min(to, now + rules.maxDaysAhead * DAY)
  const duration = rules.durationMin * MINUTE
  const slots = new Map<number, string[]>()

  for (const host of hosts) {
    let day = DateTime.fromMillis(earliest, { zone: host.timeZone }).startOf('day')
    for (let next; day.toMillis() < latest; day = next) {
      next = day.plus({ days: 1 })
      const hours = host.overrides[day.toISODate()!] ?? host.weekly[day.weekday] ?? []
      for (const { start, end } of hours) {
        const close = at(day, next, end)
        for (let t = at(day, next, start); t + duration <= close; t += rules.stepMin * MINUTE) {
          if (t < earliest || t >= latest) continue
          // The meeting and its buffers must be free; a buffer may fall outside the working hours.
          const a = t - rules.bufferBeforeMin * MINUTE
          const b = t + duration + rules.bufferAfterMin * MINUTE
          if (host.busy.some((x) => x.start < b && x.end > a)) continue
          const free = slots.get(t)
          if (free) free.push(host.hostId)
          else slots.set(t, [host.hostId])
        }
      }
    }
  }
  return slots
}

/** The slots grouped by the client's own day, in their time zone. */
export function byClientDay(
  slots: Map<number, string[]>,
  timeZone: string,
): Record<string, number[]> {
  const days: Record<string, number[]> = {}
  let today: number[] = []
  let tomorrow = -Infinity
  for (const t of [...slots.keys()].sort((x, y) => x - y)) {
    // Asking for the date of every slot would cost most of the time a request has.
    if (t >= tomorrow) {
      const day = DateTime.fromMillis(t, { zone: timeZone }).startOf('day')
      tomorrow = day.plus({ days: 1 }).toMillis()
      days[day.toISODate()!] = today = []
    }
    today.push(t)
  }
  return days
}

/** What is left of `busy` once `hole` is taken out. */
export function without(busy: Interval[], hole: Interval): Interval[] {
  return busy.flatMap(({ start, end }) => {
    if (end <= hole.start || start >= hole.end) return [{ start, end }]
    const left = { start, end: hole.start }
    const right = { start: hole.end, end }
    return [left, right].filter((x) => x.start < x.end)
  })
}

import { DateTime } from 'luxon'
import { expect, test } from 'vitest'
import { byClientDay, openSlots, without, type HostCalendar } from '../src/shared/slots.ts'

const MIN = 60_000
const rules = {
  durationMin: 60,
  stepMin: 30,
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  minNoticeMin: 0,
  maxDaysAhead: 60,
}
const utc = (text: string) => Date.parse(`${text}Z`)

function host(overrides: Partial<HostCalendar> = {}): HostCalendar {
  return {
    hostId: 'a',
    timeZone: 'America/Bogota',
    weekly: { 1: [{ start: '09:00', end: '12:00' }] },
    overrides: {},
    busy: [],
    ...overrides,
  }
}

const monday = { from: utc('2027-01-04T00:00'), to: utc('2027-01-05T05:00') }
const hours = (slots: Map<number, string[]>, zone = 'America/Bogota') =>
  [...slots.keys()].sort().map((t) => DateTime.fromMillis(t, { zone }).toFormat('HH:mm'))

test('offers every step where the whole appointment fits', () => {
  const slots = openSlots(rules, [host()], monday.from, monday.to, monday.from)
  expect(hours(slots)).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00'])
})

test('a buffer needs free time but may fall outside the working hours', () => {
  const busy = [{ start: utc('2027-01-04T15:30'), end: utc('2027-01-04T16:00') }] // 10:30 a 11:00
  const slots = openSlots(
    { ...rules, bufferBeforeMin: 15, bufferAfterMin: 15 },
    [host({ busy })],
    monday.from,
    monday.to,
    monday.from,
  )
  expect(hours(slots)).toEqual(['09:00'])
})

test('a date with its own hours replaces the week, and an empty one closes the day', () => {
  const closed = host({ overrides: { '2027-01-04': [] } })
  expect(openSlots(rules, [closed], monday.from, monday.to, monday.from).size).toBe(0)
  const short = host({ overrides: { '2027-01-04': [{ start: '15:00', end: '16:00' }] } })
  expect(hours(openSlots(rules, [short], monday.from, monday.to, monday.from))).toEqual(['15:00'])
})

test('respects the notice and the days ahead', () => {
  const now = utc('2027-01-04T13:10') // 8:10 en Bogotá
  const slots = openSlots({ ...rules, minNoticeMin: 120 }, [host()], monday.from, monday.to, now)
  expect(hours(slots)).toEqual(['10:30', '11:00'])
  const later = { from: utc('2027-01-18T00:00'), to: utc('2027-01-19T05:00') }
  const near = { ...rules, maxDaysAhead: 7 }
  expect(openSlots(near, [host()], later.from, later.to, now).size).toBe(0)
})

test('follows the clock change of the host', () => {
  const newYork = host({
    timeZone: 'America/New_York',
    weekly: { 1: [{ start: '09:00', end: '10:00' }] },
  })
  const range = [utc('2027-03-08T00:00'), utc('2027-03-16T00:00')] as const
  const slots = openSlots(rules, [newYork], range[0], range[1], range[0])
  // New York springs forward on 14 March 2027; Bogotá never changes.
  expect(hours(slots)).toEqual(['09:00', '08:00'])
})

test('groups by the day of the client, not of the host', () => {
  const slots = openSlots(rules, [host()], monday.from, monday.to, monday.from)
  expect(Object.keys(byClientDay(slots, 'Asia/Tokyo'))).toEqual(['2027-01-04', '2027-01-05'])
})

test('joins the hosts who are free at the same time', () => {
  const b = host({ hostId: 'b', weekly: { 1: [{ start: '10:00', end: '11:00' }] } })
  const slots = openSlots(rules, [host(), b], monday.from, monday.to, monday.from)
  expect(slots.get(utc('2027-01-04T15:00'))).toEqual(['a', 'b'])
  expect(slots.get(utc('2027-01-04T14:00'))).toEqual(['a'])
})

test('takes a booking out of the busy time so it can move next to itself', () => {
  expect(without([{ start: 0, end: 10 }], { start: 3, end: 5 })).toEqual([
    { start: 0, end: 3 },
    { start: 5, end: 10 },
  ])
  expect(without([{ start: 3, end: 5 }], { start: 3, end: 5 })).toEqual([])
  expect(without([{ start: 0, end: 2 }], { start: 3, end: 5 })).toEqual([{ start: 0, end: 2 }])
})

test('agrees with a minute by minute search over random agendas', () => {
  const zones = [
    'America/Bogota',
    'America/New_York',
    'Europe/Madrid',
    'Asia/Kolkata',
    'Australia/Lord_Howe',
  ]
  let seed = 7
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const clock = (min: number) =>
    `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
  let total = 0

  for (let round = 0; round < 60; round++) {
    const zone = zones[round % zones.length]!
    // Around the clock changes of spring and autumn.
    const from = utc(round % 2 ? '2027-03-12T00:00' : '2027-10-30T00:00')
    const to = from + 4 * 1440 * MIN
    const r = {
      durationMin: 20 + 5 * random(12),
      stepMin: [15, 20, 30, 45][random(4)]!,
      bufferBeforeMin: 5 * random(4),
      bufferAfterMin: 5 * random(4),
      minNoticeMin: random(600),
      maxDaysAhead: 1 + random(5),
    }
    const open = 60 * (6 + random(4))
    const weekly = Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7].map((d) => [
        d,
        [{ start: clock(open), end: clock(open + 60 * (2 + random(8))) }],
      ]),
    )
    const busy = Array.from({ length: 6 }, () => {
      const start = from + 5 * random(1100) * MIN
      return { start, end: start + (15 + 5 * random(30)) * MIN }
    })
    const expected: number[] = []
    for (let t = from; t < to; t += MIN) {
      if (t < from + r.minNoticeMin * MIN || t >= from + r.maxDaysAhead * 1440 * MIN) continue
      const local = DateTime.fromMillis(t, { zone })
      const h = weekly[local.weekday]![0]!
      const [sh, sm] = h.start.split(':').map(Number) as [number, number]
      const [eh, em] = h.end.split(':').map(Number) as [number, number]
      const start = local.set({ hour: sh, minute: sm, second: 0, millisecond: 0 }).toMillis()
      const end = local.set({ hour: eh, minute: em, second: 0, millisecond: 0 }).toMillis()
      if (t < start || (t - start) % (r.stepMin * MIN) !== 0) continue
      if (t + r.durationMin * MIN > end) continue
      const a = t - r.bufferBeforeMin * MIN
      const b = t + (r.durationMin + r.bufferAfterMin) * MIN
      if (busy.some((x) => x.start < b && x.end > a)) continue
      expected.push(t)
    }
    const slots = openSlots(r, [host({ timeZone: zone, weekly, busy })], from, to, from)
    expect([...slots.keys()].sort((x, y) => x - y)).toEqual(expected)
    total += expected.length
  }
  expect(total).toBeGreaterThan(500)
})

test('groups by day across clock changes as asking the date of each slot does', () => {
  for (const zone of ['America/New_York', 'Europe/Madrid', 'Asia/Kolkata', 'America/Santiago']) {
    for (const start of ['2027-03-12T00:00', '2027-10-29T00:00', '2027-04-02T00:00']) {
      const times = Array.from({ length: 400 }, (_, i) => utc(start) + i * 30 * MIN)
      const expected: Record<string, number[]> = {}
      for (const t of times) {
        ;(expected[DateTime.fromMillis(t, { zone }).toISODate()!] ??= []).push(t)
      }
      expect(byClientDay(new Map(times.map((t) => [t, []])), zone)).toEqual(expected)
    }
  }
})

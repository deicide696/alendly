import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { SlotsAnswer } from '../../shared/api.ts'
import { formatDay, formatTime, formatZone } from '../../shared/format.ts'
import { locale, myTimeZone } from '../project.ts'
import { Loading, LoadFailed, useLoad } from './controls.tsx'

type Month = { year: number; month: number } // 1 to 12

const DAY = 86_400_000
const keyOf = ({ year, month }: Month) => `${year}-${String(month).padStart(2, '0')}`
const plus = ({ year, month }: Month, n: number): Month => {
  const date = new Date(Date.UTC(year, month - 1 + n, 1))
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 }
}
/** The day of a moment in a time zone, as 2027-01-08. */
const dayOf = (at: number, timeZone: string) => {
  const options = { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' } as const
  const parts = new Intl.DateTimeFormat('en-US', options).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}
const monthOf = (day: string): Month => ({
  year: Number(day.slice(0, 4)),
  month: Number(day.slice(5, 7)),
})
const noon = (day: string) => Date.parse(`${day}T12:00:00Z`)

const WEEKDAYS = Array.from({ length: 7 }, (_, i) => {
  const monday = Date.UTC(2027, 0, 4)
  const name = (weekday: 'short' | 'long') =>
    new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday }).format(monday + i * DAY)
  return { short: name('short').replace('.', '').slice(0, 2), long: name('long') }
})

/** The times of a day by its parts, which is how people remember when they are free. */
function parts(times: number[], timeZone: string) {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' })
  const of = (at: number) => Number(hour.format(at))
  return [
    { name: 'Mañana', times: times.filter((at) => of(at) < 12) },
    { name: 'Tarde', times: times.filter((at) => of(at) >= 12 && of(at) < 18) },
    { name: 'Noche', times: times.filter((at) => of(at) >= 18) },
  ].filter((part) => part.times.length > 0)
}

const monthName = ({ year, month }: Month, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long', ...options })
    .format(Date.UTC(year, month - 1, 1))
    .replace(' de ', ' ')

/**
 * The days that have room and the times of the chosen one. On a phone the month would push the times
 * off the screen, so there the free days go in one line and the month waits to be asked for.
 */
export function SlotPicker({
  load,
  maxDaysAhead,
  timeZone,
  onTimeZone,
  onPick,
  picked,
  except,
}: {
  load: (month: string, timeZone: string, signal: AbortSignal) => Promise<SlotsAnswer>
  maxDaysAhead: number
  timeZone: string
  /** Without it the time zone cannot be changed: the panel works in the one of the host. */
  onTimeZone?: (timeZone: string) => void
  onPick: (startsAt: number) => void
  /** Opens at the day of this hour. */
  picked?: number | null
  /** The hour an appointment already has: moving it there is not moving it. */
  except?: number
}) {
  const times = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [whole, setWhole] = useState(false)
  const now = useMemo(() => Date.now(), [])
  const first = monthOf(dayOf(now, timeZone))
  const last = monthOf(dayOf(now + maxDaysAhead * DAY, timeZone))
  const [month, setMonth] = useState<Month>(() =>
    picked ? monthOf(dayOf(picked, timeZone)) : first,
  )
  const [chosen, setChosen] = useState<string | null>(() =>
    picked ? dayOf(picked, timeZone) : null,
  )
  const key = keyOf(month)
  // Each answer brings two months, so turning the page seldom waits.
  const [known, setKnown] = useState<Record<string, SlotsAnswer['days']>>({})
  const days = known[`${timeZone} ${key}`]
  const slots = useLoad(
    async (signal) => {
      if (days) return
      const all = Object.entries((await load(key, timeZone, signal)).days)
        .map(([date, free]) => [date, free.filter((at) => at !== except)] as const)
        .filter(([, free]) => free.length > 0)
      const read = [key, keyOf(plus(month, 1))].map((name) => [
        `${timeZone} ${name}`,
        Object.fromEntries(all.filter(([date]) => date.startsWith(name))),
      ])
      setKnown((now) => ({ ...now, ...Object.fromEntries(read) }))
    },
    [key, timeZone],
  )
  const day = days && chosen && days[chosen] ? chosen : (days && Object.keys(days)[0]) || null

  const read = Object.keys(known).filter((name) => name.startsWith(`${timeZone} `))
  const free = read.flatMap((name) => Object.keys(known[name]!)).sort()
  const unread = plus(monthOf(read.sort().at(-1)?.slice(-7) ?? key), 1)

  // The day it opens at may be far along the line.
  useEffect(() => {
    const at = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (at)
      strip.current!.scrollLeft =
        at.offsetLeft - strip.current!.clientWidth / 2 + at.offsetWidth / 2
  }, [known, timeZone])

  // At the end of a month there may be nothing left in it: go on to the next one.
  useEffect(() => {
    const empty = days && Object.keys(days).length === 0
    if (empty && key === keyOf(first) && key < keyOf(last)) setMonth(plus(month, 1))
  }, [days])

  // On a phone the hours are below the month: without this, touching a day seems to do nothing.
  const choose = (cell: string) => {
    setChosen(cell)
    requestAnimationFrame(() => times.current?.scrollIntoView({ block: 'nearest' }))
  }

  if (slots.error) return <LoadFailed error={slots.error} retry={slots.reload} />

  return (
    <div class={whole ? 'picker whole' : 'picker'}>
      <div class="strip" role="group" aria-label="Días con horas libres" ref={strip}>
        {free.map((cell) => (
          <button
            type="button"
            key={cell}
            aria-pressed={cell === day}
            aria-label={formatDay(noon(cell), 'UTC', locale)}
            onClick={() => {
              setMonth(monthOf(cell))
              setChosen(cell)
            }}
          >
            {stripDay(cell)}
          </button>
        ))}
        {free.length > 0 && keyOf(unread) <= keyOf(last) && (
          <button type="button" onClick={() => setMonth(unread)}>
            Más días
          </button>
        )}
      </div>
      <div class="calendar">
        <div class="month">
          <button
            type="button"
            class="arrow"
            aria-label="Mes anterior"
            disabled={key <= keyOf(first)}
            onClick={() => setMonth(plus(month, -1))}
          >
            ‹
          </button>
          <h2 aria-live="polite">{monthName(month, { year: 'numeric' })}</h2>
          <button
            type="button"
            class="arrow"
            aria-label="Mes siguiente"
            disabled={key >= keyOf(last)}
            onClick={() => setMonth(plus(month, 1))}
          >
            ›
          </button>
        </div>
        <div class="days" aria-busy={!days}>
          {WEEKDAYS.map((weekday) => (
            <abbr key={weekday.long} title={weekday.long}>
              {weekday.short}
            </abbr>
          ))}
          {cells(month, dayOf(now, timeZone)).map((cell, i) =>
            cell ? (
              <button
                type="button"
                key={cell}
                disabled={!days?.[cell]}
                aria-pressed={cell === day}
                aria-label={formatDay(noon(cell), 'UTC', locale)}
                onClick={() => choose(cell)}
              >
                {Number(cell.slice(8))}
              </button>
            ) : (
              <span key={`blank-${i}`} />
            ),
          )}
        </div>
        {key < keyOf(last) && (
          <button type="button" class="button link" onClick={() => setMonth(plus(month, 1))}>
            Ver {monthName(plus(month, 1), {})} ›
          </button>
        )}
      </div>
      <div class="times" ref={times}>
        {!days && <Loading text="Buscando horas libres…" />}
        {days && !day && <p>No hay horas libres en este mes.</p>}
        {days && day && (
          <>
            <div class="row">
              <h2>{formatDay(noon(day), 'UTC', locale)}</h2>
              {!whole && (
                <button type="button" class="button link" onClick={() => setWhole(true)}>
                  Ver calendario
                </button>
              )}
            </div>
            {parts(days[day]!, timeZone).map((part) => (
              <div key={part.name}>
                <h3>{part.name}</h3>
                <ul>
                  {part.times.map((at) => (
                    <li key={at}>
                      <button type="button" class="time" onClick={() => onPick(at)}>
                        {formatTime(at, timeZone, locale)}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        )}
        {onTimeZone && <TimeZone value={timeZone} onChange={onTimeZone} />}
      </div>
    </div>
  )
}

/** Such as "lun 4 ene", in three lines. */
function stripDay(cell: string) {
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options })
      .format(noon(cell))
      .replace('.', '')
  return (
    <>
      <span>{part({ weekday: 'short' })}</span>
      <strong>{Number(cell.slice(8))}</strong>
      <span>{part({ month: 'short' })}</span>
    </>
  )
}

/**
 * The days of a month from Monday to Sunday, with the blanks before the first. The weeks that are
 * over stay out: at the end of a month they would be all there is to see.
 */
function cells({ year, month }: Month, today: string): (string | null)[] {
  const start = new Date(Date.UTC(year, month - 1, 1))
  const blanks = (start.getUTCDay() + 6) % 7
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const all = [
    ...Array.from({ length: blanks }, () => null),
    ...Array.from(
      { length },
      (_, i) => `${keyOf({ year, month })}-${String(i + 1).padStart(2, '0')}`,
    ),
  ]
  const over = all.findIndex((_, i) => {
    const sunday = all.slice(0, i + 7).at(-1)
    return i % 7 === 0 && sunday! >= today
  })
  return all.slice(Math.max(over, 0))
}

function TimeZone({ value, onChange }: { value: string; onChange: (zone: string) => void }) {
  const [open, setOpen] = useState(false)
  const zones = useMemo(
    () => (open ? [...new Set([myTimeZone, ...Intl.supportedValuesOf('timeZone')])] : []),
    [open],
  )
  if (open) {
    return (
      <label class="zone field">
        Zona horaria
        <select
          ref={(select) => select?.focus()}
          value={value}
          onChange={(event) => {
            onChange(event.currentTarget.value)
            setOpen(false)
          }}
        >
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <p class="zone">
      <span>{formatZone(Date.now(), value, locale)}</span>{' '}
      <button type="button" class="button link" onClick={() => setOpen(true)}>
        Cambiar zona horaria
      </button>
    </p>
  )
}

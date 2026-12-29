import type { MeAnswer, PublicEventType } from '../../shared/api.ts'
import { formatDay, formatTime, formatWeekday } from '../../shared/format.ts'
import { locale, myTimeZone } from '../project.ts'

/** For whoever this browser does not know yet, and does not want to type everything again. */
export function BeenHere({ onEnter }: { onEnter: () => void }) {
  return (
    <button type="button" class="been-here" onClick={onEnter}>
      <strong>Ya he reservado antes</strong>
      <span>Mira tus citas o reserva otra sin llenar tus datos</span>
    </button>
  )
}

/** What somebody known reads first: they came to book, so what they already have takes one line. */
export function NextAppointment({ me }: { me: MeAnswer }) {
  const [next, ...others] = me.appointments
  if (!next) return <p>Elige tu próxima cita.{me.person && ' Ya tenemos tus datos.'}</p>
  const { startsAt } = next
  return (
    <p>
      {others.length > 0
        ? `Tienes ${others.length + 1} citas. La próxima es el`
        : 'Tu próxima cita es el'}{' '}
      <strong>
        {formatDay(startsAt, myTimeZone, locale)}, {formatTime(startsAt, myTimeZone, locale)}
      </strong>
      <br />
      <a href="/citas">{others.length > 0 ? 'Ver tus citas' : 'Ver tu cita'}</a>
    </p>
  )
}

/** Whoever comes every week most likely wants the same day and hour again. */
export function UsualTime({
  eventType,
  times,
  timeZone,
  onPick,
}: {
  eventType: PublicEventType
  times: number[]
  timeZone: string
  onPick: (at: number) => void
}) {
  const [first] = times as [number]
  const short = new Intl.DateTimeFormat(locale, { timeZone, day: 'numeric', month: 'short' })
  return (
    <section class="usual">
      <h2>Tu horario de siempre</h2>
      <p class="facts">
        {eventType.name}
        <br />
        {formatWeekday(first, timeZone, locale)}, {formatTime(first, timeZone, locale)}
      </p>
      <ul>
        {times.map((at) => (
          <li key={at}>
            <button
              type="button"
              class="time"
              aria-label={formatDay(at, timeZone, locale)}
              onClick={() => onPick(at)}
            >
              {short.format(at)}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

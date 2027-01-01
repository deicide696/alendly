import type { MeAnswer, PublicEventType } from '../../shared/api.ts'
import { formatDay, formatTime, formatWeekday } from '../../shared/format.ts'
import { locale, myTimeZone, project } from '../project.ts'

/** For whoever this browser does not know yet, below what everybody came for. */
export function BeenHere({ onEnter }: { onEnter: () => void }) {
  return (
    <div class="been-here">
      <p>{project.settings.texts.returning}</p>
      <button type="button" class="button" onClick={onEnter}>
        Ingresar
      </button>
    </div>
  )
}

/** What somebody known reads first: they came to book, so what they already have takes one line. */
export function NextAppointment({ me }: { me: MeAnswer }) {
  const [next, ...others] = me.appointments
  if (!next) return <p>Elige tu próxima cita.</p>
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
              {short.format(at).replace(' de ', ' ')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

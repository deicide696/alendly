import type { ComponentChildren } from 'preact'
import type { MyAppointment, PublicEventType } from '../../shared/api.ts'
import { formatDay, formatTime, formatZone } from '../../shared/format.ts'
import { locale, myTimeZone } from '../project.ts'

/** Before this, the way in is there but it is not what the person came for. */
const SOON = 60 * 60_000
export const isSoon = (startsAt: number) => startsAt - Date.now() < SOON

export function Summary({
  eventType,
  startsAt,
  timeZone,
  canceled,
  label,
}: {
  eventType: PublicEventType
  startsAt: number
  timeZone: string
  canceled?: boolean
  label?: string
}) {
  return (
    <div class={`summary ${canceled ? 'canceled' : ''}`}>
      {label && <p class="facts">{label}</p>}
      <p class="when">
        {formatDay(startsAt, timeZone, locale)}, {formatTime(startsAt, timeZone, locale)}
      </p>
      <p class="facts">
        {eventType.name} · {eventType.durationMin} minutos
        {eventType.price && ` · ${eventType.price}`}
      </p>
      {/* The one of the device is the one on their clock: only another needs its name. */}
      {timeZone !== myTimeZone && <p class="facts">{formatZone(startsAt, timeZone, locale)}</p>}
    </div>
  )
}

export function AppointmentCard({
  appointment,
  children,
}: {
  appointment: MyAppointment
  children?: ComponentChildren
}) {
  const { eventType, startsAt, endsAt, status, meetUrl } = appointment
  const soon = isSoon(startsAt)
  const join = meetUrl && endsAt > Date.now() && (
    <a
      class={`button ${soon ? 'primary' : 'link'}`}
      href={meetUrl}
      target="_blank"
      rel="noreferrer"
    >
      Entrar a la videollamada
    </a>
  )
  return (
    <div class="appointment">
      <Summary
        eventType={eventType}
        startsAt={startsAt}
        timeZone={myTimeZone}
        canceled={status === 'canceled'}
      />
      <p class="actions">
        {soon && join}
        {children}
        {!soon && join}
      </p>
    </div>
  )
}

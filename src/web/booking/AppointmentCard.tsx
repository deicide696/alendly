import type { ComponentChildren } from 'preact'
import type { MyAppointment, PublicEventType } from '../../shared/api.ts'
import { formatDay, formatTime, formatZone } from '../../shared/format.ts'
import { locale, myTimeZone } from '../project.ts'

export function Summary({
  eventType,
  startsAt,
  timeZone,
  canceled,
}: {
  eventType: PublicEventType
  startsAt: number
  timeZone: string
  canceled?: boolean
}) {
  return (
    <div class={`summary ${canceled ? 'canceled' : ''}`}>
      <p class="when">
        {formatDay(startsAt, timeZone, locale)}
        <br />
        {formatTime(startsAt, timeZone, locale)}
      </p>
      <p class="facts">
        {eventType.name} · {eventType.durationMin} minutos
        {eventType.price && ` · ${eventType.price}`}
      </p>
      <p class="facts">{formatZone(startsAt, timeZone, locale)}</p>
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
  return (
    <div class="appointment">
      <Summary
        eventType={eventType}
        startsAt={startsAt}
        timeZone={myTimeZone}
        canceled={status === 'canceled'}
      />
      <p class="actions">
        {meetUrl && endsAt > Date.now() && (
          <a class="button primary" href={meetUrl} target="_blank" rel="noreferrer">
            Entrar a la videollamada
          </a>
        )}
        {children}
      </p>
    </div>
  )
}

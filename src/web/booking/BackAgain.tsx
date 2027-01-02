import type { MeAnswer, PublicEventType } from '../../shared/api.ts'
import { formatDay, formatTime, formatWeekday } from '../../shared/format.ts'
import { personFromGoogle } from '../google.ts'
import { locale, myTimeZone, project, whatsappUrl } from '../project.ts'
import { Button, Notice, Title, useAction } from '../ui/controls.tsx'
import { GoogleButton, GoogleDoor, googleWorksHere } from '../ui/GoogleButton.tsx'
import type { Visitor } from './visitor.ts'

/** In the address of whoever said they had come before: nobody offers them a first appointment. */
export const SAID_SO = 'vuelvo'

/** For whoever this browser does not know yet: one button and they are in. */
export function BeenHere({ onCode }: { onCode: () => void }) {
  if (project.settings.googleOnly) {
    return (
      <div class="been-here">
        <p>{project.settings.texts.returning}</p>
        <GoogleDoor who="client" back={`${location.pathname}?${SAID_SO}=1`} />
      </div>
    )
  }
  const unproven = personFromGoogle()
  const google = googleWorksHere && !unproven
  return (
    <div class="been-here">
      <p>
        {unproven
          ? `Para ingresar con ${unproven.email} necesitas un código.`
          : project.settings.texts.returning}
      </p>
      {google && <GoogleButton who="client" back={`${location.pathname}?${SAID_SO}=1`} />}
      <Button kind={google ? 'link' : undefined} onClick={onCode}>
        {google ? 'Ingresar sin Google' : 'Ingresar'}
      </Button>
    </div>
  )
}

/**
 * Somebody who came in and has no appointments yet, has them with another address, or comes since
 * before the agenda: those need the private link once.
 */
export function NothingYet({ visitor }: { visitor: Visitor }) {
  const { error, run } = useAction()
  const whatsapp = whatsappUrl()
  return (
    <>
      <p>
        Todavía no tienes citas con <strong>{visitor.me!.emailHint}</strong>.{' '}
        <Button kind="link" onClick={() => void run(() => visitor.forget())}>
          Usar otra cuenta
        </Button>
      </p>
      {whatsapp && (
        <p>
          {project.settings.texts.returning}{' '}
          <a href={whatsapp} target="_blank" rel="noreferrer">
            Pide tu enlace por WhatsApp
          </a>
        </p>
      )}
      {error && <Notice kind="error">{error.text}</Notice>}
    </>
  )
}

/** They said they had come before, and nothing here has that address. */
export function NotFoundYet({ visitor, onNew }: { visitor: Visitor; onNew: () => void }) {
  const { error, run } = useAction()
  const whatsapp = whatsappUrl(
    'Hola. Ya he tenido citas contigo y quiero mi enlace para reservar en línea.',
  )
  return (
    <section class="card narrow">
      <Title>No encontramos tus citas</Title>
      <p>
        El correo <strong>{visitor.me!.emailHint}</strong> no está en la agenda.
      </p>
      <p class="actions">
        {whatsapp && (
          <a class="button primary" href={whatsapp} target="_blank" rel="noreferrer">
            Pedir mi enlace por WhatsApp
          </a>
        )}
        <Button onClick={() => void run(() => visitor.forget())}>Usar otra cuenta</Button>
        <Button kind="link" onClick={onNew}>
          Es mi primera cita
        </Button>
      </p>
      {error && <Notice kind="error">{error.text}</Notice>}
    </section>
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
  next,
  times,
  timeZone,
  onPick,
}: {
  eventType: PublicEventType
  /** The first of those dates, free or not. */
  next: number
  /** The free ones, or `null` while nobody knows. */
  times: number[] | null
  timeZone: string
  onPick: (at: number) => void
}) {
  const short = new Intl.DateTimeFormat(locale, { timeZone, day: 'numeric', month: 'short' })
  return (
    <section class="usual">
      <h2>Tu horario de siempre</h2>
      <p class="facts">
        {eventType.name}
        <br />
        {formatWeekday(next, timeZone, locale)}, {formatTime(next, timeZone, locale)}
      </p>
      <ul aria-busy={!times}>
        {times
          ? times.slice(0, 3).map((at) => (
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
            ))
          : // Their place, so that nothing moves under the finger.
            [0, 1, 2].map((i) => (
              <li key={i}>
                <button type="button" class="time" disabled aria-label="Buscando">
                  …
                </button>
              </li>
            ))}
      </ul>
    </section>
  )
}

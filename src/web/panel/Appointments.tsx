import { useState } from 'preact/hooks'
import type { PanelAppointment, SlotsAnswer } from '../../shared/api.ts'
import { formatDay, formatTime } from '../../shared/format.ts'
import { call } from '../api.ts'
import { locale } from '../project.ts'
import { Button, Loading, LoadFailed, Notice, Title, useAction, useLoad } from '../ui/controls.tsx'
import { SlotPicker } from '../ui/SlotPicker.tsx'
import { joinKind } from '../booking/AppointmentCard.tsx'
import type { PanelProps } from './Panel.tsx'

const CANCELED_BY = {
  client: 'La canceló quien reservó',
  host: 'La cancelaste tú',
  calendar: 'La borraste en Google Calendar',
}

export function Appointments({ state }: PanelProps) {
  const [past, setPast] = useState(false)
  const list = useLoad(
    (signal) =>
      call<{ appointments: PanelAppointment[] }>(
        `/panel/appointments${past ? '?view=past' : ''}`,
        undefined,
        { signal },
      ).then((answer) => ({ ...answer, past })),
    [past],
  )
  const { timeZone } = state.host
  const appointments = list.data?.past === past ? list.data.appointments : null
  const days = new Map<string, PanelAppointment[]>()
  for (const appointment of appointments ?? []) {
    const day = formatDay(appointment.startsAt, timeZone, locale)
    days.set(day, [...(days.get(day) ?? []), appointment])
  }

  return (
    <section>
      <div class="row">
        <Title>Citas</Title>
        <div class="switch" role="group" aria-label="Qué citas ver">
          <button type="button" aria-pressed={!past} onClick={() => setPast(false)}>
            Próximas
          </button>
          <button type="button" aria-pressed={past} onClick={() => setPast(true)}>
            Pasadas
          </button>
        </div>
      </div>
      {list.error && <LoadFailed error={list.error} retry={list.reload} />}
      {!list.error && !appointments && <Loading />}
      {appointments?.length === 0 && (
        <p class="card">
          {past ? 'No hay citas en los últimos 90 días.' : 'No hay citas próximas.'}
        </p>
      )}
      {[...days].map(([day, ofDay]) => (
        <div key={day} class="day">
          <h2>{day}</h2>
          {ofDay.map((appointment) => (
            <Appointment
              key={appointment.id}
              appointment={appointment}
              state={state}
              past={past}
              reload={list.reload}
            />
          ))}
        </div>
      ))}
    </section>
  )
}

function Appointment({
  appointment: a,
  state,
  past,
  reload,
}: {
  appointment: PanelAppointment
  state: PanelProps['state']
  past: boolean
  reload: () => void
}) {
  const [step, setStep] = useState<'move' | 'cancel' | 'erase' | null>(null)
  const [target, setTarget] = useState<number | null>(null)
  const { busy, error, run, clear } = useAction()
  const { timeZone } = state.host
  const time = (at: number) => formatTime(at, timeZone, locale)
  const close = () => {
    clear()
    setStep(null)
    setTarget(null)
  }
  const act = (path: string, body: object = {}) =>
    run(async () => {
      await call(`/panel${path}`, body)
      close()
      reload()
    })
  const canceled = a.status === 'canceled'
  const maxDaysAhead =
    state.eventTypes.find((type) => type.name === a.eventType)?.maxDaysAhead ?? 30

  return (
    <article class={`card appointment ${canceled ? 'canceled' : ''}`}>
      <p class="when">
        {time(a.startsAt)} a {time(a.endsAt)}
      </p>
      <h3>{a.person ? a.person.name : 'Datos borrados'}</h3>
      <p class="facts">
        {a.eventType}
        {a.canceledBy && ` · ${CANCELED_BY[a.canceledBy]}`}
      </p>
      {a.person && (
        <ul class="facts">
          {a.person.minorName && <li>Para {a.person.minorName}, menor de edad</li>}
          <li>
            <a href={`tel:${a.person.phone.replaceAll(/[^\d+]/g, '')}`}>{a.person.phone}</a>
          </li>
          <li>
            <a href={`mailto:${a.person.email}`}>{a.person.email}</a>
          </li>
          {a.person.companionEmail && <li>También invita a {a.person.companionEmail}</li>}
        </ul>
      )}

      {step === null && (
        <p class="actions">
          {!canceled && !past && (
            <>
              {a.meetUrl && (
                <a
                  class={`button ${joinKind(a.startsAt)}`}
                  href={a.meetUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Videollamada
                </a>
              )}
              <Button onClick={() => setStep('move')}>Mover</Button>
              <Button kind="link" onClick={() => setStep('cancel')}>
                Cancelar
              </Button>
            </>
          )}
          {a.contactId && (past || canceled) && (
            <Button kind="link" onClick={() => setStep('erase')}>
              Borrar datos de esta persona
            </Button>
          )}
        </p>
      )}

      {step === 'cancel' && (
        <Confirm
          text={`¿Cancelar esta cita? ${a.person ? 'Le avisamos por correo.' : ''}`}
          action="Sí, cancelar"
          busy={busy}
          onYes={() => void act(`/appointments/${a.id}/cancel`)}
          onNo={close}
        />
      )}
      {step === 'erase' && (
        <Confirm
          text="¿Borrar nombre, correo y celular de esta persona, en todas sus citas? No se puede deshacer."
          action="Sí, borrar"
          busy={busy}
          onYes={() => void act(`/contacts/${a.contactId}/erase`)}
          onNo={close}
        />
      )}
      {step === 'move' && target === null && (
        <>
          <SlotPicker
            load={(month, zone, signal) =>
              call<SlotsAnswer>(
                `/panel/appointments/${a.id}/slots`,
                { month, timeZone: zone },
                { signal },
              )
            }
            maxDaysAhead={maxDaysAhead}
            timeZone={timeZone}
            onPick={setTarget}
          />
          <p class="actions">
            <Button onClick={close}>No mover</Button>
          </p>
        </>
      )}
      {step === 'move' && target !== null && (
        <Confirm
          text={`¿Mover la cita al ${formatDay(target, timeZone, locale)}, ${time(target)}? Le avisamos por correo.`}
          action="Mover la cita"
          kind="primary"
          busy={busy}
          onYes={() => void act(`/appointments/${a.id}/move`, { startsAt: target })}
          onNo={() => {
            clear()
            setTarget(null)
          }}
        />
      )}
      {error && <Notice kind="error">{error.text}</Notice>}
    </article>
  )
}

export function Confirm({
  text,
  action,
  kind = 'danger',
  busy,
  onYes,
  onNo,
}: {
  text: string
  action: string
  kind?: 'primary' | 'danger'
  busy: boolean
  onYes: () => void
  onNo: () => void
}) {
  return (
    <div class="confirm">
      <p>{text}</p>
      <p class="actions">
        <Button kind={kind} busy={busy} onClick={onYes}>
          {action}
        </Button>
        <Button onClick={onNo}>No</Button>
      </p>
    </div>
  )
}

import { useEffect, useState } from 'preact/hooks'
import type { MyAppointment, SlotsAnswer } from '../../shared/api.ts'
import { formatDay, formatTime } from '../../shared/format.ts'
import { MINUTE } from '../../shared/slots.ts'
import { call, codeOf, LONG_WAIT } from '../api.ts'
import { locale, myTimeZone, whatsappUrl, whatsappWords } from '../project.ts'
import { Button, Loading, LoadFailed, Notice, Title, useAction, useLoad } from '../ui/controls.tsx'
import { SlotPicker } from '../ui/SlotPicker.tsx'
import { useSearch } from '../url.ts'
import { AppointmentCard, Summary } from './AppointmentCard.tsx'

/** One appointment, opened by the link of its e-mail: see it, move it or cancel it. */
export function ManagePage() {
  const [token, setToken] = useState(location.hash.slice(1))
  useEffect(() => {
    // Another link opened over this tab only changes what follows the "#".
    const read = () => setToken(location.hash.slice(1))
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  }, [])
  const [search, go] = useSearch()
  const [timeZone, setTimeZone] = useState(myTimeZone)
  const [changed, setChanged] = useState<{ appointment: MyAppointment; text: string } | null>(null)
  /** The last hour they touched, so that going back shows its day again. */
  const [picked, setPicked] = useState<number | null>(null)
  const { busy, error, run, clear } = useAction()
  const read = useLoad(
    (signal) => call<{ appointment: MyAppointment }>('/manage', { token }, { signal }),
    [token],
  )

  if (read.error && codeOf(read.error) === 'unknown_appointment') {
    return (
      <section class="card narrow">
        <Title>Este enlace no abre ninguna cita</Title>
        <p>Ábrelo otra vez desde tu correo.</p>
      </section>
    )
  }
  if (read.error) return <LoadFailed error={read.error} retry={read.reload} />
  const appointment =
    changed?.appointment.token === token ? changed.appointment : read.data?.appointment
  if (!appointment) return <Loading />

  const change = (path: string, body: object, text: string) =>
    run(async () => {
      const answer = await call<{ appointment: MyAppointment }>(
        path,
        { token, ...body },
        { wait: LONG_WAIT },
      )
      setChanged({ ...answer, text })
      go({ paso: null, hora: null }, { replace: true })
    })
  const leave = () => {
    clear()
    go({ paso: null, hora: null })
  }
  const step = appointment.canChange ? search.get('paso') : null
  const startsAt = Number(search.get('hora')) || null
  const now = (
    <p>
      Ahora es el {formatDay(appointment.startsAt, timeZone, locale)},{' '}
      {formatTime(appointment.startsAt, timeZone, locale)}
    </p>
  )

  if (step === 'cancelar') {
    return (
      <section class="card narrow">
        <Title key="cancel">¿Cancelar esta cita?</Title>
        <Summary {...appointment} timeZone={timeZone} />
        {error && <Notice kind="error">{error.text}</Notice>}
        <p class="actions">
          <Button
            kind="danger"
            busy={busy}
            onClick={() => void change('/manage/cancel', {}, 'Listo.')}
          >
            Sí, cancelar la cita
          </Button>
          <Button onClick={leave}>No, dejarla como está</Button>
        </p>
      </section>
    )
  }
  if (step === 'mover' && startsAt) {
    return (
      <section class="card narrow">
        <Title key="confirm">¿Mover la cita a esta hora?</Title>
        <Summary {...appointment} startsAt={startsAt} timeZone={timeZone} />
        {now}
        {error && <Notice kind="error">{error.text}</Notice>}
        <p class="actions">
          <Button
            kind="primary"
            busy={busy}
            onClick={() =>
              void change('/manage/move', { startsAt }, 'Listo, esta es tu nueva hora.')
            }
          >
            Mover la cita
          </Button>
          <Button
            onClick={() => {
              clear()
              go({ hora: null })
            }}
          >
            Elegir otra hora
          </Button>
        </p>
      </section>
    )
  }
  if (step === 'mover') {
    return (
      <section class="card">
        <Button kind="link" class="back" onClick={leave}>
          ‹ Volver
        </Button>
        <Title key="when">Elige el nuevo día y la hora</Title>
        {now}
        <SlotPicker
          load={(month, zone, signal) =>
            call<SlotsAnswer>('/slots', { month, timeZone: zone, manageToken: token }, { signal })
          }
          maxDaysAhead={appointment.eventType.maxDaysAhead}
          timeZone={timeZone}
          onTimeZone={setTimeZone}
          picked={picked ?? appointment.startsAt}
          except={appointment.startsAt}
          onPick={(at) => {
            setPicked(at)
            go({ hora: String(at) })
          }}
        />
      </section>
    )
  }

  const confirmed = appointment.status === 'confirmed'
  const over = appointment.endsAt <= Date.now()
  const whatsapp = whatsappUrl()
  const changeUntil = appointment.startsAt - appointment.eventType.changeNoticeMin * MINUTE
  return (
    <section class="card narrow">
      <Title key="see">{confirmed ? 'Tu cita' : 'Tu cita está cancelada'}</Title>
      {changed && <Notice kind="success">{changed.text} También te llega un correo.</Notice>}
      <AppointmentCard appointment={appointment}>
        {appointment.canChange && (
          <>
            <Button onClick={() => go({ paso: 'mover' })}>Mover la cita</Button>
            <Button kind="link" onClick={() => go({ paso: 'cancelar' })}>
              Cancelar la cita
            </Button>
          </>
        )}
        {(!confirmed || over) && (
          <a class="button primary" href={appointment.bookAgain}>
            Reservar otra cita
          </a>
        )}
      </AppointmentCard>
      {appointment.canChange && (
        <p class="facts">
          Puedes moverla o cancelarla hasta el {formatDay(changeUntil, myTimeZone, locale)},{' '}
          {formatTime(changeUntil, myTimeZone, locale)}
        </p>
      )}
      {confirmed && over && <p>Esta cita ya pasó.</p>}
      {confirmed && !over && !appointment.canChange && (
        <p>
          Ya no se puede mover ni cancelar por aquí.
          {whatsapp && (
            <>
              {' '}
              Si te surgió algo,{' '}
              <a href={whatsapp} target="_blank" rel="noreferrer">
                {whatsappWords}
              </a>
              .
            </>
          )}
        </p>
      )}
    </section>
  )
}

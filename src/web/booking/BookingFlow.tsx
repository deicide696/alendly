import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import type { BookingAnswer, MeAnswer, PublicEventType, SlotsAnswer } from '../../shared/api.ts'
import { call } from '../api.ts'
import { myTimeZone, project, whatsappUrl } from '../project.ts'
import { Button, Loading, LoadFailed, Notice, Title, useLoad } from '../ui/controls.tsx'
import { SlotPicker } from '../ui/SlotPicker.tsx'
import { useSearch } from '../url.ts'
import { AppointmentCard, Summary } from './AppointmentCard.tsx'
import { DetailsForm, emptyForm } from './DetailsForm.tsx'

export interface PrivateDoor {
  privateToken: string
  session: string
  me: MeAnswer
  onBooked: () => void
  onExpired: () => void
}

/** What kind of appointment, when, and who comes. The same three steps for both doors. */
export function BookingFlow({
  title,
  intro,
  after,
  private: door,
}: {
  title: string
  intro: ComponentChildren
  after?: ComponentChildren
  private?: PrivateDoor
}) {
  const [search, go] = useSearch()
  const [timeZone, setTimeZone] = useState(myTimeZone)
  const [form, setForm] = useState(emptyForm)
  const [result, setResult] = useState<{ answer: BookingAnswer; email: string } | null>(null)
  const privateToken = door?.privateToken
  const types = useLoad(
    (signal) =>
      call<{ eventTypes: PublicEventType[] }>('/event-types', { privateToken }, { signal }),
    [privateToken],
  )

  if (search.has('listo')) {
    return (
      <Done
        result={result}
        onAgain={() => {
          door?.onBooked()
          go({ listo: null, tipo: null, hora: null })
        }}
      />
    )
  }
  if (types.error) return <LoadFailed error={types.error} retry={types.reload} />
  if (!types.data) return <Loading />

  const { eventTypes } = types.data
  if (eventTypes.length === 0) {
    return (
      <section class="card narrow">
        <Title>{title}</Title>
        {intro}
        <Notice>En este momento no hay citas para reservar por aquí.</Notice>
      </section>
    )
  }
  const eventType = eventTypes.find((type) => type.slug === search.get('tipo'))

  if (!eventType) {
    return (
      <section class="card narrow">
        <Title>{title}</Title>
        {intro}
        <ul class="types">
          {eventTypes.map((type) => (
            <li key={type.slug}>
              <button type="button" onClick={() => go({ tipo: type.slug })}>
                <strong>{type.name}</strong>
                <span class="facts">
                  {type.durationMin} minutos{type.price && ` · ${type.price}`}
                </span>
                {type.description && <span>{type.description}</span>}
              </button>
            </li>
          ))}
        </ul>
        {after}
      </section>
    )
  }

  const startsAt = Number(search.get('hora')) || null
  if (!startsAt) {
    return (
      <section class="card">
        <Back onClick={() => go({ tipo: null })} />
        <Title key="when">Elige el día y la hora</Title>
        <p class="facts">
          {eventType.name} · {eventType.durationMin} minutos
          {eventType.price && ` · ${eventType.price}`}
        </p>
        <SlotPicker
          key={eventType.slug}
          load={(month, zone, signal) =>
            call<SlotsAnswer>(
              '/slots',
              { eventType: eventType.slug, month, timeZone: zone, privateToken },
              { signal },
            )
          }
          maxDaysAhead={eventType.maxDaysAhead}
          timeZone={timeZone}
          onTimeZone={setTimeZone}
          onPick={(at) => go({ hora: String(at) })}
        />
      </section>
    )
  }

  const chooseAgain = () => go({ hora: null }, { replace: true })
  return (
    <section class="card narrow">
      <Back onClick={() => go({ hora: null })} />
      <Title key="who">{door?.me.person ? 'Confirma tu cita' : 'Tus datos'}</Title>
      <Summary eventType={eventType} startsAt={startsAt} timeZone={timeZone} />
      <DetailsForm
        eventType={eventType}
        startsAt={startsAt}
        timeZone={timeZone}
        door={door}
        form={form}
        onForm={setForm}
        onChooseAgain={chooseAgain}
        onDone={(answer) => {
          setResult({ answer, email: form.email })
          go({ listo: '1' }, { replace: true })
        }}
      />
    </section>
  )
}

function Back({ onClick }: { onClick: () => void }) {
  return (
    <Button kind="link" class="back" onClick={onClick}>
      ‹ Volver
    </Button>
  )
}

function Done({
  result,
  onAgain,
}: {
  result: { answer: BookingAnswer; email: string } | null
  onAgain: () => void
}) {
  const { afterBooking } = project.settings.texts
  const whatsapp = whatsappUrl()
  if (result?.answer.outcome === 'booked') {
    return (
      <section class="card narrow">
        <Title>Tu cita está confirmada</Title>
        <AppointmentCard appointment={result.answer.appointment} />
        <p>También te enviamos un correo con el enlace de la videollamada.</p>
        {afterBooking && <p>{afterBooking}</p>}
        <p class="actions">
          <Button onClick={onAgain}>Ver mis citas</Button>
        </p>
      </section>
    )
  }
  return (
    <section class="card narrow">
      <Title>Revisa tu correo</Title>
      <p>
        {result ? (
          <>
            Enviamos la respuesta a <strong>{result.email}</strong>:
          </>
        ) : (
          'Enviamos la respuesta a tu correo:'
        )}{' '}
        ahí está tu cita, el enlace de la videollamada y cómo moverla o cancelarla.
      </p>
      {afterBooking && <p>{afterBooking}</p>}
      <p>
        ¿No llega en unos minutos? Busca en correo no deseado
        {whatsapp ? (
          <>
            {' '}
            o{' '}
            <a href={whatsapp} target="_blank" rel="noreferrer">
              escríbenos por WhatsApp
            </a>
          </>
        ) : null}
        .
      </p>
    </section>
  )
}

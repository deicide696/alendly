import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { BookingAnswer, PublicEventType, SlotsAnswer } from '../../shared/api.ts'
import { call } from '../api.ts'
import { dropPersonFromGoogle, personFromGoogle } from '../google.ts'
import { myTimeZone, project, whatsappUrl } from '../project.ts'
import { Back, Button, Loading, LoadFailed, Notice, Title, useLoad } from '../ui/controls.tsx'
import { GoogleButton, googleWorksHere } from '../ui/GoogleButton.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { SlotPicker } from '../ui/SlotPicker.tsx'
import { useSearch } from '../url.ts'
import { AppointmentCard, Summary } from './AppointmentCard.tsx'
import { DetailsForm, emptyForm } from './DetailsForm.tsx'
import { AppointmentList } from './MyAppointments.tsx'
import { RememberMe } from './ThisDevice.tsx'
import type { Visitor } from './visitor.ts'

/** What kind of appointment, when, and who comes. The same three steps for both doors. */
export function BookingFlow({
  title,
  intro,
  after,
  privateToken,
  visitor,
}: {
  title: string
  intro: ComponentChildren
  after?: ComponentChildren
  privateToken?: string
  visitor: Visitor
}) {
  const [search, go] = useSearch()
  const [timeZone, setTimeZone] = useState(myTimeZone)
  const [form, setForm] = useState(() => ({ ...emptyForm, ...personFromGoogle() }))
  const [result, setResult] = useState<{ answer: BookingAnswer; email: string } | null>(null)
  const { me } = visitor
  const types = useLoad(
    (signal) =>
      call<{ eventTypes: PublicEventType[] }>('/event-types', { privateToken }, { signal }),
    [privateToken],
    // The public ones came with the page.
    privateToken || !project.eventTypes ? undefined : { eventTypes: project.eventTypes },
  )

  const entering = search.has('entrar')
  useEffect(() => {
    if (entering && me) go({ entrar: null }, { replace: true })
  }, [entering, me])
  useEffect(() => {
    if (me?.googleName && !me.person) setForm((now) => ({ ...now, name: me.googleName! }))
  }, [me])

  if (search.has('listo')) {
    const agenda = privateToken ? `/privado#${privateToken}` : '/citas'
    return <Done result={result} agenda={agenda} remembered={me?.remembered === true} />
  }
  if (entering && !me) {
    return (
      <SignIn
        title="Qué bueno verte de nuevo"
        onDone={visitor.signedIn}
        onBack={() => go({ entrar: null })}
      >
        <p>Entra y solo confirmas tus datos: no tienes que volver a escribirlos.</p>
      </SignIn>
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
  if (me && !me.canBook[privateToken ? 'private' : 'public']) {
    return (
      <section class="card narrow">
        <Title>{title}</Title>
        <h2>Tus próximas citas</h2>
        <AppointmentList appointments={me.appointments} />
        <p>Podrás reservar otra por esta página cuando pase tu próxima cita, o si la cancelas.</p>
        {after}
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
        {!me && (
          <p>
            ¿Ya has reservado antes?{' '}
            <Button kind="link" onClick={() => go({ entrar: '1' })}>
              Entra y solo confirma tus datos
            </Button>
          </p>
        )}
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
      <Title key={me ? 'known' : 'who'}>{me?.person ? 'Confirma tus datos' : 'Tus datos'}</Title>
      <Summary eventType={eventType} startsAt={startsAt} timeZone={timeZone} />
      {!me && <Shortcuts onEnter={() => go({ entrar: '1' })} />}
      <DetailsForm
        eventType={eventType}
        startsAt={startsAt}
        timeZone={timeZone}
        privateToken={privateToken}
        visitor={visitor}
        form={form}
        onForm={setForm}
        onChooseAgain={chooseAgain}
        onDone={(answer) => {
          setResult({ answer, email: form.email })
          dropPersonFromGoogle()
          go({ listo: '1' }, { replace: true })
        }}
      />
    </section>
  )
}

/** What saves typing the form, before the form. */
function Shortcuts({ onEnter }: { onEnter: () => void }) {
  if (personFromGoogle()) {
    return <Notice>Trajimos tu nombre y tu correo de Google. Completa lo que falta.</Notice>
  }
  return (
    <>
      {googleWorksHere && <GoogleButton who="client" />}
      <Button onClick={onEnter}>Ya he reservado antes</Button>
      <p class="or">o escribe tus datos</p>
    </>
  )
}

function Done({
  result,
  agenda,
  remembered,
}: {
  result: { answer: BookingAnswer; email: string } | null
  /** Where their appointments are. */
  agenda: string
  remembered: boolean
}) {
  const [later, setLater] = useState(false)
  const { afterBooking } = project.settings.texts
  const whatsapp = whatsappUrl()
  if (result?.answer.outcome === 'booked') {
    return (
      <section class="card narrow">
        <Title>Tu cita está confirmada</Title>
        <AppointmentCard appointment={result.answer.appointment} />
        <p>También te enviamos un correo con el enlace de la videollamada.</p>
        {afterBooking && <p>{afterBooking}</p>}
        {!remembered && !later && <RememberMe onNo={() => setLater(true)} />}
        <p class="actions">
          <a class="button secondary" href={agenda}>
            Ver mis citas
          </a>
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

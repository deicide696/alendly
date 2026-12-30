import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { BookingAnswer, PublicEventType, SlotsAnswer } from '../../shared/api.ts'
import { call } from '../api.ts'
import { dropPersonFromGoogle, personFromGoogle } from '../google.ts'
import { myTimeZone, project, whatsappUrl, whatsappWords } from '../project.ts'
import { Back, Loading, LoadFailed, Title, useLoad } from '../ui/controls.tsx'
import { GoogleButton, googleWorksHere } from '../ui/GoogleButton.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { SlotPicker } from '../ui/SlotPicker.tsx'
import { useSearch } from '../url.ts'
import { AppointmentCard, Summary } from './AppointmentCard.tsx'
import { BeenHere, UsualTime } from './BackAgain.tsx'
import { DetailsForm, emptyForm } from './DetailsForm.tsx'
import { AppointmentList } from './MyAppointments.tsx'
import { RememberMe } from './ThisDevice.tsx'
import type { Visitor } from './visitor.ts'

interface Result {
  answer: BookingAnswer
  email: string
  eventType: PublicEventType
  startsAt: number
  timeZone: string
}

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
  /** Who the person is going to meet. */
  after?: ComponentChildren
  privateToken?: string
  visitor: Visitor
}) {
  const [search, go] = useSearch()
  const [timeZone, setTimeZone] = useState(myTimeZone)
  const [form, setForm] = useState(() => ({ ...emptyForm, ...personFromGoogle() }))
  const [result, setResult] = useState<Result | null>(null)
  /** The last hour they touched, so that going back shows its day again. */
  const [picked, setPicked] = useState(() => Number(search.get('hora')) || null)
  const { me } = visitor
  const types = useLoad(
    (signal) =>
      call<{ eventTypes: PublicEventType[] }>('/event-types', { privateToken }, { signal }),
    // Whoever comes back may see others.
    [privateToken, me !== null],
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

  const done = search.has('listo')
  useEffect(() => {
    // "Back" after booking begins again: a full form and a ticked box invite to book twice.
    if (done || !result) return
    setResult(null)
    setForm(emptyForm)
    setPicked(null)
    go({ tipo: null, hora: null }, { replace: true })
    // What the page knew of them is from before this appointment.
    if (me) location.reload()
  }, [done])
  // Reloaded, the page no longer has the answer. "Tus citas" does.
  const lost = done && !result && me !== null
  useEffect(() => {
    if (lost) location.replace('/citas')
  }, [lost])

  if (lost) return <Loading />
  if (done) return <Done result={result} remembered={me?.remembered === true} />
  if (entering && !me) {
    return (
      <SignIn
        title="Qué bueno verte de nuevo"
        onDone={visitor.signedIn}
        onBack={() => go({ entrar: null })}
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
        <p>Por ahora no hay citas para reservar aquí.</p>
      </section>
    )
  }
  if (me && !me.canBook[privateToken ? 'private' : 'public']) {
    return (
      <section class="card narrow">
        <Title>{title}</Title>
        <h2>Tus próximas citas</h2>
        <AppointmentList appointments={me.appointments} />
        <p>Cuando pase tu próxima cita podrás reservar otra aquí.</p>
        {after}
      </section>
    )
  }
  const usualType = eventTypes.find((type) => type.slug === me?.usual?.eventType)
  const eventType =
    eventTypes.find((type) => type.slug === search.get('tipo')) ??
    // Whoever chose as a new client and then said who they are goes on with the hour they chose.
    (me && search.has('hora') ? (usualType ?? eventTypes[0]) : undefined)

  if (!eventType) {
    return (
      <section class="card narrow">
        <Title>{title}</Title>
        {intro}
        {usualType && (
          <>
            <UsualTime
              eventType={usualType}
              times={me!.usual!.times}
              timeZone={timeZone}
              onPick={(at) => go({ tipo: usualType.slug, hora: String(at) })}
            />
            <h2>Otra hora u otra cita</h2>
          </>
        )}
        <ul class="types">
          {eventTypes.map((type) => (
            <li key={type.slug}>
              <button type="button" onClick={() => go({ tipo: type.slug })}>
                <strong>{type.name}</strong>
                <span class="facts">
                  {type.durationMin} minutos{type.price && ` · ${type.price}`}
                </span>
                {type.description && !me?.person && <span>{type.description}</span>}
              </button>
            </li>
          ))}
        </ul>
        {!me && <BeenHere onEnter={() => go({ entrar: '1' })} />}
        {after}
      </section>
    )
  }

  const startsAt = Number(search.get('hora')) || null
  if (!startsAt) {
    return (
      <section class="card">
        <Back step={2} onClick={() => go({ tipo: null })} />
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
          picked={picked}
          onPick={(at) => {
            setPicked(at)
            go({ hora: String(at) })
          }}
        />
      </section>
    )
  }

  const chooseAgain = () => go({ hora: null }, { replace: true })
  return (
    <section class="card narrow">
      <Back step={3} onClick={() => go({ hora: null })} />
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
          setResult({ answer, email: form.email, eventType, startsAt, timeZone })
          dropPersonFromGoogle()
          go({ listo: '1' }, { replace: true })
        }}
      />
    </section>
  )
}

/** What saves typing the form, before the form. */
function Shortcuts({ onEnter }: { onEnter: () => void }) {
  if (personFromGoogle()) return null
  return (
    <div class="shortcuts">
      {googleWorksHere && <GoogleButton who="client" />}
      <BeenHere onEnter={onEnter} />
      <p class="or">o escribe tus datos</p>
    </div>
  )
}

function Done({ result, remembered }: { result: Result | null; remembered: boolean }) {
  const { texts, whatNext } = project.settings
  const whatsapp = whatsappUrl()
  const next = result && whatNext[result.eventType.slug]
  if (result?.answer.outcome === 'booked') {
    return (
      <section class="card narrow">
        <Title>Tu cita está confirmada</Title>
        <AppointmentCard appointment={result.answer.appointment} />
        <p>También te llega un correo con el enlace.</p>
        {next && (
          <section class="next">
            <h2>{next.title}</h2>
            <ol>
              {next.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>
        )}
        {texts.afterBooking && <p>{texts.afterBooking}</p>}
        {!remembered && <RememberMe />}
      </section>
    )
  }
  // It says what the person chose and never what happened with it: the mailbox may not be theirs.
  return (
    <section class="card narrow">
      <Title>Revisa tu correo</Title>
      <p>
        Te llega un mensaje a {result ? <strong>{result.email}</strong> : 'tu correo'} con el enlace
        de la videollamada. Con ese mensaje queda confirmada tu cita.
      </p>
      {result && <Summary {...result} label="Pediste" />}
      <p class="facts">
        ¿No lo ves en unos minutos? Búscalo en correo no deseado.
        {whatsapp && (
          <>
            {' '}
            Si ese no es tu correo,{' '}
            <a href={whatsapp} target="_blank" rel="noreferrer">
              {whatsappWords}
            </a>
            .
          </>
        )}
      </p>
    </section>
  )
}

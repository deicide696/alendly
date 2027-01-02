import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { BookingAnswer, PublicEventType, SlotsAnswer } from '../../shared/api.ts'
import { call, codeOf } from '../api.ts'
import { dropPersonFromGoogle, personFromGoogle } from '../google.ts'
import { myTimeZone, project, whatsappUrl, whatsappWords } from '../project.ts'
import { Back, Loading, LoadFailed, Title, useLoad } from '../ui/controls.tsx'
import { GoogleButton, GoogleDoor, googleWorksHere } from '../ui/GoogleButton.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { SlotPicker } from '../ui/SlotPicker.tsx'
import { useSearch } from '../url.ts'
import { AppointmentCard, Summary } from './AppointmentCard.tsx'
import { BeenHere, UsualTime } from './BackAgain.tsx'
import { DetailsForm, emptyForm } from './DetailsForm.tsx'
import { AppointmentList } from './MyAppointments.tsx'
import { inPage, offeredIn, withRoom } from './pages.ts'
import { RememberMe } from './ThisDevice.tsx'
import type { Visitor } from './visitor.ts'

interface Result {
  answer: BookingAnswer
  email: string
  eventType: PublicEventType
  startsAt: number
  timeZone: string
}

/** What and when on one page, and who comes on the next. The same for both doors. */
export function BookingFlow({
  page = '',
  title,
  intro,
  after,
  privateToken,
  visitor,
}: {
  /** With the private link, the link says it. */
  page?: string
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
  const ofLink = useLoad(
    (signal) =>
      call<{ eventTypes: PublicEventType[] }>('/event-types', { privateToken }, { signal }),
    [privateToken],
    privateToken ? undefined : { eventTypes: [] },
  )
  // Without the link, they came with the page or with the person.
  const offered = privateToken
    ? ofLink.data?.eventTypes
    : offeredIn(page, me?.eventTypes ?? project.eventTypes ?? [], me)
  const eventTypes = offered && withRoom(offered, me, privateToken ? 'private' : 'public')
  /** Free hours of the kind they usually book. `null` until the first ones arrive. */
  const [free, setFree] = useState<number[] | null>(null)

  const entering = search.has('entrar')
  useEffect(() => {
    if (entering && me) go({ entrar: null }, { replace: true })
  }, [entering, me])
  useEffect(() => {
    if (me?.googleName && !me.person) setForm((now) => ({ ...now, name: me.googleName! }))
    // They canceled the first one, and book it again.
    const minorName = me?.person?.minorName
    if (minorName) setForm((now) => ({ ...now, forMinor: true, minorName }))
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

  const inAddress = search.get('tipo')
  const asked =
    eventTypes?.find((type) => type.slug === inAddress) ??
    // Whoever chose as a new client, and turns out to have come before, goes on with that hour.
    (me && eventTypes?.find((type) => type.page === pageOfNew(inAddress)))
  // "No soy yo" may leave the hour of an appointment that only that person could book.
  const stale = eventTypes !== undefined && !asked && search.has('hora')
  useEffect(() => {
    if (stale) go({ tipo: null, hora: null }, { replace: true })
  }, [stale])

  if (lost) return <Loading />
  if (done) return <Done result={result} remembered={me?.remembered === true} />
  if (entering && !me && !project.settings.googleOnly) {
    return (
      <SignIn
        title="Ingresa con un código"
        codeOnly
        onDone={visitor.signedIn}
        onBack={() => go({ entrar: null })}
      />
    )
  }
  if (ofLink.error) return <LoadFailed error={ofLink.error} retry={ofLink.reload} />
  if (!offered || !eventTypes) return <Loading />

  if (offered.length === 0) {
    return (
      <section class="card narrow">
        <Title>{title}</Title>
        <p>Por ahora no hay citas para reservar aquí.</p>
      </section>
    )
  }
  if (me && eventTypes.length === 0) {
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
  const usual = inPage(me, eventTypes[0]!.page)?.usual
  const usualType = eventTypes.find((type) => type.slug === usual?.eventType)
  const eventType = asked ?? usualType ?? eventTypes[0]!
  const startsAt = asked && Number(search.get('hora'))

  const usualTimes = free && (usual?.times.filter((at) => free.includes(at)) ?? [])
  const keepFree = (more: number[]) => {
    if (!usualType) return
    setFree((known) => [...(known ?? []), ...(eventType === usualType ? more : [])])
  }
  const loadSlots = async (month: string, zone: string, signal: AbortSignal) => {
    try {
      const answer = await call<SlotsAnswer>(
        '/slots',
        { eventType: eventType.slug, month, timeZone: zone, privateToken },
        { signal },
      )
      keepFree(Object.values(answer.days).flat())
      return answer
    } catch (error) {
      if (codeOf(error) === 'session_expired') visitor.expired()
      if (!signal.aborted) keepFree([])
      throw error
    }
  }

  if (!startsAt) {
    return (
      <section class="card">
        <Title>{title}</Title>
        {intro}
        {!me && <BeenHere onCode={() => go({ entrar: '1' })} />}
        {usual && usualType && usualTimes?.length !== 0 && (
          <>
            <UsualTime
              eventType={usualType}
              next={usual.times[0]!}
              times={usualTimes}
              timeZone={timeZone}
              onPick={(at) => go({ tipo: usualType.slug, hora: String(at) })}
            />
            <h2>Otro día u hora</h2>
          </>
        )}
        <EventTypes
          eventTypes={eventTypes}
          chosen={eventType}
          described={!inPage(me, eventType.page)?.came}
          onChoose={(slug) => go({ tipo: slug }, { replace: true, stay: true })}
        />
        <SlotPicker
          key={`${eventType.slug} ${me !== null}`}
          load={loadSlots}
          maxDaysAhead={eventType.maxDaysAhead}
          timeZone={timeZone}
          onTimeZone={setTimeZone}
          picked={picked}
          onPick={(at) => {
            setPicked(at)
            go({ tipo: eventType.slug, hora: String(at) })
          }}
        />
        {after}
      </section>
    )
  }

  const chooseAgain = () => {
    setFree((known) => known && known.filter((at) => at !== startsAt))
    go({ hora: null }, { replace: true })
  }
  if (!me && project.settings.googleOnly) {
    const whatsapp = whatsappUrl()
    return (
      <section class="card narrow">
        <Back onClick={() => go({ hora: null })} />
        <Title key="door">Entra para reservar</Title>
        <Summary eventType={eventType} startsAt={startsAt} timeZone={timeZone} />
        <GoogleDoor who="client" />
        {whatsapp && (
          <p class="facts">
            ¿No usas Google?{' '}
            <a href={whatsapp} target="_blank" rel="noreferrer">
              {project.settings.support.whatsappLabel}
            </a>
          </p>
        )}
      </section>
    )
  }
  return (
    <section class="card narrow">
      <Back onClick={() => go({ hora: null })} />
      <Title key={me ? 'known' : 'who'}>{me?.person ? 'Confirma tus datos' : 'Tus datos'}</Title>
      <Summary eventType={eventType} startsAt={startsAt} timeZone={timeZone} />
      {!me && <Shortcuts onCode={() => go({ entrar: '1' })} />}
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

function pageOfNew(slug: string | null): string | undefined {
  return project.eventTypes?.find((type) => type.slug === slug)?.page
}

/** One is always chosen, so the hours are there from the start. */
function EventTypes({
  eventTypes,
  chosen,
  described,
  onChoose,
}: {
  eventTypes: PublicEventType[]
  chosen: PublicEventType
  described: boolean
  onChoose: (slug: string) => void
}) {
  return (
    <div class="types">
      {eventTypes.length > 1 && (
        <div class="switch" role="group" aria-label="Tipo de cita">
          {eventTypes.map((type) => (
            <button
              type="button"
              key={type.slug}
              aria-pressed={type === chosen}
              onClick={() => onChoose(type.slug)}
            >
              {type.name}
            </button>
          ))}
        </div>
      )}
      {eventTypes.length === 1 && <h2>{chosen.name}</h2>}
      <p class="facts">
        {chosen.durationMin} minutos{chosen.price && ` · ${chosen.price}`}
      </p>
      {chosen.description && described && <p>{chosen.description}</p>}
    </div>
  )
}

/** What saves typing the form, before the form. */
function Shortcuts({ onCode }: { onCode: () => void }) {
  if (personFromGoogle()) return null
  return (
    <>
      {googleWorksHere ? <GoogleButton who="client" /> : <BeenHere onCode={onCode} />}
      <p class="or">o escribe tus datos</p>
    </>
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

import { useMemo } from 'preact/hooks'
import type { BookingAnswer, BookingRequest, PublicEventType } from '../../shared/api.ts'
import { call } from '../api.ts'
import { project } from '../project.ts'
import { Button, Check, Field, Notice, useAction } from '../ui/controls.tsx'
import { useTurnstile } from '../ui/turnstile.tsx'
import type { PrivateDoor } from './BookingFlow.tsx'

export const emptyForm = {
  name: '',
  email: '',
  phone: '',
  forMinor: false,
  minorName: '',
  guardian: false,
  withCompanion: false,
  companionEmail: '',
  consent: false,
}

export function DetailsForm({
  eventType,
  startsAt,
  timeZone,
  door,
  form,
  onForm,
  onChooseAgain,
  onDone,
}: {
  eventType: PublicEventType
  startsAt: number
  timeZone: string
  door: PrivateDoor | undefined
  form: typeof emptyForm
  onForm: (form: typeof emptyForm) => void
  onChooseAgain: () => void
  onDone: (answer: BookingAnswer) => void
}) {
  const { privacy } = project.settings
  const set = (changes: Partial<typeof emptyForm>) => onForm({ ...form, ...changes })
  const { busy, error, run } = useAction()
  const turnstile = useTurnstile()

  const known = door?.me.person ?? null
  const forMinor = privacy.minors === 'guardian' && form.forMinor
  const asksConsent = !door || door.me.needsConsent || forMinor
  const request: Omit<BookingRequest, 'idempotencyKey' | 'turnstileToken'> = {
    eventType: eventType.slug,
    startsAt,
    timeZone,
    privateToken: door?.privateToken,
    person: known
      ? undefined
      : { name: form.name, phone: form.phone, ...(door ? {} : { email: form.email }) },
    ...(forMinor ? { minorName: form.minorName, guardian: form.guardian } : {}),
    ...(eventType.allowCompanion && form.withCompanion
      ? { companionEmail: form.companionEmail }
      : {}),
    ...(asksConsent && form.consent ? { consentVersion: privacy.consentVersion } : {}),
  }
  // The same request sent twice books once; a corrected one is another request.
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [JSON.stringify(request)])

  const submit = () =>
    run(async () => {
      const turnstileToken = door ? undefined : await turnstile.prove()
      onDone(
        await call<BookingAnswer>(
          '/bookings',
          { ...request, idempotencyKey, turnstileToken },
          { session: door?.session },
        ),
      )
    })

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      {!known && (
        <>
          <Field
            label="Nombre"
            value={form.name}
            onValue={(name) => set({ name })}
            autoComplete="name"
            minLength={2}
            maxLength={100}
            required
          />
          {!door && (
            <Field
              label="Correo"
              hint="Ahí llegan la confirmación y el enlace de la videollamada."
              type="email"
              value={form.email}
              onValue={(email) => set({ email })}
              autoComplete="email"
              required
            />
          )}
          <Field
            label="Celular"
            type="tel"
            value={form.phone}
            onValue={(phone) => set({ phone })}
            autoComplete="tel"
            pattern="\+?[\d\s\(\)\-]{7,20}"
            title="Un número de teléfono, con el código del país si es de otro país"
            required
          />
        </>
      )}

      {privacy.minors === 'guardian' && (
        <Check checked={form.forMinor} onValue={(forMinor) => set({ forMinor })}>
          La cita es para una persona menor de edad
        </Check>
      )}
      {forMinor && (
        <div class="indent">
          <Field
            label="Nombre de la persona menor de edad"
            value={form.minorName}
            onValue={(minorName) => set({ minorName })}
            minLength={2}
            maxLength={100}
            required
          />
          <Check checked={form.guardian} onValue={(guardian) => set({ guardian })} required>
            Soy su madre, padre o representante legal
          </Check>
        </div>
      )}

      {eventType.allowCompanion && (
        <>
          <Check checked={form.withCompanion} onValue={(withCompanion) => set({ withCompanion })}>
            Invitar a otra persona
          </Check>
          {form.withCompanion && (
            <div class="indent">
              <Field
                label="Correo de la otra persona"
                hint="Le llega la invitación de Google con el enlace de la videollamada."
                type="email"
                value={form.companionEmail}
                onValue={(companionEmail) => set({ companionEmail })}
                required
              />
            </div>
          )}
        </>
      )}

      {asksConsent && (
        <>
          <Check checked={form.consent} onValue={(consent) => set({ consent })} required>
            {privacy.consentText}
          </Check>
          <p class="hint indent">
            <a href={privacy.policyUrl} target="_blank" rel="noreferrer">
              Leer la política de privacidad
            </a>
          </p>
        </>
      )}

      {turnstile.widget}
      {error && (
        <Notice kind="error">
          <p>{error.text}</p>
          {error.code === 'slot_taken' && (
            <Button onClick={onChooseAgain}>Elegir otro horario</Button>
          )}
          {error.code === 'session_expired' && door && (
            <Button onClick={door.onExpired}>Confirmar mi correo</Button>
          )}
        </Notice>
      )}
      <Button kind="primary" type="submit" busy={busy}>
        {known ? 'Confirmar cita' : 'Reservar cita'}
      </Button>
    </form>
  )
}

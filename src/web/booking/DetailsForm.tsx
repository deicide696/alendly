import { useMemo, useState } from 'preact/hooks'
import type { BookingAnswer, BookingRequest, PublicEventType } from '../../shared/api.ts'
import { call, LONG_WAIT } from '../api.ts'
import { project } from '../project.ts'
import { Button, Check, Field, Notice, useAction } from '../ui/controls.tsx'
import { useTurnstile } from '../ui/turnstile.tsx'
import { meantEmail } from './typo.ts'
import type { Visitor } from './visitor.ts'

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

const PHONE = {
  autoComplete: 'tel',
  pattern: '\\+?[\\d\\s\\(\\)\\-]{7,20}',
  title: 'Un número de teléfono, con el código del país si es de otro país',
}

export function DetailsForm({
  eventType,
  startsAt,
  timeZone,
  privateToken,
  visitor,
  form,
  onForm,
  onChooseAgain,
  onDone,
}: {
  eventType: PublicEventType
  startsAt: number
  timeZone: string
  privateToken: string | undefined
  visitor: Visitor
  form: typeof emptyForm
  onForm: (form: typeof emptyForm) => void
  onChooseAgain: () => void
  onDone: (answer: BookingAnswer) => void
}) {
  const { privacy } = project.settings
  const set = (changes: Partial<typeof emptyForm>) => onForm({ ...form, ...changes })
  const { busy, error, run } = useAction()
  const meant = meantEmail(form.email)
  const turnstile = useTurnstile()

  const { me } = visitor
  const known = me?.person ?? null
  // What a visitor changes of what is already known. `null` while they only confirm it.
  const [changes, setChanges] = useState<{ name: string; phone: string } | null>(null)
  const forMinor = privacy.minors === 'guardian' && form.forMinor
  const asksConsent = !me || me.needsConsent || forMinor
  const request: Omit<BookingRequest, 'idempotencyKey' | 'turnstileToken'> = {
    eventType: eventType.slug,
    startsAt,
    timeZone,
    privateToken,
    person: known
      ? changes
        ? { name: changes.name, ...(changes.phone ? { phone: changes.phone } : {}) }
        : undefined
      : me
        ? { name: form.name, phone: form.phone }
        : { name: form.name, phone: form.phone, email: form.email },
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
      const turnstileToken = me ? undefined : await turnstile.prove()
      const body = { ...request, idempotencyKey, turnstileToken }
      onDone(await call<BookingAnswer>('/bookings', body, { wait: LONG_WAIT }))
    })

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      {me && (
        <div class="known">
          {known && !changes && <strong>{known.name}</strong>}
          <span>{me.emailHint}</span>
          {known && !changes && <span>Celular {known.phoneHint}</span>}
          <p class="actions">
            {known && !changes && (
              <Button kind="link" onClick={() => setChanges({ name: known.name, phone: '' })}>
                Cambiar
              </Button>
            )}
            <Button kind="link" onClick={() => void run(() => visitor.forget())}>
              No soy yo
            </Button>
          </p>
        </div>
      )}
      {known && changes && (
        <>
          <Field
            label="Nombre"
            value={changes.name}
            onValue={(name) => setChanges({ ...changes, name })}
            autoComplete="name"
            minLength={2}
            maxLength={100}
            required
          />
          <Field
            label="Celular"
            hint={`Déjalo vacío para seguir con el ${known.phoneHint}.`}
            type="tel"
            value={changes.phone}
            onValue={(phone) => setChanges({ ...changes, phone })}
            {...PHONE}
          />
        </>
      )}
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
          {!me && (
            <div class="field">
              <Field
                label="Correo"
                hint="Ahí llegan la confirmación y el enlace de la videollamada."
                type="email"
                value={form.email}
                onValue={(email) => set({ email })}
                autoComplete="email"
                required
              />
              {meant && (
                <p class="hint" role="status">
                  ¿Querías escribir{' '}
                  <Button kind="link" onClick={() => set({ email: meant })}>
                    {meant}
                  </Button>
                  ?
                </p>
              )}
            </div>
          )}
          <Field
            label="Celular"
            hint="Solo para escribirte sobre tu cita."
            type="tel"
            value={form.phone}
            onValue={(phone) => set({ phone })}
            {...PHONE}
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
        <section class="consent" aria-label="Autorización de datos">
          <p>{privacy.consentText}</p>
          <p>
            <a href={privacy.policyUrl} target="_blank" rel="noreferrer">
              Leer la política de privacidad
            </a>
          </p>
          <Check checked={form.consent} onValue={(consent) => set({ consent })} required>
            Autorizo el uso de mis datos
          </Check>
        </section>
      )}

      {turnstile.widget}
      {error && (
        <Notice kind="error">
          <p>{error.text}</p>
          {error.code === 'slot_taken' && (
            <Button onClick={onChooseAgain}>Elegir otro horario</Button>
          )}
          {error.code === 'session_expired' && (
            <Button onClick={visitor.expired}>Entrar otra vez</Button>
          )}
          {error.code === 'limit_reached' && (
            <a class="button secondary" href="/citas">
              Ver mis citas
            </a>
          )}
        </Notice>
      )}
      <Button kind="primary" type="submit" busy={busy}>
        {known ? 'Confirmar cita' : 'Reservar cita'}
      </Button>
    </form>
  )
}

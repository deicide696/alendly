import { useMemo, useState } from 'preact/hooks'
import type { BookingAnswer, BookingRequest, PublicEventType } from '../../shared/api.ts'
import { call, LONG_WAIT } from '../api.ts'
import { project } from '../project.ts'
import { isEmail, isPhone, PHONE_ERROR } from '../ui/contact.ts'
import { Button, Check, Field, Notice, useAction, useProblems } from '../ui/controls.tsx'
import { useTurnstile } from '../ui/turnstile.tsx'
import { meantEmail } from './typo.ts'
import { inPage } from './pages.ts'
import type { Visitor } from './visitor.ts'

export const emptyForm = {
  name: '',
  email: '',
  phone: '',
  forMinor: false,
  minorName: '',
  guardian: false,
  companionEmail: '',
  consent: false,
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
  // An address that looks like a slip stops the booking once: nothing else tells the person.
  const [sure, setSure] = useState('')
  const meant = form.email === sure ? null : meantEmail(form.email)
  const problems = useProblems()
  const turnstile = useTurnstile()

  const { me } = visitor
  const known = me?.person ?? null
  // What a visitor changes of what is already known. `null` while they only confirm it.
  const [changes, setChanges] = useState<{ name: string; phone: string } | null>(null)
  // The professional may have added them without it.
  const lacksPhone = known !== null && !known.phoneHint && !changes
  // Two people who book for themselves do not book for a minor.
  const mayBeMinor = privacy.minors === 'guardian' && !eventType.allowCompanion
  // Asked the first time. After that, Alendly or the professional already knows.
  const first = !privateToken && !inPage(me, eventType.page)?.came
  const minors = mayBeMinor && first
  const forMinor = minors && form.forMinor
  // The professional wrote the name of the minor: nobody has said yet who answers for them.
  const unsaid = mayBeMinor && !first && me?.needsConsent ? known?.minorName : null
  const companionEmail = eventType.allowCompanion ? form.companionEmail.trim() : ''
  const asksConsent = !me || me.needsConsent || forMinor
  const request: Omit<BookingRequest, 'idempotencyKey' | 'turnstileToken'> = {
    eventType: eventType.slug,
    startsAt,
    timeZone,
    privateToken,
    person: known
      ? changes
        ? { name: changes.name, ...(changes.phone ? { phone: changes.phone } : {}) }
        : lacksPhone
          ? { name: known.name, phone: form.phone }
          : undefined
      : me
        ? { name: form.name, phone: form.phone }
        : { name: form.name, phone: form.phone, email: form.email },
    ...(forMinor ? { minorName: form.minorName, guardian: form.guardian } : {}),
    ...(unsaid ? { guardian: form.guardian } : {}),
    ...(companionEmail ? { companionEmail } : {}),
    ...(asksConsent && form.consent ? { consentVersion: privacy.consentVersion } : {}),
  }
  // The same request sent twice books once; a corrected one is another request.
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [JSON.stringify(request)])

  const name = known ? changes?.name : form.name
  const wrong = {
    name: name !== undefined && name.trim().length < 2 && 'Escribe tu nombre.',
    email: !me && !isEmail(form.email) && 'Escribe tu correo completo, como ana@correo.com.',
    meant: !me && meant,
    phone:
      known && !lacksPhone
        ? (changes?.phone || (changes && !known.phoneHint)) &&
          !isPhone(changes!.phone) &&
          PHONE_ERROR
        : !isPhone(form.phone) && PHONE_ERROR,
    minorName: forMinor && form.minorName.trim().length < 2 && 'Escribe el nombre del menor.',
    guardian: (forMinor || unsaid) && !form.guardian && 'Marca esta casilla para reservar.',
    companion:
      companionEmail &&
      (isEmail(companionEmail)
        ? !me &&
          companionEmail.toLowerCase() === form.email.trim().toLowerCase() &&
          'Ese es tu correo. Escribe el de la otra persona.'
        : 'Escribe el correo completo, o deja esto vacío.'),
    consent: asksConsent && !form.consent && 'Marca esta casilla para reservar.',
  }
  const say = (problem: string | false | null | undefined) => problems.say(problem)

  const submit = () =>
    run(async () => {
      const turnstileToken = me ? undefined : await turnstile.prove()
      const body = { ...request, idempotencyKey, turnstileToken }
      onDone(await call<BookingAnswer>('/bookings', body, { wait: LONG_WAIT }))
    })

  return (
    <form
      ref={problems.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (problems.pass(...Object.values(wrong))) void submit()
      }}
    >
      {me && (
        <div class="known">
          {known && !changes && <strong>{known.name}</strong>}
          <span>{me.emailHint}</span>
          {known?.phoneHint && !changes && <span>Celular {known.phoneHint}</span>}
          {known?.minorName && mayBeMinor && !first && <span>Cita para {known.minorName}</span>}
          <p class="actions">
            {known && !changes && (
              <Button kind="link" onClick={() => setChanges({ name: known.name, phone: '' })}>
                Cambiar
              </Button>
            )}
            <Button kind="link" onClick={() => void run(() => visitor.forget())}>
              {known ? 'No soy yo' : 'Usar otra cuenta'}
            </Button>
          </p>
        </div>
      )}
      {known && changes && (
        <>
          <Field
            label="Tu nombre"
            value={changes.name}
            onValue={(name) => setChanges({ ...changes, name })}
            error={say(wrong.name)}
            autoComplete="name"
            maxLength={100}
            focus
            required
          />
          <Field
            label="Tu celular"
            hint={known.phoneHint && `Vacío, seguimos con el ${known.phoneHint}.`}
            type="tel"
            value={changes.phone}
            onValue={(phone) => setChanges({ ...changes, phone })}
            error={say(wrong.phone || undefined)}
            autoComplete="tel"
          />
        </>
      )}
      {lacksPhone && (
        <Field
          label="Tu celular"
          type="tel"
          value={form.phone}
          onValue={(phone) => set({ phone })}
          error={say(wrong.phone || undefined)}
          autoComplete="tel"
          required
        />
      )}
      {!known && (
        <>
          <Field
            label="Tu nombre"
            value={form.name}
            onValue={(name) => set({ name })}
            error={say(wrong.name)}
            autoComplete="name"
            maxLength={100}
            required
          />
          {!me && (
            <Field
              label="Tu correo"
              hint="Ahí te llega el enlace de la videollamada."
              type="email"
              value={form.email}
              onValue={(email) => set({ email })}
              error={
                meant ? (
                  <>
                    <p role="status">
                      ¿Tu correo es <strong>{meant}</strong>?
                    </p>
                    <p class="actions">
                      <Button onClick={() => set({ email: meant })}>Sí, corregir</Button>
                      <Button kind="link" onClick={() => setSure(form.email)}>
                        No, está bien
                      </Button>
                    </p>
                  </>
                ) : (
                  say(wrong.email)
                )
              }
              autoComplete="email"
              required
            />
          )}
          <Field
            label="Tu celular"
            type="tel"
            value={form.phone}
            onValue={(phone) => set({ phone })}
            error={say(wrong.phone || undefined)}
            autoComplete="tel"
            required
          />
        </>
      )}

      {minors && (
        <Check checked={form.forMinor} onValue={(forMinor) => set({ forMinor })}>
          La primera cita es para un menor de edad
        </Check>
      )}
      {forMinor && (
        <div class="indent">
          <Field
            label="Nombre del menor"
            value={form.minorName}
            onValue={(minorName) => set({ minorName })}
            error={say(wrong.minorName)}
            maxLength={100}
            focus
            required
          />
          <Check
            checked={form.guardian}
            onValue={(guardian) => set({ guardian })}
            error={say(wrong.guardian)}
            required
          >
            Soy su madre, padre o representante legal y autorizo el uso de sus datos
          </Check>
        </div>
      )}

      {eventType.allowCompanion && (
        <Field
          label="Correo de la otra persona (opcional)"
          hint="Le llega una invitación con el enlace."
          type="email"
          value={form.companionEmail}
          onValue={(companionEmail) => set({ companionEmail })}
          error={say(wrong.companion || undefined)}
        />
      )}

      {asksConsent && (
        <section class="consent" aria-label="Autorización de datos">
          <p>
            {privacy.consentText}{' '}
            <a href={privacy.policyUrl} target="_blank" rel="noreferrer">
              Política de privacidad
            </a>
          </p>
          {unsaid && (
            <Check
              checked={form.guardian}
              onValue={(guardian) => set({ guardian })}
              error={say(wrong.guardian)}
              required
            >
              Soy madre, padre o representante legal de {unsaid} y autorizo el uso de sus datos
            </Check>
          )}
          <Check
            checked={form.consent}
            onValue={(consent) => set({ consent })}
            error={say(wrong.consent)}
            required
          >
            Autorizo el uso de mis datos
          </Check>
        </section>
      )}

      {turnstile.widget}
      {error && (
        <Notice kind="error">
          <p>{error.text}</p>
          {error.code === 'slot_taken' && <Button onClick={onChooseAgain}>Elegir otra hora</Button>}
          {error.code === 'session_expired' && (
            <Button onClick={visitor.expired}>Entrar otra vez</Button>
          )}
          {error.code === 'limit_reached' && (
            <a class="button secondary" href="/citas">
              Ver tus citas
            </a>
          )}
        </Notice>
      )}
      <Button kind="primary" type="submit" busy={busy}>
        Reservar cita
      </Button>
    </form>
  )
}

import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { CODE_DIGITS, type MeAnswer } from '../../shared/api.ts'
import { call } from '../api.ts'
import { personFromGoogle } from '../google.ts'
import { Back, Button, Field, Notice, Title, useAction } from './controls.tsx'
import { GoogleButton, googleWorksHere } from './GoogleButton.tsx'
import { useTurnstile } from './turnstile.tsx'

/** With Google, or with a code that arrives by e-mail: no password to remember. */
export function SignIn({
  title,
  children,
  onDone,
  onBack,
}: {
  title: string
  children?: ComponentChildren
  onDone: (me: MeAnswer) => void
  onBack?: () => void
}) {
  const [google] = useState(personFromGoogle)
  const [to, setTo] = useState(google?.email ?? '')
  const [code, setCode] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const { busy, error, run, clear } = useAction()
  const turnstile = useTurnstile()

  const ask = () =>
    run(async () => {
      const turnstileToken = await turnstile.prove()
      const { id } = await call<{ id: string }>('/access/code', { to, turnstileToken })
      setCode('')
      setAsked(id)
    })
  const verify = () =>
    run(async () => {
      const { me } = await call<{ me: MeAnswer }>('/access/verify', { id: asked, code })
      onDone(me)
    })

  return (
    <section class="card narrow">
      {onBack && !asked && <Back onClick={onBack} />}
      <Title key={asked ? 'code' : 'who'}>{asked ? 'Escribe el código' : title}</Title>
      {asked ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void verify()
          }}
        >
          <p>
            {to.includes('@') ? (
              <>
                Va en camino un código de {CODE_DIGITS} números a <strong>{to}</strong>.
              </>
            ) : (
              `Si ya reservaste con ese celular, va en camino un código de ${CODE_DIGITS} números al correo que diste ese día.`
            )}{' '}
            Puede tardar un minuto.
          </p>
          <Field
            label="Código"
            value={code}
            onValue={(value) => setCode(value.replaceAll(/\D/g, '').slice(0, CODE_DIGITS))}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern={`\\d{${CODE_DIGITS}}`}
            required
            class="code"
          />
          {error && <Notice kind="error">{error.text}</Notice>}
          <Button kind="primary" type="submit" busy={busy}>
            Entrar
          </Button>
          <p class="actions">
            <Button kind="link" onClick={() => void ask()}>
              Enviar otro código
            </Button>
            <Button
              kind="link"
              onClick={() => {
                clear()
                setAsked(null)
              }}
            >
              Cambiar el correo o celular
            </Button>
          </p>
        </form>
      ) : (
        <>
          {children}
          {google ? (
            <Notice>
              Google no nos confirma ese correo. Te enviamos un código para comprobarlo.
            </Notice>
          ) : (
            googleWorksHere && (
              <>
                <GoogleButton who="client" />
                <p class="or">o con un código</p>
              </>
            )
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void ask()
            }}
          >
            <Field
              label="Correo o celular"
              hint="El código te llega siempre al correo."
              value={to}
              onValue={setTo}
              autoComplete="email"
              inputMode="email"
              required
            />
            {error && (
              <Notice kind="error">
                {error.code === 'invalid_body'
                  ? 'Escribe un correo o un celular completo.'
                  : error.text}
              </Notice>
            )}
            <Button kind="primary" type="submit" busy={busy}>
              Enviarme un código
            </Button>
          </form>
        </>
      )}
      {turnstile.widget}
    </section>
  )
}

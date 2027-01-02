import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { CODE_DIGITS } from '../../shared/api.ts'
import { call } from '../api.ts'
import { Button, Field, Notice, Title, useAction } from './controls.tsx'
import { useTurnstile } from './turnstile.tsx'

/** An e-mail and the code that arrives there: no password to remember. */
export function SignIn({
  title,
  children,
  purpose,
  onDone,
}: {
  title: string
  children?: ComponentChildren
  purpose: 'client' | 'host'
  onDone: (session: string | undefined) => void
}) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const { busy, error, run, clear } = useAction()
  const turnstile = useTurnstile()
  const digits = CODE_DIGITS[purpose]

  const ask = () =>
    run(async () => {
      const turnstileToken = await turnstile.prove()
      const { id } = await call<{ id: string }>('/access/code', { email, purpose, turnstileToken })
      setCode('')
      setAsked(id)
    })
  const verify = () =>
    run(async () => {
      const answer = await call<{ session?: string }>('/access/verify', {
        id: asked,
        code,
        purpose,
      })
      onDone(answer.session)
    })

  return (
    <section class="card narrow">
      <Title key={asked ? 'code' : 'email'}>{asked ? 'Escribe el código' : title}</Title>
      {asked ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void verify()
          }}
        >
          <p>
            {purpose === 'host' ? 'Si ese es el correo del panel, enviamos' : 'Enviamos'} un código
            de {digits} números a <strong>{email}</strong>. Puede tardar un minuto.
          </p>
          <Field
            label="Código"
            value={code}
            onValue={(value) => setCode(value.replaceAll(/\D/g, '').slice(0, digits))}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern={`\\d{${digits}}`}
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
              Cambiar el correo
            </Button>
          </p>
        </form>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void ask()
          }}
        >
          {children}
          <Field
            label="Correo"
            type="email"
            value={email}
            onValue={setEmail}
            autoComplete="email"
            required
          />
          {error && <Notice kind="error">{error.text}</Notice>}
          <Button kind="primary" type="submit" busy={busy}>
            Enviarme un código
          </Button>
        </form>
      )}
      {turnstile.widget}
    </section>
  )
}

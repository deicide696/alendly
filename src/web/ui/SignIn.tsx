import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { CODE_DIGITS, type MeAnswer } from '../../shared/api.ts'
import { call } from '../api.ts'
import { personFromGoogle } from '../google.ts'
import { project } from '../project.ts'
import { isEmail, isPhone } from './contact.ts'
import { Back, Button, Field, Notice, Title, useAction, useProblems } from './controls.tsx'
import { GoogleButton, GoogleDoor, googleWorksHere } from './GoogleButton.tsx'
import { useTurnstile } from './turnstile.tsx'

/** Reading the e-mail on a phone may reload this page: the code asked for is still good. */
const ASKED = 'alendly.code'
const LASTS = 10 * 60_000
interface Asked {
  id: string
  to: string
  at: number
}
function lastAsked(): Asked | null {
  const asked = JSON.parse(sessionStorage.getItem(ASKED) ?? 'null') as Asked | null
  return asked && Date.now() - asked.at < LASTS ? asked : null
}

interface SignInProps {
  title: string
  children?: ComponentChildren
  /** They come from a page that already offered Google. */
  codeOnly?: boolean
  onDone: (me: MeAnswer) => void
  onBack?: () => void
}

/** No password to remember. Google brings them back to this same page. */
export function SignIn(props: SignInProps) {
  if (!project.settings.googleOnly) return <SignInWithCode {...props} />
  return (
    <section class="card narrow">
      <Title>{props.title}</Title>
      {props.children}
      <GoogleDoor who="client" />
    </section>
  )
}

/** With Google, or with a code that arrives by e-mail. */
function SignInWithCode({ title, children, codeOnly = false, onDone, onBack }: SignInProps) {
  const [google] = useState(personFromGoogle)
  const [asked, setAsked] = useState(lastAsked)
  const [to, setTo] = useState(asked?.to ?? google?.email ?? '')
  const [code, setCode] = useState('')
  const [again, setAgain] = useState(false)
  const { busy, error, run, clear } = useAction()
  const problems = useProblems()
  const turnstile = useTurnstile()

  const keep = (next: Asked | null) => {
    if (next) sessionStorage.setItem(ASKED, JSON.stringify(next))
    else sessionStorage.removeItem(ASKED)
    setAsked(next)
  }
  const ask = () =>
    run(async () => {
      const turnstileToken = await turnstile.prove()
      const { id } = await call<{ id: string }>('/access/code', { to, turnstileToken })
      setCode('')
      setAgain(asked !== null)
      keep({ id, to, at: Date.now() })
    })
  const verify = () =>
    run(async () => {
      const { me } = await call<{ me: MeAnswer }>('/access/verify', { id: asked!.id, code })
      sessionStorage.removeItem(ASKED)
      onDone(me)
    })
  // The last number is the last thing to do: there is nothing left to press.
  useEffect(() => {
    if (code.length === CODE_DIGITS) void verify()
  }, [code])
  const wrong = !isEmail(to) && !isPhone(to) && 'Escribe un correo o un celular completo.'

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
          {to.includes('@') ? (
            <p>
              Va en camino un código de {CODE_DIGITS} números a <strong>{to}</strong>. Puede tardar
              un minuto.
            </p>
          ) : (
            <p>
              Si reservaste con ese celular, va en camino un código de {CODE_DIGITS} números al
              correo de esa reserva. Puede tardar un minuto. Si no llega, entra con tu correo.
            </p>
          )}
          {again && <Notice>Va en camino otro código. Usa el más reciente.</Notice>}
          <Field
            label="Código"
            value={code}
            onValue={(value) => setCode(value.replaceAll(/\D/g, '').slice(0, CODE_DIGITS))}
            inputMode="numeric"
            autoComplete="one-time-code"
            focus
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
                setCode('')
                setAgain(false)
                keep(null)
              }}
            >
              Usar otro correo o celular
            </Button>
          </p>
        </form>
      ) : (
        <>
          {children}
          {google ? (
            <Notice>Para entrar con ese correo necesitas un código.</Notice>
          ) : (
            googleWorksHere &&
            !codeOnly && (
              <>
                <GoogleButton who="client" />
                <p class="or">o con un código</p>
              </>
            )
          )}
          <form
            ref={problems.form}
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              if (problems.pass(wrong)) void ask()
            }}
          >
            <Field
              label="Correo o celular"
              hint="El código te llega al correo."
              error={problems.say(wrong || null)}
              value={to}
              onValue={setTo}
              autoComplete="email"
              inputMode="email"
              required
            />
            {error && <Notice kind="error">{error.text}</Notice>}
            <Button kind="primary" type="submit" busy={busy}>
              Enviar código
            </Button>
          </form>
        </>
      )}
      {turnstile.widget}
    </section>
  )
}

import { useEffect, useState } from 'preact/hooks'
import type { InvitationAnswer } from '../../shared/api.ts'
import { call, codeOf, textOf } from '../api.ts'
import { whatsappLabel, whatsappUrl } from '../project.ts'
import { Button, Loading, Notice, Title, useAction } from '../ui/controls.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { useVisitor } from './visitor.ts'

/** The link of one person, who already came before the agenda. It ties them to their account. */
export function InvitationPage() {
  const token = location.hash.slice(1)
  const visitor = useVisitor()
  const { me } = visitor
  const [failure, setFailure] = useState<unknown>()
  const { busy, error, run } = useAction()

  const accept = async (join: boolean) => {
    const answer = await call<InvitationAnswer>('/me/invitation', { token, join })
    visitor.signedIn(answer.me)
    location.replace(`/${answer.page}`)
  }
  const signedIn = me !== null
  useEffect(() => {
    setFailure(undefined)
    if (token && signedIn) accept(false).catch(setFailure)
  }, [signedIn])

  if (!token) {
    return (
      <section class="card narrow">
        <Title>A este enlace le falta una parte</Title>
        <p>Ábrelo desde el mensaje donde lo recibiste.</p>
      </section>
    )
  }
  if (!me) return <SignIn title="Reserva tu próxima cita" onDone={visitor.signedIn} />
  if (!failure) return <Loading />

  const another = codeOf(failure) === 'another_person'
  const whatsapp = whatsappUrl()
  return (
    <section class="card narrow">
      <Title>{another ? '¿Este enlace es tuyo?' : 'No se pudo abrir tu enlace'}</Title>
      {another ? (
        <p>
          En este dispositivo está abierta la cuenta <strong>{me.emailHint}</strong>.
        </p>
      ) : (
        <Notice kind="error">{textOf(failure)}</Notice>
      )}
      <p class="actions">
        {another && (
          <Button kind="primary" busy={busy} onClick={() => void run(() => accept(true))}>
            Sí, es mi cuenta
          </Button>
        )}
        <Button onClick={() => void run(() => visitor.forget())}>Usar otra cuenta</Button>
        {!another && whatsapp && (
          <a class="button link" href={whatsapp} target="_blank" rel="noreferrer">
            {whatsappLabel}
          </a>
        )}
      </p>
      {error && <Notice kind="error">{error.text}</Notice>}
    </section>
  )
}

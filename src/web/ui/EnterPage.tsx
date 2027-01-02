import { useEffect, useState } from 'preact/hooks'
import { textOf } from '../api.ts'
import { currentTrip, finishSignIn } from '../google.ts'
import { GoogleButton } from './GoogleButton.tsx'
import { Loading, Notice, Title } from './controls.tsx'

/** Where Google sends people back. It finishes and returns to the page they left. */
export function EnterPage({ goTo }: { goTo: (address: string) => void }) {
  const { who, back } = currentTrip()
  const [error, setError] = useState<unknown>()
  useEffect(() => {
    const answer = new URLSearchParams(location.search)
    const state = answer.get('state')
    const code = answer.get('code')
    history.replaceState(null, '', location.pathname)
    // Whoever said no to Google goes on without it.
    if (!state || !code) return goTo(back)
    finishSignIn({ state, code }).then(() => goTo(back), setError)
  }, [])

  if (!error) return <Loading text="Entrando…" />
  return (
    <section class="card narrow">
      <Title>No se pudo entrar</Title>
      <Notice kind="error">{textOf(error)}</Notice>
      <GoogleButton who={who} />
      <p class="actions">
        <a href={back}>Volver</a>
      </p>
    </section>
  )
}

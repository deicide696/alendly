import { useState } from 'preact/hooks'
import { call } from '../api.ts'
import { Button, Notice, useAction } from '../ui/controls.tsx'
import type { Visitor } from './visitor.ts'

/** Asked once somebody is in, never ticked beforehand: the device may be of several people. */
export function RememberMe({ onDone, onNo }: { onDone?: () => void; onNo?: () => void }) {
  const [done, setDone] = useState(false)
  const { busy, error, run } = useAction()
  if (done) {
    return (
      <Notice kind="success">
        <p>
          Listo. La próxima vez solo confirmas tus datos. Puedes quitarlo en{' '}
          <a href="/citas">Tus citas</a>.
        </p>
      </Notice>
    )
  }
  return (
    <div class="notice remember">
      <h2>¿Te recordamos en este dispositivo?</h2>
      <p>
        La próxima vez entras directo y solo confirmas tus datos. Hazlo solo si el dispositivo es
        tuyo.
      </p>
      {error && <Notice kind="error">{error.text}</Notice>}
      <p class="actions">
        <Button
          busy={busy}
          onClick={() =>
            void run(async () => {
              await call('/me/remember', {})
              setDone(true)
              onDone?.()
            })
          }
        >
          Sí, recordarme
        </Button>
        {onNo && (
          <Button kind="link" onClick={onNo}>
            Ahora no
          </Button>
        )}
      </p>
    </div>
  )
}

/** In the public page, for whoever finds the visit of somebody else open. */
export function NotMe({ visitor }: { visitor: Visitor }) {
  const { error, run } = useAction()
  const name = visitor.me?.person?.name.split(' ')[0]
  return (
    <>
      {error && <Notice kind="error">{error.text}</Notice>}
      <p>
        {name && `¿No eres ${name}? `}
        <Button kind="link" onClick={() => void run(() => visitor.forget())}>
          Salir
        </Button>
      </p>
    </>
  )
}

/** The ways out, in "Tus citas" and in the private page. */
export function Leave({ visitor }: { visitor: Visitor }) {
  const { error, run } = useAction()
  const remembered = visitor.me?.remembered
  return (
    <>
      {error && <Notice kind="error">{error.text}</Notice>}
      {remembered && <p class="hint">Este dispositivo te recuerda.</p>}
      <p class="actions">
        <Button kind="link" onClick={() => void run(() => visitor.forget())}>
          {remembered ? 'Olvidar este dispositivo' : 'Salir'}
        </Button>
        {remembered && (
          <Button kind="link" onClick={() => void run(() => visitor.forget(true))}>
            Salir de todos mis dispositivos
          </Button>
        )}
      </p>
    </>
  )
}

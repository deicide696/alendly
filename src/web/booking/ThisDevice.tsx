import { useState } from 'preact/hooks'
import { call } from '../api.ts'
import { Button, Notice, useAction } from '../ui/controls.tsx'
import type { Visitor } from './visitor.ts'

/** Asked once somebody is in, never ticked beforehand: the device may be of several people. */
export function RememberMe({ onDone }: { onDone?: () => void }) {
  const [done, setDone] = useState(false)
  const { busy, error, run } = useAction()
  if (done) {
    return (
      <Notice kind="success">
        <p>
          Listo. Puedes cambiarlo en <a href="/citas">Tus citas</a>.
        </p>
      </Notice>
    )
  }
  return (
    <div class="notice remember">
      <h2>¿Recordarte en este dispositivo?</h2>
      <p>La próxima vez entras directo. Quien lo use también podrá ver tus citas.</p>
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
      </p>
    </div>
  )
}

/** For whoever finds the visit of somebody else open. */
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

/** The ways out, in "Tus citas". */
export function Leave({ visitor }: { visitor: Visitor }) {
  const { error, run } = useAction()
  const remembered = visitor.me?.remembered
  return (
    <>
      {error && <Notice kind="error">{error.text}</Notice>}
      <p class="actions">
        <Button kind="link" onClick={() => void run(() => visitor.forget())}>
          {remembered ? 'Salir de este dispositivo' : 'Salir'}
        </Button>
        {remembered && (
          <Button kind="link" onClick={() => void run(() => visitor.forget(true))}>
            Salir de todos tus dispositivos
          </Button>
        )}
      </p>
    </>
  )
}

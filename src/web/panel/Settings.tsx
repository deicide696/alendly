import { useState } from 'preact/hooks'
import type { PanelCalendars } from '../../shared/api.ts'
import { call } from '../api.ts'
import {
  Button,
  Check,
  Field,
  Loading,
  LoadFailed,
  Notice,
  Title,
  useAction,
  useLoad,
} from '../ui/controls.tsx'
import { Confirm } from './Appointments.tsx'
import type { PanelProps } from './Panel.tsx'

/** What Google answered, from the address it came back to: see src/worker/routes/google.ts. */
const GOOGLE_RESULTS: Record<string, { kind: 'success' | 'error'; text: string }> = {
  conectado: { kind: 'success', text: 'Tu Google Calendar quedó conectado.' },
  cancelado: { kind: 'error', text: 'No conectaste tu Google Calendar.' },
  vencido: { kind: 'error', text: 'Pasó mucho tiempo. Conéctalo otra vez.' },
  permisos: {
    kind: 'error',
    text: 'Faltó un permiso. Conéctalo otra vez y deja marcadas todas las casillas de Google.',
  },
  error: { kind: 'error', text: 'Google no completó la conexión. Vuelve a intentarlo.' },
}

export function Settings(props: PanelProps) {
  return (
    <section>
      <Title>Ajustes</Title>
      <Links {...props} />
      <Google {...props} />
      <Limits {...props} />
      <SignOut {...props} />
    </section>
  )
}

function Links({ state, reload }: PanelProps) {
  const [asking, setAsking] = useState(false)
  const { busy, error, run } = useAction()
  return (
    <div class="card">
      <h2>Tus enlaces</h2>
      <CopyLink label="Para quien reserva por primera vez" url={state.publicUrl} />
      <CopyLink label="Privado, para quien ya viene a citas" url={state.privateUrl} />
      {asking ? (
        <Confirm
          text="¿Crear otro enlace privado? El de ahora deja de servir y tendrás que enviar el nuevo."
          action="Crear otro"
          busy={busy}
          onYes={() =>
            void run(async () => {
              await call('/panel/private-link', {})
              setAsking(false)
              reload()
            })
          }
          onNo={() => setAsking(false)}
        />
      ) : (
        <Button kind="link" onClick={() => setAsking(true)}>
          Cambiar el enlace privado
        </Button>
      )}
      {error && <Notice kind="error">{error.text}</Notice>}
    </div>
  )
}

function CopyLink({ label, url }: { label: string; url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div class="copy">
      <Field label={label} value={url} onValue={() => undefined} readOnly />
      <Button
        onClick={() =>
          void navigator.clipboard.writeText(url).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
          })
        }
      >
        {copied ? 'Copiado' : 'Copiar'}
      </Button>
    </div>
  )
}

function Google({ state, reload }: PanelProps) {
  const [result] = useState(() => {
    const name = new URLSearchParams(location.search).get('google')
    if (name) history.replaceState(null, '', `${location.pathname}${location.hash}`)
    return name ? GOOGLE_RESULTS[name] : undefined
  })
  const [asking, setAsking] = useState(false)
  const { busy, error, run } = useAction()
  const { google, host } = state
  if (host.calendar === 'none') return null
  return (
    <div class="card">
      <h2>Google Calendar</h2>
      {result && <Notice kind={result.kind}>{result.text}</Notice>}
      {google.status === 'active' ? (
        <>
          <p>
            Conectado con <strong>{google.email}</strong>. Ahí se crean las citas, con su enlace de
            Meet.
          </p>
          <Calendars />
          {asking ? (
            <Confirm
              text="¿Desconectar tu calendario? Tu página deja de mostrar horarios. Las citas que ya están en tu calendario no se borran."
              action="Desconectar"
              busy={busy}
              onYes={() =>
                void run(async () => {
                  await call('/panel/google/disconnect', {})
                  setAsking(false)
                  reload()
                })
              }
              onNo={() => setAsking(false)}
            />
          ) : (
            <Button kind="link" onClick={() => setAsking(true)}>
              Desconectar
            </Button>
          )}
          {error && <Notice kind="error">{error.text}</Notice>}
        </>
      ) : (
        <p>
          Alendly lee solo cuándo estás en algo, no qué es, y crea las citas en tu calendario. No ve
          tu correo.
        </p>
      )}
    </div>
  )
}

function Calendars() {
  const read = useLoad(
    (signal) => call<PanelCalendars>('/panel/calendars', undefined, { signal }),
    [],
  )
  const [ids, setIds] = useState<string[] | null>(null)
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  if (read.error) return <LoadFailed error={read.error} retry={read.reload} />
  if (!read.data) return <Loading text="Leyendo tus calendarios…" />

  const { calendars } = read.data
  const others = calendars.filter((calendar) => !calendar.primary)
  if (others.length === 0) return null
  const chosen = ids ?? others.filter((calendar) => calendar.blocks).map(({ id }) => id)
  return (
    <div>
      <h3>Qué calendarios te ocupan</h3>
      {calendars.map((calendar) => (
        <Check
          key={calendar.id}
          checked={calendar.primary || chosen.includes(calendar.id)}
          disabled={calendar.primary}
          onValue={(checked) => {
            setSaved(false)
            setIds(checked ? [...chosen, calendar.id] : chosen.filter((id) => id !== calendar.id))
          }}
        >
          {calendar.name}
          {calendar.primary && ' (el de las citas)'}
        </Check>
      ))}
      {error && <Notice kind="error">{error.text}</Notice>}
      {saved && <Notice kind="success">Guardado.</Notice>}
      {ids && !saved && (
        <Button
          busy={busy}
          onClick={() =>
            void run(async () => {
              await call('/panel/calendars', { ids: chosen }, { method: 'PUT' })
              setSaved(true)
            })
          }
        >
          Guardar calendarios
        </Button>
      )}
    </div>
  )
}

function Limits({ state, reload }: PanelProps) {
  const [first, setFirst] = useState(String(state.limits.public))
  const [returning, setReturning] = useState(String(state.limits.private))
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  return (
    <form
      class="card"
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          setSaved(false)
          const limits = { public: Number(first), private: Number(returning) }
          await call('/panel/limits', limits, { method: 'PUT' })
          setSaved(true)
          reload()
        })
      }}
    >
      <h2>Citas próximas por persona</h2>
      <div class="grid">
        <Field
          label="En la página pública"
          type="number"
          min={1}
          max={50}
          value={first}
          onValue={setFirst}
          required
        />
        <Field
          label="Con el enlace privado"
          type="number"
          min={1}
          max={50}
          value={returning}
          onValue={setReturning}
          required
        />
      </div>
      {error && <Notice kind="error">{error.text}</Notice>}
      {saved && <Notice kind="success">Guardado.</Notice>}
      <Button type="submit" busy={busy}>
        Guardar
      </Button>
    </form>
  )
}

function SignOut({ state, reload }: PanelProps) {
  const { busy, error, run } = useAction()
  return (
    <div class="card">
      <h2>Tu sesión</h2>
      <p>
        Entraste como {state.host.account}. Al cerrar la sesión, se cierra en todos tus
        dispositivos.
      </p>
      {error && <Notice kind="error">{error.text}</Notice>}
      <Button
        busy={busy}
        onClick={() =>
          void run(async () => {
            await call('/panel/logout', {})
            reload()
          })
        }
      >
        Cerrar sesión
      </Button>
    </div>
  )
}

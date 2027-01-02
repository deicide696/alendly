import { useState } from 'preact/hooks'
import type { PageLinks, PanelCalendars } from '../../shared/api.ts'
import { call } from '../api.ts'
import {
  Button,
  Check,
  CopyButton,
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
  cancelado: { kind: 'error', text: 'Tu Google Calendar no quedó conectado.' },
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
      {state.links.map((link) => (
        <LinksOfPage key={link.page} {...link} state={state} />
      ))}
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

/** With more than one page, each link says what it is for. */
function LinksOfPage({
  page,
  publicUrl,
  privateUrl,
  state,
}: PageLinks & Pick<PanelProps, 'state'>) {
  const names = (door: 'inPublic' | 'inPrivate') =>
    state.eventTypes
      .filter((type) => type.page === page && type[door])
      .map((type) => type.name)
      .join(', ')
  const several = state.links.length > 1
  return (
    <>
      <CopyLink
        label={
          several ? `Público: ${names('inPublic')}` : 'Público, para quien viene por primera vez'
        }
        url={publicUrl}
      />
      <CopyLink
        label={several ? `Privado: ${names('inPrivate')}` : 'Privado, para quien ya viene'}
        url={privateUrl}
      />
    </>
  )
}

function CopyLink({ label, url }: { label: string; url: string }) {
  return (
    <div class="copy">
      <Field label={label} value={url} onValue={() => undefined} readOnly />
      <CopyButton text={url}>Copiar</CopyButton>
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
            Conectado con <strong>{google.email}</strong>. Ahí se crean las citas, con el enlace de
            la videollamada.
          </p>
          <Calendars />
          {asking ? (
            <Confirm
              text="¿Desconectar tu calendario? Nadie podrá reservar hasta que lo conectes otra vez. Tus citas no se borran."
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
          La agenda no ofrece las horas que ya tienes ocupadas, y crea ahí tus citas. En el aviso de
          cada cita te dice qué más tienes ese día.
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
      <h3>No se ofrecen horas si tienes algo en:</h3>
      <div class="checks">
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
      </div>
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
      <h2>Máximo de citas próximas por persona</h2>
      <div class="grid">
        <Field
          label="Persona nueva"
          type="number"
          min={1}
          max={50}
          value={first}
          onValue={setFirst}
          required
        />
        <Field
          label="Quien ya viene"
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
      <h2>Tu cuenta</h2>
      <p>Entraste con {state.host.account}.</p>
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
        Salir de todos tus dispositivos
      </Button>
    </div>
  )
}

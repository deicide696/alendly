import { useEffect, useState } from 'preact/hooks'
import type { PanelState } from '../../shared/api.ts'
import { call, codeOf } from '../api.ts'
import { project } from '../project.ts'
import { Button, Loading, LoadFailed, Notice, Title, useLoad } from '../ui/controls.tsx'
import { googleWorksHere, GoogleButton } from '../ui/GoogleButton.tsx'
import { Appointments } from './Appointments.tsx'
import { EventTypes } from './EventTypes.tsx'
import { Schedule } from './Schedule.tsx'
import { Settings } from './Settings.tsx'

const TABS = {
  citas: 'Citas',
  horario: 'Horario',
  tipos: 'Tipos de cita',
  ajustes: 'Ajustes',
} as const
type Tab = keyof typeof TABS

const readTab = (): Tab => {
  const name = location.hash.slice(1)
  return name in TABS ? (name as Tab) : 'citas'
}

export function Panel() {
  const [tab, setTab] = useState(readTab)
  useEffect(() => {
    const read = () => setTab(readTab())
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  }, [])
  const state = useLoad((signal) => call<PanelState>('/panel/state', undefined, { signal }), [])

  // The session may end while something else is being saved.
  useEffect(() => {
    if (!state.data) return
    addEventListener('session-expired', state.reload)
    return () => removeEventListener('session-expired', state.reload)
  }, [state.data])

  if (state.error && codeOf(state.error) === 'session_expired') {
    return (
      <PanelFrame>
        <Enter />
      </PanelFrame>
    )
  }
  if (state.error) {
    return (
      <PanelFrame>
        <LoadFailed error={state.error} retry={state.reload} />
      </PanelFrame>
    )
  }
  if (!state.data) {
    return (
      <PanelFrame>
        <Loading />
      </PanelFrame>
    )
  }

  const { data } = state
  const props = { state: data, reload: state.reload }
  return (
    <PanelFrame
      nav={
        <nav class="tabs" aria-label="Secciones del panel">
          {Object.entries(TABS).map(([name, label]) => (
            <a key={name} href={`#${name}`} aria-current={name === tab ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
      }
    >
      <Warnings {...props} />
      {tab === 'citas' && <Appointments {...props} />}
      {tab === 'horario' && <Schedule {...props} />}
      {tab === 'tipos' && <EventTypes {...props} />}
      {tab === 'ajustes' && <Settings {...props} />}
    </PanelFrame>
  )
}

/** Only with Google, and only the accounts that the configuration names. */
function Enter() {
  return (
    <section class="card narrow">
      <Title>Panel de {project.settings.brand.name}</Title>
      {googleWorksHere ? (
        <>
          <p>Entra con la cuenta de Google habilitada para este panel.</p>
          <GoogleButton who="host" />
        </>
      ) : (
        <Notice kind="error">
          {project.google
            ? 'Google no deja entrar desde esta aplicación. Abre esta página en Safari o en Chrome.'
            : 'Esta instalación todavía no tiene los datos de Google, y sin ellos no se puede entrar.'}
        </Notice>
      )}
    </section>
  )
}

export interface PanelProps {
  state: PanelState
  reload: () => void
}

function PanelFrame({
  nav,
  children,
}: {
  nav?: preact.ComponentChildren
  children: preact.ComponentChildren
}) {
  const { brand } = project.settings
  return (
    <div class="shell panel">
      <header class="brand">
        {brand.logo && <img src={`/brand/${brand.logo}`} alt="" height="36" />}
        <p>{brand.name}</p>
      </header>
      {nav}
      <main>{children}</main>
    </div>
  )
}

/** What stops the agenda from working, whichever tab is open. */
function Warnings({ state, reload }: PanelProps) {
  const { google, host, failedJobs } = state
  return (
    <>
      {host.calendar === 'google' && google.status !== 'active' && (
        <Notice kind="error">
          <p>
            {google.status === 'broken'
              ? 'Google cortó la conexión con tu calendario. Tu página no muestra horarios hasta que lo conectes otra vez.'
              : 'Tu página no muestra horarios hasta que conectes tu Google Calendar.'}
          </p>
          {google.configured ? (
            <a class="button primary" href="/api/google/start">
              Conectar Google Calendar
            </a>
          ) : (
            <p>Esta instalación todavía no tiene los datos de Google.</p>
          )}
        </Notice>
      )}
      {failedJobs > 0 && (
        <Notice kind="error">
          <p>
            {failedJobs === 1
              ? 'Hay 1 aviso o evento que no pudo salir.'
              : `Hay ${failedJobs} avisos o eventos que no pudieron salir.`}
          </p>
          <Button
            onClick={() => void call('/panel/jobs/retry', {}).then(() => setTimeout(reload, 1500))}
          >
            Intentar otra vez
          </Button>
        </Notice>
      )}
    </>
  )
}

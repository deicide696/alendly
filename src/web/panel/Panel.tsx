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
  const [seen] = useState(() => new Set<Tab>())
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

  // What was changed and not saved is still there after looking at another tab.
  seen.add(tab)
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
      {seen.has('horario') && (
        <div hidden={tab !== 'horario'}>
          <Schedule {...props} />
        </div>
      )}
      {seen.has('tipos') && (
        <div hidden={tab !== 'tipos'}>
          <EventTypes {...props} />
        </div>
      )}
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
        <GoogleButton who="host" />
      ) : (
        <Notice kind="error">
          {project.google
            ? 'Google no deja entrar desde esta aplicación. Abre esta página en Safari o en Chrome.'
            : 'Falta configurar Google en esta agenda. Sin eso no se puede entrar.'}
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
              ? 'Google cortó la conexión con tu calendario. Nadie puede reservar hasta que lo conectes otra vez.'
              : 'Nadie puede reservar hasta que conectes tu Google Calendar.'}
          </p>
          {google.configured ? (
            <a class="button primary" href="/api/google/start">
              Conectar Google Calendar
            </a>
          ) : (
            <p>Falta configurar Google en esta agenda.</p>
          )}
        </Notice>
      )}
      {failedJobs > 0 && (
        <Notice kind="error">
          <p>
            {failedJobs === 1
              ? 'Un correo o una cita del calendario no se pudo enviar.'
              : `${failedJobs} correos o citas del calendario no se pudieron enviar.`}
          </p>
          <Button
            onClick={() => void call('/panel/jobs/retry', {}).then(() => setTimeout(reload, 1500))}
          >
            Volver a intentar
          </Button>
        </Notice>
      )}
    </>
  )
}

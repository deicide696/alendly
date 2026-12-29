import { Shell } from '../ui/Shell.tsx'
import { Title } from '../ui/controls.tsx'
import { EnterPage } from '../ui/EnterPage.tsx'
import { ManagePage } from './ManagePage.tsx'
import { MyAppointments } from './MyAppointments.tsx'
import { PrivatePage } from './PrivatePage.tsx'
import { PublicPage } from './PublicPage.tsx'

const PAGES: Record<string, () => preact.JSX.Element> = {
  '/': PublicPage,
  '/privado': PrivatePage,
  '/citas': MyAppointments,
  '/cita': ManagePage,
  '/entrar': EnterPage,
}

export function BookingPages() {
  const Page = PAGES[location.pathname] ?? NotFound
  return (
    <Shell>
      <Page />
    </Shell>
  )
}

function NotFound() {
  return (
    <section class="card narrow">
      <Title>Esta página no existe</Title>
      <p>
        <a class="button primary" href="/">
          Reservar una cita
        </a>
      </p>
    </section>
  )
}

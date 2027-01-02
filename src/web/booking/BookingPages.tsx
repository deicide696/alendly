import { project } from '../project.ts'
import { Shell } from '../ui/Shell.tsx'
import { Title } from '../ui/controls.tsx'
import { InvitationPage } from './InvitationPage.tsx'
import { ManagePage } from './ManagePage.tsx'
import { MyAppointments } from './MyAppointments.tsx'
import { PrivatePage } from './PrivatePage.tsx'
import { PublicPage } from './PublicPage.tsx'

const PAGES: Record<string, () => preact.JSX.Element> = {
  '/privado': PrivatePage,
  '/invitacion': InvitationPage,
  '/citas': MyAppointments,
  '/cita': ManagePage,
}

export function BookingPages({ path }: { path: string }) {
  const Page = PAGES[path]
  const page = path.slice(1)
  const offered =
    !page ||
    [project.eventTypes, project.me?.eventTypes].some((eventTypes) =>
      eventTypes?.some((type) => type.page === page),
    )
  return <Shell>{Page ? <Page /> : offered ? <PublicPage page={page} /> : <NotFound />}</Shell>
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

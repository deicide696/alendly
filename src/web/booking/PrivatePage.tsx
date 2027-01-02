import { project } from '../project.ts'
import { Title } from '../ui/controls.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { NextAppointment } from './BackAgain.tsx'
import { BookingFlow } from './BookingFlow.tsx'
import { NotMe } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

/** For whoever already comes: with the private link, and saying who they are, nobody types again. */
export function PrivatePage() {
  const privateToken = location.hash.slice(1)
  const visitor = useVisitor()

  if (!privateToken) {
    return (
      <section class="card narrow">
        <Title>A este enlace le falta una parte</Title>
        <p>Ábrelo desde el mensaje donde lo recibiste.</p>
      </section>
    )
  }
  if (!visitor.me) {
    return (
      <SignIn title="Reserva tu próxima cita" onDone={visitor.signedIn}>
        {project.settings.texts.privateWelcome && <p>{project.settings.texts.privateWelcome}</p>}
      </SignIn>
    )
  }
  const { person } = visitor.me
  return (
    <BookingFlow
      title={person ? `Hola, ${person.name.split(' ')[0]}` : 'Reserva tu cita'}
      intro={<NextAppointment me={visitor.me} />}
      after={<NotMe visitor={visitor} />}
      privateToken={privateToken}
      visitor={visitor}
    />
  )
}

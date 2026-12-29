import { project } from '../project.ts'
import { Loading, LoadFailed, Notice, Title } from '../ui/controls.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { BookingFlow } from './BookingFlow.tsx'
import { AppointmentList } from './MyAppointments.tsx'
import { Leave } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

/** For whoever already comes: with the private link, and saying who they are, nobody types again. */
export function PrivatePage() {
  const privateToken = location.hash.slice(1)
  const visitor = useVisitor()

  if (!privateToken) {
    return (
      <section class="card narrow">
        <Title>A este enlace le falta una parte</Title>
        <p>Ábrelo completo, como te lo enviaron.</p>
      </section>
    )
  }
  if (visitor.error) return <LoadFailed error={visitor.error} retry={visitor.reload} />
  if (visitor.loading) return <Loading />
  if (!visitor.me) {
    return (
      <SignIn title="Reserva tu próxima cita" onDone={visitor.signedIn}>
        <p>{project.settings.texts.privateWelcome}</p>
      </SignIn>
    )
  }
  const { person, appointments } = visitor.me
  return (
    <BookingFlow
      title={person ? `Hola, ${person.name.split(' ')[0]}` : 'Reserva tu cita'}
      intro={
        <>
          {appointments.length > 0 ? (
            <>
              <h2>Tus próximas citas</h2>
              <AppointmentList appointments={appointments} />
              <h2>Reservar otra</h2>
            </>
          ) : (
            <Notice>No tienes citas próximas. Elige una para reservarla.</Notice>
          )}
        </>
      }
      after={<Leave visitor={visitor} />}
      privateToken={privateToken}
      visitor={visitor}
    />
  )
}

import { project } from '../project.ts'
import { Button, Loading, LoadFailed, Notice, Title } from '../ui/controls.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { BookingFlow } from './BookingFlow.tsx'
import { AppointmentList } from './MyAppointments.tsx'
import { useMe } from './session.ts'

/** For whoever already comes: with the private link and a code, nobody types their data again. */
export function PrivatePage() {
  const privateToken = location.hash.slice(1)
  const { session, signIn, signOut, me } = useMe()

  if (!privateToken) {
    return (
      <section class="card narrow">
        <Title>A este enlace le falta una parte</Title>
        <p>Ábrelo completo, como te lo enviaron.</p>
      </section>
    )
  }
  if (!session) {
    return (
      <SignIn title="Reserva tu próxima cita" purpose="client" onDone={signIn}>
        <p>{project.settings.texts.privateWelcome}</p>
      </SignIn>
    )
  }
  if (me.error) return <LoadFailed error={me.error} retry={me.reload} />
  if (!me.data) return <Loading />
  const { person, appointments } = me.data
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
      after={
        <p class="actions">
          <Button kind="link" onClick={signOut}>
            Salir
          </Button>
        </p>
      }
      private={{ privateToken, session, me: me.data, onBooked: me.reload, onExpired: signOut }}
    />
  )
}

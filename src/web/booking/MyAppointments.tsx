import type { MyAppointment } from '../../shared/api.ts'
import { Button, Loading, LoadFailed, Title } from '../ui/controls.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { AppointmentCard } from './AppointmentCard.tsx'
import { useMe } from './session.ts'

export function MyAppointments() {
  const { session, signIn, signOut, me } = useMe()
  if (!session) {
    return (
      <SignIn title="Tus citas" purpose="client" onDone={signIn}>
        <p>Escribe el correo con el que reservaste.</p>
      </SignIn>
    )
  }
  if (me.error) return <LoadFailed error={me.error} retry={me.reload} />
  if (!me.data) return <Loading />
  const { appointments } = me.data
  return (
    <section class="card narrow">
      <Title>Tus citas</Title>
      {appointments.length === 0 ? (
        <p>No hay citas próximas con este correo.</p>
      ) : (
        <AppointmentList appointments={appointments} />
      )}
      <p class="actions">
        <a class="button secondary" href="/">
          Reservar una cita
        </a>
        <Button kind="link" onClick={signOut}>
          Salir
        </Button>
      </p>
    </section>
  )
}

export function AppointmentList({ appointments }: { appointments: MyAppointment[] }) {
  return (
    <ul class="list">
      {appointments.map((appointment) => (
        <li key={appointment.token}>
          <AppointmentCard appointment={appointment}>
            <a class="button secondary" href={`/cita#${appointment.token}`}>
              {appointment.canChange ? 'Mover o cancelar' : 'Ver la cita'}
            </a>
          </AppointmentCard>
        </li>
      ))}
    </ul>
  )
}

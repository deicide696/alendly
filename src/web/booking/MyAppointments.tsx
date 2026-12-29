import type { MyAppointment } from '../../shared/api.ts'
import { Loading, LoadFailed, Title } from '../ui/controls.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { AppointmentCard } from './AppointmentCard.tsx'
import { Leave, RememberMe } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

export function MyAppointments() {
  const visitor = useVisitor()
  if (visitor.error) return <LoadFailed error={visitor.error} retry={visitor.reload} />
  if (visitor.loading) return <Loading />
  if (!visitor.me) {
    return (
      <SignIn title="Tus citas" onDone={visitor.signedIn}>
        <p>Entra con el correo o el celular con el que reservaste.</p>
      </SignIn>
    )
  }
  const { appointments, emailHint, person, remembered, canBook } = visitor.me
  return (
    <section class="card narrow">
      <Title>Tus citas</Title>
      {appointments.length === 0 ? (
        <p>No hay citas próximas con {emailHint}.</p>
      ) : (
        <AppointmentList appointments={appointments} />
      )}
      {canBook.public ? (
        <p class="actions">
          <a class="button secondary" href="/">
            Reservar una cita
          </a>
        </p>
      ) : (
        <p>Podrás reservar otra por esta página cuando pase tu próxima cita, o si la cancelas.</p>
      )}
      {person && !remembered && <RememberMe onDone={visitor.reload} />}
      <Leave visitor={visitor} />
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

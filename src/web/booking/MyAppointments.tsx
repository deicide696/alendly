import type { MyAppointment } from '../../shared/api.ts'
import { Title } from '../ui/controls.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { AppointmentCard } from './AppointmentCard.tsx'
import { Leave, RememberMe } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

export function MyAppointments() {
  const visitor = useVisitor()
  if (!visitor.me) {
    return (
      <SignIn title="Tus citas" onDone={visitor.signedIn}>
        <p>Entra con el correo o el celular con el que reservaste.</p>
      </SignIn>
    )
  }
  const { appointments, emailHint, person, remembered, canBook } = visitor.me
  // Whoever came through the private link books again through it.
  const again = appointments[0]?.bookAgain ?? '/'
  return (
    <section class="card narrow">
      <Title>Tus citas</Title>
      {appointments.length === 0 ? (
        <p>No hay citas próximas con {emailHint}.</p>
      ) : (
        <AppointmentList appointments={appointments} />
      )}
      {canBook[again === '/' ? 'public' : 'private'] ? (
        <p class="actions">
          <a class="button secondary" href={again}>
            Reservar una cita
          </a>
        </p>
      ) : (
        <p>Podrás reservar otra por esta página cuando pase tu próxima cita, o si la cancelas.</p>
      )}
      {person && !remembered && <RememberMe onDone={visitor.remembered} />}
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

import type { MyAppointment } from '../../shared/api.ts'
import { project } from '../project.ts'
import { Title } from '../ui/controls.tsx'
import { SignIn } from '../ui/SignIn.tsx'
import { AppointmentCard } from './AppointmentCard.tsx'
import { offeredIn, withRoom } from './pages.ts'
import { Leave, RememberMe } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

export function MyAppointments() {
  const visitor = useVisitor()
  if (!visitor.me) {
    return (
      <SignIn title="Tus citas" onDone={visitor.signedIn}>
        <p>
          {project.settings.googleOnly
            ? 'Entra con la cuenta de Google con la que reservaste.'
            : 'Entra con el correo o el celular con el que reservaste.'}
        </p>
      </SignIn>
    )
  }
  const { me } = visitor
  const { appointments, emailHint, person, remembered } = me
  const canBook = withRoom(offeredIn('', me.eventTypes, me), me, 'public').length > 0
  return (
    <section class="card narrow">
      <Title>Tus citas</Title>
      {appointments.length === 0 ? (
        <p>No tienes citas próximas con el correo {emailHint}.</p>
      ) : (
        <AppointmentList appointments={appointments} />
      )}
      {canBook ? (
        <p class="actions">
          <a class="button secondary" href="/">
            Reservar otra cita
          </a>
        </p>
      ) : (
        <p>Cuando pase tu próxima cita podrás reservar otra aquí.</p>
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
            {appointment.canChange ? (
              <>
                <a class="button secondary" href={`/cita?paso=mover#${appointment.token}`}>
                  Mover la cita
                </a>
                <a class="button link" href={`/cita?paso=cancelar#${appointment.token}`}>
                  Cancelar la cita
                </a>
              </>
            ) : (
              <a class="button secondary" href={`/cita#${appointment.token}`}>
                Ver la cita
              </a>
            )}
          </AppointmentCard>
        </li>
      ))}
    </ul>
  )
}

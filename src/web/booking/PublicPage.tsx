import { project } from '../project.ts'
import { Loading } from '../ui/controls.tsx'
import { BookingFlow } from './BookingFlow.tsx'
import { NotMe } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

/** For whoever comes for the first time, and for whoever comes back without the private link. */
export function PublicPage() {
  const visitor = useVisitor()
  if (visitor.loading) return <Loading />
  const { me } = visitor
  return (
    <BookingFlow
      title={me?.person ? `Hola, ${me.person.name.split(' ')[0]}` : 'Reserva tu cita'}
      intro={
        <>
          <p>{project.settings.texts.welcome}</p>
          {me && me.appointments.length > 0 && (
            <p>
              <a href="/citas">Ver mis próximas citas</a>
            </p>
          )}
        </>
      }
      visitor={visitor}
      after={
        me ? (
          <NotMe visitor={visitor} />
        ) : (
          <p>
            ¿Ya tienes una cita? <a href="/citas">Mírala, muévela o cancélala</a>
          </p>
        )
      }
    />
  )
}

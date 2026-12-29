import { project } from '../project.ts'
import { Loading } from '../ui/controls.tsx'
import { BookingFlow } from './BookingFlow.tsx'
import { Leave } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

/** For whoever comes for the first time, and for whoever comes back without the private link. */
export function PublicPage() {
  const visitor = useVisitor()
  if (visitor.loading) return <Loading />
  const { me } = visitor
  return (
    <BookingFlow
      title={me?.person ? `Hola, ${me.person.name.split(' ')[0]}` : 'Reserva tu cita'}
      intro={<p>{project.settings.texts.welcome}</p>}
      visitor={visitor}
      after={
        <>
          <p>
            ¿Ya tienes una cita? <a href="/citas">Mírala, muévela o cancélala</a>
          </p>
          {me && <Leave visitor={visitor} />}
        </>
      }
    />
  )
}

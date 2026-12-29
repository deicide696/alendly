import { project } from '../project.ts'
import { NextAppointment } from './BackAgain.tsx'
import { BookingFlow } from './BookingFlow.tsx'
import { Leave, NotMe } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

/** For whoever comes for the first time, and for whoever comes back without the private link. */
export function PublicPage() {
  const visitor = useVisitor()
  const { me } = visitor
  return (
    <BookingFlow
      title={me?.person ? `Hola, ${me.person.name.split(' ')[0]}` : 'Reserva tu cita'}
      portrait={project.settings.brand.portrait}
      intro={me?.person ? <NextAppointment me={me} /> : <p>{project.settings.texts.welcome}</p>}
      visitor={visitor}
      after={me && (me.remembered ? <Leave visitor={visitor} /> : <NotMe visitor={visitor} />)}
    />
  )
}

import { project } from '../project.ts'
import { useSearch } from '../url.ts'
import { NextAppointment, NotFoundYet, NothingYet, SAID_SO } from './BackAgain.tsx'
import { BookingFlow } from './BookingFlow.tsx'
import { NotMe } from './ThisDevice.tsx'
import { useVisitor } from './visitor.ts'

/**
 * For whoever comes for the first time, and for whoever comes back without the private link. Each
 * page speaks only of its own kinds of appointment.
 */
export function PublicPage({ page }: { page: string }) {
  const visitor = useVisitor()
  const { me } = visitor
  const { welcome } = project.settings.texts
  const [search, go] = useSearch()
  if (me && !me.person && search.has(SAID_SO)) {
    return <NotFoundYet visitor={visitor} onNew={() => go({ [SAID_SO]: null })} />
  }
  return (
    <BookingFlow
      page={page}
      title={me?.person ? `Hola, ${me.person.name.split(' ')[0]}` : 'Reserva tu cita'}
      intro={
        me?.person ? (
          <NextAppointment me={me} />
        ) : me ? (
          <NothingYet visitor={visitor} />
        ) : (
          welcome && <p>{welcome}</p>
        )
      }
      visitor={visitor}
      after={me?.person && <NotMe visitor={visitor} />}
    />
  )
}

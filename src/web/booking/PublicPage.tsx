import { project } from '../project.ts'
import { BookingFlow } from './BookingFlow.tsx'

/** For whoever comes for the first time. */
export function PublicPage() {
  return (
    <BookingFlow
      title="Reserva tu cita"
      intro={<p>{project.settings.texts.welcome}</p>}
      after={
        <p>
          ¿Ya tienes una cita? <a href="/citas">Mírala, muévela o cancélala</a>
        </p>
      }
    />
  )
}

import type { ApiFailure } from '../shared/api.ts'

export class CallError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.code = code
  }
}

/** How long a page waits for an answer: on a bad connection one may never arrive. */
const WAIT = 15_000
/** For what changes something, which also has to reach Google. */
export const LONG_WAIT = 30_000

export async function call<T>(
  path: string,
  body?: unknown,
  options: { method?: string; signal?: AbortSignal; wait?: number } = {},
): Promise<T> {
  const stop = new AbortController()
  const giveUp = () => stop.abort()
  let late = false
  const timer = setTimeout(() => {
    late = true
    giveUp()
  }, options.wait ?? WAIT)
  options.signal?.addEventListener('abort', giveUp)

  let response: Response
  let answer: unknown
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? (body === undefined ? 'GET' : 'POST'),
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      signal: stop.signal,
    })
    answer = await response.json().catch((error: unknown) => {
      if (response.ok || stop.signal.aborted) throw error
      return null
    })
  } catch (error) {
    if (options.signal?.aborted) throw error
    throw new CallError(late ? 'slow' : 'offline')
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', giveUp)
  }
  if (response.ok) return answer as T
  const failure = answer as ApiFailure | null
  if (failure?.error === 'session_expired') dispatchEvent(new Event('session-expired'))
  throw new CallError(failure?.error ?? 'unexpected')
}

const TEXTS: Record<string, string> = {
  offline: 'No hay conexión. Revisa tu internet y vuelve a intentarlo.',
  slow: 'La conexión está muy lenta. Vuelve a intentarlo.',
  slot_taken: 'Esa hora ya no está libre. Elige otra.',
  limit_reached:
    'Por ahora no puedes reservar más citas. Cuando pase la próxima, podrás reservar otra.',
  too_many_tries: 'Hubo muchos intentos seguidos. Espera un rato y vuelve a intentarlo.',
  wrong_code: 'El código no es correcto o ya venció. Revísalo o pide otro.',
  session_expired: 'Por seguridad, entra otra vez.',
  sign_in_expired: 'No se completó la entrada con Google. Vuelve a intentarlo.',
  google_unavailable: 'Google no respondió. Vuelve a intentarlo.',
  account_not_allowed: 'Esa cuenta de Google no abre este panel. Entra con otra.',
  account_not_trusted: 'Google no confirma que ese correo sea tuyo. Entra con otra cuenta.',
  google_only: 'Entra con tu cuenta de Google para continuar.',
  link_used: 'Este enlace ya se usó con otra cuenta. Entra con esa, o escribe para pedir otro.',
  another_person: 'Esta cuenta ya es de otra persona.',
  cannot_join: 'Esta cuenta ya es de otra persona que viene a sus propias citas. Entra con otra.',
  unknown_client: 'Esa persona ya no está en la lista. Recarga la página.',
  link_expired: 'Este enlace ya no funciona. Escribe para pedir el nuevo.',
  consent_changed: 'El texto de la autorización cambió. Recarga la página para leerlo.',
  consent_missing: 'Marca la autorización de tus datos para reservar.',
  guardian_missing: 'Marca que eres su madre, padre o representante legal.',
  robot_check: 'Falló la verificación de seguridad. Vuelve a intentarlo.',
  too_late: 'Ya no se puede mover ni cancelar por aquí.',
  already_canceled: 'Esta cita ya estaba cancelada.',
  booking_changed: 'La cita cambió mientras mirabas. Recarga la página.',
  unknown_appointment: 'Este enlace no abre ninguna cita. Ábrelo otra vez desde tu correo.',
  unknown_event_type: 'Esa cita ya no se puede reservar. Vuelve y elige otra.',
  calendar_unavailable:
    'En este momento no se pueden ver las horas libres. Vuelve a intentarlo más tarde.',
  invalid_body: 'Hay un dato por corregir. Revisa lo que escribiste y vuelve a intentarlo.',
  google_not_connected: 'Primero conecta tu Google Calendar.',
  google_not_configured: 'Falta configurar Google en esta agenda.',
  has_appointments: 'Esta persona tiene citas próximas. Cancélalas antes de borrar sus datos.',
}

export function codeOf(error: unknown): string {
  return error instanceof CallError ? error.code : 'unexpected'
}

export function textOf(error: unknown): string {
  return TEXTS[codeOf(error)] ?? 'Algo falló. Vuelve a intentarlo en un momento.'
}

import type { ApiFailure } from '../shared/api.ts'

export class CallError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export async function call<T>(
  path: string,
  body?: unknown,
  options: { method?: string; signal?: AbortSignal } = {},
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? (body === undefined ? 'GET' : 'POST'),
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      ...(options.signal ? { signal: options.signal } : {}),
    })
  } catch (error) {
    if (options.signal?.aborted) throw error
    throw new CallError('offline')
  }
  if (response.ok) return (await response.json()) as T
  const failure = (await response.json().catch(() => null)) as ApiFailure | null
  if (failure?.error === 'session_expired') dispatchEvent(new Event('session-expired'))
  throw new CallError(failure?.error ?? 'unexpected')
}

const TEXTS: Record<string, string> = {
  offline: 'No hay conexión. Revisa tu internet y vuelve a intentarlo.',
  slot_taken: 'Ese horario ya no está libre. Elige otro.',
  limit_reached:
    'Ya tienes el máximo de citas próximas. Cuando pase una, o si cancelas alguna, podrás reservar otra.',
  too_many_tries: 'Hubo muchos intentos seguidos. Espera un rato y vuelve a intentarlo.',
  wrong_code: 'El código no es correcto o ya venció. Revísalo o pide otro.',
  session_expired: 'Pasó mucho tiempo. Entra otra vez.',
  sign_in_expired: 'Esa entrada con Google ya venció. Vuelve a intentarlo.',
  google_unavailable: 'Google no respondió. Vuelve a intentarlo.',
  account_not_allowed: 'Esa cuenta de Google no está habilitada para este panel. Entra con otra.',
  account_not_trusted:
    'Para el panel hace falta una cuenta de Gmail o de Google Workspace, porque de las demás Google no confirma el correo.',
  link_expired: 'Este enlace ya no sirve. Pide el nuevo.',
  consent_changed: 'El texto de la autorización cambió. Recarga la página para leerlo.',
  consent_missing: 'Para reservar, falta tu autorización.',
  guardian_missing: 'Confirma que eres representante legal de la persona menor de edad.',
  robot_check: 'No pudimos comprobar que eres una persona. Vuelve a intentarlo.',
  too_late: 'Ya no se puede cambiar por aquí.',
  already_canceled: 'Esta cita ya estaba cancelada.',
  booking_changed: 'La cita cambió mientras mirabas. Recarga la página.',
  unknown_appointment: 'No encontramos esta cita. Abre el enlace completo del correo.',
  unknown_event_type: 'Este tipo de cita ya no se ofrece.',
  calendar_unavailable: 'En este momento no podemos mostrar los horarios. Vuelve en unos minutos.',
  invalid_body: 'Hay un dato que no pudimos leer. Revísalo y vuelve a intentarlo.',
  google_not_connected: 'Primero conecta tu Google Calendar.',
  google_not_configured: 'Esta instalación todavía no tiene los datos de Google.',
  has_appointments: 'Esta persona tiene citas próximas. Cancélalas antes de borrar sus datos.',
}

export function codeOf(error: unknown): string {
  return error instanceof CallError ? error.code : 'unexpected'
}

export function textOf(error: unknown): string {
  return TEXTS[codeOf(error)] ?? 'Algo falló de nuestro lado. Vuelve a intentarlo.'
}

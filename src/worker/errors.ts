/** An answer the browser understands: `{ error: code }`. */
export class ApiError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 503
  readonly code: string

  constructor(status: ApiError['status'], code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

/** The calendar could not be read, so nobody knows which slots are free. */
export class CalendarUnavailable extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'CalendarUnavailable'
  }
}

/** A failure of an outside service, reduced to a code of ours. */
export class ServiceError extends Error {
  readonly code: string
  /** Trying again cannot help. */
  readonly final: boolean

  constructor(code: string, final = false) {
    super(code)
    this.name = 'ServiceError'
    this.code = code
    this.final = final
  }
}

/** Logs carry codes and ids only: a message may bring a name, an e-mail or a link. */
export function logError(place: string, error: unknown, ids: Record<string, string> = {}): void {
  const name = error instanceof Error ? error.name : typeof error
  // The codes of Postgres and of the network say what failed and never carry data.
  const code =
    error instanceof CalendarUnavailable
      ? error.message
      : (error as { code?: unknown } | null)?.code
  console.error(JSON.stringify({ place, name, code, ...ids }))
}

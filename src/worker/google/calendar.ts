import type { Interval } from '../../shared/slots.ts'
import { ServiceError } from '../errors.ts'
import type { Fetch } from '../services.ts'

/** The few calls of the Google Calendar API that Alendly makes, over plain fetch. */
export class GoogleCalendar {
  readonly #fetch: Fetch
  readonly #base: string
  readonly #token: string

  constructor(fetch: Fetch, base: string, token: string) {
    this.#fetch = fetch
    this.#base = base
    this.#token = token
  }

  async #call(method: string, path: string, body?: unknown): Promise<Response> {
    try {
      return await this.#fetch(`${this.#base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      throw new ServiceError('google_unreachable')
    }
  }

  async calendars(): Promise<{ id: string; name: string; primary: boolean }[]> {
    const response = await this.#call('GET', '/users/me/calendarList?maxResults=250')
    if (!response.ok) throw new ServiceError(`google_calendars_${response.status}`)
    const { items = [] } = (await response.json()) as {
      items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean }[]
    }
    return items.map((item) => ({
      id: item.id,
      name: item.summaryOverride ?? item.summary ?? item.id,
      primary: item.primary === true,
    }))
  }

  async busy(calendarIds: string[], from: number, to: number): Promise<Interval[]> {
    const response = await this.#call('POST', '/freeBusy', {
      timeMin: new Date(from).toISOString(),
      timeMax: new Date(to).toISOString(),
      items: calendarIds.map((id) => ({ id })),
    })
    if (!response.ok) throw new ServiceError(`google_freebusy_${response.status}`)
    const { calendars = {} } = (await response.json()) as {
      calendars?: Record<
        string,
        { errors?: unknown[]; busy?: { start: string; end: string }[] } | undefined
      >
    }
    return calendarIds.flatMap((id) => {
      const calendar = calendars[id]
      // A calendar that could not be read may be busy: never take it as free.
      if (!calendar || calendar.errors?.length) throw new ServiceError('google_freebusy_calendar')
      return (calendar.busy ?? []).map((b) => ({
        start: Date.parse(b.start),
        end: Date.parse(b.end),
      }))
    })
  }

  async event(calendarId: string, eventId: string): Promise<GoogleEvent | null> {
    const response = await this.#call('GET', eventPath(calendarId, eventId))
    if (response.status === 404 || response.status === 410) return null
    if (!response.ok) throw new ServiceError(`google_event_${response.status}`)
    return (await response.json()) as GoogleEvent
  }

  /** Creates the event, or brings the one that already has that id up to date. */
  async put(calendarId: string, eventId: string, event: EventBody): Promise<GoogleEvent> {
    const query = '?conferenceDataVersion=1&sendUpdates=all'
    const created = await this.#call(
      'POST',
      `/calendars/${encodeURIComponent(calendarId)}/events${query}`,
      {
        id: eventId,
        ...event,
        conferenceData: {
          createRequest: { requestId: eventId, conferenceSolutionKey: { type: 'hangoutsMeet' } },
        },
      },
    )
    if (created.ok) return (await created.json()) as GoogleEvent
    if (created.status !== 409) throw new ServiceError(`google_event_${created.status}`)

    const changed = await this.#call('PATCH', `${eventPath(calendarId, eventId)}${query}`, {
      ...event,
      status: 'confirmed',
    })
    if (!changed.ok) throw new ServiceError(`google_event_${changed.status}`)
    return (await changed.json()) as GoogleEvent
  }

  async remove(calendarId: string, eventId: string): Promise<void> {
    const response = await this.#call('DELETE', `${eventPath(calendarId, eventId)}?sendUpdates=all`)
    if (response.ok || response.status === 404 || response.status === 410) return
    throw new ServiceError(`google_event_${response.status}`)
  }
}

export interface EventBody {
  summary: string
  description: string
  start: { dateTime: string; timeZone: string }
  end: { dateTime: string; timeZone: string }
  attendees: { email: string }[]
  visibility: 'private'
  guestsCanInviteOthers: false
  guestsCanSeeOtherGuests: false
  reminders: { useDefault: true }
}

export interface GoogleEvent {
  id: string
  status?: string
  hangoutLink?: string
  start?: { dateTime?: string }
  end?: { dateTime?: string }
}

/** The booking's own id, which is valid as an event id once the dashes are out. */
export function eventIdOf(bookingId: string): string {
  return bookingId.replaceAll('-', '')
}

function eventPath(calendarId: string, eventId: string): string {
  return `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`
}

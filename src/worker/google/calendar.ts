import { DateTime } from 'luxon'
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

  /**
   * What takes up time in a calendar, with its title. The permission covers the calendars the host
   * owns; of any other, and of what they marked as private, only the hours are told.
   * https://developers.google.com/workspace/calendar/api/v3/reference/events/list
   */
  async events(
    calendarId: string,
    { from, to, timeZone }: { from: number; to: number; timeZone: string },
  ): Promise<ListedEvent[]> {
    const query = new URLSearchParams({
      timeMin: new Date(from).toISOString(),
      timeMax: new Date(to).toISOString(),
      singleEvents: 'true',
      maxResults: '250',
      // Never who else goes, nor what the event says inside.
      fields:
        'nextPageToken,items(id,status,summary,visibility,transparency,start,end,attendees(self,responseStatus))',
    })
    const found: ListedItem[] = []
    for (;;) {
      const response = await this.#call(
        'GET',
        `/calendars/${encodeURIComponent(calendarId)}/events?${query}`,
      )
      if (response.status === 403 || response.status === 404) {
        const busy = await this.busy([calendarId], from, to)
        return busy.map((hours) => ({ ...hours, id: '', title: '' }))
      }
      if (!response.ok) throw new ServiceError(`google_events_${response.status}`)
      const page = (await response.json()) as { items?: ListedItem[]; nextPageToken?: string }
      found.push(...(page.items ?? []))
      if (!page.nextPageToken) break
      query.set('pageToken', page.nextPageToken)
    }
    // An event of the whole day brings dates, which are of wherever the host is.
    const at = (when: EventTime) =>
      when.dateTime
        ? Date.parse(when.dateTime)
        : DateTime.fromISO(when.date!, { zone: timeZone }).toMillis()
    return found
      .filter(
        (item) =>
          item.status !== 'cancelled' &&
          item.transparency !== 'transparent' &&
          !item.attendees?.some((who) => who.self && who.responseStatus === 'declined'),
      )
      .map((item) => ({
        id: item.id,
        start: at(item.start),
        end: at(item.end),
        title: /private|confidential/.test(item.visibility ?? '')
          ? ''
          : (item.summary ?? '').replaceAll(/\s+/g, ' ').trim(),
      }))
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

interface EventTime {
  dateTime?: string
  date?: string
}

interface ListedItem {
  id: string
  status?: string
  summary?: string
  visibility?: string
  transparency?: string
  start: EventTime
  end: EventTime
  attendees?: { self?: boolean; responseStatus?: string }[]
}

/** Something of the host that takes up time. Without a title, only the hours are known. */
export interface ListedEvent extends Interval {
  id: string
  title: string
}

/** The booking's own id, which is valid as an event id once the dashes are out. */
export function eventIdOf(bookingId: string): string {
  return bookingId.replaceAll('-', '')
}

function eventPath(calendarId: string, eventId: string): string {
  return `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`
}

/**
 * A Google and a Resend of our own, in memory: `alendly dev` and the tests run the whole product
 * without an account anywhere. They answer what the real ones answer to the calls Alendly makes.
 */

export interface SentMail {
  to: string
  subject: string
  text: string
  html: string
  id: string
}

export interface FakeEvent {
  id: string
  status: string
  summary: string
  description: string
  start: { dateTime: string }
  end: { dateTime: string }
  attendees: { email: string }[]
  hangoutLink?: string
}

/** What a calendar lists besides the appointments, as Google writes it. */
export interface FakeItem {
  id: string
  start: { dateTime?: string; date?: string }
  end: { dateTime?: string; date?: string }
  [more: string]: unknown
}

interface Account {
  /** Their code, when it is not said. */
  sub?: string
  email: string
  email_verified: boolean
  name: string
  hd?: string
}

const SCOPES =
  'openid email https://www.googleapis.com/auth/calendar.events.freebusy https://www.googleapis.com/auth/calendar.events.owned https://www.googleapis.com/auth/calendar.calendarlist.readonly'

export class FakeServices {
  readonly mails: SentMail[] = []
  readonly events = new Map<string, FakeEvent>()
  /** Things of the host that are in their calendar and are not appointments. */
  busy: { start: string; end: string }[] = []
  /** What each calendar lists, by its id or `primary`; `null` for one the host may not read. */
  listed: Record<string, FakeItem[] | null> = {}
  /** How many times Google wrote to the guests. */
  invitations = 0
  revoked = false
  /** Answer this status to every call of a service, to see what happens. */
  failing: { google?: number | undefined; mail?: number | undefined } = {}
  grantedScopes = SCOPES
  /** The code of whoever the panel is of. */
  host = 'laura'
  /** Who can sign in, by the code that Google sends them back with. */
  readonly accounts: Record<string, Account> = {
    laura: {
      email: 'profesional@example.com',
      email_verified: true,
      name: 'Laura Ejemplo',
      hd: 'example.com',
    },
    marta: {
      email: 'marta@example.com',
      email_verified: true,
      name: 'Marta Nuñez Prueba',
      hd: 'example.com',
    },
    // They came before the agenda.
    ines: {
      email: 'ines@example.com',
      email_verified: true,
      name: 'Inés Prueba',
      hd: 'example.com',
    },
    hugo: {
      email: 'hugo@example.com',
      email_verified: true,
      name: 'Hugo Prueba',
      hd: 'example.com',
    },
    ana: {
      email: 'ana@example.com',
      email_verified: true,
      name: 'Ana Prueba',
      hd: 'example.com',
    },
    // A Google account over a mailbox that is not of Google.
    julian: { email: 'julian@example.org', email_verified: true, name: 'Julián Prueba' },
  }
  meetIsLate = false

  /** Gives an account to whoever opens the panel, unless somebody here already has it. */
  addHost({ name, email }: { name: string; email: string }): void {
    const known = Object.entries(this.accounts).find(([, account]) => account.email === email)
    this.host = known?.[0] ?? 'host'
    this.accounts[this.host] ??= { email, email_verified: true, name, hd: email.split('@')[1]! }
  }

  readonly fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input)
    const path = url.pathname
    if (path.endsWith('/emails')) return this.#mail(init)
    if (this.failing.google) return json({ error: 'fake' }, this.failing.google)
    if (path.endsWith('/token')) return this.#token(init)
    if (path.endsWith('/revoke')) return json({})
    if (path.endsWith('/calendarList')) {
      return json({
        items: [
          { id: this.accounts[this.host]!.email, summary: 'Personal', primary: true },
          { id: 'familia@group.calendar.google.com', summary: 'Familia' },
        ],
      })
    }
    if (path.endsWith('/freeBusy')) return this.#freeBusy(init)
    const event = path.match(/\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/)
    if (event && !event[2] && (init.method ?? 'GET') === 'GET') {
      return this.#list(decodeURIComponent(event[1]!), url.searchParams)
    }
    if (event) return this.#event(event[2], init)
    return json({ error: 'unknown call to the fake services' }, 404)
  }

  #mail(init: RequestInit): Response {
    if (this.failing.mail) return json({ error: 'fake' }, this.failing.mail)
    const headers = new Headers(init.headers)
    if (!headers.has('user-agent')) return json({ error: 1010 }, 403)
    const id = headers.get('idempotency-key') ?? ''
    const body = JSON.parse(String(init.body)) as {
      to: string[]
      subject: string
      text: string
      html: string
    }
    const sent = this.mails.find((mail) => mail.id === id)
    if (sent && sent.html !== body.html) return json({ name: 'invalid_idempotent_request' }, 409)
    if (!sent) this.mails.push({ ...body, to: body.to[0]!, id })
    return json({ id })
  }

  #token(init: RequestInit): Response {
    const body = new URLSearchParams(String(init.body))
    if (this.revoked) return json({ error: 'invalid_grant' }, 400)
    if (body.get('grant_type') === 'refresh_token') return json({ access_token: 'fake-access' })
    const code = body.get('code') ?? ''
    const account = this.accounts[code]
    if (!account) return json({ error: 'invalid_grant' }, 400)
    const claims = Buffer.from(JSON.stringify({ sub: code, ...account })).toString('base64url')
    return json({
      access_token: 'fake-access',
      refresh_token: 'fake-refresh',
      scope: this.grantedScopes,
      id_token: `x.${claims}.x`,
    })
  }

  #freeBusy(init: RequestInit): Response {
    const body = JSON.parse(String(init.body)) as {
      items: { id: string }[]
      timeMin: string
      timeMax: string
    }
    const all = [
      ...this.busy,
      ...[...this.events.values()]
        .filter((event) => event.status === 'confirmed')
        .map((event) => ({ start: event.start.dateTime, end: event.end.dateTime })),
    ].filter((x) => x.end > body.timeMin && x.start < body.timeMax)
    return json({
      calendars: Object.fromEntries(
        body.items.map(({ id }, i) => [id, { busy: i === 0 ? all : [] }]),
      ),
    })
  }

  /** One at a time, as Google may answer less than it was asked for. */
  #list(calendar: string, query: URLSearchParams): Response {
    const main = ['primary', this.accounts[this.host]!.email].includes(calendar)
    const listed = this.listed[main ? 'primary' : calendar]
    if (listed === null) return json({ error: 'forbidden' }, 403)
    const when = (time: FakeItem['start']) => time.dateTime ?? `${time.date}T05:00:00.000Z`
    const items = [...(listed ?? []), ...(main ? this.events.values() : [])].filter(
      (item) =>
        when(item.end) > query.get('timeMin')! &&
        when(item.start) < query.get('timeMax')! &&
        item.status !== 'cancelled',
    )
    const page = Number(query.get('pageToken') ?? 0)
    return json({
      items: items.slice(page, page + 1),
      ...(page + 1 < items.length && { nextPageToken: String(page + 1) }),
    })
  }

  #event(id: string | undefined, init: RequestInit): Response {
    const method = init.method ?? 'GET'
    if (method === 'POST') {
      const body = JSON.parse(String(init.body)) as FakeEvent
      if (this.events.has(body.id)) return json({ error: 'duplicate' }, 409)
      this.invitations++
      const link = `https://meet.google.com/${body.id.slice(0, 3)}-${body.id.slice(3, 7)}-${body.id.slice(7, 10)}`
      const event = {
        ...body,
        status: 'confirmed',
        ...(this.meetIsLate ? {} : { hangoutLink: link }),
      }
      this.events.set(body.id, event)
      return json(event)
    }
    const event = id ? this.events.get(id) : undefined
    if (!event) return json({ error: 'not found' }, 404)
    if (method === 'GET') return json(event)
    if (method === 'DELETE') {
      if (event.status === 'cancelled') return json({ error: 'gone' }, 410)
      event.status = 'cancelled'
      this.invitations++
      return new Response(null, { status: 204 })
    }
    Object.assign(event, JSON.parse(String(init.body)))
    this.invitations++
    return json(event)
  }
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

import type { EventRules, Hours, Overrides, ProjectSettings } from './config.ts'

/** What the Worker and the browser say to each other. */

export const CODE_DIGITS = 6

/** What the page needs before anything else. It travels inside the HTML. */
export interface PublicProject {
  slug: string
  /** Without what only the e-mails use. */
  settings: Omit<ProjectSettings, 'mail'>
  turnstileSiteKey: string | null
  /** Whether this installation lets people in with Google. */
  google: boolean
  /** What the public page offers. `null` in the pages that do not offer it. */
  eventTypes: PublicEventType[] | null
  /** Somebody who proved who they are in this browser, or whom it remembers. */
  me: MeAnswer | null
}

export interface PublicEventType {
  slug: string
  name: string
  description: string
  price: string
  durationMin: number
  allowCompanion: boolean
  maxDaysAhead: number
  changeNoticeMin: number
}

/** Slots of a month and of the next one by the client's own day, in epoch milliseconds. */
export interface SlotsAnswer {
  days: Record<string, number[]>
}

export interface BookingRequest {
  eventType: string
  startsAt: number
  timeZone: string
  idempotencyKey: string
  /** From the private link. */
  privateToken?: string | undefined
  /** Without it, or without the phone, what Alendly has of the visitor is used. */
  person?:
    | {
        name: string
        phone?: string | undefined
        /** Only of somebody who types their data: a visitor books with the address they proved. */
        email?: string
      }
    | undefined
  minorName?: string | undefined
  companionEmail?: string | undefined
  consentVersion?: string | undefined
  /** The guardian says so when they book for a minor. */
  guardian?: boolean | undefined
  turnstileToken?: string | undefined
}

/** `sent`: the outcome is in the mailbox. `booked`: the person proved the mailbox is theirs. */
export type BookingAnswer = { outcome: 'sent' } | { outcome: 'booked'; appointment: MyAppointment }

export interface MyAppointment {
  /** Lets whoever holds it see, move and cancel this appointment. */
  token: string
  eventType: PublicEventType
  startsAt: number
  endsAt: number
  status: 'confirmed' | 'canceled'
  meetUrl: string | null
  /** False when it is too late to change it online. */
  canChange: boolean
  /** Where this person books again: the door this one came through. */
  bookAgain: string
}

/** Who is visiting. Their address and phone never come back whole, not even to them. */
export interface MeAnswer {
  /** Such as "ma•••@example.com". */
  emailHint: string
  /** `null` while Alendly has no data of this person. */
  person: { name: string; phoneHint: string } | null
  /** What Google calls them, to begin with. */
  googleName: string | null
  /** This device knows them for longer than this visit. */
  remembered: boolean
  needsConsent: boolean
  /** What the public page offers them: whoever already came gets what the private link opens. */
  eventTypes: PublicEventType[]
  /** Whether one more appointment fits, by the public page and by the private link. */
  canBook: { public: boolean; private: boolean }
  /**
   * The next dates of the kind, weekday and hour that repeat in their last appointments. Free or
   * not: the page crosses them with the slots it reads anyway, so nobody waits for a calendar.
   */
  usual: { eventType: string; times: number[] } | null
  appointments: MyAppointment[]
}

export interface GoogleAnswer {
  /** Whoever signed in to book. */
  me: MeAnswer | null
  /**
   * When Google cannot vouch for the address: it fills in the form, and proves nothing. Never with
   * `googleOnly`, where there is no form.
   */
  person: { name: string; email: string } | null
}

export interface PanelAppointment {
  id: string
  contactId: string | null
  eventType: string
  startsAt: number
  endsAt: number
  status: 'confirmed' | 'canceled'
  canceledBy: 'client' | 'host' | 'calendar' | null
  /** `null` once the data was erased. */
  person: {
    name: string
    email: string
    phone: string
    minorName: string | null
    companionEmail: string | null
  } | null
  meetUrl: string | null
}

export interface PanelEventType extends EventRules {
  id: string
  slug: string
  name: string
  price: string
  active: boolean
  inPublic: boolean
  inPrivate: boolean
}

export interface PanelState {
  host: {
    name: string
    email: string
    /** The Google account they came in with. */
    account: string
    timeZone: string
    calendar: 'google' | 'none'
  }
  google: {
    configured: boolean
    status: 'none' | 'active' | 'broken'
    email: string | null
  }
  privateUrl: string
  publicUrl: string
  limits: { public: number; private: number }
  weekly: Record<number, Hours[]>
  overrides: Overrides
  eventTypes: PanelEventType[]
  failedJobs: number
}

export interface PanelCalendars {
  calendars: { id: string; name: string; primary: boolean; blocks: boolean }[]
}

export interface ApiFailure {
  error: string
}

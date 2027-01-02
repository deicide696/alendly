import type { EventRules, Hours, Overrides, ProjectSettings } from './config.ts'

/** What the Worker and the browser say to each other. */

/** The panel holds the data of everybody, so guessing its code has to be a hundred times harder. */
export const CODE_DIGITS = { client: 6, host: 8 } as const

/** What the page needs before anything else. It travels inside the HTML. */
export interface PublicProject {
  slug: string
  settings: ProjectSettings
  turnstileSiteKey: string | null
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

/** Slots of a month by the client's own day, in epoch milliseconds. */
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
  /** Without it, the data of the contact who proved their e-mail is used. */
  person?:
    | {
        name: string
        phone: string
        /** Whoever proved their e-mail books with that one, whatever comes here. */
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
}

export interface MeAnswer {
  /** `null` while Alendly has no data of this person. */
  person: { name: string; phone: string } | null
  needsConsent: boolean
  appointments: MyAppointment[]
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
  host: { name: string; email: string; timeZone: string; calendar: 'google' | 'none' }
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

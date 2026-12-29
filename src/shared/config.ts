import { z } from 'zod'
import { isTimeZone } from './slots.ts'

/** The file that turns a generic Alendly into somebody's agenda. See config/ejemplo/alendly.json. */

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'solo minúsculas, números y guiones')
const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'un color como #1f4d3f')
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'una hora como 09:00')
const day = z.iso.date()
const timeZone = z.string().refine(isTimeZone, 'una zona horaria IANA')
const httpsUrl = z.url({ protocol: /^https$/ })
const minutes = (min: number, max: number) => z.int().min(min).max(max)

export const HoursSchema = z
  .strictObject({ start: time, end: time })
  .refine((h) => h.start < h.end, 'la hora final va después de la inicial')
export type Hours = z.infer<typeof HoursSchema>

/** Hours of one day, in order and without overlaps. */
export const DayHoursSchema = z
  .array(HoursSchema)
  .max(8)
  .transform((hours) => [...hours].sort((a, b) => a.start.localeCompare(b.start)))
  .refine(
    (hours) => hours.every((h, i) => i === 0 || hours[i - 1]!.end <= h.start),
    'los horarios de un día no se pueden cruzar',
  )

export const WeeklySchema = z.partialRecord(
  z.enum(['1', '2', '3', '4', '5', '6', '7']),
  DayHoursSchema,
)
export type Weekly = z.infer<typeof WeeklySchema>

export const OverridesSchema = z.record(day, DayHoursSchema)
export type Overrides = z.infer<typeof OverridesSchema>

const FontSchema = z.strictObject({
  family: z.string().regex(/^[\w -]+$/),
  /** A .woff2 beside the configuration file. Without it the family must be on the device. */
  file: z.string().optional(),
})

/** What the browser and the e-mails need of a project. It never holds anything secret. */
export const ProjectSettingsSchema = z.strictObject({
  brand: z.strictObject({
    /** The name on the booking page. */
    name: z.string().min(1).max(80),
    /**
     * The name in e-mails, calendar events and reminders, where somebody else may read it.
     * Leave the profession out of it.
     */
    discreetName: z.string().min(1).max(80),
    /** An .svg, .png or .webp beside the configuration file. */
    logo: z.string().optional(),
    colors: z.strictObject({
      primary: color,
      onPrimary: color,
      background: color,
      surface: color,
      text: color,
    }),
    fonts: z
      .strictObject({ heading: FontSchema.optional(), body: FontSchema.optional() })
      .default({}),
  }),
  locale: z.string().default('es-CO'),
  texts: z.strictObject({
    welcome: z.string().max(300).default(''),
    privateWelcome: z.string().max(300).default(''),
    /** Shown once the booking is made. */
    afterBooking: z.string().max(600).default(''),
  }),
  support: z
    .strictObject({
      /** Digits only, with the country code. */
      whatsapp: z
        .string()
        .regex(/^\d{8,15}$/)
        .optional(),
      whatsappMessage: z.string().max(200).default(''),
      email: z.email().optional(),
    })
    .default({ whatsappMessage: '' }),
  /** Said on every booking page: an agenda does not attend emergencies. */
  emergency: z
    .strictObject({
      text: z.string().min(1).max(300),
      phone: z.string().max(30).optional(),
    })
    .optional(),
  privacy: z.strictObject({
    policyUrl: httpsUrl,
    /** Changes whenever the text does; every version given stays stored. */
    consentVersion: z.string().regex(/^[\w.-]{1,40}$/),
    consentText: z.string().min(20).max(2000),
    /** 'guardian' lets a legal guardian book for a minor. */
    minors: z.enum(['guardian', 'not_accepted']).default('not_accepted'),
    /** Contact data goes this many months after the last appointment. */
    retentionMonths: z.int().min(1).max(120).default(12),
  }),
  mail: z.strictObject({
    /** An address of a domain verified in Resend. */
    from: z.email(),
    replyTo: z.email().optional(),
    /** Minutes before the appointment. */
    reminders: z.array(minutes(30, 20160)).max(3).default([1440]),
  }),
})
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>

/** What the professional may change in the panel. */
export const EventRulesSchema = z.strictObject({
  durationMin: minutes(5, 720),
  stepMin: minutes(5, 720),
  bufferBeforeMin: minutes(0, 240),
  bufferAfterMin: minutes(0, 240),
  minNoticeMin: minutes(0, 43200),
  changeNoticeMin: minutes(0, 43200),
  maxDaysAhead: z.int().min(1).max(365),
})
export type EventRules = z.infer<typeof EventRulesSchema>

const EventTypeConfigSchema = z.strictObject({
  slug,
  name: z.string().min(1).max(80),
  description: z.string().max(400).default(''),
  /** Free text, such as "$ 150.000". Empty hides it. */
  price: z.string().max(40).default(''),
  /** 'public': anyone. 'private': whoever has the private link. */
  visibility: z
    .array(z.enum(['public', 'private']))
    .min(1)
    .default(['public', 'private']),
  allowCompanion: z.boolean().default(false),
  ...EventRulesSchema.shape,
  stepMin: EventRulesSchema.shape.stepMin.default(30),
  bufferBeforeMin: EventRulesSchema.shape.bufferBeforeMin.default(0),
  bufferAfterMin: EventRulesSchema.shape.bufferAfterMin.default(0),
  minNoticeMin: EventRulesSchema.shape.minNoticeMin.default(1440),
  changeNoticeMin: EventRulesSchema.shape.changeNoticeMin.default(1440),
  maxDaysAhead: EventRulesSchema.shape.maxDaysAhead.default(30),
})

export const ConfigSchema = z
  .strictObject({
    $schema: z.string().optional(),
    slug,
    /** Where the agenda answers, such as agenda.example.com. */
    hostname: z
      .string()
      .regex(/^[a-z0-9.-]+$/)
      .optional(),
    settings: ProjectSettingsSchema,
    /** Words that e-mails and calendar events must never carry. */
    forbiddenWords: z.array(z.string().min(3)).default([]),
    /** What follows is only the starting point: the panel changes it afterwards. */
    initial: z.strictObject({
      host: z.strictObject({
        slug,
        name: z.string().min(1).max(80),
        /** Receives the notices. */
        email: z.email(),
        /** The Google accounts that open the panel. Without them, the one of `email`. */
        googleAccounts: z.array(z.email()).min(1).max(10).optional(),
        timeZone,
        calendar: z.enum(['google', 'none']).default('google'),
        weekly: WeeklySchema,
      }),
      eventTypes: z.array(EventTypeConfigSchema).min(1).max(20),
      maxFutureBookings: z
        .strictObject({
          public: z.int().min(1).max(50).default(1),
          private: z.int().min(1).max(50).default(4),
        })
        .default({ public: 1, private: 4 }),
    }),
  })
  .superRefine((config, ctx) => {
    const slugs = config.initial.eventTypes.map((type) => type.slug)
    if (new Set(slugs).size !== slugs.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['initial', 'eventTypes'],
        message: 'cada tipo de cita necesita un slug distinto',
      })
    }
    const discreet = plain(config.settings.brand.discreetName)
    for (const word of config.forbiddenWords) {
      if (discreet.includes(plain(word))) {
        ctx.addIssue({
          code: 'custom',
          path: ['settings', 'brand', 'discreetName'],
          message: `lleva «${word}», que está en forbiddenWords`,
        })
      }
    }
  })
export type Config = z.infer<typeof ConfigSchema>

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

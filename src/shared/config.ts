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

/** What an e-mail can say of the appointment: {nombre} is the first name of whoever booked. */
export const MAIL_WORDS = ['nombre', 'quien', 'fecha', 'hora'] as const
const textWith = (words: readonly string[], max: number) =>
  z
    .string()
    .max(max)
    .refine(
      (text) => [...text.matchAll(/\{([^}]*)\}/g)].every(([, word]) => words.includes(word!)),
      `entre llaves solo van ${words.map((word) => `{${word}}`).join(', ')}`,
    )
const mailText = (max: number) => textWith(MAIL_WORDS, max)

/** The e-mails whose words a project may change. Their dates, buttons and links stay. */
export const MAIL_KINDS = [
  'booked',
  'reminder',
  /** A reminder that arrives when it is too late to change the appointment online. */
  'lastReminder',
  'moved',
  'movedByHost',
  'canceled',
  'canceledByHost',
  'limit',
  'code',
] as const
export type MailKind = (typeof MAIL_KINDS)[number]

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
    /** Where the site is. The name on every page leads there. */
    url: httpsUrl.optional(),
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
  /** Clients sign in and book with Google and in no other way: no code by e-mail, no typed data. */
  googleOnly: z.boolean().default(false),
  texts: z.strictObject({
    welcome: z.string().max(300).default(''),
    privateWelcome: z.string().max(300).default(''),
    /** Shown once the booking is made. */
    afterBooking: z.string().max(600).default(''),
    /** Beside the button to sign in, in the word this client uses for whoever comes back. */
    returning: z.string().min(1).max(60).default('¿Ya has reservado antes?'),
    /** What the panel calls them, in plural. */
    clients: z.string().min(1).max(30).default('Clientes'),
    /** What the professional sends, by WhatsApp, to each one who came before the agenda. */
    invitation: textWith(['nombre', 'enlace'], 600)
      .refine((text) => text.includes('{enlace}'), 'falta {enlace}')
      .default(
        'Hola, {nombre}. Ahora puedes reservar tus citas en línea. Entra con este enlace, que es solo para ti: {enlace}',
      ),
  }),
  support: z
    .strictObject({
      /** Digits only, with the country code. */
      whatsapp: z
        .string()
        .regex(/^\d{8,15}$/)
        .optional(),
      whatsappMessage: z.string().max(200).default(''),
      /** How the link says it. Somebody who works alone may want "Escríbeme por WhatsApp". */
      whatsappLabel: z.string().min(1).max(60).default('Escríbenos por WhatsApp'),
      email: z.email().optional(),
    })
    .default({ whatsappMessage: '', whatsappLabel: 'Escríbenos por WhatsApp' }),
  /**
   * What comes after booking, by the slug of each kind of appointment. It is said on the last page
   * and in the confirmation, so it never names the kind.
   */
  whatNext: z
    .record(
      slug,
      z.strictObject({
        intro: mailText(300).default(''),
        title: z.string().min(1).max(80),
        steps: z.array(z.string().min(1).max(200)).min(1).max(5),
      }),
    )
    .default({}),
  /** Said on every booking page: an agenda does not attend emergencies. */
  emergency: z
    .strictObject({
      text: z.string().min(1).max(300),
      /** Where to call, each with its own button. */
      phones: z
        .array(
          z.strictObject({ label: z.string().min(1).max(40), number: z.string().min(2).max(30) }),
        )
        .max(3)
        .default([]),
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
    texts: z
      .partialRecord(
        z.enum(MAIL_KINDS),
        z.strictObject({
          subject: mailText(120).optional(),
          title: mailText(120).optional(),
          intro: mailText(400).optional(),
        }),
      )
      .default({}),
    /** Closes what the client receives, above the name. */
    signature: z
      .strictObject({ farewell: z.string().max(60).default(''), name: z.string().min(1).max(80) })
      .optional(),
    /** The last line of what the client receives. */
    footer: z.string().max(200).default(''),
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

/** Addresses of Alendly itself, which no page of a project may take. */
const TAKEN = [
  'api',
  'assets',
  'brand',
  'cita',
  'citas',
  'entrar',
  'invitacion',
  'panel',
  'privado',
]

const EventTypeConfigSchema = z.strictObject({
  slug,
  /**
   * Another service, with a page of its own at /<page>: the main page never mentions it, and it has
   * its own follow-ups, private link and limit of appointments.
   */
  page: slug
    .refine((page) => !TAKEN.includes(page), 'esa dirección ya la usa la agenda')
    .default(''),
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
    const { brand, mail, support, whatNext } = config.settings
    for (const slug of Object.keys(whatNext)) {
      if (slugs.includes(slug)) continue
      ctx.addIssue({
        code: 'custom',
        path: ['settings', 'whatNext', slug],
        message: 'no hay un tipo de cita con ese slug',
      })
    }
    // Everything that reaches a mailbox, with where it is.
    const written: [path: string[], text: string][] = [
      [['brand', 'discreetName'], brand.discreetName],
      [['support', 'whatsappLabel'], support.whatsappLabel],
      [['mail', 'footer'], mail.footer],
      [['mail', 'signature'], `${mail.signature?.farewell ?? ''} ${mail.signature?.name ?? ''}`],
      ...Object.entries(mail.texts).map(([kind, text]): [string[], string] => [
        ['mail', 'texts', kind],
        Object.values(text).join(' '),
      ]),
      ...Object.entries(whatNext).map(([slug, { intro, title, steps }]): [string[], string] => [
        ['whatNext', slug],
        [intro, title, ...steps].join(' '),
      ]),
    ]
    for (const [path, text] of written) {
      const lists = [
        ['que está en forbiddenWords', config.forbiddenWords],
        ['que es un tipo de cita', config.initial.eventTypes.map(({ name }) => name)],
      ] as const
      for (const [why, words] of lists) {
        for (const word of words) {
          if (!plain(text).includes(plain(word))) continue
          ctx.addIssue({
            code: 'custom',
            path: ['settings', ...path],
            message: `lleva «${word}», ${why}`,
          })
        }
      }
    }
  })
export type Config = z.infer<typeof ConfigSchema>

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

import type { MailKind, ProjectSettings } from '../../shared/config.ts'
import { formatDay, formatTime, formatZone } from '../../shared/format.ts'
import { withCountry } from '../../shared/phone.ts'
import { MINUTE } from '../../shared/slots.ts'
import { render, type Block } from './render.ts'

export type { Message } from './render.ts'

export interface Appointment {
  startsAt: number
  durationMin: number
  timeZone: string
  /** The slug of its kind, to say what comes next. No text names the kind itself. */
  eventType?: string | undefined
  meetUrl?: string | undefined
  manageUrl?: string | undefined
  /** Until when it can be moved or canceled online. Without it, that time is over. */
  changeUntil?: number | undefined
}

/** What the professional reads of an appointment, besides when it is. */
export interface About {
  /** `null` once their data was erased. */
  person: {
    name: string
    phone?: string | undefined
    email: string
    minorName?: string | undefined
    companionEmail?: string | undefined
  } | null
  /** The name of its kind. */
  kind: string
  clientTimeZone: string
  history: {
    /** Appointments of the same page that are over. */
    past: number
    last: number | null
    /** They came before the agenda, in the word of the professional. */
    before: boolean
  }
  /**
   * What else the professional has that day, in order and without this appointment. `null` when
   * nobody could tell. Other appointments say their kind and never whose they are.
   */
  day: Busy[] | null
}
export interface Busy {
  startsAt: number
  endsAt: number
  /** Empty when the calendar only says that they are busy. */
  title: string
  allDay?: boolean | undefined
}

type Words = { subject: string; title: string; intro: string }
type By = 'client' | 'host'

/** What each e-mail says when the project does not say it in its own way. */
const TEXTS: Record<MailKind, Words> = {
  booked: {
    subject: 'Tu cita: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita está confirmada',
    intro: '',
  },
  reminder: {
    subject: 'Tu cita es el {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita se acerca',
    intro: 'Si la hora ya no te queda bien, todavía puedes mover la cita.',
  },
  lastReminder: {
    subject: 'Tu cita se acerca: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita se acerca',
    intro: '',
  },
  moved: {
    subject: 'Nueva hora: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita tiene nueva hora',
    intro: '',
  },
  movedByHost: {
    subject: 'Nueva hora: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tuvimos que mover tu cita',
    intro: 'Esta es la nueva hora. Disculpa el cambio.',
  },
  canceled: {
    subject: 'Cita cancelada: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita quedó cancelada',
    intro: '',
  },
  canceledByHost: {
    subject: 'Cita cancelada: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tuvimos que cancelar tu cita',
    intro: 'Disculpa el cambio. Puedes reservar otra hora cuando quieras.',
  },
  limit: {
    subject: 'Ya tienes una cita: {fecha}, {hora}',
    title: 'Hola, {nombre}. Ya tienes una cita próxima',
    intro: 'Por eso no se reservó otra. Esta es la que tienes:',
  },
  code: {
    subject: '',
    title: 'Tu código para entrar',
    intro: '',
  },
}

/**
 * Every text that leaves for a mailbox or a calendar. What the client receives never names the kind
 * of appointment nor the profession: somebody else may read it on a shared screen. The professional
 * does read who comes and for what, but never in the subject nor in the preview.
 */
export function messages(settings: ProjectSettings) {
  const { locale } = settings
  const who = settings.brand.discreetName
  const day = (at: number, a: Appointment) => formatDay(at, a.timeZone, locale)
  const time = (at: number, a: Appointment) =>
    formatTime(at, a.timeZone, locale).replaceAll('\u00a0', ' ')
  const moment = (at: number, a: Appointment) => `${day(at, a)}, ${time(at, a)}`
  const when = (a: Appointment) => moment(a.startsAt, a)

  const say = (kind: MailKind, name: string, a?: Appointment): Words => {
    const own = settings.mail.texts[kind]
    const fill = (text: string) =>
      fillIn(text, {
        nombre: firstName(name),
        quien: who,
        fecha: a ? day(a.startsAt, a) : '',
        hora: a ? time(a.startsAt, a) : '',
      })
    const words = { ...TEXTS[kind], ...own }
    return { subject: fill(words.subject), title: fill(words.title), intro: fill(words.intro) }
  }

  const card = (a: Appointment, canceled = false): Block => ({
    when: {
      month: new Intl.DateTimeFormat(locale, { timeZone: a.timeZone, month: 'short' })
        .format(a.startsAt)
        .replace('.', ''),
      number: new Intl.DateTimeFormat(locale, { timeZone: a.timeZone, day: 'numeric' }).format(
        a.startsAt,
      ),
      day: capital(day(a.startsAt, a)),
      hours: `${time(a.startsAt, a)} a ${time(a.startsAt + a.durationMin * MINUTE, a)}`,
      zone: capital(formatZone(a.startsAt, a.timeZone, locale)),
      canceled,
    },
  })
  const whatsapp = (): Block[] => {
    const { whatsapp: number, whatsappMessage, whatsappLabel } = settings.support
    if (!number) return []
    const text = whatsappMessage ? `?text=${encodeURIComponent(whatsappMessage)}` : ''
    return [{ link: whatsappLabel, url: `https://wa.me/${number}${text}` }]
  }

  /** When, how to enter and how to change it. */
  const details = (a: Appointment): Block[] => [
    card(a),
    ...(a.meetUrl
      ? [{ button: 'Entrar a la videollamada', url: a.meetUrl }]
      : a.manageUrl
        ? [
            {
              text: 'El enlace de la videollamada aparece en la página de tu cita.',
            },
            { button: 'Ver tu cita', url: a.manageUrl },
          ]
        : []),
    ...(a.manageUrl && a.changeUntil
      ? [
          {
            heading: '¿Necesitas moverla?',
            text: `Puedes moverla o cancelarla hasta el ${ended(moment(a.changeUntil, a))}`,
          },
          { link: 'Mover o cancelar la cita', url: a.manageUrl },
        ]
      : []),
  ]
  /** For whoever can no longer change it online, and for any other question. */
  const doubts = (a?: Appointment): Block[] => {
    const links = whatsapp()
    if (links.length === 0) return []
    return [
      { heading: a && !a.changeUntil ? '¿Te surgió algo?' : '¿Tienes alguna duda?' },
      ...links,
    ]
  }

  /** What the list of messages shows after the subject, when it is true. */
  const link = (a: Appointment) => (a.meetUrl ? 'Aquí está el enlace de la videollamada.' : '')

  const toClient = (words: Words, preview: string, blocks: Block[], note = '') =>
    render(settings, {
      subject: words.subject,
      preview,
      title: words.title,
      blocks: [...(words.intro ? [{ text: words.intro }] : []), ...blocks],
      note,
      signed: true,
    })
  const toHost = (subject: string, title: string, first: string, blocks: Block[]) =>
    render(settings, {
      subject,
      // A locked phone shows it: who it is waits inside.
      preview: first,
      title,
      blocks: [{ text: first }, ...blocks],
      signed: false,
    })

  /** Who comes, for what and since when. */
  const person = (a: Appointment, about: About): Block[] => {
    const { person: who, kind, history, clientTimeZone: zone } = about
    if (!who) return []
    const last = history.last === null ? '' : day(history.last, a)
    const came =
      history.past === 0
        ? history.before
          ? 'Ya venía antes de la agenda.'
          : ''
        : history.before
          ? `Ya venía antes de la agenda. Su última cita fue el ${last}.`
          : history.past === 1
            ? `Ha venido una vez, el ${last}.`
            : `Ha venido ${history.past} veces. La última fue el ${last}.`
    const there = time(a.startsAt, { ...a, timeZone: zone })
    const number = who.phone && withCountry(who.phone, locale)
    return [
      {
        who: fullName(who.name) || 'Su nombre está en el panel',
        facts: [
          kind,
          came,
          who.minorName ? `Para ${fullName(who.minorName) || 'un menor'}, menor de edad` : '',
          who.companionEmail ? `Con ${who.companionEmail}` : '',
          who.phone ?? '',
          who.email,
          there === time(a.startsAt, a)
            ? ''
            : `En su zona horaria: ${there} (${formatZone(a.startsAt, zone, locale)})`,
        ].filter(Boolean),
      },
      ...(number ? [{ link: 'Escribirle por WhatsApp', url: `https://wa.me/${number}` }] : []),
    ]
  }

  /** Their day, with this appointment in its place. */
  const around = (a: Appointment, about: About): Block[] => {
    if (!about.day) return []
    const heading = `Así queda tu ${day(a.startsAt, a)}`
    if (about.day.length === 0) return [{ heading, text: 'Es lo único que tienes ese día.' }]
    const here = {
      startsAt: a.startsAt,
      endsAt: a.startsAt + a.durationMin * MINUTE,
      title: (about.person && fullName(about.person.name)) || 'Esta cita',
      here: true,
    }
    const rows = [...about.day.map((busy) => ({ ...busy, here: false })), here]
      .sort((one, other) => one.startsAt - other.startsAt)
      .map((row) => ({
        hours: 'allDay' in row && row.allDay ? 'Todo el día' : span(row.startsAt, row.endsAt, a),
        what: plainTitle(row.title) || 'Ocupada',
        here: row.here,
      }))
    return [{ heading, rows }]
  }
  /** "9:00 a 10:00 a. m.": the half of the day is said once when it is the same. */
  const span = (from: number, to: number, a: Appointment) => {
    const [start, end] = [time(from, a), time(to, a)]
    const half = / .*$/
    const same = half.exec(start)?.[0] === half.exec(end)?.[0]
    return `${same ? start.replace(half, '') : start} a ${end}`
  }

  return {
    /** The calendar event, which the guest reads too. */
    event: {
      summary: `Cita con ${who}`,
      description:
        'Para mover o cancelar, usa el enlace del correo de confirmación. Responder «No» aquí no cancela la cita.',
    },

    booked: (name: string, a: Appointment) => {
      const next = a.eventType ? settings.whatNext[a.eventType] : undefined
      const words = say('booked', name, a)
      const intro = next?.intro
        ? fillIn(next.intro, {
            nombre: firstName(name),
            quien: who,
            fecha: day(a.startsAt, a),
            hora: time(a.startsAt, a),
          })
        : words.intro
      return toClient(
        { ...words, intro },
        link(a),
        [...details(a), ...(next ? [{ heading: next.title, steps: next.steps }] : []), ...doubts()],
        a.manageUrl && a.changeUntil
          ? '¿No reservaste esta cita? Cancélala con el enlace de arriba.'
          : '¿No reservaste esta cita? Responde este correo.',
      )
    },

    /** The words depend on whether there is still time to change the appointment. */
    reminder: (name: string, a: Appointment) =>
      toClient(say(a.changeUntil ? 'reminder' : 'lastReminder', name, a), link(a), [
        ...details(a),
        ...doubts(a),
      ]),

    moved: (name: string, a: Appointment, by: By) =>
      toClient(say(by === 'host' ? 'movedByHost' : 'moved', name, a), link(a), [
        ...details(a),
        ...doubts(a),
      ]),

    canceled: (name: string, a: Appointment, agendaUrl: string, by: By) =>
      toClient(say(by === 'host' ? 'canceledByHost' : 'canceled', name, a), '', [
        card(a, true),
        { button: 'Reservar otra cita', url: agendaUrl },
        ...doubts(),
      ]),

    limit: (name: string, a: Appointment) =>
      toClient(say('limit', name, a), link(a), [...details(a), ...doubts(a)]),

    code: (code: string) => {
      const { subject, title, intro } = say('code', '')
      return toClient(
        { subject: subject || `${code} es tu código`, title, intro },
        'Sirve durante 10 minutos.',
        [{ code }, { text: 'Sirve durante 10 minutos y una sola vez.' }],
        'Si no lo pediste, ignora este correo.',
      )
    },

    hostBooked: (a: Appointment, panelUrl: string, about?: About) =>
      toHost(`Nueva cita: ${when(a)}`, 'Tienes una cita nueva', 'Ya quedó confirmada.', [
        card(a),
        ...(about ? [...person(a, about), ...around(a, about)] : []),
        { button: 'Ver en el panel', url: panelUrl },
      ]),
    hostMoved: (a: Appointment, panelUrl: string, about?: About) =>
      toHost(
        `Cita movida: ${when(a)}`,
        'Movieron una cita',
        'Esta es la nueva hora. La anterior quedó libre.',
        [
          card(a),
          ...(about ? [...person(a, about), ...around(a, about)] : []),
          { button: 'Ver en el panel', url: panelUrl },
        ],
      ),
    hostCanceled: (a: Appointment, panelUrl: string, about?: About) =>
      toHost(`Cita cancelada: ${when(a)}`, 'Cancelaron una cita', 'Esa hora quedó libre.', [
        card(a, true),
        ...(about ? person(a, about) : []),
        { button: 'Ver en el panel', url: panelUrl },
      ]),
    hostBroken: (panelUrl: string) =>
      toHost(
        'Vuelve a conectar tu Google Calendar',
        'Nadie puede reservar hasta que conectes tu calendario',
        'Google cortó la conexión. Mientras tanto, la agenda no muestra horas libres. Las citas que ya tienes siguen en pie.',
        [{ button: 'Abrir el panel', url: panelUrl }],
      ),
  }
}

/**
 * Anyone can write any name on the public page, and it leaves for any mailbox. So only something
 * that looks like a name goes in: never an address or a sentence.
 */
export function firstName(name: string): string {
  const [first = ''] = name.trim().split(/\s+/)
  return /^\p{L}[\p{L}\p{M}'’-]{1,24}$/u.test(first) ? first : ''
}

/** Anybody can invite the professional to something: no address becomes a link here. */
function plainTitle(title: string): string {
  const clean = title.replaceAll(/(?:https?:\/\/|www\.)\S*/gi, '').trim()
  return clean.length > 60 ? `${clean.slice(0, 59).trim()}…` : clean
}

/** For the same reason, whole and only when it reads as a name. */
function fullName(name: string): string {
  const clean = name.trim().replaceAll(/\s+/g, ' ')
  return /^(?:\p{L}[\p{L}\p{M}'’-]*\.?(?: |$)){1,8}$/u.test(clean) && clean.length <= 80
    ? clean
    : ''
}

/** Puts the words in. Without a name, its comma goes too: "Hola, {nombre}." says "Hola." */
function fillIn(text: string, words: Record<string, string>): string {
  const named = words.nombre
    ? text
    : text.replaceAll(/\{nombre\}[,:]?\s*/g, '').replaceAll(/,\s*(?=[.:!]|$)/g, '')
  return capital(
    named.replaceAll(/\{(\w+)\}/g, (_, word: string) => words[word] ?? '').trim(),
  ).replaceAll(/\s+([.,:!])/g, '$1')
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** "10:00 a. m." already brings its own full stop. */
function ended(sentence: string): string {
  return sentence.endsWith('.') ? sentence : `${sentence}.`
}

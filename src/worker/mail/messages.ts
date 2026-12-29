import type { MailKind, ProjectSettings } from '../../shared/config.ts'
import { formatDay, formatTime, formatZone } from '../../shared/format.ts'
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

type Words = { subject: string; title: string; intro: string }
type By = 'client' | 'host'

/** What each e-mail says when the project does not say it in its own way. */
const TEXTS: Record<MailKind, Words> = {
  booked: {
    subject: 'Tu cita con {quien}: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita está confirmada',
    intro: '',
  },
  reminder: {
    subject: 'Recordatorio: cita con {quien}, {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita se acerca',
    intro: 'Si ese horario ya no te queda bien, todavía puedes cambiarlo.',
  },
  lastReminder: {
    subject: 'Recordatorio: cita con {quien}, {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita se acerca',
    intro: '',
  },
  moved: {
    subject: 'Tu cita con {quien} cambió: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita tiene nueva hora',
    intro: 'La hora anterior ya no cuenta.',
  },
  movedByHost: {
    subject: 'Tu cita con {quien} cambió: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tuvimos que mover tu cita',
    intro: 'Esta es la nueva hora. Disculpa el cambio.',
  },
  canceled: {
    subject: 'Cita cancelada: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tu cita quedó cancelada',
    intro: 'Ya no tienes que hacer nada.',
  },
  canceledByHost: {
    subject: 'Cita cancelada: {fecha}, {hora}',
    title: 'Hola, {nombre}. Tuvimos que cancelar tu cita',
    intro: 'Disculpa el cambio. Puedes elegir otro horario cuando quieras.',
  },
  limit: {
    subject: 'Ya tienes una cita con {quien}',
    title: 'Hola, {nombre}. Ya tienes una cita próxima',
    intro: 'No creamos otra, porque ya llegaste al máximo de citas próximas. Esta es la tuya:',
  },
  code: {
    subject: '',
    title: 'Tu código para entrar',
    intro: '',
  },
}

/**
 * Every text that leaves for a mailbox or a calendar. They never name the kind of appointment nor
 * the profession: somebody else may read them on a shared screen.
 */
export function messages(settings: ProjectSettings, origin = '') {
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
            { button: 'Ver mi cita', url: a.manageUrl },
          ]
        : []),
    ...(a.manageUrl && a.changeUntil
      ? [
          {
            heading: '¿Necesitas cambiarla?',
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

  const toClient = (words: Words, preview: string, blocks: Block[]) =>
    render(settings, origin, {
      subject: words.subject,
      preview,
      title: words.title,
      blocks: [...(words.intro ? [{ text: words.intro }] : []), ...blocks],
      signed: true,
    })
  const toHost = (subject: string, title: string, blocks: Block[]) =>
    render(settings, origin, { subject, preview: '', title, blocks, signed: false })

  return {
    /** The calendar event, which the guest reads too. */
    event: {
      summary: `Cita con ${who}`,
      description: 'Para mover o cancelar la cita, usa el enlace del correo de confirmación.',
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
      return toClient({ ...words, intro }, 'Aquí tienes el enlace para entrar y lo que sigue.', [
        ...details(a),
        ...(next ? [{ heading: next.title, steps: next.steps }] : []),
        ...doubts(),
        {
          small:
            a.manageUrl && a.changeUntil
              ? '¿No reservaste esta cita? Cancélala con el enlace de arriba.'
              : '¿No reservaste esta cita? Responde este correo.',
        },
      ])
    },

    /** The words depend on whether there is still time to change the appointment. */
    reminder: (name: string, a: Appointment) =>
      toClient(
        say(a.changeUntil ? 'reminder' : 'lastReminder', name, a),
        'Aquí tienes el enlace para entrar.',
        [...details(a), ...doubts(a)],
      ),

    moved: (name: string, a: Appointment, by: By) =>
      toClient(
        say(by === 'host' ? 'movedByHost' : 'moved', name, a),
        'Aquí tienes la nueva hora y el enlace.',
        [...details(a), ...doubts(a)],
      ),

    canceled: (name: string, a: Appointment, agendaUrl: string, by: By) =>
      toClient(say(by === 'host' ? 'canceledByHost' : 'canceled', name, a), '', [
        card(a, true),
        { button: 'Elegir otro horario', url: agendaUrl },
        ...doubts(),
      ]),

    limit: (name: string, a: Appointment) =>
      toClient(say('limit', name, a), 'Aquí están los datos de la que ya tienes.', [
        ...details(a),
        ...doubts(a),
      ]),

    code: (code: string) => {
      const { subject, title, intro } = say('code', '')
      return toClient(
        { subject: subject || `${code} es tu código`, title, intro },
        'Sirve durante 10 minutos.',
        [
          { code },
          { text: 'Sirve durante 10 minutos y una sola vez.' },
          { small: 'Si no lo pediste, no tienes que hacer nada. Nadie puede entrar sin él.' },
        ],
      )
    },

    /** To the professional, without the name of the client: that stays in the panel. */
    hostBooked: (a: Appointment, panelUrl: string) =>
      toHost(`Nueva cita: ${when(a)}`, 'Tienes una cita nueva', [
        { text: 'Ya está confirmada y en tu calendario.' },
        card(a),
        { button: 'Ver quién es', url: panelUrl },
        { small: 'Por privacidad, este aviso no dice el nombre.' },
      ]),
    hostMoved: (a: Appointment, panelUrl: string) =>
      toHost(`Cita movida: ${when(a)}`, 'Movieron una cita', [
        { text: 'Esta es la nueva hora. La anterior quedó libre.' },
        card(a),
        { button: 'Ver quién es', url: panelUrl },
        { small: 'Por privacidad, este aviso no dice el nombre.' },
      ]),
    hostCanceled: (a: Appointment, panelUrl: string) =>
      toHost(`Cita cancelada: ${when(a)}`, 'Cancelaron una cita', [
        { text: 'Ese horario ya está libre y se puede volver a reservar.' },
        card(a, true),
        { button: 'Ver quién era', url: panelUrl },
        { small: 'Por privacidad, este aviso no dice el nombre.' },
      ]),
    hostBroken: (panelUrl: string) =>
      toHost('Vuelve a conectar tu Google Calendar', 'Tu agenda dejó de ofrecer horarios', [
        {
          text: 'Google cortó la conexión con tu calendario. Para no agendar encima de algo tuyo, la página no muestra horarios hasta que lo conectes otra vez.',
        },
        { button: 'Conectar de nuevo', url: panelUrl },
        { small: 'Las citas que ya tienes siguen en pie.' },
      ]),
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

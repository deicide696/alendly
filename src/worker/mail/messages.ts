import type { ProjectSettings } from '../../shared/config.ts'
import { formatDay, formatTime, formatZone } from '../../shared/format.ts'

export interface Message {
  subject: string
  text: string
  html: string
}

export interface Appointment {
  startsAt: number
  durationMin: number
  timeZone: string
  meetUrl?: string | undefined
  manageUrl?: string | undefined
}

/**
 * Every text that leaves for a mailbox or a calendar. They never name the kind of appointment nor
 * the profession: somebody else may read them on a shared screen.
 */
export function messages(settings: ProjectSettings) {
  const { locale } = settings
  const who = settings.brand.discreetName
  const day = (a: Appointment) => formatDay(a.startsAt, a.timeZone, locale)
  const time = (a: Appointment) =>
    formatTime(a.startsAt, a.timeZone, locale).replaceAll('\u00a0', ' ')
  const when = (a: Appointment) => `${day(a)}, ${time(a)}`

  const details = (a: Appointment): Block[] => [
    {
      facts: [
        ['Fecha', day(a)],
        ['Hora', `${time(a)} (${formatZone(a.startsAt, a.timeZone, locale)})`],
        ['Duración', `${a.durationMin} minutos`],
      ],
    },
    ...(a.meetUrl ? [{ button: 'Entrar a la videollamada', url: a.meetUrl }] : []),
    ...(a.manageUrl ? [{ link: 'Mover o cancelar la cita', url: a.manageUrl }] : []),
  ]
  const doubts: Block[] = settings.support.whatsapp
    ? [{ link: 'Escribir por WhatsApp', url: `https://wa.me/${settings.support.whatsapp}` }]
    : []
  const write = (subject: string, title: string, blocks: Block[]) =>
    render(settings, subject, title, blocks)

  return {
    /** The calendar event, which the guest reads too. */
    event: {
      summary: `Cita con ${who}`,
      description: 'Para mover o cancelar la cita, usa el enlace del correo de confirmación.',
    },

    booked: (name: string, a: Appointment) =>
      write(`Tu cita con ${who}: ${when(a)}`, `Hola, ${name}. Tu cita está confirmada`, [
        ...details(a),
        ...doubts,
      ]),

    moved: (name: string, a: Appointment) =>
      write(`Tu cita con ${who} cambió: ${when(a)}`, `Hola, ${name}. Tu cita tiene nueva hora`, [
        ...details(a),
        ...doubts,
      ]),

    canceled: (name: string, a: Appointment, agendaUrl: string) =>
      write(`Cita cancelada: ${when(a)}`, `Hola, ${name}. Tu cita quedó cancelada`, [
        { text: `${ended(`Era el ${when(a)}`)} Ya no tienes que hacer nada.` },
        { link: 'Reservar otra cita', url: agendaUrl },
        ...doubts,
      ]),

    limit: (name: string, a: Appointment) =>
      write(`Ya tienes una cita con ${who}`, `Hola, ${name}. Ya tienes una cita próxima`, [
        {
          text: 'No creamos otra, porque ya llegaste al máximo de citas próximas. Esta es la tuya:',
        },
        ...details(a),
        ...doubts,
      ]),

    reminder: (name: string, a: Appointment) =>
      write(`Recordatorio: cita con ${who}, ${when(a)}`, `Hola, ${name}. Tu cita se acerca`, [
        ...details(a),
      ]),

    code: (code: string) =>
      write(`${code} es tu código`, 'Tu código para entrar', [
        { code },
        { text: 'Sirve durante 10 minutos. Si no lo pediste, no tienes que hacer nada.' },
      ]),

    /** To the professional, without the name of the client: that stays in the panel. */
    hostBooked: (a: Appointment, panelUrl: string) =>
      write(`Nueva cita: ${when(a)}`, 'Tienes una cita nueva', [
        { text: ended(`Es el ${when(a)}`) },
        { button: 'Ver en el panel', url: panelUrl },
      ]),
    hostMoved: (a: Appointment, panelUrl: string) =>
      write(`Cita movida: ${when(a)}`, 'Movieron una cita', [
        { text: ended(`Ahora es el ${when(a)}`) },
        { button: 'Ver en el panel', url: panelUrl },
      ]),
    hostCanceled: (a: Appointment, panelUrl: string) =>
      write(`Cita cancelada: ${when(a)}`, 'Cancelaron una cita', [
        { text: `${ended(`Era el ${when(a)}`)} Ese horario ya está libre.` },
        { button: 'Ver en el panel', url: panelUrl },
      ]),
    hostBroken: (panelUrl: string) =>
      write('Vuelve a conectar tu Google Calendar', 'Tu agenda dejó de ofrecer horarios', [
        {
          text: 'Google cortó la conexión con tu calendario. Para no agendar encima de algo tuyo, la página no muestra horarios hasta que lo conectes otra vez.',
        },
        { button: 'Conectar de nuevo', url: panelUrl },
      ]),
  }
}

/** "10:00 a. m." already brings its own full stop. */
function ended(sentence: string): string {
  return sentence.endsWith('.') ? sentence : `${sentence}.`
}

type Block =
  | { text: string }
  | { code: string }
  | { facts: [string, string][] }
  | { button: string; url: string }
  | { link: string; url: string }

function render(
  settings: ProjectSettings,
  subject: string,
  title: string,
  blocks: Block[],
): Message {
  const { primary, onPrimary, background, surface, text } = settings.brand.colors
  const paragraph = 'margin:0 0 16px;font-size:16px;line-height:24px'
  const html = blocks.map((block) => {
    if ('text' in block) return `<p style="${paragraph}">${escape(block.text)}</p>`
    if ('code' in block) {
      return `<p style="margin:0 0 16px;font-size:32px;line-height:40px;font-weight:700;letter-spacing:6px">${escape(block.code)}</p>`
    }
    if ('facts' in block) {
      const rows = block.facts
        .map(
          ([label, value]) =>
            `<tr><td style="padding:4px 16px 4px 0;font-size:16px;opacity:.7">${escape(label)}</td><td style="padding:4px 0;font-size:16px;font-weight:600">${escape(value)}</td></tr>`,
        )
        .join('')
      return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px">${rows}</table>`
    }
    if ('button' in block) {
      return `<p style="margin:0 0 16px"><a href="${escape(block.url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${primary};color:${onPrimary};font-size:16px;font-weight:600;text-decoration:none">${escape(block.button)}</a></p>`
    }
    return `<p style="${paragraph}"><a href="${escape(block.url)}" style="color:${primary}">${escape(block.link)}</a></p>`
  })
  const plain = blocks.map((block) => {
    if ('text' in block) return block.text
    if ('code' in block) return block.code
    if ('facts' in block) return block.facts.map(([k, v]) => `${k}: ${v}`).join('\n')
    return `${'button' in block ? block.button : block.link}: ${block.url}`
  })
  const name = settings.brand.discreetName
  return {
    subject,
    text: [title, ...plain, name].join('\n\n'),
    html: `<!doctype html><html lang="${escape(settings.locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head><body style="margin:0;padding:24px 16px;background:${background};color:${text};font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"><div style="max-width:520px;margin:0 auto;padding:28px 24px;background:${surface};border-radius:12px"><h1 style="margin:0 0 20px;font-size:20px;line-height:28px">${escape(title)}</h1>${html.join('')}<p style="margin:24px 0 0;font-size:14px;opacity:.7">${escape(name)}</p></div></body></html>`,
  }
}

function escape(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

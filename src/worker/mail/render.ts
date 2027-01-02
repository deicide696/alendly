import type { ProjectSettings } from '../../shared/config.ts'

export interface Message {
  subject: string
  text: string
  html: string
}

/** One thing of a day. */
export interface Row {
  hours: string
  what: string
  /** The one the e-mail is about. */
  here: boolean
}

/** The pieces an e-mail is made of. Each one knows how to look with and without styles. */
export type Block =
  | { text: string }
  | { heading: string; text?: string; steps?: string[]; rows?: Row[] }
  | { code: string }
  | {
      when: {
        month: string
        number: string
        day: string
        hours: string
        zone: string
        canceled: boolean
      }
    }
  /** Somebody, and what is known of them, one thing on each line. */
  | { who: string; facts: string[] }
  | { button: string; url: string }
  | { link: string; url: string }

export interface Letter {
  subject: string
  /** What the list of messages shows after the subject. Empty lets the first line be it. */
  preview: string
  title: string
  blocks: Block[]
  /** One sentence in small print, after everything else. */
  note?: string
  /** With the signature and the last line of the project: only what the client receives. */
  signed: boolean
}

/**
 * Tables and styles inside each element are what mail programs understand. Every colour is a solid
 * one, because many ignore opacity.
 */
export function render(settings: ProjectSettings, letter: Letter): Message {
  const { brand, mail, privacy } = settings
  const { primary, onPrimary, background, surface, text } = brand.colors
  const soft = mix(text, surface, 0.72)
  const line = mix(text, surface, 0.14)
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
  const p = (style: string, inside: string) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:25px;${style}">${inside}</p>`
  const a = (url: string, inside: string) =>
    `<a href="${escape(url)}" style="color:${primary};font-weight:600;text-decoration:underline">${escape(inside)}</a>`

  const html = letter.blocks.map((block, i) => {
    if ('text' in block && !('heading' in block)) return p('', escape(block.text!))
    if ('heading' in block) {
      const title = `<h2 style="margin:0 0 8px;font-size:17px;line-height:24px;color:${text}">${escape(block.heading)}</h2>`
      const steps = (block.steps ?? []).map(
        (step, i) =>
          `<tr><td width="28" valign="top" style="padding:0 12px 12px 0"><div style="width:28px;height:28px;border-radius:14px;background:${primary};color:${onPrimary};font-size:14px;line-height:28px;font-weight:700;text-align:center">${i + 1}</div></td><td valign="top" style="padding:1px 0 12px;font-size:16px;line-height:25px">${escape(step)}</td></tr>`,
      )
      const rows = (block.rows ?? []).map(({ hours, what, here }) => {
        const look = here
          ? `background:${primary};color:${onPrimary};font-weight:700`
          : `background:${background}`
        return `<tr><td width="1%" valign="top" style="padding:9px 8px 9px 12px;white-space:nowrap;border-bottom:3px solid ${surface};border-radius:8px 0 0 8px;font-size:14px;line-height:21px;${look}">${escape(hours)}</td><td valign="top" style="padding:9px 12px 9px 8px;border-bottom:3px solid ${surface};border-radius:0 8px 8px 0;font-size:15px;line-height:21px;word-break:break-word;${look}">${escape(what)}</td></tr>`
      })
      return (
        `<div style="margin:24px 0 0;padding:24px 0 0;border-top:1px solid ${line}">${title}` +
        (block.text ? p('margin-bottom:8px', escape(block.text)) : '') +
        (steps.length > 0
          ? `<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin:12px 0 0">${steps.join('')}</table>`
          : '') +
        (rows.length > 0
          ? `<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin:12px 0 20px">${rows.join('')}</table>`
          : '') +
        '</div>'
      )
    }
    if ('who' in block) {
      const facts = block.facts.map((fact) => `<div>${escape(fact)}</div>`)
      return `<div style="margin:0 0 16px"><div style="font-size:18px;line-height:26px;font-weight:700">${escape(block.who)}</div><div style="font-size:16px;line-height:25px">${facts.join('')}</div></div>`
    }
    if ('code' in block) {
      const half = Math.ceil(block.code.length / 2)
      // Two groups are easier to carry in the head, and copying them brings no space.
      return `<p style="margin:0 0 20px;padding:18px 12px;border-radius:12px;background:${background};text-align:center;font-size:34px;line-height:40px;font-weight:700;letter-spacing:4px;color:${primary}">${escape(block.code.slice(0, half))}<span style="margin-left:14px">${escape(block.code.slice(half))}</span></p>`
    }
    if ('when' in block) {
      const { month, number, day, hours, zone, canceled } = block.when
      const tile = canceled ? soft : primary
      const gone = canceled ? 'text-decoration:line-through;' : ''
      return (
        `<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin:4px 0 20px;border-radius:12px;background:${background}"><tr>` +
        `<td width="64" valign="middle" style="padding:16px 0 16px 16px"><div style="width:64px;padding:8px 0 10px;border-radius:10px;background:${tile};color:${canceled ? surface : onPrimary};text-align:center"><div style="font-size:12px;line-height:16px;font-weight:700;letter-spacing:1px;text-transform:uppercase">${escape(month)}</div><div style="font-size:28px;line-height:32px;font-weight:700">${escape(number)}</div></div></td>` +
        `<td valign="middle" style="padding:16px"><div style="${gone}font-size:18px;line-height:25px;font-weight:700">${escape(day)}</div><div style="${gone}font-size:16px;line-height:24px">${escape(hours)}</div><div style="font-size:14px;line-height:21px;color:${soft}">${escape(zone)}</div></td>` +
        '</tr></table>'
      )
    }
    if ('button' in block) {
      return `<p style="margin:0 0 16px"><a href="${escape(block.url)}" style="display:block;padding:14px 20px;border-radius:10px;background:${primary};color:${onPrimary};font-size:16px;line-height:22px;font-weight:700;text-align:center;text-decoration:none">${escape(block.button)}</a></p>`
    }
    const next = letter.blocks[i + 1]
    return p(next && 'button' in next ? '' : 'margin-bottom:8px', a(block.url, block.link))
  })

  const { signature } = mail
  const signed = letter.signed && signature
  if (signed) {
    html.push(
      p(
        'margin-top:28px',
        `${escape(signature.farewell)}<br><strong>${escape(signature.name)}</strong>`,
      ),
    )
  }

  const plain = letter.blocks.map((block) => {
    if ('heading' in block) {
      const steps = (block.steps ?? []).map((step, i) => `${i + 1}. ${step}`)
      const rows = (block.rows ?? []).map(({ hours, what }) => `${hours}: ${what}`)
      return [block.heading, ...(block.text ? [block.text] : []), ...steps, ...rows].join('\n')
    }
    if ('text' in block) return block.text
    if ('code' in block) return block.code
    if ('who' in block) return [block.who, ...block.facts].join('\n')
    if ('when' in block) {
      const { day, hours, zone } = block.when
      return `${day}\n${hours}\n${zone}`
    }
    return `${'button' in block ? block.button : block.link}: ${block.url}`
  })
  const footer = letter.signed && mail.footer ? [mail.footer] : []
  const policy = letter.signed ? privacy.policyUrl : ''

  // Only the name: a logo may tell the profession to whoever looks over the shoulder.
  const head = `<p style="margin:0 0 16px;padding:0 24px;font-size:16px;line-height:22px;font-weight:700;color:${primary}">${escape(brand.discreetName)}</p>`
  const note = letter.note ? [letter.note] : []
  const foot = [
    ...note.map(escape),
    ...footer.map(escape),
    ...(policy
      ? [`<a href="${escape(policy)}" style="color:${soft}">Política de privacidad</a>`]
      : []),
  ]
    .map((inside) => `<p style="margin:0 0 6px">${inside}</p>`)
    .join('')
  const preview = letter.preview
    ? // The blanks keep the first line of the message from following the preview.
      `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escape(letter.preview)}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>`
    : ''
  return {
    subject: letter.subject,
    text: [
      letter.title,
      ...plain,
      signed ? [signature.farewell, signature.name].filter(Boolean).join('\n') : brand.discreetName,
      ...note,
      ...footer,
      ...(policy ? [`Política de privacidad: ${policy}`] : []),
    ].join('\n\n'),
    html:
      `<!doctype html><html lang="${escape(settings.locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${escape(letter.subject)}</title></head>` +
      `<body style="margin:0;padding:24px 12px 32px;background:${background};color:${text};font-family:${font};-webkit-text-size-adjust:100%">${preview}` +
      `<div style="max-width:560px;margin:0 auto">${head}` +
      `<div style="padding:28px 24px 16px;background:${surface};border-radius:16px"><h1 style="margin:0 0 12px;font-size:24px;line-height:31px;color:${primary}">${escape(letter.title)}</h1>${html.join('')}</div>` +
      `<div style="padding:18px 12px 0;font-size:13px;line-height:20px;color:${mix(text, background, 0.72)};text-align:center">${foot}</div></div></body></html>`,
  }
}

const channels = (color: string) => [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16))

/** `part` of one colour over another, as one solid colour. */
function mix(color: string, under: string, part: number): string {
  const base = channels(under)
  const mixed = channels(color).map((c, i) => Math.round(c * part + base[i]! * (1 - part)))
  return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

function escape(text: string): string {
  return (
    text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      // An hour never breaks in two lines.
      .replaceAll(/ ([ap])\. m\./g, '&nbsp;$1.&nbsp;m.')
  )
}

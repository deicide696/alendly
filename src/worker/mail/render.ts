import type { ProjectSettings } from '../../shared/config.ts'

export interface Message {
  subject: string
  text: string
  html: string
}

/** The pieces an e-mail is made of. Each one knows how to look with and without styles. */
export type Block =
  | { text: string }
  | { small: string }
  | { heading: string; text?: string; steps?: string[] }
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
  | { button: string; url: string }
  | { link: string; url: string }

export interface Letter {
  subject: string
  /** What the list of messages shows after the subject. Empty lets the first line be it. */
  preview: string
  title: string
  blocks: Block[]
  /** With the signature and the last line of the project: only what the client receives. */
  signed: boolean
}

/**
 * Tables and styles inside each element are what mail programs understand. Every colour is a solid
 * one, because many ignore opacity.
 */
export function render(settings: ProjectSettings, origin: string, letter: Letter): Message {
  const { brand, mail, privacy } = settings
  const { primary, onPrimary, background, surface, text } = brand.colors
  const accent = brand.colors.accent ?? primary
  const soft = mix(text, surface, 0.72)
  const line = mix(text, surface, 0.14)
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
  const p = (style: string, inside: string) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:25px;${style}">${inside}</p>`
  const a = (url: string, inside: string) =>
    `<a href="${escape(url)}" style="color:${primary};font-weight:600;text-decoration:underline">${escape(inside)}</a>`
  const image = (file: string, size: number, alt: string, style = '') =>
    `<img src="${escape(`${origin}/brand/${file}`)}" width="${size}" height="${size}" alt="${escape(alt)}" style="display:block;width:${size}px;height:${size}px;object-fit:contain;border:0;${style}">`

  const html = letter.blocks.map((block) => {
    if ('text' in block && !('heading' in block)) return p('', escape(block.text!))
    if ('small' in block) {
      return p(`margin-top:20px;font-size:14px;line-height:21px;color:${soft}`, escape(block.small))
    }
    if ('heading' in block) {
      const title = `<h2 style="margin:0 0 8px;font-size:17px;line-height:24px;color:${text}">${escape(block.heading)}</h2>`
      const steps = (block.steps ?? []).map(
        (step, i) =>
          `<tr><td width="28" valign="top" style="padding:0 12px 12px 0"><div style="width:28px;height:28px;border-radius:14px;background:${accent};color:${inkOn(accent)};font-size:14px;line-height:28px;font-weight:700;text-align:center">${i + 1}</div></td><td valign="top" style="padding:1px 0 12px;font-size:16px;line-height:25px">${escape(step)}</td></tr>`,
      )
      return (
        `<div style="margin:24px 0 0;padding:24px 0 0;border-top:1px solid ${line}">${title}` +
        (block.text ? p('margin-bottom:8px', escape(block.text)) : '') +
        (steps.length > 0
          ? `<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin:12px 0 0">${steps.join('')}</table>`
          : '') +
        '</div>'
      )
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
    return p('margin-bottom:8px', a(block.url, block.link))
  })

  const { signature } = mail
  const signed = letter.signed && signature
  const portrait = brand.portrait
    ? `<td width="56" valign="middle" style="padding:0 14px 0 0">${image(brand.portrait, 56, '', 'object-fit:cover;border-radius:28px')}</td>`
    : ''
  if (signed) {
    html.push(
      `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:28px 0 0"><tr>${portrait}<td valign="middle" style="font-size:16px;line-height:24px">${escape(signature.farewell)}<br><strong>${escape(signature.name)}</strong></td></tr></table>`,
    )
  }

  const plain = letter.blocks.map((block) => {
    if ('heading' in block) {
      const steps = (block.steps ?? []).map((step, i) => `${i + 1}. ${step}`)
      return [block.heading, ...(block.text ? [block.text] : []), ...steps].join('\n')
    }
    if ('text' in block) return block.text
    if ('small' in block) return block.small
    if ('code' in block) return block.code
    if ('when' in block) {
      const { day, hours, zone } = block.when
      return `${day}\n${hours}\n${zone}`
    }
    return `${'button' in block ? block.button : block.link}: ${block.url}`
  })
  const footer = letter.signed && mail.footer ? [mail.footer] : []
  const policy = letter.signed ? privacy.policyUrl : ''

  const head =
    `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px"><tr>` +
    // Some programs do not draw .svg, and an empty box is worse than none.
    (brand.logo && !brand.logo.endsWith('.svg')
      ? `<td width="40" style="padding:0 12px 0 4px">${image(brand.logo, 40, '')}</td>`
      : '') +
    `<td style="font-size:16px;line-height:22px;font-weight:700;color:${primary}">${escape(brand.discreetName)}</td></tr></table>`
  const foot = [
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
      ...footer,
      ...(policy ? [`Política de privacidad: ${policy}`] : []),
    ].join('\n\n'),
    html:
      `<!doctype html><html lang="${escape(settings.locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${escape(letter.subject)}</title></head>` +
      `<body style="margin:0;padding:24px 12px 32px;background:${background};color:${text};font-family:${font};-webkit-text-size-adjust:100%">${preview}` +
      `<div style="max-width:560px;margin:0 auto">${head}` +
      `<div style="padding:28px 24px;background:${surface};border-radius:16px"><h1 style="margin:0 0 12px;font-size:24px;line-height:31px;color:${primary}">${escape(letter.title)}</h1>${html.join('')}</div>` +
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

/** Black or white, whichever reads better over a colour. */
function inkOn(color: string): string {
  const [r, g, b] = channels(color).map((c) => {
    const part = c / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.179 ? '#1d1d1b' : '#ffffff'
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

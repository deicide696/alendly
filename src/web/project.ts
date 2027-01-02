import type { PublicProject } from '../shared/api.ts'

/** The Worker writes it inside the page: see src/worker/page.ts. Only `me` changes, on signing in. */
export const project = JSON.parse(document.getElementById('project')!.textContent!) as PublicProject

export const { locale } = project.settings

export const myTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

/** How the link to WhatsApp says it, also in the middle of a sentence. */
export const whatsappLabel = project.settings.support.whatsappLabel
export const whatsappWords = whatsappLabel.charAt(0).toLowerCase() + whatsappLabel.slice(1)

export function whatsappUrl(message = project.settings.support.whatsappMessage): string | null {
  const { whatsapp } = project.settings.support
  return whatsapp ? whatsappTo(whatsapp, message) : null
}

/** `number` with its country, only digits. */
export function whatsappTo(number: string, message: string): string {
  return `https://wa.me/${number}${message ? `?text=${encodeURIComponent(message)}` : ''}`
}

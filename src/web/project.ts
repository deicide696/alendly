import type { PublicProject } from '../shared/api.ts'

/** The Worker writes it inside the page: see src/worker/page.ts. Only `me` changes, on signing in. */
export const project = JSON.parse(document.getElementById('project')!.textContent!) as PublicProject

export const { locale } = project.settings

export const myTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

export function whatsappUrl(): string | null {
  const { whatsapp, whatsappMessage } = project.settings.support
  if (!whatsapp) return null
  const text = whatsappMessage ? `?text=${encodeURIComponent(whatsappMessage)}` : ''
  return `https://wa.me/${whatsapp}${text}`
}

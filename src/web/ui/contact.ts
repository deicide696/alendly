import { locale } from '../project.ts'

/** How many numbers a phone has at least, when it says no country. */
const LOCAL = locale.endsWith('-CO') ? 10 : 7

export const isEmail = (text: string) => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(text.trim())

export function isPhone(text: string): boolean {
  const digits = text.replaceAll(/\D/g, '').length
  const least = text.trim().startsWith('+') ? 8 : LOCAL
  return /^\+?[\d\s()-]{7,20}$/.test(text.trim()) && digits >= least
}

/** With its country, as WhatsApp asks for it. `null` when nobody can tell which one it is. */
export function withCountry(phone: string): string | null {
  const digits = phone.replaceAll(/\D/g, '')
  if (phone.trim().startsWith('+')) return digits
  if (!locale.endsWith('-CO')) return null
  if (digits.length === LOCAL) return `57${digits}`
  return digits.length === LOCAL + 2 && digits.startsWith('57') ? digits : null
}

export const PHONE_ERROR = `El celular debe tener ${LOCAL} números. Si es de otro país, empieza con + y su código.`

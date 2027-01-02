/** How many numbers a phone has at least, when it says no country. */
export const localDigits = (locale: string) => (locale.endsWith('-CO') ? 10 : 7)

/** With its country, as WhatsApp asks for it. `null` when nobody can tell which one it is. */
export function withCountry(phone: string, locale: string): string | null {
  const digits = phone.replaceAll(/\D/g, '')
  if (phone.trim().startsWith('+')) return digits
  if (!locale.endsWith('-CO')) return null
  const local = localDigits(locale)
  if (digits.length === local) return `57${digits}`
  return digits.length === local + 2 && digits.startsWith('57') ? digits : null
}

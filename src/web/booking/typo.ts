const KNOWN = [
  'gmail.com',
  'hotmail.com',
  'hotmail.es',
  'outlook.com',
  'outlook.es',
  'yahoo.com',
  'yahoo.es',
  'icloud.com',
  'live.com',
]
/** Real ones that look like a mistake of the others. */
const REAL = ['mail.com', 'ymail.com', 'email.com', 'me.com', 'msn.com', 'gmx.com']

/**
 * The confirmation only goes by e-mail, so a slip in the address loses the appointment without a
 * word. Returns the address that was probably meant, or nothing.
 */
export function meantEmail(email: string): string | null {
  const [name, domain, ...rest] = email.trim().toLowerCase().split('@')
  if (!name || !domain || rest.length > 0 || [...KNOWN, ...REAL].includes(domain)) return null
  const [near] = KNOWN.map((known) => ({ known, far: distance(domain, known) })).sort(
    (a, b) => a.far - b.far,
  )
  return near!.far <= 2 ? `${name}@${near!.known}` : null
}

/** How many letters have to change, counting two that swapped places as one. */
function distance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + change)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, rows[i - 2]![j - 2]! + 1)
      }
      rows[i]![j] = best
    }
  }
  return rows[a.length]![b.length]!
}

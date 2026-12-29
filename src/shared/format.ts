/** Dates as people read them, always in a named time zone. */

export function formatDay(at: number, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
    .format(at)
    .replace(/^(\S+), /, '$1 ')
}

export function formatWeekday(at: number, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone, weekday: 'long' }).format(at)
}

/** With hard spaces, so "8:00 a. m." never breaks in two lines. */
export function formatTime(at: number, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' })
    .format(at)
    .replaceAll(/\s/g, '\u00a0')
}

/** "hora de Colombia", as people say it: nobody asks for the standard one. */
export function formatZone(at: number, timeZone: string, locale: string): string {
  const name = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'longGeneric' })
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')?.value
  return name?.replace('hora estándar', 'hora') ?? timeZone
}

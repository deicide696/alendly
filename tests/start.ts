/** Monday, 4 January 2027, 7:00 a. m. in Bogotá. */
export const START = Date.parse('2027-01-04T12:00:00Z')
export const MIN = 60_000

/** 2027-01-08 (Friday) at the given hour of Bogotá. */
export function friday(hour: string): number {
  return Date.parse(`2027-01-08T${hour}:00-05:00`)
}

import { expect, test } from 'vitest'
import { meantEmail } from '../src/web/booking/typo.ts'

test('catches a slip in a well-known address and leaves the rest alone', () => {
  expect(meantEmail('marta@gmial.com')).toBe('marta@gmail.com')
  expect(meantEmail('marta@gmail.con')).toBe('marta@gmail.com')
  expect(meantEmail('marta@hotmal.com')).toBe('marta@hotmail.com')
  for (const right of ['marta@gmail.com', 'marta@ymail.com', 'marta@consultorio.co', 'marta', '']) {
    expect(meantEmail(right)).toBeNull()
  }
})

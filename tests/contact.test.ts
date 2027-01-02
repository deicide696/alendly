import { expect, test, vi } from 'vitest'

vi.mock('../src/web/project.ts', () => ({ locale: 'es-CO' }))
const { isEmail, isPhone } = await import('../src/web/ui/contact.ts')

test('says what is missing before sending it', () => {
  for (const right of ['ana@correo.com', ' ana.ruiz+citas@mail.correo.co ']) {
    expect(isEmail(right)).toBe(true)
  }
  for (const wrong of ['', 'ana', 'ana@correo', 'ana@@correo.com', 'ana ruiz@correo.com']) {
    expect(isEmail(wrong)).toBe(false)
  }
  for (const right of ['300 000 0001', '(300) 000-0001', '+34 600 000 001', '+57 300 000 0001']) {
    expect(isPhone(right)).toBe(true)
  }
  for (const wrong of ['', '300 000', 'llámame', '+57']) expect(isPhone(wrong)).toBe(false)
})

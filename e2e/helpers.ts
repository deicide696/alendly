import { expect, type Page } from '@playwright/test'

/** The session of the professional, saved by setup.ts. */
export const HOST = 'test-results/host.json'

export interface Mail {
  to: string
  subject: string
  text: string
}

export async function mails(to: string): Promise<Mail[]> {
  const all = (await (await fetch('http://localhost:8788/mails')).json()) as Mail[]
  return all.filter((mail) => mail.to === to)
}

/** Waits for the next e-mail to somebody, as they would with their inbox open. */
export async function nextMail(
  to: string,
  subject: RegExp,
  act: () => Promise<void>,
): Promise<Mail> {
  const matching = async () => (await mails(to)).filter((mail) => subject.test(mail.subject))
  const before = (await matching()).length
  await act()
  await expect.poll(async () => (await matching()).length).toBeGreaterThan(before)
  return (await matching()).at(-1)!
}

/** Goes to the Google of the tests and comes back as one of its people. */
export async function asGoogle(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Continuar con Google' }).click()
  await page.getByRole('link', { name }).click()
}

/** `to` may be the phone they booked with: the code goes to the same mailbox. */
export async function signIn(page: Page, email: string, to = email): Promise<void> {
  await page.getByRole('textbox', { name: 'Correo o celular' }).fill(to)
  const mail = await nextMail(email, /es tu código/, () =>
    page.getByRole('button', { name: 'Enviarme un código' }).click(),
  )
  await page.getByRole('textbox', { name: 'Código' }).fill(mail.subject.split(' ')[0]!)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
}

export async function pickTime(page: Page, index = 0): Promise<string> {
  const time = page.locator('.times li button').nth(index)
  const text = await time.innerText()
  await time.click()
  return text
}

export async function bookAsNew(
  page: Page,
  email: string,
  phone = '300 000 0001',
): Promise<{ time: string; link: string }> {
  await page.goto('/')
  await page.getByRole('button', { name: /Primera cita/ }).click()
  const time = await pickTime(page)
  await page.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Marta Prueba')
  await page.getByRole('textbox', { name: 'Correo' }).fill(email)
  await page.getByRole('textbox', { name: 'Celular' }).fill(phone)
  await page.getByRole('checkbox', { name: /^Autorizo/ }).check()
  const mail = await nextMail(email, /^Tu cita con/, () =>
    page.getByRole('button', { name: 'Reservar cita' }).click(),
  )
  await expect(page.getByRole('heading', { name: 'Revisa tu correo' })).toBeVisible()
  return { time, link: mail.text.match(/http\S+\/cita#\S+/)![0] }
}

import { expect, type Browser, type Page } from '@playwright/test'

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
    page.getByRole('button', { name: 'Enviar código' }).click(),
  )
  // The sixth digit is enough to enter.
  await page.getByRole('textbox', { name: 'Código' }).fill(mail.subject.split(' ')[0]!)
}

/**
 * Free hours counted from the first one there is, day after day: late in the afternoon, or once the
 * other tests have booked theirs, the first day may have one or two left.
 */
export async function pickTime(page: Page, index = 0): Promise<string> {
  const times = page.locator('.times li button')
  await expect(times).not.toHaveCount(0)
  for (let left = index; ;) {
    const count = await times.count()
    if (left < count) {
      const text = await times.nth(left).innerText()
      await times.nth(left).click()
      return text
    }
    left -= count
    // On a phone the free days go in one line; on a computer, in the month.
    const nextDay = page
      .locator(':is(.strip, .days) button[aria-pressed="true"] ~ button:enabled')
      .filter({ visible: true })
      .first()
    if ((await nextDay.count()) === 0) {
      await page.getByRole('button', { name: 'Mes siguiente' }).click()
    } else {
      await nextDay.click()
    }
    await expect(times).not.toHaveCount(0)
  }
}

let connections = 0

export async function bookAsNew(
  page: Page,
  email: string,
  phone = '300 000 0001',
  minor?: string,
): Promise<{ time: string; link: string }> {
  // Each one from their own connection: the agenda stops whoever books too many from one.
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `192.0.2.${++connections}` })
  await page.goto('/')
  const time = await pickTime(page)
  await page.getByRole('textbox', { name: 'Tu nombre' }).fill('Marta Prueba')
  await page.getByRole('textbox', { name: 'Tu correo' }).fill(email)
  await page.getByRole('textbox', { name: 'Tu celular' }).fill(phone)
  if (minor) {
    await page.getByText('La primera cita es para un menor de edad').click()
    await page.getByRole('textbox', { name: 'Nombre del menor' }).fill(minor)
    await page.getByRole('checkbox', { name: /^Soy su madre/ }).check()
  }
  await page.getByRole('checkbox', { name: /^Autorizo/ }).check()
  const mail = await nextMail(email, /^Tu cita: /, () =>
    page.getByRole('button', { name: 'Reservar cita' }).click(),
  )
  await expect(page.getByRole('heading', { name: 'Revisa tu correo' })).toBeVisible()
  return { time, link: mail.text.match(/http\S+\/cita#\S+/)![0] }
}

/** The one that opens a kind of appointment, as the professional copies it from the panel. */
export async function privateLink(
  browser: Browser,
  opens = 'Cita de seguimiento',
): Promise<string> {
  const panel = await browser.newPage({ storageState: HOST })
  await panel.goto('/panel#ajustes')
  const link = await panel
    .getByRole('textbox', { name: new RegExp(`^Privado: .*${opens}`) })
    .inputValue()
  await panel.close()
  return link
}

/** The same agenda, with `googleOnly` on in what the page is told. */
export async function onlyGoogle(page: Page): Promise<void> {
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    const body = (await response.text()).replace('"googleOnly":false', '"googleOnly":true')
    await route.fulfill({ response, body })
  })
}

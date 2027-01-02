import { expect, test, type Browser, type Page } from '@playwright/test'
import { asGoogle, bookAsNew, HOST, nextMail, pickTime, signIn } from './helpers.ts'

const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const nameField = (page: Page) => page.getByRole('textbox', { name: 'Tu nombre' })

async function privateLink(browser: Browser): Promise<string> {
  const panel = await browser.newPage({ storageState: HOST })
  await panel.goto('/panel#ajustes')
  const link = await panel
    .getByRole('textbox', { name: /^Privado/ })
    .first()
    .inputValue()
  await panel.close()
  return link
}

test('una persona nueva entra con Google y solo da su celular', async ({ page }) => {
  await page.goto('/')
  await pickTime(page)
  const when = await page.locator('.when').innerText()
  await asGoogle(page, 'Marta')

  // Back at the same step, with the same time.
  await expect(title(page, 'Tus datos')).toBeVisible()
  expect(await page.locator('.when').innerText()).toBe(when)
  await expect(nameField(page)).toHaveValue('Marta Nuñez Prueba')
  await expect(page.getByText('ma•••@example.com')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Tu correo' })).toHaveCount(0)
  expect(page.url()).not.toMatch(/code=|state=/)
  await page.getByRole('textbox', { name: 'Tu celular' }).fill('300 000 0101')
  await page.getByRole('checkbox', { name: /^Autorizo/ }).check()
  await page.getByRole('button', { name: 'Reservar cita' }).click()
  await expect(title(page, 'Tu cita está confirmada')).toBeVisible()

  // Asked once, and then the device knows them.
  await page.getByRole('button', { name: 'Sí, recordarme' }).click()
  await expect(page.getByText('Listo. Puedes cambiarlo en')).toBeVisible()
  await page.goto('/')
  await expect(title(page, 'Hola, Marta')).toBeVisible()
  await expect(page.getByText('podrás reservar otra')).toBeVisible()
  await page.goto('/citas')
  await page.getByRole('button', { name: 'Salir de este dispositivo' }).click()
  await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeVisible()
  await page.goto('/')
  await expect(title(page, 'Reserva tu cita')).toBeVisible()
})

test('quien vuelve entra con su celular y solo confirma sus datos', async ({ page }) => {
  const email = 'vuelve@example.com'
  const { link } = await bookAsNew(page, email, '300 000 0202')
  await page.goto(link)
  await page.getByRole('button', { name: 'Cancelar la cita' }).click()
  await nextMail(email, /^Cita cancelada/, () =>
    page.getByRole('button', { name: 'Sí, cancelar la cita' }).click(),
  )

  await page.goto('/')
  await page.getByRole('button', { name: 'Ingresar sin Google' }).click()
  await signIn(page, email, '3000000202')
  await expect(title(page, 'Hola, Marta')).toBeVisible()
  await pickTime(page)
  await expect(title(page, 'Confirma tus datos')).toBeVisible()
  await expect(page.getByText('Celular ••• 0202')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)

  await page.getByRole('button', { name: 'Cambiar' }).click()
  await expect(nameField(page)).toHaveValue('Marta Prueba')
  await nameField(page).fill('Marta Cambiada')
  await page.getByRole('button', { name: 'Reservar cita' }).click()
  await expect(title(page, 'Tu cita está confirmada')).toBeVisible()
  await page.goto('/citas')
  await expect(page.getByRole('link', { name: 'Mover la cita' })).toHaveCount(1)
})

test('«Usar otra cuenta» cierra y deja escribir los datos de otra persona', async ({ page }) => {
  await page.goto('/?tipo=primera-cita')
  await pickTime(page)
  await asGoogle(page, 'Laura')
  await expect(page.getByText('pr•••@example.com')).toBeVisible()
  await page.getByRole('button', { name: 'Usar otra cuenta' }).click()
  await expect(page.getByRole('textbox', { name: 'Tu correo' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeVisible()
})

test('si Google no garantiza el correo, solo ahorra escribirlo', async ({ page }) => {
  await page.goto('/?tipo=primera-cita')
  await pickTime(page)
  await asGoogle(page, 'Julián')
  await expect(nameField(page)).toHaveValue('Julián Prueba')
  await expect(page.getByRole('textbox', { name: 'Tu correo' })).toHaveValue('julian@example.org')
})

test('quien se arrepiente en Google vuelve a donde estaba', async ({ page }) => {
  await page.goto('/?tipo=primera-cita')
  await pickTime(page)
  const where = page.url()
  await asGoogle(page, 'Cancelar')
  await expect(title(page, 'Tus datos')).toBeVisible()
  expect(page.url()).toBe(where)
})

test('el enlace privado no se pierde al ir a Google y volver', async ({ page, browser }) => {
  const link = await privateLink(browser)
  await page.goto(link)
  await asGoogle(page, 'Laura')
  await expect(page.getByRole('button', { name: /Cita de seguimiento/ })).toBeVisible()
  expect(page.url()).toBe(link)
})

test('quien ya viene encuentra su horario de siempre, sin el enlace privado', async ({
  page,
  browser,
}) => {
  await page.goto(await privateLink(browser))
  await signIn(page, 'semanal@example.com')
  await expect(page.getByRole('button', { name: /Cita de seguimiento/ })).toBeVisible()
  const weekday = await page.evaluate(bookTwoWeeks, page.url().split('#')[1]!)

  await page.goto('/')
  await expect(title(page, 'Hola, Semana')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Primera cita' })).toHaveCount(0)
  const usual = page.locator('.usual')
  await expect(usual).toContainText('Cita de seguimiento')
  await usual.getByRole('button', { name: weekday }).first().click()
  await expect(title(page, 'Confirma tus datos')).toBeVisible()
  await page.getByRole('button', { name: 'Reservar cita' }).click()
  await expect(title(page, 'Tu cita está confirmada')).toBeVisible()

  // A visit that ends meanwhile leaves the page of anybody, and it works.
  await page.goto('/')
  await expect(title(page, 'Hola, Semana')).toBeVisible()
  await page.context().addCookies([{ name: 'alendly_visitor', value: 'x', url: page.url() }])
  await page.getByRole('button', { name: 'Cita para dos' }).click()
  await expect(title(page, 'Reserva tu cita')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Primera cita' })).toBeVisible()
  await pickTime(page)
  await expect(title(page, 'Tus datos')).toBeVisible()
})

/** Two appointments a week apart, as somebody who comes every week. Says which day. */
async function bookTwoWeeks(privateToken: string): Promise<string> {
  const post = async (path: string, body: object) => {
    const headers = { 'content-type': 'application/json' }
    const answer = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(await answer.text())
    return answer.json()
  }
  const { settings } = JSON.parse(document.getElementById('project')!.textContent!)
  const timeZone = 'America/Bogota'
  const kind = { eventType: 'seguimiento', timeZone, privateToken }
  const { days } = await post('/api/slots', {
    ...kind,
    month: new Date().toISOString().slice(0, 7),
  })
  const free = Object.values(days).flat() as number[]
  const week = 7 * 86_400_000
  const first = free.find((at) => [1, 2].every((weeks) => free.includes(at + weeks * week)))!
  for (const startsAt of [first, first + week]) {
    await post('/api/bookings', {
      ...kind,
      startsAt,
      idempotencyKey: crypto.randomUUID(),
      person: { name: 'Semana Prueba', phone: '3000000303' },
      consentVersion: settings.privacy.consentVersion,
    })
  }
  return new Intl.DateTimeFormat('es-CO', { timeZone, weekday: 'long' }).format(first)
}

/** The same agenda, with `googleOnly` on in what the page is told. */
async function onlyGoogle(page: Page): Promise<void> {
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    const body = (await response.text()).replace('"googleOnly":false', '"googleOnly":true')
    await route.fulfill({ response, body })
  })
}

test.describe('solo con Google', () => {
  test.beforeEach(({ page }) => onlyGoogle(page))

  test('nadie escribe sus datos antes de entrar', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ingresar sin Google' })).toHaveCount(0)
    await pickTime(page)
    await expect(title(page, 'Entra para reservar')).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveCount(0)
    await expect(page.getByText('¿No usas Google?')).toBeVisible()
    const when = await page.locator('.when').innerText()
    await asGoogle(page, 'Laura')
    await expect(title(page, 'Tus datos')).toBeVisible()
    expect(await page.locator('.when').innerText()).toBe(when)
    await page.getByRole('button', { name: 'Usar otra cuenta' }).click()
    await expect(title(page, 'Entra para reservar')).toBeVisible()
  })

  test('si esa cuenta no sirve, Google deja escoger otra', async ({ page }) => {
    await page.route('**/google/sign-in/finish', (route) =>
      route.fulfill({ status: 403, json: { error: 'account_not_trusted' } }),
    )
    await page.goto('/citas')
    await asGoogle(page, 'Julián')
    await expect(page.getByText('Entra con otra cuenta')).toBeVisible()
    const asked = page.waitForRequest('**/google/sign-in')
    await page.getByRole('button', { name: 'Continuar con Google' }).click()
    expect((await asked).postDataJSON()).toMatchObject({ choose: true })
  })

  test('sus citas y el enlace privado también piden la cuenta', async ({ page, browser }) => {
    for (const url of ['/citas', await privateLink(browser), '/?entrar']) {
      await page.goto('about:blank')
      await page.goto(url)
      await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeVisible()
      await expect(page.getByRole('textbox')).toHaveCount(0)
    }
  })
})

test.describe('dentro de Instagram', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0',
  })
  test('si solo se entra con Google, dice dónde abrir la página', async ({ page }) => {
    await onlyGoogle(page)
    await page.goto('/')
    await expect(page.getByText('Abre esta página en Safari o en Chrome.')).toBeVisible()
    await pickTime(page)
    await expect(title(page, 'Entra para reservar')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copiar el enlace' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continuar con Google' })).toHaveCount(0)
  })

  test('Google no se ofrece, porque ahí no funciona', async ({ page }) => {
    await page.goto('/citas')
    await expect(page.getByRole('textbox', { name: 'Correo o celular' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continuar con Google' })).toHaveCount(0)
    await page.goto('/panel')
    await expect(page.getByText('Abre esta página en Safari o en Chrome.')).toBeVisible()
  })
})

import { expect, test, type Page } from '@playwright/test'
import { asGoogle, bookAsNew, HOST, nextMail, pickTime, signIn } from './helpers.ts'

const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const nameField = (page: Page) => page.getByRole('textbox', { name: 'Nombre', exact: true })

test('una persona nueva entra con Google y solo da su celular', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /Primera cita/ }).click()
  await pickTime(page)
  const when = await page.locator('.when').innerText()
  await asGoogle(page, 'Marta')

  // Back at the same step, with the same time.
  await expect(title(page, 'Tus datos')).toBeVisible()
  expect(await page.locator('.when').innerText()).toBe(when)
  await expect(nameField(page)).toHaveValue('Marta Nuñez Prueba')
  await expect(page.getByText('ma•••@example.com')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Correo' })).toHaveCount(0)
  expect(page.url()).not.toMatch(/code=|state=/)
  await page.getByRole('textbox', { name: 'Celular' }).fill('300 000 0101')
  await page.getByRole('checkbox', { name: /^Autorizo/ }).check()
  await page.getByRole('button', { name: 'Reservar cita' }).click()
  await expect(title(page, 'Tu cita está confirmada')).toBeVisible()

  // Asked once, and then the device knows them.
  await page.getByRole('button', { name: 'Sí, recordarme' }).click()
  await expect(page.getByText('La próxima vez solo confirmas tus datos.')).toBeVisible()
  await page.goto('/')
  await expect(title(page, 'Hola, Marta')).toBeVisible()
  await expect(page.getByText('Podrás reservar otra')).toBeVisible()
  await page.goto('/citas')
  await expect(page.getByText('Este dispositivo te recuerda.')).toBeVisible()
  await page.getByRole('button', { name: 'Olvidar este dispositivo' }).click()
  await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeVisible()
  await page.goto('/')
  await expect(title(page, 'Reserva tu cita')).toBeVisible()
})

test('quien vuelve entra con su celular y solo confirma sus datos', async ({ page }) => {
  const email = 'vuelve@example.com'
  const { link } = await bookAsNew(page, email, '300 000 0202')
  await page.goto(link)
  await page.getByRole('button', { name: 'Cancelar' }).click()
  await nextMail(email, /^Cita cancelada/, () =>
    page.getByRole('button', { name: 'Sí, cancelar' }).click(),
  )

  await page.goto('/')
  await page.getByRole('button', { name: 'Entra y solo confirma tus datos' }).click()
  await signIn(page, email, '3000000202')
  await expect(title(page, 'Hola, Marta')).toBeVisible()
  await page.getByRole('button', { name: /Primera cita/ }).click()
  await pickTime(page)
  await expect(title(page, 'Confirma tus datos')).toBeVisible()
  await expect(page.getByText('Celular ••• 0202')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)

  await page.getByRole('button', { name: 'Cambiar' }).click()
  await expect(nameField(page)).toHaveValue('Marta Prueba')
  await nameField(page).fill('Marta Cambiada')
  await page.getByRole('button', { name: 'Confirmar cita' }).click()
  await expect(title(page, 'Tu cita está confirmada')).toBeVisible()
  await page.getByRole('button', { name: 'Ahora no' }).click()
  await expect(page.getByText('¿Te recordamos')).toHaveCount(0)
  await page.getByRole('link', { name: 'Ver mis citas' }).click()
  await expect(page.getByRole('link', { name: 'Mover o cancelar' })).toHaveCount(1)
})

test('«No soy yo» cierra y deja escribir los datos de otra persona', async ({ page }) => {
  await page.goto('/?tipo=primera-cita')
  await pickTime(page)
  await asGoogle(page, 'Laura')
  await expect(page.getByText('pr•••@example.com')).toBeVisible()
  await page.getByRole('button', { name: 'No soy yo' }).click()
  await expect(page.getByRole('textbox', { name: 'Correo' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeVisible()
})

test('si Google no garantiza el correo, solo ahorra escribirlo', async ({ page }) => {
  await page.goto('/?tipo=primera-cita')
  await pickTime(page)
  await asGoogle(page, 'Julián')
  await expect(page.getByText('Trajimos tu nombre y tu correo de Google.')).toBeVisible()
  await expect(nameField(page)).toHaveValue('Julián Prueba')
  await expect(page.getByRole('textbox', { name: 'Correo' })).toHaveValue('julian@example.org')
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
  const panel = await browser.newPage({ storageState: HOST })
  await panel.goto('/panel#ajustes')
  const link = await panel.getByRole('textbox', { name: /^Privado/ }).inputValue()
  await panel.close()
  await page.goto(link)
  await asGoogle(page, 'Laura')
  await expect(page.getByRole('button', { name: /Cita de seguimiento/ })).toBeVisible()
  expect(page.url()).toBe(link)
})

test.describe('dentro de Instagram', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0',
  })
  test('Google no se ofrece, porque ahí no funciona', async ({ page }) => {
    await page.goto('/citas')
    await expect(page.getByRole('textbox', { name: 'Correo o celular' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continuar con Google' })).toHaveCount(0)
    await page.goto('/panel')
    await expect(page.getByText('Abre esta página en Safari o en Chrome.')).toBeVisible()
  })
})

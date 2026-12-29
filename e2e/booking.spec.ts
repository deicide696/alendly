import { expect, test } from '@playwright/test'
import { bookAsNew, HOST, mails, nextMail, pickTime, signIn } from './helpers.ts'

test('la página lleva los colores y las letras de la marca', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', /^Georgia/)
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(244, 242, 236)')
})

test('una persona nueva reserva, mueve y cancela @computador', async ({ page }, { project }) => {
  const email = `marta-${project.name}@example.com`
  const { time, link } = await bookAsNew(page, email)

  await page.goto(link)
  await expect(page.locator('.when')).toContainText(time)
  await expect(page.getByRole('link', { name: 'Entrar a la videollamada' })).toHaveAttribute(
    'href',
    /^https:\/\/meet\.google\.com\//,
  )

  await page.getByRole('button', { name: 'Cambiar la hora' }).click()
  const newTime = await pickTime(page, 3)
  expect(newTime).not.toBe(time)
  await nextMail(email, /cambió/, () => page.getByRole('button', { name: 'Mover la cita' }).click())
  await expect(page.getByText('Tu cita tiene nueva hora.')).toBeVisible()
  await expect(page.locator('.when')).toContainText(newTime)

  await page.getByRole('button', { name: 'Cancelar la cita' }).click()
  await nextMail(email, /^Cita cancelada/, () =>
    page.getByRole('button', { name: 'Sí, cancelar' }).click(),
  )
  await expect(page.getByRole('heading', { name: 'Esta cita está cancelada' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Esta cita está cancelada' })).toBeVisible()
})

test('«Atrás» vuelve un paso y lo escrito no se pierde', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /Primera cita/ }).click()
  await pickTime(page)
  await page.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Marta Prueba')
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Elige el día y la hora' })).toBeVisible()
  await pickTime(page, 1)
  await expect(page.getByRole('textbox', { name: 'Nombre', exact: true })).toHaveValue(
    'Marta Prueba',
  )
  await page.goBack()
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Reserva tu cita' })).toBeVisible()
})

test('no deja reservar sin la autorización', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /Primera cita/ }).click()
  await pickTime(page)
  await page.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Marta Prueba')
  await page.getByRole('textbox', { name: 'Correo' }).fill('sin-permiso@example.com')
  await page.getByRole('textbox', { name: 'Celular' }).fill('3000000001')
  const consent = page.getByRole('checkbox', { name: /^Autorizo/ })
  await expect(consent).not.toBeChecked()
  await page.getByRole('button', { name: 'Reservar cita' }).click()
  await expect(page.getByRole('heading', { name: 'Tus datos' })).toBeVisible()
  expect(await mails('sin-permiso@example.com')).toHaveLength(0)
})

test('si alguien toma la hora antes, ofrece elegir otra', async ({ page, context }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /Primera cita/ }).click()
  const time = await pickTime(page)
  const other = await context.newPage()
  expect((await bookAsNew(other, 'rapida@example.com')).time).toBe(time)
  await other.close()

  await page.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Lenta Prueba')
  await page.getByRole('textbox', { name: 'Correo' }).fill('lenta@example.com')
  await page.getByRole('textbox', { name: 'Celular' }).fill('3000000002')
  await page.getByRole('checkbox', { name: /^Autorizo/ }).check()
  await page.getByRole('button', { name: 'Reservar cita' }).click()
  await expect(page.getByText('Ese horario ya no está libre.')).toBeVisible()
  await page.getByRole('button', { name: 'Elegir otro horario' }).click()
  await expect(page.locator('.times').getByRole('button', { name: time, exact: true })).toHaveCount(
    0,
  )
})

test('quien ya viene reserva con el enlace privado sin escribir sus datos', async ({
  page,
  browser,
}) => {
  await bookAsNew(page, 'conocida@example.com')
  const panel = await browser.newPage({ storageState: HOST })
  await panel.goto('/panel#ajustes')
  const link = await panel.getByRole('textbox', { name: /^Privado/ }).inputValue()
  await panel.close()

  await page.goto(link)
  await signIn(page, 'conocida@example.com')
  await expect(page.getByRole('heading', { name: 'Hola, Marta' })).toBeVisible()
  await page.getByRole('button', { name: /Cita de seguimiento/ }).click()
  await pickTime(page)
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await page.getByRole('button', { name: 'Confirmar cita' }).click()
  await expect(page.getByRole('heading', { name: 'Tu cita está confirmada' })).toBeVisible()
  await page.getByRole('link', { name: 'Ver mis citas' }).click()
  await expect(page.getByRole('link', { name: 'Mover o cancelar' })).toHaveCount(2)
})

test('un enlace incompleto lo dice, y no muestra nada de nadie', async ({ page }) => {
  await page.goto('/cita#algo')
  await expect(page.getByText('No encontramos esta cita.')).toBeVisible()
  await page.goto('/privado')
  await expect(
    page.getByRole('heading', { name: 'A este enlace le falta una parte' }),
  ).toBeVisible()
})

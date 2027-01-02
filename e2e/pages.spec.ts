import { expect, test, type Page } from '@playwright/test'
import { bookAsNew, nextMail, pickTime, privateLink, signIn } from './helpers.ts'

const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })

test('otro servicio tiene su página, y la principal no lo menciona', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Primera cita' })).toBeVisible()
  await expect(page.getByText(/equipo/i)).toHaveCount(0)

  await page.goto('/equipos')
  await expect(page.getByRole('heading', { name: 'Primera sesión de equipo' })).toBeVisible()
  await expect(page.getByText('Primera cita')).toHaveCount(0)
  await pickTime(page)
  await expect(title(page, 'Tus datos')).toBeVisible()
  await expect(page.getByText('Primera sesión de equipo')).toBeVisible()
  await expect(page.getByText('menor de edad')).toHaveCount(0)

  await page.goto('/otra')
  await expect(title(page, 'Esta página no existe')).toBeVisible()
})

test('quien ya vino por otro servicio sigue con él', async ({ page, browser }) => {
  await page.goto(await privateLink(browser, 'Seguimiento de equipo'))
  await signIn(page, 'equipo@example.com')
  await expect(page.getByRole('heading', { name: 'Seguimiento de equipo' })).toBeVisible()
  await pickTime(page)
  await page.getByRole('textbox', { name: 'Tu nombre' }).fill('Elena Prueba')
  await page.getByRole('textbox', { name: 'Tu celular' }).fill('300 000 0404')
  await page.getByRole('checkbox', { name: /^Autorizo/ }).check()
  await page.getByRole('button', { name: 'Reservar cita' }).click()
  await expect(title(page, 'Tu cita está confirmada')).toBeVisible()

  await page.goto('/equipos')
  await expect(title(page, 'Hola, Elena')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Seguimiento de equipo' })).toBeVisible()
  // On the main page it goes first, and she may begin the other as anybody would.
  await page.goto('/')
  const kinds = page.getByRole('group', { name: 'Tipo de cita' }).getByRole('button')
  await expect(kinds).toHaveText(['Seguimiento de equipo', 'Primera cita', 'Cita para dos'])
  await expect(kinds.first()).toHaveAttribute('aria-pressed', 'true')
  await kinds.nth(1).click()
  await pickTime(page)
  await expect(title(page, 'Confirma tus datos')).toBeVisible()
  await expect(page.getByText('menor de edad')).toBeVisible()
})

test('si es para un menor, se pregunta con la primera cita y después se sabe', async ({
  page,
  browser,
}) => {
  const email = 'tutora@example.com'
  await page.goto('/')
  await pickTime(page)
  await page.getByText('La primera cita es para un menor de edad').click()
  await expect(page.getByRole('textbox', { name: 'Nombre del menor' })).toBeVisible()

  await bookAsNew(page, email, '300 000 0505', 'Niña Prueba')
  await page.goto(await privateLink(browser))
  await signIn(page, email)
  await pickTime(page)
  await expect(title(page, 'Confirma tus datos')).toBeVisible()
  await expect(page.getByText('Cita para Niña Prueba')).toBeVisible()
  await expect(page.getByText('menor de edad')).toHaveCount(0)
  await page.getByRole('button', { name: 'Reservar cita' }).click()
  await expect(title(page, 'Tu cita está confirmada')).toBeVisible()
})

test('si cancela esa primera cita, no escribe otra vez el nombre del menor', async ({ page }) => {
  const email = 'cancela@example.com'
  const { link } = await bookAsNew(page, email, '300 000 0606', 'Niño Prueba')
  await page.goto(link)
  await page.getByRole('button', { name: 'Cancelar la cita' }).click()
  await nextMail(email, /^Cita cancelada/, () =>
    page.getByRole('button', { name: 'Sí, cancelar la cita' }).click(),
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Ingresar sin Google' }).click()
  await signIn(page, email)
  await pickTime(page)
  await expect(page.getByRole('textbox', { name: 'Nombre del menor' })).toHaveValue('Niño Prueba')
})

import { expect, test } from '@playwright/test'
import { bookAsNew, HOST, nextMail, pickTime } from './helpers.ts'

test.use({ storageState: HOST })

test('la profesional ve una cita, la mueve, la cancela y borra los datos', async ({ page }) => {
  await bookAsNew(page, 'panel@example.com')
  await page.goto('/panel')
  const card = page.getByRole('article').filter({ hasText: 'panel@example.com' })
  await expect(card.getByRole('heading', { name: 'Marta Prueba' })).toBeVisible()

  await card.getByRole('button', { name: 'Mover' }).click()
  const time = await pickTime(page, 2)
  await nextMail('panel@example.com', /^Nueva hora: /, () =>
    card.getByRole('button', { name: 'Mover la cita' }).click(),
  )
  await expect(card.locator('.when')).toContainText(time)

  await card.getByRole('button', { name: 'Cancelar' }).click()
  await nextMail('panel@example.com', /^Cita cancelada/, () =>
    card.getByRole('button', { name: 'Sí, cancelar' }).click(),
  )
  await expect(card.getByText('La cancelaste tú')).toBeVisible()
  await card.getByRole('button', { name: 'Borrar datos de esta persona' }).click()
  await card.getByRole('button', { name: 'Sí, borrar' }).click()
  await expect(page.getByRole('heading', { name: 'Datos borrados' })).toBeVisible()
  await expect(page.getByText('panel@example.com')).toHaveCount(0)
})

test('un día cerrado deja de ofrecerse', async ({ page }) => {
  const days = page.locator('.days button:enabled')
  const open = async () => {
    await page.goto('/?tipo=primera-cita')
    await page.getByRole('button', { name: 'Ver calendario' }).click()
    await expect(days.first()).toBeVisible()
  }
  await open()
  // On the last days of a month, the one to close is in the next.
  const monthEnds = (await days.count()) < 2
  const seeMonth = async () => {
    if (monthEnds) await page.getByRole('button', { name: 'Mes siguiente' }).click()
    await expect(days.first()).toBeVisible()
  }
  await seeMonth()
  const day = days.nth(1)
  const label = (await day.getAttribute('aria-label'))!
  await day.click()
  await pickTime(page)
  const at = new Date(Number(new URL(page.url()).searchParams.get('hora')))
  const date = new Date(at.getTime() - 5 * 3_600_000).toISOString().slice(0, 10)

  await page.goto('/panel#horario')
  await page.getByLabel('Fecha').fill(date)
  await page.getByRole('button', { name: 'Cerrar este día' }).click()
  await page.getByRole('button', { name: 'Guardar horario' }).click()
  await expect(page.getByText('Horario guardado.')).toBeVisible()

  await open()
  await seeMonth()
  await expect(
    page.locator('.days').getByRole('button', { name: label, exact: true }),
  ).toBeDisabled()
})

test('dejar de ofrecer un tipo de cita lo quita de la página', async ({ page }) => {
  const set = async (active: boolean) => {
    await page.goto('/panel#tipos')
    await page.getByRole('heading', { name: 'Cita para dos' }).click()
    const card = page.locator('details').filter({ hasText: 'Cita para dos' })
    await card.getByRole('checkbox', { name: 'Se puede reservar' }).setChecked(active)
    await card.getByRole('button', { name: 'Guardar' }).click()
    await expect(card.getByText('Guardado.')).toBeVisible()
    await page.goto('/')
    await expect(page.locator('.types').getByText('Primera cita')).toBeVisible()
  }
  await set(false)
  await expect(page.getByRole('button', { name: /Cita para dos/ })).toHaveCount(0)
  await set(true)
  await expect(page.getByRole('button', { name: /Cita para dos/ })).toBeVisible()
})

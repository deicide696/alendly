import { expect, test } from '@playwright/test'
import { asGoogle, HOST } from './helpers.ts'

test('la profesional entra al panel y conecta su calendario', async ({ page }) => {
  await page.goto('/panel')
  // Neither a password nor a code: only Google, and only an account that the file names.
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await asGoogle(page, 'Marta')
  await expect(page.getByText('Esa cuenta de Google no abre este panel')).toBeVisible()
  await asGoogle(page, 'Laura')
  await page.getByRole('link', { name: 'Conectar Google Calendar' }).click()
  await page.getByRole('link', { name: 'Permitir', exact: true }).click()
  await expect(page.getByText('Tu Google Calendar quedó conectado.')).toBeVisible()
  await page.context().storageState({ path: HOST })
})

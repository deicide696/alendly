import { expect, test } from '@playwright/test'
import { HOST, signIn } from './helpers.ts'

test('la profesional entra al panel y conecta su calendario', async ({ page }) => {
  await page.goto('/panel')
  await signIn(page, 'profesional@example.com')
  await page.getByRole('link', { name: 'Conectar Google Calendar' }).click()
  await page.getByRole('link', { name: 'Permitir', exact: true }).click()
  await expect(page.getByText('Tu Google Calendar quedó conectado.')).toBeVisible()
  await page.context().storageState({ path: HOST })
})

import { expect, test, type Page } from '@playwright/test'
import { nextMail, pickTime } from './helpers.ts'

/** What the page asks the Worker for from here on. */
function asked(page: Page): string[] {
  const paths: string[] = []
  page.on('request', (request) => {
    const { hostname, pathname } = new URL(request.url())
    if (hostname === 'localhost' && !/^\/(assets|brand)\//.test(pathname)) paths.push(pathname)
  })
  return paths
}

test('la página llega con todo, y pasar de mes no espera', async ({ page }) => {
  const paths = asked(page)
  await page.goto('/')
  await expect(page.locator('.times li button').first()).toBeVisible()
  // Thirty days ahead may be in the next month, or what is left of this one may be full already.
  await page.getByRole('button', { name: 'Ver calendario' }).click()
  const turn = page.getByRole('button', { name: /^Mes / }).and(page.locator(':enabled'))
  if ((await turn.count()) > 0) await turn.first().click()
  await expect(page.getByText('Buscando horas libres…')).toHaveCount(0)
  expect(paths).toEqual(['/', '/api/slots'])
})

test('si los horarios no llegan, lo dice y deja volver a intentar', async ({ page }) => {
  await page.clock.install()
  let answers = false
  await page.route('**/api/slots', (route) => (answers ? route.continue() : undefined))
  await page.goto('/?tipo=primera-cita')
  await expect(page.getByText('Buscando horas libres…')).toBeVisible()
  await page.clock.fastForward(15_000)
  await expect(page.getByText('La conexión está muy lenta.')).toBeVisible()
  answers = true
  await page.getByRole('button', { name: 'Volver a intentar' }).click()
  await expect(page.locator('.times li button').first()).toBeVisible()
})

test('al volver la conexión, sigue sola', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.locator('.times li button').first()).toBeVisible()
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Cita para dos' }).click()
  await expect(page.getByText('No hay conexión.')).toBeVisible()
  await context.setOffline(false)
  await expect(page.locator('.times li button').first()).toBeVisible()
})

test('si la comprobación de Cloudflare no carga la primera vez, igual se puede reservar', async ({
  page,
}, { repeatEachIndex }) => {
  await page.route('/', async (route) => {
    const response = await route.fetch()
    const body = await response.text()
    await route.fulfill({
      response,
      body: body.replace('"turnstileSiteKey":null', '"turnstileSiteKey":"prueba"'),
    })
  })
  let downloads = 0
  await page.route('https://challenges.cloudflare.com/**', (route) =>
    downloads++ === 0
      ? route.abort()
      : route.fulfill({
          contentType: 'text/javascript',
          body: `window.turnstile = {
            render(box, { callback }) { setTimeout(callback, 50, 'una prueba'); return '1' },
            reset() {},
            remove() {},
          }`,
        }),
  )

  const email = `conexion${repeatEachIndex}@example.com`
  await page.goto('/')
  await pickTime(page)
  await page.getByRole('textbox', { name: 'Tu nombre' }).fill('Marta Prueba')
  await page.getByRole('textbox', { name: 'Tu correo' }).fill(email)
  await page.getByRole('textbox', { name: 'Tu celular' }).fill('300 000 0303')
  await page.getByRole('checkbox', { name: /^Autorizo/ }).check()
  await expect.poll(() => downloads).toBe(1)
  const sent = page.waitForRequest('**/api/bookings')
  await nextMail(email, /^Tu cita: /, () =>
    page.getByRole('button', { name: 'Reservar cita' }).click(),
  )
  expect((await sent).postDataJSON()).toMatchObject({ turnstileToken: 'una prueba' })
  await expect(page.getByRole('heading', { name: 'Revisa tu correo' })).toBeVisible()
})

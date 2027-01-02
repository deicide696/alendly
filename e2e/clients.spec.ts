import { expect, test, type Browser, type Page } from '@playwright/test'
import { asGoogle, bookAsNew, HOST, onlyGoogle, pickTime } from './helpers.ts'

const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const inPanel = (page: Page, name: string) => page.getByRole('article').filter({ hasText: name })

async function openClients(browser: Browser): Promise<Page> {
  const panel = await browser.newPage({ storageState: HOST })
  await panel.goto('/panel#personas')
  await expect(title(panel, 'Clientes')).toBeVisible()
  return panel
}

async function addMany(panel: Page, lines: string[]): Promise<void> {
  await panel.getByRole('button', { name: 'Agregar varios' }).click()
  await panel.getByRole('textbox').fill(lines.join('\n'))
  await panel.getByRole('button', { name: /^Agregar/ }).click()
  await expect(title(panel, 'Clientes')).toBeVisible()
}

/** Without going to WhatsApp: what it would write, and to whom. */
async function messageFor(panel: Page, name: string): Promise<{ to: string; link: string }> {
  const button = inPanel(panel, name).getByRole('link', { name: 'Enviar su enlace por WhatsApp' })
  const url = new URL((await button.getAttribute('href'))!)
  const text = url.searchParams.get('text')!
  expect(text).toMatch(new RegExp(`^Hola, ${name.split(' ')[0]}\\.`))
  return { to: url.pathname.slice(1), link: text.match(/http\S+\/invitacion#\S+/)![0] }
}

test.describe('quien ya venía antes de la agenda', () => {
  test.beforeEach(({ page }) => onlyGoogle(page))

  test('entra con su enlace y nunca ve la primera cita', async ({ page, browser }) => {
    const panel = await openClients(browser)
    await addMany(panel, ['Inés Prueba, 300.000.0701', 'Hugo Prueba\t3000000702\thugo@example.com'])
    await expect(panel.getByText('Listo, son 2')).toBeVisible()
    const { to, link } = await messageFor(panel, 'Inés Prueba')
    expect(to).toBe('573000000701')

    await page.goto(link)
    await expect(title(page, 'Reserva tu próxima cita')).toBeVisible()
    await expect(page.getByText('Inés')).toHaveCount(0)
    await asGoogle(page, 'Inés')
    await expect(title(page, 'Hola, Inés')).toBeVisible()
    await expect(page.getByText('Cita de seguimiento')).toBeVisible()
    await expect(page.getByText('Primera cita')).toHaveCount(0)
    await pickTime(page)
    await expect(title(page, 'Confirma tus datos')).toBeVisible()
    await expect(page.getByText('Celular ••• 0701')).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveCount(0)
    await page.getByRole('checkbox', { name: 'Autorizo el uso de mis datos' }).check()
    await page.getByRole('button', { name: 'Reservar cita' }).click()
    await expect(title(page, 'Tu cita está confirmada')).toBeVisible()

    // The link was of one person, and it is used.
    await panel.reload()
    await expect(
      inPanel(panel, 'Inés Prueba').getByRole('link', { name: /Enviar su enlace/ }),
    ).toHaveCount(0)
    await page.context().clearCookies()
    await page.goto(link)
    await asGoogle(page, 'Hugo')
    await expect(page.getByText('Este enlace ya se usó con otra cuenta')).toBeVisible()
    await panel.close()
  })

  test('sin el enlace, le basta el correo que se anotó', async ({ page }) => {
    await page.goto('/')
    await asGoogle(page, 'Hugo')
    await expect(title(page, 'Hola, Hugo')).toBeVisible()
    await expect(page.getByText('Cita de seguimiento')).toBeVisible()
    await expect(page.getByText('Primera cita')).toHaveCount(0)
  })

  test('si no se encuentra su correo, no se le ofrece la primera cita', async ({ page }) => {
    await page.goto('/')
    await asGoogle(page, 'Laura')
    await expect(title(page, 'No encontramos tus citas')).toBeVisible()
    await expect(page.getByText('pr•••@example.com')).toBeVisible()
    await expect(page.getByText('Primera cita', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Pedir mi enlace por WhatsApp' })).toBeVisible()
    await page.getByRole('button', { name: 'Es mi primera cita' }).click()
    await expect(page.getByRole('button', { name: 'Primera cita' })).toBeVisible()
    await page.reload()
    await expect(title(page, 'Reserva tu cita')).toBeVisible()
  })

  test('el enlace de otra persona no se une a su cuenta sin preguntar', async ({
    page,
    browser,
  }) => {
    const panel = await openClients(browser)
    await panel.getByRole('button', { name: 'Agregar', exact: true }).click()
    await panel.getByRole('button', { name: 'Agregar', exact: true }).click()
    await expect(panel.getByText('Falta el nombre.')).toBeVisible()
    await expect(panel.getByText('Falta el celular o el correo.')).toBeVisible()
    await panel.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Ana Prueba')
    await panel.getByRole('textbox', { name: 'Celular' }).fill('300 000 0703')
    await panel.getByRole('textbox', { name: 'Nombre del menor (opcional)' }).fill('Leo Prueba')
    await panel.getByRole('button', { name: 'Agregar', exact: true }).click()
    await addMany(panel, ['Eva Prueba, 300 000 0704'])
    const ofMinor = await messageFor(panel, 'Ana Prueba')
    const other = await messageFor(panel, 'Eva Prueba')

    await page.goto('/')
    await asGoogle(page, 'Hugo')
    await expect(title(page, 'Hola, Hugo')).toBeVisible()
    await page.goto(ofMinor.link)
    await expect(page.getByText('viene a sus propias citas')).toBeVisible()
    await page.goto('about:blank')
    await page.goto(other.link)
    await expect(title(page, '¿Este enlace es tuyo?')).toBeVisible()
    await page.getByRole('button', { name: 'Usar otra cuenta' }).click()
    await expect(title(page, 'Reserva tu próxima cita')).toBeVisible()

    await page.goto('about:blank')
    await page.goto(ofMinor.link)
    await asGoogle(page, 'Ana')
    await expect(title(page, 'Hola, Ana')).toBeVisible()
    await pickTime(page)
    await expect(page.getByText('Cita para Leo Prueba')).toBeVisible()
    await page.getByRole('checkbox', { name: 'Autorizo el uso de mis datos' }).check()
    await page.getByRole('button', { name: 'Reservar cita' }).click()
    await expect(page.getByText('Marca esta casilla para reservar.')).toBeVisible()
    await page.getByRole('checkbox', { name: /representante legal de Leo Prueba/ }).check()
    await page.getByRole('button', { name: 'Reservar cita' }).click()
    await expect(title(page, 'Tu cita está confirmada')).toBeVisible()
    await panel.close()
  })
})

test('quien reservó como nuevo y ya venía se corrige en el panel', async ({ page, browser }) => {
  await bookAsNew(page, 'yavenia@example.com', '300 000 0705')
  const panel = await openClients(browser)
  const card = inPanel(panel, 'yavenia@example.com')
  await expect(card.getByText('Todavía no ha venido')).toBeVisible()
  await addMany(panel, ['Marta Prueba, 300 000 0705'])
  await inPanel(panel, 'reservó como si fuera nueva')
    .getByRole('button', { name: 'Es la misma persona' })
    .click()
  await expect(panel.getByText('reservó como si fuera nueva')).toHaveCount(0)
  await expect(card.getByText('Todavía no ha venido')).toHaveCount(0)
  await expect(card.getByText('Cita de seguimiento')).toBeVisible()
  await panel.close()
})

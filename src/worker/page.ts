import type { MeAnswer, PublicProject } from '../shared/api.ts'
import { toMe, toPublic } from './answers.ts'
import { fromBase64, toBase64Url } from './crypto.ts'
import { listEventTypes, type EventType } from './db/agenda.ts'
import { projectFile, type Project } from './db/projects.ts'
import { offeredTo } from './doors.ts'
import { ApiError, logError } from './errors.ts'
import { googleConfigured } from './google/session.ts'
import type { Ctx } from './http.ts'
import { currentVisitor } from './visitor.ts'

/** Where nobody books. Any other address of one word may be a page of the project. */
const ELSEWHERE = ['/panel', '/cita']

/**
 * The page, with all it needs to show itself already in it: the brand and texts of the project,
 * what it offers and who comes back. No other trip, and no flash.
 */
export async function servePage(c: Ctx): Promise<Response> {
  const project = c.get('project')
  const books = /^\/[\w-]*$/.test(c.req.path) && !ELSEWHERE.includes(c.req.path)
  const types = books ? listEventTypes(c.get('s').db, project.id) : null
  const [asset, eventTypes, me] = await Promise.all([
    c.env.ASSETS!.fetch(new URL('/index.html', c.req.url)),
    types,
    types && whoComesBack(c, types),
  ])
  const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
  const { mail: _, ...settings } = project.settings
  const data: PublicProject = {
    slug: project.slug,
    settings,
    // Google is check enough.
    turnstileSiteKey: (!settings.googleOnly && c.env.TURNSTILE_SITE_KEY) || null,
    google: googleConfigured(c.get('s')),
    eventTypes: eventTypes && offeredTo(null, eventTypes).map(toPublic),
    me,
  }
  const html = (await asset.text())
    .replace('<html lang="es">', () => `<html lang="${escape(project.settings.locale)}">`)
    .replace(
      '<title>Alendly</title>',
      () => `<title>${escape(project.settings.brand.name)}</title>`,
    )
    // Last of the head: what the brand says goes over the styles of Alendly.
    .replace(
      '</head>',
      () =>
        head(project) +
        `<style nonce="${nonce}">${brandCss(project)}</style>` +
        // "<" is the only character that could close the element from inside.
        `<script type="application/json" id="project">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script></head>`,
    )
    .replace('<div id="app"></div>', () => `<div id="app">${waiting(project)}</div>`)
  // Through the context, because knowing who comes back may write their cookie.
  return c.body(html, 200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': [
      "default-src 'none'",
      "script-src 'self' https://challenges.cloudflare.com",
      `style-src 'self' 'nonce-${nonce}'`,
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      'frame-src https://challenges.cloudflare.com',
      "form-action 'self'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
  })
}

/** Whatever fails here, the page is still good for somebody who comes for the first time. */
async function whoComesBack(c: Ctx, types: Promise<EventType[]>): Promise<MeAnswer | null> {
  try {
    const visitor = await currentVisitor(c)
    return visitor && (await toMe(c, visitor, types))
  } catch (error) {
    if (!(error instanceof ApiError)) logError('visitor', error)
    return null
  }
}

/** The icon of the tab, the colour of the browser and what a chat shows of the link. */
function head({ settings: { brand } }: Project): string {
  const meta = [
    // The discreet name, because somebody else may look at that chat.
    ['property="og:title"', `Agenda de ${brand.discreetName}`],
    ['property="og:description"', 'Elige el día y la hora de tu cita.'],
    ['name="theme-color"', brand.colors.background],
  ].map(([name, content]) => `<meta ${name} content="${escape(content!)}">`)
  if (brand.logo) meta.push(`<link rel="icon" href="/brand/${escape(brand.logo)}">`)
  return meta.join('')
}

/** What shows until the script arrives, which on a bad connection takes a while. */
function waiting({ settings: { brand } }: Project): string {
  const logo = brand.logo ? `<img src="/brand/${escape(brand.logo)}" alt="" height="44">` : ''
  const site = brand.url
    ? `<a href="${escape(brand.url)}">Volver a ${escape(new URL(brand.url).host)}</a>`
    : ''
  return (
    `<div class="shell"><header class="brand">${logo}<p>${escape(brand.name)}${site}</p></header>` +
    '<main><p class="loading"><span class="spinner"></span>Cargando…</p>' +
    '<p class="late">¿Tarda mucho? Revisa tu conexión y recarga la página.</p></main></div>'
  )
}

/** What a visitor sees when not even the project can be read, as when the database does not answer. */
export function serveOutage(): Response {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Agenda</title><style>body{font:18px/1.5 system-ui;max-width:30rem;margin:20vh auto;padding:0 1.5rem}</style></head><body><h1>La agenda no está disponible en este momento</h1><p>Vuelve a intentarlo en unos minutos. Las citas que ya están agendadas siguen en pie.</p></body></html>`
  return new Response(html, {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'retry-after': '300',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    },
  })
}

export async function serveBrandFile(c: Ctx): Promise<Response> {
  const file = await projectFile(c.get('s').db, c.get('project').id, c.req.param('name') ?? '')
  if (!file) return c.notFound()
  const etag = `"${file.hash}"`
  const headers = {
    etag,
    'content-type': file.mime,
    'cache-control': 'public, max-age=3600, stale-while-revalidate=86400',
    // An .svg opened by itself is a document: here it can do nothing.
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  }
  if (c.req.header('if-none-match') === etag) return new Response(null, { status: 304, headers })
  return new Response(fromBase64(file.body_base64), { headers })
}

function brandCss({ settings }: Project): string {
  const { colors, fonts } = settings.brand
  const faces = Object.values(fonts)
    .filter((font) => font?.file)
    .map(
      (font) =>
        `@font-face{font-family:"${font!.family}";src:url("/brand/${font!.file}") format("woff2");font-weight:100 900;font-display:swap}`,
    )
  const variables = [
    `--primary:${colors.primary}`,
    `--on-primary:${colors.onPrimary}`,
    `--background:${colors.background}`,
    `--surface:${colors.surface}`,
    `--text:${colors.text}`,
    ...(fonts.heading ? [`--font-heading:"${fonts.heading.family}",var(--font-system)`] : []),
    ...(fonts.body ? [`--font-body:"${fonts.body.family}",var(--font-system)`] : []),
  ]
  return `${faces.join('')}:root{${variables.join(';')}}`
}

function escape(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
}

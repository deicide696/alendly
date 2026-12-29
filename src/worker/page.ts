import type { PublicProject } from '../shared/api.ts'
import { fromBase64, toBase64Url } from './crypto.ts'
import { projectFile, type Project } from './db/projects.ts'
import { googleConfigured } from './google/session.ts'
import type { Ctx } from './http.ts'
import { hasVisitorCookie } from './visitor.ts'

/** The page, with the brand and texts of the project already in it: it shows without a flash. */
export async function servePage(c: Ctx): Promise<Response> {
  const project = c.get('project')
  const asset = await c.env.ASSETS!.fetch(new URL('/index.html', c.req.url))
  const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
  const data: PublicProject = {
    slug: project.slug,
    settings: project.settings,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY || null,
    google: googleConfigured(c.get('s')),
    visitor: hasVisitorCookie(c),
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
        `<style nonce="${nonce}">${brandCss(project)}</style>` +
        // "<" is the only character that could close the element from inside.
        `<script type="application/json" id="project">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script></head>`,
    )
  return new Response(c.req.method === 'HEAD' ? null : html, {
    status: 200,
    headers: {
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
    },
  })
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

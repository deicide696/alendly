import { Hono } from 'hono'
import { ApiError, CalendarUnavailable, logError } from './errors.ts'
import { sameOrigin, withProject, type App } from './http.ts'
import { serveBrandFile, serveOutage, servePage } from './page.ts'
import { accessRoutes } from './routes/access.ts'
import { googleRoutes } from './routes/google.ts'
import { panelRoutes } from './routes/panel.ts'
import { publicRoutes } from './routes/public.ts'
import type { Runtime } from './services.ts'

export function createApp(runtime: Runtime): Hono<App> {
  const app = new Hono<App>()

  app.use(async (c, next) => {
    await next()
    const { headers } = c.res
    headers.set('strict-transport-security', 'max-age=31536000')
    headers.set('x-content-type-options', 'nosniff')
    headers.set('referrer-policy', 'no-referrer')
    headers.set('x-robots-tag', 'noindex')
    headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()')
    if (c.req.path.startsWith('/api/')) headers.set('cache-control', 'no-store')
  })
  app.use(withProject(runtime))
  app.use('/api/*', sameOrigin)

  // First, because signing in with Google has to be open to everybody.
  app.route('/api', accessRoutes)
  app.route('/api/panel', panelRoutes)
  app.route('/api/google', googleRoutes)
  app.route('/api', publicRoutes)
  app.all('/api/*', () => {
    throw new ApiError(404, 'unknown_route')
  })
  app.get('/brand/:name', serveBrandFile)
  // Browsers and robots ask for files that are not here, such as /favicon.ico.
  app.get('/:file{[^/]+\\.[^/]+}', (c) => c.notFound())
  app.get('*', servePage)

  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: error.code }, error.status)
    logError(c.req.path.startsWith('/api/') ? c.req.path.split('/', 3).join('/') : 'page', error)
    if (error instanceof CalendarUnavailable) {
      return c.json({ error: 'calendar_unavailable' }, 503)
    }
    return c.req.path.startsWith('/api/') ? c.json({ error: 'unexpected' }, 500) : serveOutage()
  })
  return app
}

import { createServer, type Server } from 'node:http'
import type { Origin } from '../src/cli/cloudflare.ts'

/** What Wrangler sent the last time it published a Worker. */
export interface Upload {
  main_module: string
  bindings: { name: string; type: string; text?: string; id?: string }[]
  placement?: { region?: string }
  observability: { logs: { invocation_logs: boolean } }
}

/** The account of Cloudflare that the tests publish to: what it was told, and no more. */
export class FakeCloudflare {
  readonly hyperdrives: { id: string; name: string; origin: Origin; caching: object }[] = []
  /** The Worker of each address. */
  readonly domains: { hostname: string; service: string }[] = []
  readonly uploads: Upload[] = []
  crons: string[] = []
  /** Every call that nobody here knows how to answer. */
  readonly unknown: string[] = []

  answer(method: string, path: string, body: Buffer): { status?: number; result: unknown } {
    const json = () => JSON.parse(body.toString()) as never
    const call = `${method} ${path.replace(/^\/client\/v4(\/accounts\/[^/]+)?/, '')}`
    if (call === 'GET /accounts') return { result: [{ id: 'account', name: 'Prueba' }] }

    if (call === 'GET /workers/domains') return { result: this.domains }
    if (call === 'GET /hyperdrive/configs') return { result: this.hyperdrives }
    if (call === 'POST /hyperdrive/configs') {
      const made = { id: String(this.hyperdrives.length + 1).padStart(32, '0'), ...(json() as {}) }
      this.hyperdrives.push(made as never)
      return { result: made }
    }
    if (call.startsWith('PUT /hyperdrive/configs/')) {
      const found = this.hyperdrives.find(({ id }) => call.endsWith(id))!
      return { result: Object.assign(found, json()) }
    }

    const [, , what = ''] = /^(\w+ \/workers\/\w+\/[^/]+)(.*)$/.exec(call) ?? []
    if (call.startsWith('GET /workers/services/')) return { status: 404, result: null }
    if (call === 'POST /workers/assets/upload') return { status: 201, result: { jwt: 'done' } }
    if (call.startsWith('GET /workers/workers/')) {
      return { result: { id: 'w', subdomain: { enabled: false, previews_enabled: false } } }
    }
    if (what === '/deployments') return { result: { deployments: [] } }
    if (what === '/settings') return { result: {} }
    if (what === '/subdomain') return { result: json() }
    if (what === '/assets-upload-session') {
      const { manifest } = json() as { manifest: Record<string, { hash: string }> }
      return { result: { jwt: 'jwt', buckets: [Object.values(manifest).map(({ hash }) => hash)] } }
    }
    if (what === '/domains/changeset') {
      return { result: { added: json(), removed: [], updated: [], conflicting: [] } }
    }
    if (what === '/domains/records') {
      const { origins } = json() as { origins: { hostname: string }[] }
      const service = call.split('/')[3]!
      this.domains.push(...origins.map(({ hostname }) => ({ hostname, service })))
      return { result: {} }
    }
    if (what === '/schedules') {
      this.crons = (json() as { cron: string }[]).map(({ cron }) => cron)
      return { result: {} }
    }
    if (call.startsWith('PUT /workers/scripts/') && what === '') {
      const metadata = /name="metadata"\r\n\r\n(.*?)\r\n--/s.exec(body.toString('latin1'))![1]!
      this.uploads.push(JSON.parse(metadata) as Upload)
      return { result: { id: 'w', deployment_id: 'd', startup_time_ms: 1 } }
    }
    this.unknown.push(call)
    return { status: 404, result: null }
  }

  /** The same over HTTP, which is how Wrangler asks. */
  listen(port: number): Server {
    return createServer(async (request, response) => {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk as Buffer)
      const { pathname } = new URL(request.url!, 'http://localhost')
      const { status = 200, result } = this.answer(request.method!, pathname, Buffer.concat(chunks))
      const ok = status < 400
      response.writeHead(status, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          success: ok,
          errors: ok ? [] : [{ code: 10090, message: 'not found' }],
          messages: [],
          result,
        }),
      )
    }).listen(port, '127.0.0.1')
  }
}

import { once } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { FakeServices } from './fake-services.ts'

/**
 * The fake Google and Resend over HTTP, with a page to read the e-mails that "left". `host` is whose
 * panel it is, who always has an account there.
 */
export async function serveFakeServices(
  port: number,
  host: { name: string; email: string },
): Promise<Server> {
  const fake = new FakeServices()
  fake.addHost(host)
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url!, `http://localhost:${port}`)
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const page = (html: string) =>
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html)

    if (url.pathname === '/') return page(inbox(fake))
    if (url.pathname === '/mails') {
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(JSON.stringify(fake.mails))
    }
    if (url.pathname === '/google/auth') return page(consent(fake, url))

    const reply = await fake.fetch(url.href, {
      method: request.method!,
      headers: Object.entries(request.headers).map(([k, v]) => [k, String(v)] as [string, string]),
      ...(chunks.length > 0 ? { body: Buffer.concat(chunks).toString() } : {}),
    })
    response.writeHead(reply.status, { 'content-type': 'application/json' })
    response.end(await reply.text())
  }
  const server = createServer((request, response) => {
    // A call it does not understand is an answer too, and never takes the rest down.
    answer(request, response).catch(() => response.writeHead(400).end())
  }).listen(port, '127.0.0.1')
  await once(server, 'listening')
  return server
}

const frame = (title: string, body: string) =>
  `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{font:16px/1.5 system-ui;max-width:680px;margin:32px auto;padding:0 16px}iframe{width:100%;height:420px;border:1px solid #ccc;border-radius:8px}summary{cursor:pointer;padding:8px 0}</style><h1>${title}</h1>${body}`

function inbox(fake: FakeServices): string {
  if (fake.mails.length === 0) {
    return frame(
      'Correos de prueba',
      '<p>Todavía no ha salido ninguno. Recarga la página después.</p>',
    )
  }
  const mails = [...fake.mails]
    .reverse()
    .map(
      (mail) =>
        `<details><summary><b>${escape(mail.subject)}</b><br>${escape(mail.to)}</summary><iframe sandbox="allow-popups allow-top-navigation-by-user-activation" srcdoc="${escape(mail.html.replace('<head>', '<head><base target="_blank">'))}"></iframe></details>`,
    )
  return frame('Correos de prueba', mails.join(''))
}

function consent(fake: FakeServices, url: URL): string {
  const back = (extra: Record<string, string>) => {
    const target = new URL(url.searchParams.get('redirect_uri')!)
    target.search = new URLSearchParams({
      ...extra,
      state: url.searchParams.get('state')!,
    }).toString()
    return escape(target.href)
  }
  const no = back({ error: 'access_denied' })
  if (url.searchParams.get('scope')!.includes('calendar')) {
    return frame(
      'Google de prueba',
      `<p>Aquí Google pediría permiso para ver cuándo estás en algo y crear las citas.</p><p><a href="${back({ code: fake.host })}">Permitir</a> · <a href="${no}">No permitir</a></p>`,
    )
  }
  const accounts = Object.entries(fake.accounts).map(
    ([code, { name, email, hd }]) =>
      `<li><a href="${back({ code })}">${escape(name)}</a><br>${escape(email)}${hd ? '' : ' (su correo no es de Google)'}</li>`,
  )
  return frame(
    'Google de prueba',
    `<p>Elige una cuenta:</p><ul>${accounts.join('')}</ul><p><a href="${no}">Cancelar</a></p>`,
  )
}

function escape(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

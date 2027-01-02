import type { Deploy } from '../config/deploy.ts'
import type { Config } from '../shared/config.ts'
import type { Database } from '../worker/db/client.ts'
import { endpoints } from '../worker/env.ts'
import type { Fetch } from '../worker/services.ts'

export interface Subject {
  deploy: Deploy
  config: Config
  db: Database
  googleSecret: string
  resendKey: string
  /** How long a new address may take to answer. Cloudflare makes its certificate the first time. */
  patience: number
  fetch?: Fetch
}

/** What is wrong, and what is only left to do. Nothing of who books is ever read. */
export interface Review {
  wrong: string[]
  left: string[]
}

/** Looks at a published agenda as whoever installs it would, one service at a time. */
export async function review(subject: Subject): Promise<Review> {
  const get: Fetch = subject.fetch ?? ((input, init) => fetch(input, init))
  const found: Review = { wrong: [], left: [] }
  const page = `https://${subject.deploy.address}`
  await Promise.all([
    answers(get, subject, page).then((ok) => {
      if (!ok) {
        found.wrong.push(
          `${page} no responde como debería. Si la dirección es nueva, espera unos minutos y corre npx alendly status.`,
        )
      }
    }),
    google(get, subject, page).then((problems) => found.wrong.push(...problems)),
    resend(get, subject).then((problem) => problem && found.wrong.push(problem)),
  ])

  const [host] = await subject.db<{ calendar: string; connected: string | null; stuck: number }[]>`
    SELECT h.calendar, c.status AS connected,
           (SELECT count(*) FROM alendly.jobs j
             WHERE j.project_id = p.id AND j.failed_at IS NOT NULL) AS stuck
      FROM alendly.projects p
      JOIN alendly.hosts h ON h.project_id = p.id AND h.slug = ${subject.config.initial.host.slug}
      LEFT JOIN alendly.google_connections c ON c.host_id = h.id
     WHERE p.slug = ${subject.config.slug}`
  if (!host) found.wrong.push('La base no tiene esta agenda: corre npx alendly apply.')
  else {
    if (host.calendar === 'google' && host.connected !== 'active') {
      found.left.push(
        `Entra a ${page}/panel con la cuenta de Google que abre el panel y conecta el calendario. Hasta entonces la página no muestra horas.`,
      )
    }
    if (host.stuck > 0) {
      found.left.push(
        `${host.stuck} correos o eventos no salieron. El panel deja intentarlo otra vez.`,
      )
    }
  }
  return found
}

/** The page comes from the Worker with the project in it, so it also says that the database works. */
async function answers(get: Fetch, subject: Subject, page: string): Promise<boolean> {
  const until = Date.now() + subject.patience
  for (;;) {
    try {
      const response = await get(page, { signal: AbortSignal.timeout(15_000) })
      const html = await response.text()
      if (response.ok && html.includes(`"slug":"${subject.config.slug}"`)) return true
    } catch {
      // Not there yet.
    }
    if (Date.now() >= until) return false
    await new Promise((later) => setTimeout(later, 5_000))
  }
}

async function google(get: Fetch, subject: Subject, page: string): Promise<string[]> {
  const to = endpoints({})
  const problems: string[] = []
  const client = { client_id: subject.deploy.googleClientId, client_secret: subject.googleSecret }
  // A code that nobody gave: Google looks at who asks before looking at it.
  const answer = await get(to.googleToken, {
    method: 'POST',
    body: new URLSearchParams({
      ...client,
      grant_type: 'authorization_code',
      code: 'none',
      redirect_uri: `${page}/entrar`,
    }),
    signal: AbortSignal.timeout(15_000),
  }).then(
    (response) => response.json() as Promise<{ error?: string }>,
    () => null,
  )
  if (answer?.error === 'invalid_client' || answer?.error === 'unauthorized_client') {
    problems.push('Google no reconoce googleClientId con ese GOOGLE_CLIENT_SECRET: revisa los dos.')
    return problems
  }
  for (const back of [`${page}/entrar`, `${page}/api/google/callback`]) {
    const query = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: back,
      response_type: 'code',
      scope: 'openid',
    })
    const response = await get(`${to.googleAuth}?${query}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null)
    if (response?.headers.get('location')?.includes('/oauth/error')) {
      problems.push(`En el cliente de Google Cloud falta esta dirección de retorno: ${back}`)
    }
  }
  return problems
}

/** Sends one to the address that Resend keeps for this: https://resend.com/docs/dashboard/emails/send-test-emails */
async function resend(get: Fetch, subject: Subject): Promise<string | null> {
  const { from } = subject.config.settings.mail
  const response = await get(endpoints({}).resend, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${subject.resendKey}`,
      'content-type': 'application/json',
      'user-agent': 'alendly',
    },
    body: JSON.stringify({
      from,
      to: ['delivered@resend.dev'],
      subject: 'Alendly',
      text: 'Prueba de la instalación.',
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  if (response?.ok) return null
  const said = (await response?.json().catch(() => null)) as { message?: string } | null | undefined
  return `Resend no dejó salir un correo de ${from}. ${said?.message ?? 'No respondió.'}`
}

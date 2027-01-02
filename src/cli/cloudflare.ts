import type { Fetch } from '../worker/services.ts'

interface Answer<T> {
  success: boolean
  errors?: { code: number; message: string }[]
  result: T
}

export interface Origin {
  host: string
  port: number
  database: string
  user: string
  password: string
}

interface Hyperdrive {
  id: string
  name: string
}

export class CloudflareError extends Error {}

/** The few calls that Wrangler does not make in a way a program can read. */
export class Cloudflare {
  readonly #fetch: Fetch
  readonly #token: string
  readonly #base: string

  constructor(token: string, options: { fetch?: Fetch; base?: string | undefined } = {}) {
    this.#token = token
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init))
    this.#base = options.base ?? 'https://api.cloudflare.com/client/v4'
  }

  async #call<T>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
    const response = await this.#fetch(`${this.#base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.#token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    }).catch(() => {
      throw new CloudflareError('Cloudflare no respondió. Intenta otra vez.')
    })
    const answer = (await response.json().catch(() => null)) as Answer<T> | null
    if (answer?.success) return answer
    if (response.status === 401 || response.status === 403) {
      throw new CloudflareError(
        'Cloudflare no aceptó CLOUDFLARE_API_TOKEN. Necesita Workers Scripts, Hyperdrive y Workers Routes en Edit, y Account Settings en Read.',
      )
    }
    const said = answer?.errors?.map(({ code, message }) => `${message} (${code})`).join(' ')
    throw new CloudflareError(`Cloudflare respondió ${response.status}. ${said ?? ''}`.trim())
  }

  /** The account of the token, when it only sees one. */
  async account(): Promise<string> {
    const { result } = await this.#call<{ id: string; name: string }[]>('GET', '/accounts')
    if (result.length === 1) return result[0]!.id
    throw new CloudflareError(
      result.length === 0
        ? 'CLOUDFLARE_API_TOKEN no dice de qué cuenta es: agrégale el permiso Account Settings en Read, o pon la cuenta en CLOUDFLARE_ACCOUNT_ID.'
        : 'CLOUDFLARE_API_TOKEN ve varias cuentas: di cuál en CLOUDFLARE_ACCOUNT_ID.',
    )
  }

  /** The Worker that already answers in an address, if there is one. */
  async workerAt(account: string, address: string): Promise<string | undefined> {
    const { result } = await this.#call<{ hostname: string; service: string }[]>(
      'GET',
      `/accounts/${account}/workers/domains?hostname=${address}`,
    )
    return result.find(({ hostname }) => hostname === address)?.service
  }

  /**
   * Leaves one Hyperdrive with that name, without a cache and towards that database, and returns its
   * id. With a cache the page would offer hours that somebody just took.
   */
  async hyperdrive(account: string, name: string, origin: Origin): Promise<string> {
    const path = `/accounts/${account}/hyperdrive/configs`
    const body = { name, origin: { scheme: 'postgres', ...origin }, caching: { disabled: true } }
    const { result } = await this.#call<Hyperdrive[]>('GET', `${path}?per_page=100`)
    const found = result.find((config) => config.name === name)
    // Over the one that is there, always: its password cannot be read back to compare it.
    const saved = await (found
      ? this.#call<Hyperdrive>('PUT', `${path}/${found.id}`, body)
      : this.#call<Hyperdrive>('POST', path, body))
    return saved.result.id
  }
}

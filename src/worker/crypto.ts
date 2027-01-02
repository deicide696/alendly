/**
 * Every secret operation of Alendly, over Web Crypto. One master secret (ALENDLY_SECRET) gives one
 * independent key per purpose through HKDF, so a value made for one use is worthless in another.
 */

import { CODE_DIGITS } from '../shared/api.ts'

type Purpose = 'contact' | 'booking' | 'google' | 'session' | 'code'
type LinkPurpose = 'manage-link' | 'private-link' | 'invitation'
type SignPurpose =
  | 'email-fp'
  | 'phone-fp'
  | 'google-fp'
  | LinkPurpose
  | 'access-code'
  | 'rate-limit'
  | 'installation'
  | 'database-role'

/** Forty letters and numbers at random are more than 200 bits. */
export const MIN_SECRET = 40

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export class Vault {
  readonly #master: Promise<CryptoKey>
  readonly #keys = new Map<string, Promise<CryptoKey>>()

  /** Any random text works, from `alendly secret` or from a password manager. */
  constructor(secret: string) {
    const text = secret.trim()
    if (text.length < MIN_SECRET) throw new Error('ALENDLY_SECRET is too short')
    this.#master = crypto.subtle.importKey('raw', encoder.encode(text), 'HKDF', false, [
      'deriveKey',
    ])
  }

  #key(info: string, algorithm: 'AES-GCM' | 'HMAC'): Promise<CryptoKey> {
    const id = `${algorithm}:${info}`
    let key = this.#keys.get(id)
    if (!key) {
      key = this.#master.then((master) =>
        crypto.subtle.deriveKey(
          {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: encoder.encode('alendly/v1'),
            info: encoder.encode(id),
          },
          master,
          algorithm === 'AES-GCM'
            ? { name: 'AES-GCM', length: 256 }
            : { name: 'HMAC', hash: 'SHA-256', length: 256 },
          false,
          algorithm === 'AES-GCM' ? ['encrypt', 'decrypt'] : ['sign', 'verify'],
        ),
      )
      this.#keys.set(id, key)
    }
    return key
  }

  /** `context` ties the text to its row: copied to another one, it no longer opens. */
  async seal(purpose: Purpose, context: string, value: unknown): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
      await this.#key(purpose, 'AES-GCM'),
      encoder.encode(JSON.stringify(value)),
    )
    const out = new Uint8Array(12 + data.byteLength)
    out.set(iv)
    out.set(new Uint8Array(data), 12)
    return `v1.${toBase64Url(out)}`
  }

  /** `null` when the text was changed, belongs to another row or was sealed with another secret. */
  async open<T>(purpose: Purpose, context: string, sealed: string): Promise<T | null> {
    if (!sealed.startsWith('v1.')) return null
    try {
      const bytes = fromBase64(sealed.slice(3))
      const data = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: bytes.subarray(0, 12),
          additionalData: encoder.encode(context),
        },
        await this.#key(purpose, 'AES-GCM'),
        bytes.subarray(12),
      )
      return JSON.parse(decoder.decode(data)) as T
    } catch {
      return null
    }
  }

  async #sign(purpose: SignPurpose, message: string): Promise<Uint8Array<ArrayBuffer>> {
    const key = await this.#key(purpose, 'HMAC')
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)))
  }

  /** Finds a contact by e-mail without the database knowing the e-mail. */
  async emailFingerprint(projectId: string, email: string): Promise<string> {
    return toBase64Url(await this.#sign('email-fp', `${projectId}:${mailbox(email)}`))
  }

  /** The last nine digits, so that it is the same phone with the code of the country and without. */
  async phoneFingerprint(projectId: string, phone: string): Promise<string> {
    const digits = phone.replaceAll(/\D/g, '').slice(-9)
    return toBase64Url(await this.#sign('phone-fp', `${projectId}:${digits}`))
  }

  async googleFingerprint(projectId: string, accountId: string): Promise<string> {
    return toBase64Url(await this.#sign('google-fp', `${projectId}:${accountId}`))
  }

  /** Tells this secret from any other, and nothing about it. */
  async installationCheck(): Promise<string> {
    return toBase64Url(await this.#sign('installation', ''))
  }

  async databasePassword(role: string): Promise<string> {
    return toBase64Url(await this.#sign('database-role', role))
  }

  async rateLimitKey(parts: string): Promise<string> {
    return toBase64Url((await this.#sign('rate-limit', parts)).subarray(0, 18))
  }

  /** A few digits that only this Worker can work out from the id of the code. */
  async accessCode(id: string): Promise<string> {
    const bytes = await this.#sign('access-code', id)
    const number = new DataView(bytes.buffer).getUint32(0) % 10 ** CODE_DIGITS
    return String(number).padStart(CODE_DIGITS, '0')
  }

  /** `<id>.<signature>`: whoever holds it may act on that id. */
  async link(purpose: LinkPurpose, id: string): Promise<string> {
    return `${id}.${toBase64Url((await this.#sign(purpose, id)).subarray(0, 24))}`
  }

  async readLink(purpose: LinkPurpose, token: string): Promise<string | null> {
    const id = token.slice(0, token.lastIndexOf('.'))
    if (!id) return null
    return sameText(await this.link(purpose, id), token) ? id : null
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/**
 * The same text for every way to write one mailbox. Gmail delivers m.arta+citas@gmail.com to
 * marta@gmail.com, and somebody who typed one comes back through Google as the other.
 */
export function mailbox(email: string): string {
  const [name = '', domain] = normalizeEmail(email).split('@')
  if (domain !== 'gmail.com' && domain !== 'googlemail.com') return normalizeEmail(email)
  return `${name.replace(/\+.*/, '').replaceAll('.', '')}@gmail.com`
}

/** Compares without telling, by how long it takes, where the difference is. */
export function sameText(a: string, b: string): boolean {
  const x = encoder.encode(a)
  const y = encoder.encode(b)
  let difference = x.length ^ y.length
  for (let i = 0; i < x.length; i++) difference |= x[i]! ^ (y[i] ?? 0)
  return difference === 0
}

export function toBase64Url(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

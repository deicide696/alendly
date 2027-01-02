import type { ProjectSettings } from '../../shared/config.ts'
import { ServiceError } from '../errors.ts'
import type { Services } from '../services.ts'
import type { Message } from './messages.ts'

/** `id` makes a retry harmless: Resend sends one e-mail per idempotency key. */
export async function sendMail(
  s: Services,
  settings: ProjectSettings,
  to: string,
  message: Message,
  id: string,
): Promise<void> {
  if (!s.env.RESEND_API_KEY) throw new ServiceError('mail_not_configured')
  const { from, replyTo } = settings.mail
  let response: Response
  try {
    response = await s.runtime.fetch(s.to.resend, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${s.env.RESEND_API_KEY}`,
        'content-type': 'application/json',
        // A Worker sends none of its own, and Resend refuses whoever does not say who they are:
        // https://resend.com/docs/knowledge-base/403-error-1010
        'user-agent': 'alendly',
        'idempotency-key': id,
      },
      body: JSON.stringify({
        from: `"${settings.brand.discreetName.replaceAll(/["\\]/g, '')}" <${from}>`,
        to: [to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new ServiceError('mail_unreachable')
  }
  if (response.ok) return
  // It already left, and its answer got lost. This try only says something newer, such as what the
  // professional has that day: https://resend.com/docs/dashboard/emails/idempotency-keys
  if (response.status === 409) {
    const { name } = (await response.json().catch(() => ({}))) as { name?: string }
    if (name === 'invalid_idempotent_request') return
  }
  // 422 is an address that cannot receive: another try would fail the same.
  throw new ServiceError(`mail_${response.status}`, response.status === 422)
}

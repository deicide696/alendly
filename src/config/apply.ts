import type { Config } from '../shared/config.ts'
import { mailbox, normalizeEmail } from '../worker/crypto.ts'
import type { Database } from '../worker/db/client.ts'

export interface BrandFile {
  name: string
  mime: string
  hash: string
  base64: string
}

export interface ApplyOptions {
  now: number
  /** Puts the hours and the rules back to what the file says, over what the panel changed. */
  resetRules?: boolean
}

/**
 * Loads a configuration, whole or not at all. Applying it twice changes nothing: brand, texts and
 * privacy follow the file every time, and hours and rules are only written when they do not exist.
 */
export async function applyConfig(
  db: Database,
  config: Config,
  files: BrandFile[],
  { now, resetRules = false }: ApplyOptions,
): Promise<void> {
  const { settings, initial } = config
  const { privacy } = settings
  const { host } = initial

  await db.begin(async (tx) => {
    const follows = { hostname: config.hostname ?? null, settings: tx.json(settings) }
    const limits = {
      max_future_public: initial.maxFutureBookings.public,
      max_future_private: initial.maxFutureBookings.private,
    }
    const [project] = await tx<{ id: string }[]>`
      INSERT INTO alendly.projects
        ${tx({ id: crypto.randomUUID(), slug: config.slug, created_at: now, ...follows, ...limits })}
      ON CONFLICT (slug) DO UPDATE SET ${tx(resetRules ? { ...follows, ...limits } : follows)}
      RETURNING id`
    const projectId = project!.id

    await tx`DELETE FROM alendly.project_files WHERE project_id = ${projectId}`
    for (const { name, mime, hash, base64 } of files) {
      await tx`
        INSERT INTO alendly.project_files
          ${tx({ project_id: projectId, name, mime, hash, body_base64: base64 })}`
    }

    // A version already stored with another text fails here, on purpose: people accepted the old one.
    await tx`
      INSERT INTO alendly.consent_texts AS stored
        ${tx({
          project_id: projectId,
          version: privacy.consentVersion,
          body: privacy.consentText,
          policy_url: privacy.policyUrl,
          created_at: now,
        })}
      ON CONFLICT (project_id, version) DO UPDATE SET body = excluded.body
      WHERE stored.body <> excluded.body OR stored.policy_url <> excluded.policy_url`

    const person = {
      name: host.name,
      email: normalizeEmail(host.email),
      google_accounts: (host.googleAccounts ?? [host.email]).map(mailbox),
      time_zone: host.timeZone,
      calendar: host.calendar,
    }
    const [stored] = await tx<{ id: string }[]>`
      INSERT INTO alendly.hosts
        ${tx({ id: crypto.randomUUID(), project_id: projectId, slug: host.slug, ...person })}
      ON CONFLICT (project_id, slug) DO UPDATE SET ${tx(person)}
      RETURNING id`
    const hostId = stored!.id

    if (resetRules) await tx`DELETE FROM alendly.schedule_rules WHERE host_id = ${hostId}`
    const written = await tx`SELECT 1 FROM alendly.schedule_rules WHERE host_id = ${hostId} LIMIT 1`
    const hours = Object.entries(host.weekly).flatMap(([weekday, ranges]) =>
      (ranges ?? []).map((range) => ({
        host_id: hostId,
        weekday: Number(weekday),
        start_time: range.start,
        end_time: range.end,
      })),
    )
    if (written.length === 0 && hours.length > 0) {
      await tx`INSERT INTO alendly.schedule_rules ${tx(hours)}`
    }

    for (const [position, type] of initial.eventTypes.entries()) {
      const texts = {
        page: type.page,
        name: type.name,
        description: type.description,
        position,
        in_public: type.visibility.includes('public'),
        in_private: type.visibility.includes('private'),
        allow_companion: type.allowCompanion,
      }
      const rules = {
        price_label: type.price,
        duration_min: type.durationMin,
        step_min: type.stepMin,
        buffer_before_min: type.bufferBeforeMin,
        buffer_after_min: type.bufferAfterMin,
        min_notice_min: type.minNoticeMin,
        change_notice_min: type.changeNoticeMin,
        max_days_ahead: type.maxDaysAhead,
      }
      const key = { project_id: projectId, slug: type.slug }
      const [eventType] = await tx<{ id: string }[]>`
        INSERT INTO alendly.event_types
          ${tx({ id: crypto.randomUUID(), rotation_since: now, ...key, ...texts, ...rules })}
        ON CONFLICT (project_id, slug) DO UPDATE SET
          ${tx(resetRules ? { ...texts, ...rules } : texts)}
        RETURNING id`
      await tx`
        INSERT INTO alendly.event_type_hosts
          ${tx({ event_type_id: eventType!.id, host_id: hostId })}
        ON CONFLICT DO NOTHING`
    }
  })
}

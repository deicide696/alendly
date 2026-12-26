import type { Config } from '../shared/config.ts'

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

/** D1 refuses a statement of more than 100 KB, so the files go in pieces. */
const CHUNK = 60_000

/**
 * The statements that load a configuration. Applying it twice changes nothing: brand, texts and
 * privacy follow the file every time, and hours and rules are only written when they do not exist.
 */
export function configToSql(config: Config, files: BrandFile[], options: ApplyOptions): string[] {
  const { settings, initial } = config
  const { privacy } = settings
  const { host } = initial
  const now = String(options.now)
  const project = `(SELECT id FROM projects WHERE slug = ${q(config.slug)})`
  const hostId = `(SELECT id FROM hosts WHERE project_id = ${project} AND slug = ${q(host.slug)})`
  const newId = 'lower(hex(randomblob(16)))'
  const sql: string[] = []

  sql.push(
    `INSERT INTO projects (id, slug, hostname, settings, max_future_public, max_future_private, created_at)
VALUES (${newId}, ${q(config.slug)}, ${config.hostname ? q(config.hostname) : 'NULL'}, ${q(JSON.stringify(settings))}, ${initial.maxFutureBookings.public}, ${initial.maxFutureBookings.private}, ${now})
ON CONFLICT (slug) DO UPDATE SET hostname = excluded.hostname, settings = excluded.settings${
      options.resetRules
        ? ', max_future_public = excluded.max_future_public, max_future_private = excluded.max_future_private'
        : ''
    }`,
  )

  sql.push(`DELETE FROM project_files WHERE project_id = ${project}`)
  for (const file of files) {
    const [first = '', ...rest] = file.base64.match(new RegExp(`.{1,${CHUNK}}`, 'g')) ?? []
    sql.push(
      `INSERT INTO project_files (project_id, name, mime, hash, body_base64)
VALUES (${project}, ${q(file.name)}, ${q(file.mime)}, ${q(file.hash)}, ${q(first)})`,
      ...rest.map(
        (chunk) =>
          `UPDATE project_files SET body_base64 = body_base64 || ${q(chunk)}
WHERE project_id = ${project} AND name = ${q(file.name)}`,
      ),
    )
  }

  // A version already stored with another text fails here, on purpose: people accepted the old one.
  sql.push(
    `INSERT INTO consent_texts (project_id, version, body, policy_url, created_at)
VALUES (${project}, ${q(privacy.consentVersion)}, ${q(privacy.consentText)}, ${q(privacy.policyUrl)}, ${now})
ON CONFLICT (project_id, version) DO UPDATE SET body = excluded.body
WHERE body <> excluded.body OR policy_url <> excluded.policy_url`,
  )

  sql.push(
    `INSERT INTO hosts (id, project_id, slug, name, email, time_zone, calendar)
VALUES (${newId}, ${project}, ${q(host.slug)}, ${q(host.name)}, ${q(host.email.toLowerCase())}, ${q(host.timeZone)}, ${q(host.calendar)})
ON CONFLICT (project_id, slug) DO UPDATE SET
  name = excluded.name, email = excluded.email, time_zone = excluded.time_zone, calendar = excluded.calendar`,
  )

  if (options.resetRules) sql.push(`DELETE FROM schedule_rules WHERE host_id = ${hostId}`)
  const rules = Object.entries(host.weekly).flatMap(([weekday, hours]) =>
    (hours ?? []).map((h) => `(${weekday}, ${q(h.start)}, ${q(h.end)})`),
  )
  if (rules.length > 0) {
    sql.push(
      `INSERT INTO schedule_rules (host_id, weekday, start_time, end_time)
SELECT ${hostId}, column1, column2, column3 FROM (VALUES ${rules.join(', ')})
WHERE NOT EXISTS (SELECT 1 FROM schedule_rules WHERE host_id = ${hostId})`,
    )
  }

  initial.eventTypes.forEach((type, position) => {
    const typeId = `(SELECT id FROM event_types WHERE project_id = ${project} AND slug = ${q(type.slug)})`
    const rulesOf = [
      ['price_label', q(type.price)],
      ['duration_min', type.durationMin],
      ['step_min', type.stepMin],
      ['buffer_before_min', type.bufferBeforeMin],
      ['buffer_after_min', type.bufferAfterMin],
      ['min_notice_min', type.minNoticeMin],
      ['change_notice_min', type.changeNoticeMin],
      ['max_days_ahead', type.maxDaysAhead],
    ] as const
    const texts = [
      ['name', q(type.name)],
      ['description', q(type.description)],
      ['position', position],
      ['in_public', type.visibility.includes('public') ? 1 : 0],
      ['in_private', type.visibility.includes('private') ? 1 : 0],
      ['allow_companion', type.allowCompanion ? 1 : 0],
    ] as const
    const all = [...texts, ...rulesOf]
    const follows = options.resetRules ? all : texts
    sql.push(
      `INSERT INTO event_types (id, project_id, slug, rotation_since, ${all.map(([k]) => k).join(', ')})
VALUES (${newId}, ${project}, ${q(type.slug)}, ${now}, ${all.map(([, v]) => v).join(', ')})
ON CONFLICT (project_id, slug) DO UPDATE SET ${follows.map(([k]) => `${k} = excluded.${k}`).join(', ')}`,
      `INSERT INTO event_type_hosts (event_type_id, host_id)
VALUES (${typeId}, ${hostId}) ON CONFLICT DO NOTHING`,
    )
  })

  return sql
}

/** A text as an SQL literal. SQLite knows no escape but the doubled quote. */
function q(text: string): string {
  if (text.includes('\0')) throw new Error('El texto lleva un carácter nulo')
  return `'${text.replaceAll("'", "''")}'`
}

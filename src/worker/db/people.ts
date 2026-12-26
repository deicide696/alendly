import { DateTime } from 'luxon'
import type { Database } from '../env.ts'

export interface Contact {
  id: string
  data_enc: string
}

export async function contactByFingerprint(
  db: Database,
  projectId: string,
  emailFp: string,
): Promise<Contact | null> {
  return db
    .prepare('SELECT id, data_enc FROM contacts WHERE project_id = ? AND email_fp = ?')
    .bind(projectId, emailFp)
    .first<Contact>()
}

export async function contactById(db: Database, id: string): Promise<Contact | null> {
  return db.prepare('SELECT id, data_enc FROM contacts WHERE id = ?').bind(id).first<Contact>()
}

export async function hasConsent(
  db: Database,
  contactId: string,
  version: string,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS yes FROM consents WHERE contact_id = ? AND version = ? LIMIT 1')
    .bind(contactId, version)
    .first()
  return row !== null
}

/**
 * Erases what tells who somebody is: the contact and the encrypted part of their bookings. Dates
 * and authorizations stay, without a person. Refuses while an appointment is still ahead.
 */
export async function eraseContact(
  db: Database,
  projectId: string,
  contactId: string,
  now: number,
): Promise<boolean> {
  const idle = `SELECT id FROM contacts WHERE id = ?1 AND project_id = ?2 AND NOT EXISTS (
    SELECT 1 FROM bookings WHERE contact_id = ?1 AND status = 'confirmed' AND ends_at > ?3)`
  const results = await db.batch([
    db
      .prepare(
        `UPDATE bookings SET details_enc = NULL, meeting_enc = NULL
          WHERE contact_id IN (${idle})`,
      )
      .bind(contactId, projectId, now),
    db.prepare(`DELETE FROM contacts WHERE id IN (${idle})`).bind(contactId, projectId, now),
  ])
  return results[1]!.meta.changes > 0
}

/** Erases everybody whose last appointment is older than the project keeps, up to 200 at a time. */
export async function eraseOldContacts(
  db: Database,
  project: { id: string; retentionMonths: number },
  now: number,
): Promise<number> {
  const limit = DateTime.fromMillis(now, { zone: 'utc' })
    .minus({ months: project.retentionMonths })
    .toMillis()
  const old = `SELECT c.id FROM contacts c
                WHERE c.project_id = ?1 AND c.created_at < ?2 AND NOT EXISTS (
                  SELECT 1 FROM bookings b WHERE b.contact_id = c.id AND b.ends_at >= ?2)
                ORDER BY c.id LIMIT 200`
  const results = await db.batch([
    db
      .prepare(
        `UPDATE bookings SET details_enc = NULL, meeting_enc = NULL WHERE contact_id IN (${old})`,
      )
      .bind(project.id, limit),
    db.prepare(`DELETE FROM contacts WHERE id IN (${old})`).bind(project.id, limit),
  ])
  return results[1]!.meta.changes
}

/** Codes, limits, held slots and finished jobs that are no longer of use. */
export async function sweep(db: Database, now: number): Promise<void> {
  const week = now - 7 * 86_400_000
  await db.batch([
    db.prepare('DELETE FROM access_codes WHERE expires_at < ?').bind(now),
    db.prepare('DELETE FROM rate_limits WHERE resets_at < ?').bind(now),
    db.prepare("DELETE FROM bookings WHERE status = 'held' AND held_until < ?").bind(now),
    db.prepare('DELETE FROM jobs WHERE done_at < ?').bind(week),
  ])
}

export const CODE_LIFE = 10 * 60_000
const CODE_ATTEMPTS = 5

export interface AccessCode {
  id: string
  project_id: string
  purpose: 'client' | 'host'
  email_enc: string
  expires_at: number
}

export async function createAccessCode(
  db: Database,
  code: {
    id: string
    projectId: string
    purpose: 'client' | 'host'
    emailFp: string
    emailEnc: string
    now: number
  },
): Promise<void> {
  // The codes sent before still work: otherwise anybody could spoil the one of somebody else.
  await db.batch([
    db
      .prepare(
        `INSERT INTO access_codes (id, project_id, purpose, email_fp, email_enc, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        code.id,
        code.projectId,
        code.purpose,
        code.emailFp,
        code.emailEnc,
        code.now + CODE_LIFE,
        code.now,
      ),
    db
      .prepare(
        `INSERT INTO jobs (id, project_id, kind, access_code_id, run_at)
         VALUES (?, ?, 'mail_code', ?, ?)`,
      )
      .bind(crypto.randomUUID(), code.projectId, code.id, code.now),
  ])
}

/** Spends one of the attempts of a code and returns it, or `null` if it can no longer be used. */
export async function tryAccessCode(
  db: Database,
  key: { id: string; projectId: string; purpose: 'client' | 'host'; now: number },
): Promise<AccessCode | null> {
  return db
    .prepare(
      `UPDATE access_codes SET attempts = attempts + 1
        WHERE id = ? AND project_id = ? AND purpose = ? AND used_at IS NULL
          AND expires_at > ? AND attempts < ${CODE_ATTEMPTS}
       RETURNING *`,
    )
    .bind(key.id, key.projectId, key.purpose, key.now)
    .first<AccessCode>()
}

export async function useAccessCode(db: Database, id: string, now: number): Promise<boolean> {
  const { meta } = await db
    .prepare('UPDATE access_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
    .bind(now, id)
    .run()
  return meta.changes > 0
}

export async function accessCodeById(db: Database, id: string): Promise<AccessCode | null> {
  return db
    .prepare('SELECT * FROM access_codes WHERE id = ? AND used_at IS NULL')
    .bind(id)
    .first<AccessCode>()
}

/** Counts a try and says whether it still fits in the window. */
export async function withinLimit(
  db: Database,
  key: string,
  limit: { max: number; windowMs: number },
  now: number,
): Promise<boolean> {
  const hits = await db
    .prepare(
      `INSERT INTO rate_limits (key, hits, resets_at) VALUES (?1, 1, ?2 + ?3)
       ON CONFLICT (key) DO UPDATE SET
         hits = CASE WHEN resets_at <= ?2 THEN 1 ELSE hits + 1 END,
         resets_at = CASE WHEN resets_at <= ?2 THEN excluded.resets_at ELSE resets_at END
       RETURNING hits`,
    )
    .bind(key, now, limit.windowMs)
    .first<number>('hits')
  return hits !== null && hits <= limit.max
}

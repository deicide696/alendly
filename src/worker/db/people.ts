import { DateTime } from 'luxon'
import { oneAtATime, type Database, type Transaction } from './client.ts'

export interface Contact {
  id: string
  data_enc: string
  session_version: number
}

/** What the encrypted part of a contact says. Whoever books leaves it all. */
export interface ContactData {
  name: string
  email?: string | undefined
  phone?: string | undefined
  minorName?: string | undefined
}

/** A contact with all that decides what it opens. */
export interface KnownContact extends Contact {
  email_fp: string | null
  phone_fp: string | null
  /** The Google account they began with, when Google does not run their mailbox. */
  google_fp: string | null
  /** Somebody proved to be them. */
  claimed: boolean
  /** The pages they already come to, in the word of the professional. */
  client_of: string[]
  /** Those, and where they had an appointment or booked with the private link that still opens. */
  came_to: string[]
  booked: boolean
}

/** The contacts of a project, to go on with what they have to fulfil. */
export function contactsOf(
  db: Database | Transaction,
  project: { id: string; privateLinkVersion: number },
  now: number,
) {
  return db`
    SELECT c.*,
           EXISTS (SELECT 1 FROM alendly.bookings b WHERE b.contact_id = c.id) AS booked,
           ARRAY (
             SELECT t.page
               FROM alendly.bookings b JOIN alendly.event_types t ON t.id = b.event_type_id
              WHERE b.contact_id = c.id
                AND ((b.status = 'confirmed' AND b.ends_at <= ${now})
                     OR b.private_link_version = ${project.privateLinkVersion})
              UNION SELECT unnest(c.client_of)) AS came_to
      FROM alendly.contacts c
     WHERE c.project_id = ${project.id}`
}

export async function contactByFingerprint(
  db: Database | Transaction,
  project: { id: string; privateLinkVersion: number },
  emailFp: string,
  now: number,
): Promise<KnownContact | null> {
  const [contact] = await db<KnownContact[]>`
    ${contactsOf(db, project, now)} AND c.email_fp = ${emailFp}`
  return contact ?? null
}

export async function contactById(db: Database, id: string): Promise<Contact | null> {
  const [contact] = await db<Contact[]>`
    SELECT id, data_enc, session_version FROM alendly.contacts WHERE id = ${id}`
  return contact ?? null
}

/** Whoever booked last with that phone, and has an e-mail to write to. */
export async function contactByPhone(
  db: Database,
  projectId: string,
  phoneFp: string,
): Promise<Contact | null> {
  const [contact] = await db<Contact[]>`
    SELECT id, data_enc, session_version FROM alendly.contacts
     WHERE project_id = ${projectId} AND phone_fp = ${phoneFp} AND email_fp IS NOT NULL
     ORDER BY updated_at DESC LIMIT 1`
  return contact ?? null
}

/** Says somebody proved to be them. Only the first one can: `false` means another was faster. */
export async function claimContact(
  db: Database,
  contactId: string,
  googleFp: string | null,
): Promise<boolean> {
  const { count } = await db`
    UPDATE alendly.contacts SET claimed = true, google_fp = ${googleFp}
     WHERE id = ${contactId} AND NOT claimed`
  return count > 0
}

/** Every device that remembers this person forgets them. */
export async function forgetDevices(db: Database, contactId: string): Promise<void> {
  await db`
    UPDATE alendly.contacts SET session_version = session_version + 1 WHERE id = ${contactId}`
}

/** For a minor, only what was given as their guardian counts. */
export async function hasConsent(
  db: Database,
  contactId: string,
  version: string,
  forMinor: boolean,
): Promise<boolean> {
  const rows = await db`
    SELECT 1 FROM alendly.consents
     WHERE contact_id = ${contactId} AND version = ${version}
       AND (given_as = 'guardian' OR NOT ${forMinor}::boolean) LIMIT 1`
  return rows.length > 0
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
  return db.begin(async (tx) => {
    await oneAtATime(tx, projectId)
    const idle = await tx<{ id: string }[]>`
      SELECT id FROM alendly.contacts
       WHERE id = ${contactId} AND project_id = ${projectId} AND NOT EXISTS (
         SELECT 1 FROM alendly.bookings
          WHERE contact_id = ${contactId} AND status = 'confirmed' AND ends_at > ${now})`
    await erase(tx, idle)
    return idle.length > 0
  })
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
  return db.begin(async (tx) => {
    await oneAtATime(tx, project.id)
    const old = await tx<{ id: string }[]>`
      SELECT c.id FROM alendly.contacts c
       WHERE c.project_id = ${project.id} AND c.created_at < ${limit} AND NOT EXISTS (
         SELECT 1 FROM alendly.bookings b WHERE b.contact_id = c.id AND b.ends_at >= ${limit})
       ORDER BY c.id LIMIT 200`
    await erase(tx, old)
    return old.length
  })
}

async function erase(tx: Transaction, contacts: { id: string }[]): Promise<void> {
  if (contacts.length === 0) return
  const ids = contacts.map((contact) => contact.id)
  await tx`
    UPDATE alendly.bookings SET details_enc = NULL, meeting_enc = NULL
     WHERE contact_id = ANY (${ids})`
  await tx`DELETE FROM alendly.contacts WHERE id = ANY (${ids})`
}

/** Codes, limits, held slots and finished jobs that are no longer of use. */
export async function sweep(db: Database, now: number): Promise<void> {
  const week = now - 7 * 86_400_000
  await Promise.all([
    db`DELETE FROM alendly.access_codes WHERE expires_at < ${now}`,
    db`DELETE FROM alendly.rate_limits WHERE resets_at < ${now}`,
    db`DELETE FROM alendly.bookings WHERE status = 'held' AND held_until < ${now}`,
    db`DELETE FROM alendly.jobs WHERE done_at < ${week}`,
  ])
}

export const CODE_LIFE = 10 * 60_000
const CODE_ATTEMPTS = 5

export interface AccessCode {
  id: string
  project_id: string
  email_enc: string
  expires_at: number
}

export async function createAccessCode(
  db: Database,
  code: {
    id: string
    projectId: string
    emailEnc: string
    now: number
  },
): Promise<void> {
  // The codes sent before still work: otherwise anybody could spoil the one of somebody else.
  await db`
    WITH code AS (
      INSERT INTO alendly.access_codes
        (id, project_id, email_enc, expires_at, created_at)
      VALUES (${code.id}, ${code.projectId}, ${code.emailEnc}, ${code.now + CODE_LIFE}, ${code.now})
      RETURNING id, project_id, created_at)
    INSERT INTO alendly.jobs (id, project_id, kind, access_code_id, run_at)
    SELECT gen_random_uuid(), project_id, 'mail_code', id, created_at FROM code`
}

/** Spends one of the attempts of a code and returns it, or `null` if it can no longer be used. */
export async function tryAccessCode(
  db: Database,
  key: { id: string; projectId: string; now: number },
): Promise<AccessCode | null> {
  const [code] = await db<AccessCode[]>`
    UPDATE alendly.access_codes SET attempts = attempts + 1
     WHERE id = ${key.id} AND project_id = ${key.projectId}
       AND used_at IS NULL AND expires_at > ${key.now} AND attempts < ${CODE_ATTEMPTS}
    RETURNING *`
  return code ?? null
}

export async function useAccessCode(db: Database, id: string, now: number): Promise<boolean> {
  const { count } = await db`
    UPDATE alendly.access_codes SET used_at = ${now} WHERE id = ${id} AND used_at IS NULL`
  return count > 0
}

export async function accessCodeById(db: Database, id: string): Promise<AccessCode | null> {
  const [code] = await db<AccessCode[]>`
    SELECT * FROM alendly.access_codes WHERE id = ${id} AND used_at IS NULL`
  return code ?? null
}

/** Counts a try and says whether it still fits in the window. */
export async function withinLimit(
  db: Database,
  key: string,
  limit: { max: number; windowMs: number },
  now: number,
): Promise<boolean> {
  const [row] = await db<{ hits: number }[]>`
    INSERT INTO alendly.rate_limits AS r (key, hits, resets_at)
    VALUES (${key}, 1, ${now + limit.windowMs})
    ON CONFLICT (key) DO UPDATE SET
      hits = CASE WHEN r.resets_at <= ${now} THEN 1 ELSE r.hits + 1 END,
      resets_at = CASE WHEN r.resets_at <= ${now} THEN excluded.resets_at ELSE r.resets_at END
    RETURNING hits`
  return row!.hits <= limit.max
}

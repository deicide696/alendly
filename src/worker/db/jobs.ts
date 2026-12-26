import { MINUTE } from '../../shared/slots.ts'
import type { Database } from '../env.ts'

export type JobKind =
  | 'calendar'
  | 'mail_booked'
  | 'mail_moved'
  | 'mail_canceled'
  | 'mail_limit'
  | 'mail_code'
  | 'host_booked'
  | 'host_moved'
  | 'host_canceled'
  | 'host_broken'
  | 'reminder'

export interface Job {
  id: string
  project_id: string
  kind: JobKind
  booking_id: string | null
  contact_id: string | null
  host_id: string | null
  access_code_id: string | null
  revision: number | null
  run_at: number
  attempts: number
}

export const MAX_ATTEMPTS = 8
const LOCK = 2 * MINUTE

/** Takes jobs that are due. Two runs at the same time never take the same one. */
export async function claimJobs(db: Database, now: number, limit: number): Promise<Job[]> {
  const { results } = await db
    .prepare(
      `UPDATE jobs SET locked_until = ?1, attempts = attempts + 1
        WHERE id IN (
          SELECT id FROM jobs
           WHERE done_at IS NULL AND failed_at IS NULL AND run_at <= ?2
             AND (locked_until IS NULL OR locked_until <= ?2)
           ORDER BY run_at, rowid LIMIT ?3)
       RETURNING *`,
    )
    .bind(now + LOCK, now, limit)
    .all<Job>()
  // The calendar goes first: the e-mails of the same booking carry its Meet link.
  return results.sort((a, b) => Number(b.kind === 'calendar') - Number(a.kind === 'calendar'))
}

export async function finishJob(db: Database, id: string, now: number): Promise<void> {
  await db
    .prepare('UPDATE jobs SET done_at = ?, locked_until = NULL, last_error = NULL WHERE id = ?')
    .bind(now, id)
    .run()
}

/** Puts it off without spending an attempt: it waits for something, it did not fail. */
export async function postponeJob(db: Database, id: string, runAt: number): Promise<void> {
  await db
    .prepare(
      'UPDATE jobs SET run_at = ?, locked_until = NULL, attempts = attempts - 1 WHERE id = ?',
    )
    .bind(runAt, id)
    .run()
}

/** Tries again after 1, 2, 4… minutes, up to 4 hours, and gives up at the last attempt. */
export async function retryJob(
  db: Database,
  job: Job,
  error: { code: string; final: boolean },
  now: number,
): Promise<void> {
  const giveUp = error.final || job.attempts >= MAX_ATTEMPTS
  const wait = Math.min(2 ** (job.attempts - 1), 240) * MINUTE
  await db
    .prepare(
      `UPDATE jobs SET locked_until = NULL, last_error = ?, run_at = ?, failed_at = ? WHERE id = ?`,
    )
    .bind(error.code, giveUp ? job.run_at : now + wait, giveUp ? now : null, job.id)
    .run()
}

export async function countFailedJobs(db: Database, projectId: string): Promise<number> {
  const n = await db
    .prepare('SELECT count(*) AS n FROM jobs WHERE project_id = ? AND failed_at IS NOT NULL')
    .bind(projectId)
    .first<number>('n')
  return n ?? 0
}

export async function retryFailedJobs(db: Database, projectId: string, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE jobs SET failed_at = NULL, attempts = 0, run_at = ?
        WHERE project_id = ? AND failed_at IS NOT NULL`,
    )
    .bind(now, projectId)
    .run()
}

/** Queues the event of every coming booking that the calendar does not have, after connecting it. */
export async function queueUnsynced(db: Database, hostId: string, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO jobs (id, project_id, kind, booking_id, host_id, revision, run_at)
       SELECT lower(hex(randomblob(16))), b.project_id, 'calendar', b.id, b.host_id, b.revision, ?2
         FROM bookings b
        WHERE b.host_id = ?1 AND b.status <> 'held' AND b.starts_at > ?2
          AND b.synced_revision < b.revision
          AND NOT EXISTS (
            SELECT 1 FROM jobs j WHERE j.booking_id = b.id AND j.kind = 'calendar'
               AND j.done_at IS NULL AND j.failed_at IS NULL)`,
    )
    .bind(hostId, now)
    .run()
}

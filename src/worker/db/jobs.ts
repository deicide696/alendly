import { MINUTE } from '../../shared/slots.ts'
import type { Database } from './client.ts'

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
  const jobs = await db<Job[]>`
    WITH due AS MATERIALIZED (
      SELECT id FROM alendly.jobs
       WHERE done_at IS NULL AND failed_at IS NULL AND run_at <= ${now}
         AND (locked_until IS NULL OR locked_until <= ${now})
       ORDER BY run_at, position LIMIT ${limit}
         FOR UPDATE SKIP LOCKED)
    UPDATE alendly.jobs j SET locked_until = ${now + LOCK}, attempts = attempts + 1
      FROM due WHERE j.id = due.id
    RETURNING j.*`
  // The calendar goes first: the e-mails of the same booking carry its Meet link.
  return [...jobs].sort((a, b) => Number(b.kind === 'calendar') - Number(a.kind === 'calendar'))
}

export async function finishJob(db: Database, id: string, now: number): Promise<void> {
  await db`
    UPDATE alendly.jobs SET done_at = ${now}, locked_until = NULL, last_error = NULL
     WHERE id = ${id}`
}

/** Puts it off without spending an attempt: it waits for something, it did not fail. */
export async function postponeJob(db: Database, id: string, runAt: number): Promise<void> {
  await db`
    UPDATE alendly.jobs SET run_at = ${runAt}, locked_until = NULL, attempts = attempts - 1
     WHERE id = ${id}`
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
  await db`
    UPDATE alendly.jobs
       SET locked_until = NULL, last_error = ${error.code},
           run_at = ${giveUp ? job.run_at : now + wait}, failed_at = ${giveUp ? now : null}
     WHERE id = ${job.id}`
}

export async function countFailedJobs(db: Database, projectId: string): Promise<number> {
  const [row] = await db<{ n: number }[]>`
    SELECT count(*) AS n FROM alendly.jobs
     WHERE project_id = ${projectId} AND failed_at IS NOT NULL`
  return row!.n
}

export async function retryFailedJobs(db: Database, projectId: string, now: number): Promise<void> {
  await db`
    UPDATE alendly.jobs SET failed_at = NULL, attempts = 0, run_at = ${now}
     WHERE project_id = ${projectId} AND failed_at IS NOT NULL`
}

/** Queues the event of every coming booking that the calendar does not have, after connecting it. */
export async function queueUnsynced(db: Database, hostId: string, now: number): Promise<void> {
  await db`
    INSERT INTO alendly.jobs (id, project_id, kind, booking_id, host_id, revision, run_at)
    SELECT gen_random_uuid(), b.project_id, 'calendar', b.id, b.host_id, b.revision, ${now}::bigint
      FROM alendly.bookings b
     WHERE b.host_id = ${hostId} AND b.status <> 'held' AND b.starts_at > ${now}
       AND b.synced_revision < b.revision
       AND NOT EXISTS (
         SELECT 1 FROM alendly.jobs j
          WHERE j.booking_id = b.id AND j.kind = 'calendar'
            AND j.done_at IS NULL AND j.failed_at IS NULL)`
}

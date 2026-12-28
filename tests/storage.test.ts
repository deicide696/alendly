import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate } from '../src/config/migrate.ts'
import {
  breakConnection,
  connectionOf,
  saveConnection,
  saveSchedule,
  scheduleOf,
} from '../src/worker/db/agenda.ts'
import { connect, type Database } from '../src/worker/db/client.ts'
import { claimJobs } from '../src/worker/db/jobs.ts'
import { withinLimit } from '../src/worker/db/people.ts'
import { openDatabase, START } from './database.ts'

let owner: Database
let db: Database
let backupUrl: string
let host: { id: string; project_id: string }

beforeEach(async () => {
  const opened = await openDatabase()
  owner = opened.db
  backupUrl = opened.backupUrl
  db = connect(opened.workerUrl, { max: 20 })
  const hosts = await owner<(typeof host)[]>`SELECT id, project_id FROM alendly.hosts`
  host = hosts[0]!
})

afterEach(() => db.end())

const atOnce = <T>(times: number, what: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: times }, (_, i) => what(i)))

test('the Worker writes rows but cannot touch the tables', async () => {
  const refused = [
    db`DROP TABLE alendly.bookings`,
    db`TRUNCATE alendly.bookings`,
    db`ALTER TABLE alendly.bookings DROP CONSTRAINT bookings_no_overlap`,
    db`CREATE TABLE alendly.other (id TEXT)`,
    db`SELECT * FROM alendly.migrations`,
  ]
  for (const result of await Promise.allSettled(refused)) {
    expect(result).toMatchObject({ status: 'rejected', reason: { code: '42501' } })
  }
})

test('the role of the copies reads every table and writes in none', async () => {
  const copier = connect(backupUrl)
  const refused = [
    copier`UPDATE alendly.hosts SET active = false`,
    copier`DELETE FROM alendly.projects`,
    copier`TRUNCATE alendly.bookings`,
    copier`DROP TABLE alendly.bookings`,
    copier`INSERT INTO alendly.rate_limits VALUES ('key', 1, 1)`,
  ]
  for (const result of await Promise.allSettled(refused)) {
    expect(result).toMatchObject({ status: 'rejected', reason: { code: '42501' } })
  }

  // Without its policy a table would look empty to the copy, and nobody would notice.
  const unseen = await owner`
    SELECT relname FROM pg_class AS t
     WHERE relnamespace = 'alendly'::regnamespace AND relkind = 'r'
       AND (NOT has_table_privilege('alendly_backup', t.oid, 'SELECT')
         OR relrowsecurity AND NOT EXISTS (
              SELECT 1 FROM pg_policy
               WHERE polrelid = t.oid AND 'alendly_backup'::regrole = ANY (polroles)
                 AND pg_get_expr(polqual, polrelid) = 'true'))`
  expect(unseen).toHaveLength(0)
  await copier.end()
})

test('nobody else reads anything, even if the schema is published by mistake', async () => {
  // What Supabase asks to run to publish a schema, for the role of its public API.
  const role = `anon_${crypto.randomUUID().replaceAll('-', '')}`
  await owner`CREATE ROLE ${owner(role)}`
  await owner`GRANT ${owner(role)} TO CURRENT_USER`
  try {
    const read = () =>
      owner.begin(async (tx) => {
        await tx`SET LOCAL ROLE ${tx(role)}`
        return tx`SELECT * FROM alendly.hosts`
      })
    await expect(read()).rejects.toMatchObject({ code: '42501' })
    await owner`GRANT USAGE ON SCHEMA alendly TO ${owner(role)}`
    await owner`GRANT ALL ON ALL TABLES IN SCHEMA alendly TO ${owner(role)}`
    expect(await read()).toHaveLength(0)

    const open = await owner`
      SELECT tablename FROM pg_tables
       WHERE schemaname = 'alendly' AND NOT rowsecurity AND tablename <> 'migrations'`
    expect(open).toHaveLength(0)
  } finally {
    await owner`DROP OWNED BY ${owner(role)}`
    await owner`DROP ROLE ${owner(role)}`
  }
})

test('migrating again, even twice at once, changes nothing', async () => {
  expect(await atOnce(2, () => migrate(owner))).toEqual([[], []])
})

test('each job is taken once', async () => {
  await owner`
    INSERT INTO alendly.jobs (id, project_id, kind, run_at)
    SELECT n, ${host.project_id}, 'reminder', ${START}::bigint FROM generate_series(1, 100) AS n`
  const taken = (await atOnce(20, () => claimJobs(db, START, 10))).flat().map((job) => job.id)
  expect(new Set(taken).size).toBe(taken.length)
  while (true) {
    const more = await claimJobs(db, START, 10)
    if (more.length === 0) break
    taken.push(...more.map((job) => job.id))
  }
  expect(taken).toHaveLength(100)
  expect(new Set(taken).size).toBe(100)
})

test('a cut connection found by many at once writes to the host once', async () => {
  const connection = { hostId: host.id, email: 'a@example.com', refreshTokenEnc: 'x', now: START }
  await saveConnection(db, connection)
  const before = (await connectionOf(db, host.id))!
  await atOnce(20, () => breakConnection(db, before, START))
  expect(await connectionOf(db, host.id)).toMatchObject({ status: 'broken' })
  expect(await owner`SELECT id FROM alendly.jobs WHERE kind = 'host_broken'`).toHaveLength(1)
})

test('tries sent together all count', async () => {
  const limit = { max: 5, windowMs: 1000 }
  const answers = await atOnce(20, () => withinLimit(db, 'key', limit, START))
  expect(answers.filter(Boolean)).toHaveLength(5)
  expect(await withinLimit(db, 'key', limit, START + 1000)).toBe(true)
})

test('two schedules saved at once leave one of them whole', async () => {
  const schedule = (hour: string) => ({
    weekly: { 1: [{ start: `${hour}:00`, end: `${hour}:30` }] },
    overrides: { '2027-01-06': [], '2027-01-07': [{ start: `${hour}:00`, end: `${hour}:30` }] },
  })
  await atOnce(10, (i) => saveSchedule(db, host.id, schedule(i % 2 ? '08' : '09')))
  const saved = await scheduleOf(db, host.id)
  expect([schedule('08'), schedule('09')]).toContainEqual(saved)
})

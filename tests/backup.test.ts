import { expect, test } from 'vitest'
import { restoreBackup, takeBackup, type Backup } from '../src/config/backup.ts'
import { connect } from '../src/worker/db/client.ts'
import { bookAsNew, bookingBody, createWorld, manageToken } from './harness.ts'

test('a copy brings back the whole agenda in an empty database', async () => {
  const before = await createWorld()
  await bookAsNew(before)
  // As it travels: taken by the role that only reads, written to a file and read again.
  const copier = connect(before.backupUrl)
  const taken = await takeBackup(copier)
  await copier.end()
  expect(taken).toMatchObject({ tables: (await takeBackup(before.db)).tables })
  const copy = JSON.parse(JSON.stringify(taken)) as Backup
  // Names and e-mails leave encrypted.
  expect(JSON.stringify(copy)).not.toMatch(/Marta|marta@example\.com/)

  const after = await createWorld({ connected: false })
  await expect(restoreBackup(after.db, copy)).rejects.toThrow('ya tiene datos')
  await after.db`TRUNCATE alendly.projects CASCADE`
  await restoreBackup(after.db, copy)
  expect(await takeBackup(after.db)).toMatchObject({ tables: copy.tables })

  // It is alive: the link of the old e-mail opens, its hour is taken and another one is not.
  const { body } = await after.api('/api/manage', {
    token: manageToken(before, 'marta@example.com'),
  })
  expect(body.appointment.status).toBe('confirmed')
  const other = { person: { name: 'Otra', email: 'otra@example.com', phone: '3000000002' } }
  expect((await after.api('/api/bookings', bookingBody(other))).body.error).toBe('slot_taken')
  await bookAsNew(after, { ...other, startsAt: bookingBody().startsAt + 2 * 3_600_000 })
})

test('a copy of another version is refused', async () => {
  const { db } = await createWorld({ connected: false })
  const copy = await takeBackup(db)
  await expect(restoreBackup(db, { ...copy, migrations: ['0000_other.sql'] })).rejects.toThrow(
    'otra versión',
  )
})

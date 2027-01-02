import type { Transaction } from './client.ts'

/** The people a professional writes down. Each one is a contact like any other. */

export interface ClientRow {
  id: string
  email_fp: string | null
  phone_fp: string | null
  data_enc: string
}

/** Leaves each row as it comes, new or not, and adds the page to where they already come. */
export async function saveClients(
  tx: Transaction,
  projectId: string,
  page: string,
  rows: ClientRow[],
  now: number,
): Promise<void> {
  await tx`
    INSERT INTO alendly.contacts AS c
      (id, project_id, email_fp, phone_fp, data_enc, client_of, claimed, created_at, updated_at)
    SELECT id, ${projectId}, email_fp, phone_fp, data_enc, ARRAY[${page}::text], false,
           ${now}::bigint, ${now}::bigint
      FROM jsonb_to_recordset(${tx.json(rows as never)})
           AS r (id text, email_fp text, phone_fp text, data_enc text)
    ON CONFLICT (id) DO UPDATE
       SET email_fp = excluded.email_fp, phone_fp = excluded.phone_fp, data_enc = excluded.data_enc,
           client_of = ARRAY (SELECT unnest(c.client_of) UNION SELECT unnest(excluded.client_of)),
           updated_at = excluded.updated_at`
}

/** The contact is now of whoever signed in with that address. */
export async function giveContact(
  tx: Transaction,
  contact: ClientRow & { google_fp: string | null },
  now: number,
): Promise<void> {
  await tx`
    UPDATE alendly.contacts
       SET claimed = true, email_fp = ${contact.email_fp}, google_fp = ${contact.google_fp},
           data_enc = ${contact.data_enc}, updated_at = ${now}
     WHERE id = ${contact.id}`
}

/** All that one contact had goes to another, who is the same person, and the first is gone. */
export async function joinContacts(
  tx: Transaction,
  from: string,
  into: Omit<ClientRow, 'email_fp'>,
  now: number,
): Promise<void> {
  await Promise.all([
    tx`
      UPDATE alendly.contacts AS c
         SET client_of = ARRAY (SELECT unnest(c.client_of) UNION SELECT unnest(f.client_of)),
             phone_fp = ${into.phone_fp}, data_enc = ${into.data_enc}, updated_at = ${now}
        FROM alendly.contacts f
       WHERE c.id = ${into.id} AND f.id = ${from}`,
    tx`UPDATE alendly.bookings SET contact_id = ${into.id} WHERE contact_id = ${from}`,
    tx`UPDATE alendly.consents SET contact_id = ${into.id} WHERE contact_id = ${from}`,
    tx`DELETE FROM alendly.contacts WHERE id = ${from}`,
  ])
}

import { Hono } from 'hono'
import { z } from 'zod'
import { addClients, joinClients, listClients, markClient } from '../clients.ts'
import { listEventTypes } from '../db/agenda.ts'
import { pagesOf } from '../doors.ts'
import { ApiError } from '../errors.ts'
import { readBody, type App, type Ctx } from '../http.ts'
import { emailSchema, nameSchema, phoneSchema } from './fields.ts'

/** Who comes, in the panel. Each change answers with the whole list. */
export const clientRoutes = new Hono<App>()

clientRoutes.get('/', async (c) => c.json(await listClients(c)))

const PersonSchema = z
  .object({
    name: nameSchema,
    phone: phoneSchema.optional(),
    email: emailSchema.optional(),
    minorName: nameSchema.optional(),
  })
  .refine((person) => person.phone ?? person.email)

clientRoutes.post('/', async (c) => {
  const { page, people } = await readBody(
    c,
    z.object({ page: z.string().max(80), people: z.array(PersonSchema).min(1).max(50) }),
  )
  await checkPage(c, page)
  const { minors } = c.get('project').settings.privacy
  if (minors !== 'guardian' && people.some((person) => person.minorName)) {
    throw new ApiError(400, 'invalid_body')
  }
  await addClients(c, page, people)
  return c.json(await listClients(c))
})

clientRoutes.post('/:id/came', async (c) => {
  const { page } = await readBody(c, z.object({ page: z.string().max(80) }))
  await checkPage(c, page)
  await markClient(c, c.req.param('id'), page)
  return c.json(await listClients(c))
})

clientRoutes.post('/:id/join', async (c) => {
  const { into } = await readBody(c, z.object({ into: z.string().max(80) }))
  await joinClients(c, c.req.param('id'), into)
  return c.json(await listClients(c))
})

async function checkPage(c: Ctx, page: string): Promise<void> {
  const pages = pagesOf(await listEventTypes(c.get('s').db, c.get('project').id))
  if (!pages.includes(page)) throw new ApiError(400, 'invalid_body')
}

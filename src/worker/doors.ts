import type { EventType } from './db/agenda.ts'
import type { Booking } from './db/bookings.ts'
import type { Project } from './db/projects.ts'
import { ApiError } from './errors.ts'
import type { Ctx } from './http.ts'
import type { Services } from './services.ts'
import type { Visitor } from './visitor.ts'

/** `returning`: whoever already came gets, without the private link, what it opens. */
export type Door = 'public' | 'link' | 'returning'

export async function doorOf(
  c: Ctx,
  visitor: Visitor | null,
  privateToken?: string,
): Promise<Door> {
  if (privateToken) {
    const id = await c.get('s').vault.readLink('private-link', privateToken)
    if (id === privateLinkId(c.get('project'))) return 'link'
  }
  // An old link does not stop them either.
  if (visitor?.contact?.came_before) return 'returning'
  if (privateToken) throw new ApiError(403, 'link_expired')
  return 'public'
}

/** What the page shows to whoever comes through a door. */
export function offered(eventTypes: EventType[], door: Door): EventType[] {
  const active = eventTypes.filter((type) => type.active)
  const theirs = door === 'public' ? [] : active.filter((type) => type.inPrivate)
  // A professional may have nothing apart for whoever comes back.
  return theirs.length > 0 ? theirs : active.filter((type) => type.inPublic)
}

/** What they may book. It is more than they see: a page left open may be from before they came. */
export function opens(eventType: EventType, door: Door): boolean {
  return eventType.active && (eventType.inPublic || (door !== 'public' && eventType.inPrivate))
}

export function maxFuture(project: Project, door: Door): number {
  return door === 'public' ? project.maxFuturePublic : project.maxFuturePrivate
}

export function privateLinkId(project: Pick<Project, 'id' | 'privateLinkVersion'>): string {
  return `${project.id}:${project.privateLinkVersion}`
}

/**
 * The page where a booking was made. Who came through a private link gets that same link: if the
 * professional changed it since, it no longer opens, and nobody learns the new one from here.
 */
export async function doorPath(vault: Services['vault'], booking: Booking): Promise<string> {
  const { project_id: id, private_link_version: privateLinkVersion } = booking
  if (privateLinkVersion === null) return '/'
  return `/privado#${await vault.link('private-link', privateLinkId({ id, privateLinkVersion }))}`
}

import type { EventType } from './db/agenda.ts'
import type { Booking } from './db/bookings.ts'
import type { Project } from './db/projects.ts'
import { ApiError } from './errors.ts'
import type { Ctx } from './http.ts'
import type { Services } from './services.ts'
import type { Visitor } from './visitor.ts'

/** How somebody comes into a page. `returning`: they came before, and need no private link. */
export type Door = 'public' | 'link' | 'returning'

export interface PrivateLink {
  page: string
  /** The one of before the professional changed it still says its page, but opens nothing. */
  current: boolean
}

export async function readPrivateLink(c: Ctx, token?: string): Promise<PrivateLink | null> {
  if (!token) return null
  const project = c.get('project')
  const said = await c.get('s').vault.readLink('private-link', token)
  const [id, version, page = ''] = said?.split(':') ?? []
  if (id !== project.id) return { page: '', current: false }
  return { page, current: Number(version) === project.privateLinkVersion }
}

export function doorOf(page: string, visitor: Visitor | null, link: PrivateLink | null): Door {
  const isHere = link?.page === page
  if (isHere && link.current) return 'link'
  // An old link does not stop them either.
  if (visitor?.contact?.came_to.includes(page)) return 'returning'
  if (isHere) throw new ApiError(403, 'link_expired')
  return 'public'
}

export function pagesOf(eventTypes: EventType[]): string[] {
  return [...new Set(eventTypes.map((type) => type.page))]
}

/** What each page shows to this person, who may be new in one and a client in another. */
export function offeredTo(
  visitor: Visitor | null,
  eventTypes: EventType[],
  link: PrivateLink | null = null,
): EventType[] {
  return pagesOf(eventTypes).flatMap((page) =>
    offered(
      eventTypes.filter((type) => type.page === page),
      doorOf(page, visitor, link),
    ),
  )
}

function offered(eventTypes: EventType[], door: Door): EventType[] {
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

export function privateLinkId(
  project: Pick<Project, 'id' | 'privateLinkVersion'>,
  page: string,
): string {
  return [project.id, project.privateLinkVersion, ...(page ? [page] : [])].join(':')
}

/**
 * The page where a booking was made. Who came through a private link gets that same link: if the
 * professional changed it since, it no longer opens, and nobody learns the new one from here.
 */
export async function doorPath(
  vault: Services['vault'],
  booking: Booking,
  page: string,
): Promise<string> {
  const { project_id: id, private_link_version: privateLinkVersion } = booking
  if (privateLinkVersion === null) return `/${page}`
  const link = await vault.link('private-link', privateLinkId({ id, privateLinkVersion }, page))
  return `/privado#${link}`
}

/**
 * The same for an e-mail, where the address of another page would tell what the appointment is. So
 * it opens the one of the appointment, which leads there.
 */
export async function discreetDoorPath(
  vault: Services['vault'],
  booking: Booking,
  page: string,
): Promise<string> {
  if (page) return `/cita#${await vault.link('manage-link', booking.id)}`
  return doorPath(vault, booking, page)
}

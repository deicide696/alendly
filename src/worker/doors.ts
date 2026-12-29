import type { Booking } from './db/bookings.ts'
import type { Project } from './db/projects.ts'
import type { Services } from './services.ts'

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

import type { MeAnswer, PublicEventType } from '../../shared/api.ts'

/** How somebody stands in a page of the agenda. */
export function inPage(me: MeAnswer | null, page: string) {
  return me?.pages.find((one) => one.page === page)
}

/**
 * Each page speaks only of its own kinds of appointment. On the main one, whoever already came
 * through another page finds first what they came for.
 */
export function offeredIn(page: string, eventTypes: PublicEventType[], me: MeAnswer | null) {
  if (page) return eventTypes.filter((type) => type.page === page)
  const came = (type: PublicEventType) => inPage(me, type.page)?.came === true
  return [
    ...eventTypes.filter(came),
    ...eventTypes.filter((type) => type.page === '' && !came(type)),
  ]
}

/** Without those of a page where they already have as many appointments as they may. */
export function withRoom(
  eventTypes: PublicEventType[],
  me: MeAnswer | null,
  door: 'public' | 'private',
) {
  return eventTypes.filter((type) => inPage(me, type.page)?.canBook[door] !== false)
}

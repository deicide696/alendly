import type { GoogleAnswer } from '../shared/api.ts'
import { call, LONG_WAIT } from './api.ts'
import { project } from './project.ts'

type Who = 'client' | 'host'

const TRIP = 'alendly.trip'
const PERSON = 'alendly.google'
const CHOOSE = 'alendly.choose'

/** Instagram, Facebook and the like open links in a browser of their own, where Google refuses. */
export const inAppBrowser =
  /FBAN|FBAV|Instagram|Line\/|TikTok|BytedanceWebview|; wv\)/.test(navigator.userAgent) ||
  (/iPhone|iPad/.test(navigator.userAgent) &&
    !navigator.userAgent.includes('Safari/') &&
    !(navigator as { standalone?: boolean }).standalone)

/** Leaves for Google. This tab keeps where it was, because the "#" of a link never travels. */
export async function leaveForGoogle(who: Who): Promise<void> {
  const choose = sessionStorage.getItem(CHOOSE) !== null
  const { url } = await call<{ url: string }>('/google/sign-in', { for: who, choose })
  sessionStorage.removeItem(PERSON)
  if (location.pathname !== '/entrar') {
    const back = `${location.pathname}${location.search}${location.hash}`
    sessionStorage.setItem(TRIP, JSON.stringify({ who, back }))
  }
  location.assign(url)
}

export function currentTrip(): { who: Who; back: string } {
  const kept = sessionStorage.getItem(TRIP)
  return kept ? (JSON.parse(kept) as { who: Who; back: string }) : { who: 'client', back: '/' }
}

/** What Google brought back in the address of /entrar. */
export async function finishSignIn(answer: { state: string; code: string }): Promise<void> {
  const { me, person } = await call<GoogleAnswer>('/google/sign-in/finish', answer, {
    wait: LONG_WAIT,
  })
  sessionStorage.removeItem(CHOOSE)
  if (me) {
    project.me = me
    project.eventTypes = null
  }
  if (person) sessionStorage.setItem(PERSON, JSON.stringify(person))
}

/** After leaving, Google must not bring the same account back without asking. */
export function chooseNextTime(): void {
  sessionStorage.setItem(CHOOSE, '1')
}

/** Somebody whose address Google does not vouch for. It only saves them the typing. */
export function personFromGoogle(): { name: string; email: string } | null {
  const kept = sessionStorage.getItem(PERSON)
  return kept ? (JSON.parse(kept) as { name: string; email: string }) : null
}

export function dropPersonFromGoogle(): void {
  sessionStorage.removeItem(PERSON)
}

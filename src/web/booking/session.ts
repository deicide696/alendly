import { useState } from 'preact/hooks'
import type { MeAnswer } from '../../shared/api.ts'
import { call, codeOf } from '../api.ts'
import { useLoad } from '../ui/controls.tsx'

const KEY = 'alendly.session'

/** The proof that a mailbox belongs to this person. It lasts an hour and dies with the tab. */
export function useMe() {
  const [session, setSession] = useState(() => sessionStorage.getItem(KEY) ?? undefined)
  const save = (next: string | undefined) => {
    if (next) sessionStorage.setItem(KEY, next)
    else sessionStorage.removeItem(KEY)
    setSession(next)
  }
  const me = useLoad(
    async (signal) => {
      if (!session) return null
      try {
        return await call<MeAnswer>('/me', undefined, { session, signal })
      } catch (error) {
        if (codeOf(error) !== 'session_expired') throw error
        save(undefined)
        return null
      }
    },
    [session],
  )
  return { session, signIn: save, signOut: () => save(undefined), me }
}

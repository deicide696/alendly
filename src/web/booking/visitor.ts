import { useState } from 'preact/hooks'
import type { MeAnswer } from '../../shared/api.ts'
import { call } from '../api.ts'
import { chooseNextTime } from '../google.ts'
import { project } from '../project.ts'

/** Who is visiting, if this browser knows. The proof is in a cookie that no script can read. */
export function useVisitor() {
  const [me, setMe] = useState(project.me)
  const change = (now: MeAnswer | null) => {
    // What the page brought is what it offers to whoever was there.
    if (!me !== !now) project.eventTypes = null
    project.me = now
    setMe(now)
  }
  return {
    me,
    signedIn: change,
    remembered: () => me && change({ ...me, remembered: true }),
    expired: () => change(null),
    forget: async (everywhere = false) => {
      await call('/me/forget', { everywhere })
      chooseNextTime()
      change(null)
    },
  }
}

export type Visitor = ReturnType<typeof useVisitor>

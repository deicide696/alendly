import { useState } from 'preact/hooks'
import type { MeAnswer } from '../../shared/api.ts'
import { call, codeOf } from '../api.ts'
import { project } from '../project.ts'
import { useLoad } from '../ui/controls.tsx'

/** Who is visiting, if this browser knows. The proof is in a cookie that no script can read. */
export function useVisitor() {
  const [known, setKnown] = useState(project.visitor)
  const read = useLoad(
    async (signal) => {
      if (!known) return null
      try {
        return await call<MeAnswer>('/me', undefined, { signal })
      } catch (error) {
        if (codeOf(error) !== 'session_expired') throw error
        setKnown(false)
        return null
      }
    },
    [known],
  )
  return {
    me: known ? (read.data ?? null) : null,
    loading: known && !read.data && !read.error,
    error: known ? read.error : undefined,
    reload: read.reload,
    signedIn: () => setKnown(true),
    expired: () => setKnown(false),
    forget: async (everywhere = false) => {
      await call('/me/forget', { everywhere })
      setKnown(false)
    },
  }
}

export type Visitor = ReturnType<typeof useVisitor>

import type { ComponentType } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { Loading, Notice } from './controls.tsx'

/** A component that is downloaded the first time it shows. */
export function later(load: () => Promise<ComponentType>): ComponentType {
  return function Later() {
    const [Component, setComponent] = useState<ComponentType | null>(null)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
      load().then(
        (loaded) => setComponent(() => loaded),
        () => setFailed(true),
      )
    }, [])
    if (failed) return <Notice kind="error">No se pudo cargar. Recarga la página.</Notice>
    return Component ? <Component /> : <Loading />
  }
}

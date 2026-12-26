import { useEffect, useRef } from 'preact/hooks'
import { CallError } from '../api.ts'
import { project } from '../project.ts'

interface Turnstile {
  render(element: HTMLElement, options: object): string
  reset(id: string): void
  remove(id: string): void
}

let script: Promise<Turnstile> | undefined

function loadTurnstile(): Promise<Turnstile> {
  script ??= new Promise((resolve, reject) => {
    const element = document.createElement('script')
    element.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    element.onload = () => resolve((window as unknown as { turnstile: Turnstile }).turnstile)
    element.onerror = () => {
      script = undefined
      element.remove()
      reject(new CallError('robot_check'))
    }
    document.head.append(element)
  })
  return script
}

function nextProof() {
  let resolve!: (token: string) => void
  const promise = new Promise<string>((done) => (resolve = done))
  return { promise, resolve }
}

/**
 * Cloudflare's check that a person is there. It shows only when Cloudflare wants a click, and does
 * nothing in an installation without its keys. Each proof serves once, so `prove` asks for another.
 */
export function useTurnstile() {
  const box = useRef<HTMLDivElement>(null)
  const widget = useRef<string | undefined>(undefined)
  const proof = useRef(nextProof())
  const siteKey = project.turnstileSiteKey

  useEffect(() => {
    if (!siteKey) return
    let gone = false
    let turnstile: Turnstile | undefined
    loadTurnstile().then(
      (loaded) => {
        if (gone || !box.current) return
        turnstile = loaded
        widget.current = loaded.render(box.current, {
          sitekey: siteKey,
          appearance: 'interaction-only',
          callback: (token: string) => proof.current.resolve(token),
          'expired-callback': () => (proof.current = nextProof()),
        })
      },
      () => undefined,
    )
    return () => {
      gone = true
      if (widget.current) turnstile?.remove(widget.current)
    }
  }, [siteKey])

  const prove = async (): Promise<string | undefined> => {
    if (!siteKey) return undefined
    const turnstile = await loadTurnstile()
    const token = await Promise.race([
      proof.current.promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new CallError('robot_check')), 60_000),
      ),
    ])
    proof.current = nextProof()
    if (widget.current) turnstile.reset(widget.current)
    return token
  }
  return { widget: siteKey ? <div ref={box} class="turnstile" /> : null, prove }
}

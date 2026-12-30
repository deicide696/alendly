import { useEffect, useRef } from 'preact/hooks'
import { CallError } from '../api.ts'
import { project } from '../project.ts'

interface Turnstile {
  render(element: HTMLElement, options: object): string
  reset(id: string): void
  remove(id: string): void
}

/** How long to wait for Cloudflare, unless the person still has something to click. */
const WAIT = 15_000

let script: Promise<Turnstile> | undefined

function loadTurnstile(): Promise<Turnstile> {
  script ??= new Promise((resolve, reject) => {
    const element = document.createElement('script')
    const fail = () => {
      clearTimeout(timer)
      script = undefined
      element.remove()
      reject(new CallError('robot_check'))
    }
    const timer = setTimeout(fail, WAIT)
    element.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    element.onload = () => {
      clearTimeout(timer)
      resolve((window as unknown as { turnstile: Turnstile }).turnstile)
    }
    element.onerror = fail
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
  const widget = useRef<{ reset: () => void; remove: () => void } | null>(null)
  const proof = useRef(nextProof())
  const clicking = useRef(false)
  const siteKey = project.turnstileSiteKey

  /** Draws the check, unless it is there already. */
  const draw = async () => {
    const turnstile = await loadTurnstile()
    if (widget.current || !box.current) return
    const id = turnstile.render(box.current, {
      sitekey: siteKey,
      appearance: 'interaction-only',
      callback: (token: string) => proof.current.resolve(token),
      'expired-callback': () => (proof.current = nextProof()),
      'before-interactive-callback': () => (clicking.current = true),
      'after-interactive-callback': () => (clicking.current = false),
    })
    widget.current = { reset: () => turnstile.reset(id), remove: () => turnstile.remove(id) }
  }

  useEffect(() => {
    if (!siteKey) return
    // Early, so that the proof is there when it is needed. If it fails, `prove` tries again.
    draw().catch(() => undefined)
    return () => widget.current?.remove()
  }, [siteKey])

  const prove = async (): Promise<string | undefined> => {
    if (!siteKey) return undefined
    await draw()
    let timer: ReturnType<typeof setInterval> | undefined
    const tooLong = new Promise<never>((_, reject) => {
      timer = setInterval(() => {
        if (!clicking.current) reject(new CallError('robot_check'))
      }, WAIT)
    })
    try {
      return await Promise.race([proof.current.promise, tooLong])
    } finally {
      clearInterval(timer)
      proof.current = nextProof()
      widget.current?.reset()
    }
  }
  return { widget: siteKey ? <div ref={box} class="turnstile" /> : null, prove }
}

import type { ComponentChildren } from 'preact'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { codeOf, textOf } from '../api.ts'

export function Notice({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'error' | 'success'
  children: ComponentChildren
}) {
  return (
    <div class={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

export function Loading({ text = 'Cargando…' }: { text?: string }) {
  return (
    <p class="loading" role="status">
      <span class="spinner" aria-hidden="true" />
      {text}
    </p>
  )
}

/** The heading of a step. It takes the focus, so a screen reader says where the person is now. */
export function Title({ children }: { children: ComponentChildren }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children}
    </h1>
  )
}

interface ButtonProps {
  kind?: 'primary' | 'secondary' | 'danger' | 'link'
  type?: 'button' | 'submit'
  class?: string
  busy?: boolean
  disabled?: boolean
  onClick?: () => void
  children: ComponentChildren
}

export function Button({
  kind = 'secondary',
  type = 'button',
  busy = false,
  class: extra = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button {...rest} type={type} class={`button ${kind} ${extra}`} aria-busy={busy}>
      {busy && <span class="spinner" aria-hidden="true" />}
      {children}
    </button>
  )
}

export function Back({ onClick }: { onClick: () => void }) {
  return (
    <Button kind="link" class="back" onClick={onClick}>
      ‹ Volver
    </Button>
  )
}

interface FieldProps {
  label: string
  hint?: string
  value: string | number
  onValue: (value: string) => void
  type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'time'
  class?: string
  required?: boolean
  readOnly?: boolean
  autoComplete?: string
  inputMode?: 'numeric' | 'email'
  pattern?: string
  title?: string
  minLength?: number
  maxLength?: number
  min?: number | string
  max?: number | string
}

export function Field({ label, hint, onValue, type = 'text', ...rest }: FieldProps) {
  const id = useId()
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <input
        {...rest}
        // The types of Preact want one literal here, not one of several.
        type={type as 'text'}
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onInput={(event) => onValue(event.currentTarget.value)}
      />
      {hint && (
        <p class="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  )
}

export function Check({
  checked,
  onValue,
  required = false,
  disabled = false,
  children,
}: {
  checked: boolean
  onValue: (checked: boolean) => void
  required?: boolean
  disabled?: boolean
  children: ComponentChildren
}) {
  return (
    <label class="check">
      <input
        type="checkbox"
        checked={checked}
        required={required}
        disabled={disabled}
        onChange={(event) => onValue(event.currentTarget.checked)}
      />
      <span>{children}</span>
    </label>
  )
}

/** Runs something that can fail: one at a time, with its error in words. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ code: string; text: string } | null>(null)
  const running = useRef(false)

  const run = async (action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (failure) {
      setError({ code: codeOf(failure), text: textOf(failure) })
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, error, run, clear: () => setError(null) }
}

/** Reads something when the page needs it, unless it came with the page, and again with `reload`. */
export function useLoad<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: unknown[],
  already?: T,
) {
  const [state, setState] = useState<{ data?: T; error?: unknown }>(
    already === undefined ? {} : { data: already },
  )
  const [times, setTimes] = useState(0)
  const skip = useRef(already !== undefined)
  useEffect(() => {
    if (skip.current) {
      skip.current = false
      return
    }
    const stop = new AbortController()
    load(stop.signal).then(
      (data) => !stop.signal.aborted && setState({ data }),
      (error: unknown) => !stop.signal.aborted && setState({ error }),
    )
    return () => stop.abort()
  }, [...deps, times])
  const reload = () => {
    // What failed goes away, so it is clear that it is trying again.
    setState((now) => (now.error ? {} : now))
    setTimes((n) => n + 1)
  }
  return { ...state, reload }
}

/** It tries again by itself as soon as there is a connection. */
export function LoadFailed({ error, retry }: { error: unknown; retry: () => void }) {
  // Not at once: a phone says that it is online a little before it can reach anything.
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const soon = () => (timer = setTimeout(retry, 500))
    addEventListener('online', soon)
    return () => {
      clearTimeout(timer)
      removeEventListener('online', soon)
    }
  }, [])
  return (
    <Notice kind="error">
      <p>{textOf(error)}</p>
      <Button onClick={retry}>Volver a intentar</Button>
    </Notice>
  )
}

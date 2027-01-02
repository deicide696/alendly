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

export function CopyButton({ text, children }: { text: string; children: ComponentChildren }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        })
      }
    >
      {copied ? 'Copiado' : children}
    </Button>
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
  hint?: ComponentChildren
  /** What is wrong with it, said beside it. */
  error?: ComponentChildren
  /** Takes the focus as it appears: the button that brought it is gone. */
  focus?: boolean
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

export function Field({
  label,
  hint,
  error,
  focus = false,
  onValue,
  type = 'text',
  ...rest
}: FieldProps) {
  const id = useId()
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus) ref.current?.focus()
  }, [])
  const notes = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ')
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <input
        {...rest}
        ref={ref}
        // The types of Preact want one literal here, not one of several.
        type={type as 'text'}
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={notes || undefined}
        onInput={(event) => onValue(event.currentTarget.value)}
      />
      {error && <Wrong id={`${id}-error`}>{error}</Wrong>}
      {hint && (
        <p class="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  )
}

function Wrong({ id, children }: { id: string; children: ComponentChildren }) {
  return (
    <div class="wrong" id={id}>
      {children}
    </div>
  )
}

export function Check({
  checked,
  onValue,
  required = false,
  disabled = false,
  error,
  children,
}: {
  checked: boolean
  onValue: (checked: boolean) => void
  required?: boolean
  disabled?: boolean
  error?: string | undefined
  children: ComponentChildren
}) {
  const id = useId()
  return (
    <div>
      <label class="check">
        <input
          type="checkbox"
          checked={checked}
          required={required}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? id : undefined}
          onChange={(event) => onValue(event.currentTarget.checked)}
        />
        <span>{children}</span>
      </label>
      {error && <Wrong id={id}>{error}</Wrong>}
    </div>
  )
}

/** Says beside each field what it lacks, all at once, and takes the person to the first one. */
export function useProblems() {
  const [shown, setShown] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (tries === 0) return
    const first = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
    first?.focus({ preventScroll: true })
    first?.scrollIntoView({ block: 'center' })
  }, [tries])
  return {
    form,
    /** What is wrong with a field, once the person tried to go on. */
    say: (problem: string | false | null | undefined) => (shown && problem) || undefined,
    /** Whether the person can go on. */
    pass: (...problems: unknown[]) => {
      const wrong = problems.some(Boolean)
      setShown(wrong)
      if (wrong) setTries((n) => n + 1)
      return !wrong
    },
  }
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

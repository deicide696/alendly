import { useState } from 'preact/hooks'
import type { Hours } from '../../shared/config.ts'
import { formatDay, formatZone } from '../../shared/format.ts'
import { call } from '../api.ts'
import { locale } from '../project.ts'
import { Button, Field, Notice, Title, useAction } from '../ui/controls.tsx'
import type { PanelProps } from './Panel.tsx'

const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const NEW_HOURS: Hours = { start: '09:00', end: '12:00' }

export function Schedule({ state, reload }: PanelProps) {
  const [weekly, setWeekly] = useState(state.weekly)
  const [overrides, setOverrides] = useState(state.overrides)
  const [day, setDay] = useState('')
  const [saved, setSaved] = useState(false)
  const [pending, setPending] = useState(false)
  const { busy, error, run } = useAction()

  const change = <T,>(set: (value: T) => void) => {
    return (value: T) => {
      setSaved(false)
      setPending(true)
      set(value)
    }
  }
  const changeWeekly = change(setWeekly)
  const changeOverrides = change(setOverrides)
  const wrong = [...Object.values(weekly), ...Object.values(overrides)].some(
    (hours) => !fits(hours),
  )
  const save = () =>
    run(async () => {
      await call('/panel/schedule', { weekly, overrides }, { method: 'PUT' })
      setSaved(true)
      setPending(false)
      reload()
    })

  const dates = Object.keys(overrides).sort()
  // The day of the professional, whatever the device says.
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: state.host.timeZone }).format()

  return (
    <section>
      <Title>Horario</Title>
      <div class="card">
        <h2>Cerrar o cambiar un día</h2>
        <p>Para festivos, vacaciones o un día con otras horas.</p>
        {dates.map((date) => (
          <DayHours
            key={date}
            name={formatDay(Date.parse(`${date}T12:00:00Z`), 'UTC', locale)}
            hours={overrides[date]!}
            onHours={(hours) => changeOverrides({ ...overrides, [date]: hours })}
            onRemove={() => {
              const { [date]: _, ...rest } = overrides
              changeOverrides(rest)
            }}
          />
        ))}
        {dates.length > 0 && (
          <p class="hint">Las citas que ya tienes en esos días siguen en pie.</p>
        )}
        <form
          class="inline"
          onSubmit={(event) => {
            event.preventDefault()
            if (!overrides[day]) changeOverrides({ ...overrides, [day]: [] })
            setDay('')
          }}
        >
          <Field label="Fecha" type="date" min={today} value={day} onValue={setDay} required />
          <Button type="submit">Cerrar este día</Button>
        </form>
      </div>

      <div class="card">
        <h2>Cada semana</h2>
        <p>
          Las horas en que atiendes, en {formatZone(Date.now(), state.host.timeZone, locale)}. Lo
          que tengas en Google Calendar no se ofrece.
        </p>
        {DAYS.map((name, i) => (
          <DayHours
            key={name}
            name={name}
            hours={weekly[i + 1] ?? []}
            onHours={(hours) => changeWeekly({ ...weekly, [i + 1]: hours })}
          />
        ))}
      </div>

      {(pending || saved || error) && (
        <div class="save">
          {wrong && (
            <Notice kind="error">
              Revisa las horas: hay una que termina antes de empezar o que se cruza con otra.
            </Notice>
          )}
          {error && <Notice kind="error">{error.text}</Notice>}
          {saved && <Notice kind="success">Horario guardado.</Notice>}
          {pending && (
            <Button kind="primary" busy={busy} disabled={wrong} onClick={() => void save()}>
              Guardar horario
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

/** The same rule as DayHoursSchema, to say it before saving. */
function fits(hours: Hours[]): boolean {
  const sorted = [...hours].sort((a, b) => a.start.localeCompare(b.start))
  return sorted.every((h, i) => h.start < h.end && (i === 0 || sorted[i - 1]!.end <= h.start))
}

function DayHours({
  name,
  hours,
  onHours,
  onRemove,
}: {
  name: string
  hours: Hours[]
  onHours: (hours: Hours[]) => void
  onRemove?: () => void
}) {
  const set = (i: number, changes: Partial<Hours>) =>
    onHours(hours.map((h, j) => (j === i ? { ...h, ...changes } : h)))
  return (
    <fieldset class="hours">
      <legend>{name}</legend>
      <div>
        {hours.length === 0 && <p class="facts">No atiendes</p>}
        {hours.map((h, i) => (
          <div key={i} class="range">
            <input
              type="time"
              aria-label={`${name}, desde`}
              value={h.start}
              required
              onInput={(event) => set(i, { start: event.currentTarget.value })}
            />
            <span>a</span>
            <input
              type="time"
              aria-label={`${name}, hasta`}
              value={h.end}
              required
              onInput={(event) => set(i, { end: event.currentTarget.value })}
            />
            <button
              type="button"
              class="remove"
              aria-label={`Quitar de ${h.start} a ${h.end}`}
              onClick={() => onHours(hours.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        ))}
        <p class="actions">
          <Button
            kind="link"
            onClick={() =>
              onHours([...hours, hours.length ? { start: '14:00', end: '18:00' } : NEW_HOURS])
            }
          >
            Agregar horas
          </Button>
          {onRemove && (
            <Button kind="link" onClick={onRemove}>
              Volver al horario normal
            </Button>
          )}
        </p>
      </div>
    </fieldset>
  )
}

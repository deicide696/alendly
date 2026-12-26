import { useState } from 'preact/hooks'
import type { PanelEventType } from '../../shared/api.ts'
import type { EventRules } from '../../shared/config.ts'
import { call } from '../api.ts'
import { Button, Check, Field, Notice, Title, useAction } from '../ui/controls.tsx'
import type { PanelProps } from './Panel.tsx'

export function EventTypes({ state, reload }: PanelProps) {
  return (
    <section>
      <Title>Tipos de cita</Title>
      {state.eventTypes.map((type) => (
        <EventType key={type.id} type={type} reload={reload} />
      ))}
    </section>
  )
}

/** In hours or days for whoever reads it, in minutes for the database. */
const RULES: { key: keyof EventRules; label: string; per: number; min: number; max: number }[] = [
  { key: 'durationMin', label: 'Duración (minutos)', per: 1, min: 5, max: 720 },
  { key: 'stepMin', label: 'Ofrecer una hora cada (minutos)', per: 1, min: 5, max: 720 },
  { key: 'bufferBeforeMin', label: 'Descanso antes (minutos)', per: 1, min: 0, max: 240 },
  { key: 'bufferAfterMin', label: 'Descanso después (minutos)', per: 1, min: 0, max: 240 },
  { key: 'minNoticeMin', label: 'Reservar con anticipación (horas)', per: 60, min: 0, max: 720 },
  {
    key: 'changeNoticeMin',
    label: 'Mover o cancelar con anticipación (horas)',
    per: 60,
    min: 0,
    max: 720,
  },
  { key: 'maxDaysAhead', label: 'Ofrecer hasta (días)', per: 1, min: 1, max: 365 },
]

function EventType({ type, reload }: { type: PanelEventType; reload: () => void }) {
  const [active, setActive] = useState(type.active)
  const [price, setPrice] = useState(type.price)
  const [rules, setRules] = useState(
    () =>
      Object.fromEntries(RULES.map(({ key, per }) => [key, String(type[key] / per)])) as Record<
        keyof EventRules,
        string
      >,
  )
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()

  const save = () =>
    run(async () => {
      setSaved(false)
      const minutes = Object.fromEntries(
        RULES.map(({ key, per }) => [key, Math.round(Number(rules[key]) * per)]),
      )
      await call(`/panel/event-types/${type.id}`, { active, price, ...minutes }, { method: 'PUT' })
      setSaved(true)
      reload()
    })

  return (
    <details class="card">
      <summary>
        <h2>{type.name}</h2>
        <span class="facts">
          {[
            type.active ? `${type.durationMin} minutos` : 'No se puede reservar',
            type.inPublic && 'página pública',
            type.inPrivate && 'enlace privado',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </summary>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <Check checked={active} onValue={setActive}>
          Se puede reservar
        </Check>
        <div class="grid">
          {RULES.map(({ key, label, min, max }) => (
            <Field
              key={key}
              label={label}
              type="number"
              min={min}
              max={max}
              value={rules[key]}
              onValue={(value) => setRules({ ...rules, [key]: value })}
              required
            />
          ))}
          <Field
            label="Precio (vacío para no mostrarlo)"
            value={price}
            onValue={setPrice}
            maxLength={40}
          />
        </div>
        {error && <Notice kind="error">{error.text}</Notice>}
        {saved && <Notice kind="success">Guardado. Las citas ya reservadas no cambian.</Notice>}
        <Button kind="primary" type="submit" busy={busy}>
          Guardar
        </Button>
      </form>
    </details>
  )
}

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
  { key: 'stepMin', label: 'Mostrar una hora cada (minutos)', per: 1, min: 5, max: 720 },
  { key: 'bufferBeforeMin', label: 'Descanso antes (minutos)', per: 1, min: 0, max: 240 },
  { key: 'bufferAfterMin', label: 'Descanso después (minutos)', per: 1, min: 0, max: 240 },
  {
    key: 'minNoticeMin',
    label: 'Anticipación mínima para reservar (horas)',
    per: 60,
    min: 0,
    max: 720,
  },
  {
    key: 'changeNoticeMin',
    label: 'Anticipación mínima para mover o cancelar (horas)',
    per: 60,
    min: 0,
    max: 720,
  },
  {
    key: 'maxDaysAhead',
    label: 'Se puede reservar hasta (días después)',
    per: 1,
    min: 1,
    max: 365,
  },
]

/** The one that changes most often: the others wait folded. */
const REST = RULES.find(({ key }) => key === 'bufferAfterMin')!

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

  const rule = ({ key, label, min, max }: (typeof RULES)[number]) => (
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
  )

  return (
    <details class="card">
      <summary>
        <h2>{type.name}</h2>
        <span class="facts">
          {[
            type.active ? `${type.durationMin} minutos` : 'No se puede reservar',
            type.inPublic && 'personas nuevas',
            type.inPrivate && 'quien ya viene',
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
          <Field
            label="Precio (vacío, no se muestra)"
            value={price}
            onValue={setPrice}
            maxLength={40}
          />
          {rule(REST)}
        </div>
        <details class="more">
          <summary>Más reglas</summary>
          <div class="grid">{RULES.filter((one) => one !== REST).map(rule)}</div>
        </details>
        {error && <Notice kind="error">{error.text}</Notice>}
        {saved && <Notice kind="success">Guardado. Las citas ya reservadas no cambian.</Notice>}
        <Button kind="primary" type="submit" busy={busy}>
          Guardar
        </Button>
      </form>
    </details>
  )
}

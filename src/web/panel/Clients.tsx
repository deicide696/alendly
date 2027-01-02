import { useId, useState } from 'preact/hooks'
import type { PanelClient, PanelClients } from '../../shared/api.ts'
import { call } from '../api.ts'
import { withCountry } from '../../shared/phone.ts'
import { locale, project, whatsappTo } from '../project.ts'
import { isEmail, isPhone, PHONE_ERROR } from '../ui/contact.ts'
import {
  Button,
  CopyButton,
  Field,
  Loading,
  LoadFailed,
  Notice,
  Title,
  useAction,
  useLoad,
  useProblems,
} from '../ui/controls.tsx'
import { Confirm } from './Appointments.tsx'
import type { PanelProps } from './Panel.tsx'

interface Person {
  name: string
  phone?: string
  email?: string
  minorName?: string
}

/** As many as the API takes in one call. */
const AT_ONCE = 50
/** With more than these, a box to look for one of them. */
const MANY = 8

/** Whoever already comes, also since before the agenda: nobody offers them a first appointment. */
export function Clients({ state }: PanelProps) {
  const list = useLoad((signal) => call<PanelClients>('/panel/clients', undefined, { signal }), [])
  const [adding, setAdding] = useState<'one' | 'many' | null>(null)
  const [added, setAdded] = useState(0)
  const [look, setLook] = useState('')
  const pages = state.links.map(({ page }) => page)
  const [page, setPage] = useState(pages[0] ?? '')

  if (list.error) return <LoadFailed error={list.error} retry={list.reload} />
  if (!list.data) return <Loading />
  const { clients } = list.data
  const nameOf = (id: string | null) => clients.find((client) => client.id === id)?.name
  const wanted = plain(look)
  const shown = clients.filter(({ name, email, phone, minorName }) =>
    plain([name, email, phone, minorName].join(' ')).includes(wanted),
  )
  const add = async (people: Person[]) => {
    // If one part fails, sending them all again repeats nobody.
    for (let i = 0; i < people.length; i += AT_ONCE) {
      await call('/panel/clients', { page, people: people.slice(i, i + AT_ONCE) })
    }
    setAdded(people.length)
    setAdding(null)
    list.reload()
  }
  const open = (how: 'one' | 'many' | null) => {
    setAdded(0)
    setAdding(how)
  }

  const { texts } = project.settings

  if (adding) {
    return (
      <section>
        <Title key="add">Agregar {texts.clients.toLowerCase()}</Title>
        <div class="card">
          <p>Quienes ya vienen contigo. Al entrar no se les ofrece una primera cita.</p>
          {pages.length > 1 && (
            <div class="switch" role="group" aria-label="A qué vienen">
              {pages.map((one) => (
                <button
                  type="button"
                  key={one}
                  aria-pressed={one === page}
                  onClick={() => setPage(one)}
                >
                  {kindsOf(state, one)}
                </button>
              ))}
            </div>
          )}
          {adding === 'one' ? (
            <AddOne onAdd={add} onClose={() => open(null)} />
          ) : (
            <AddMany onAdd={add} onClose={() => open(null)} />
          )}
        </div>
      </section>
    )
  }
  const groups = [
    { title: 'Falta que entren', of: shown.filter((one) => !isNew(one) && !one.entered) },
    { title: 'Nuevos', of: shown.filter(isNew) },
    { title: 'Ya entraron', of: shown.filter((one) => !isNew(one) && one.entered) },
  ].filter(({ of }) => of.length > 0)
  return (
    <section>
      <div class="row">
        <Title key="list">{texts.clients}</Title>
        <p class="actions">
          <Button kind="primary" onClick={() => open('one')}>
            Agregar
          </Button>
          <Button onClick={() => open('many')}>Agregar varios</Button>
        </p>
      </div>
      {added > 0 && (
        <Notice kind="success">
          {added === 1 ? 'Listo. Envíale su enlace.' : `Listo, son ${added}. Envíales su enlace.`}
        </Notice>
      )}
      {clients.length > MANY && <Field label="Buscar" value={look} onValue={setLook} />}
      {clients.length === 0 && (
        <p class="card">Agrega a quienes ya vienen contigo, para que no reserven como nuevos.</p>
      )}
      {groups.map(({ title, of }) => (
        <div key={title} class="day">
          <h2>{title}</h2>
          {of.map((client) => (
            <Client
              key={client.id}
              client={client}
              twin={nameOf(client.sameAs)}
              state={state}
              reload={list.reload}
            />
          ))}
        </div>
      ))}
      {clients.length > 0 && shown.length === 0 && <p>Nadie con ese nombre.</p>}
    </section>
  )
}

function AddOne({ onAdd, onClose }: AddProps) {
  const [person, setPerson] = useState({ name: '', phone: '', email: '', minorName: '' })
  const set = (changes: Partial<typeof person>) => setPerson({ ...person, ...changes })
  const problems = useProblems()
  const { busy, error, run } = useAction()
  const wrong = problemsOf(person)
  return (
    <form
      ref={problems.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (problems.pass(...Object.values(wrong))) void run(() => onAdd([filled(person)]))
      }}
    >
      <Field
        label="Nombre"
        value={person.name}
        onValue={(name) => set({ name })}
        error={problems.say(wrong.name)}
        maxLength={100}
        focus
        required
      />
      <Field
        label="Celular"
        type="tel"
        value={person.phone}
        onValue={(phone) => set({ phone })}
        error={problems.say(wrong.phone)}
      />
      <Field
        label="Correo (opcional)"
        hint="Si es el de su cuenta de Google, entra sin el enlace."
        type="email"
        value={person.email}
        onValue={(email) => set({ email })}
        error={problems.say(wrong.email)}
      />
      {project.settings.privacy.minors === 'guardian' && (
        <Field
          label="Nombre del menor (opcional)"
          hint="Si la cita es para un menor, arriba va su representante legal."
          value={person.minorName}
          onValue={(minorName) => set({ minorName })}
          maxLength={100}
        />
      )}
      {error && <Notice kind="error">{error.text}</Notice>}
      <p class="actions">
        <Button kind="primary" type="submit" busy={busy}>
          Agregar
        </Button>
        <Button kind="link" onClick={onClose}>
          Cancelar
        </Button>
      </p>
    </form>
  )
}

interface AddProps {
  onAdd: (people: Person[]) => Promise<void>
  onClose: () => void
}

function AddMany({ onAdd, onClose }: AddProps) {
  const id = useId()
  const [text, setText] = useState('')
  const { busy, error, run } = useAction()
  const lines = text
    .split('\n')
    .map((line, i) => ({ n: i + 1, person: readLine(line), empty: !line.trim() }))
    .filter(({ empty }) => !empty)
  const wrong = lines.flatMap(({ n, person }) => {
    const [problem] = Object.values(problemsOf(person)).filter(Boolean)
    return problem ? [`Línea ${n}: ${problem}`] : []
  })
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (lines.length > 0 && wrong.length === 0) {
          void run(() => onAdd(lines.map(({ person }) => filled(person))))
        }
      }}
    >
      <div class="field">
        <label for={id}>Una persona por línea: nombre, celular y correo</label>
        <textarea
          id={id}
          rows={8}
          value={text}
          placeholder={'Ana Pérez, 300 000 0000, ana@correo.com'}
          aria-describedby={`${id}-hint`}
          onInput={(event) => setText(event.currentTarget.value)}
        />
        <p class="hint" id={`${id}-hint`}>
          Puedes pegarlas desde Excel. El correo es opcional.
        </p>
      </div>
      {wrong.length > 0 && (
        <div class="wrong" role="status">
          {wrong.slice(0, 5).map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
          {wrong.length > 5 && <p>Y {wrong.length - 5} más.</p>}
        </div>
      )}
      {error && <Notice kind="error">{error.text}</Notice>}
      <p class="actions">
        <Button kind="primary" type="submit" busy={busy}>
          {lines.length > 1 ? `Agregar ${lines.length} personas` : 'Agregar'}
        </Button>
        <Button kind="link" onClick={onClose}>
          Cancelar
        </Button>
      </p>
    </form>
  )
}

function Client({
  client,
  twin,
  state,
  reload,
}: {
  client: PanelClient
  /** Who booked with the same phone: the same person, or somebody of their family. */
  twin: string | undefined
  state: PanelProps['state']
  reload: () => void
}) {
  const [erasing, setErasing] = useState(false)
  const { busy, error, run } = useAction()
  const { id, name, phone, email, minorName, pages, entered, link } = client
  const number = phone && withCountry(phone, locale)
  const fresh = isNew(client)
  const message = link && !entered && !fresh && invitation(name, link)
  const change = (path: string, body: object) =>
    run(async () => {
      await call(`/panel${path}`, body)
      reload()
    })
  return (
    <article class={`card appointment ${message || fresh ? '' : 'settled'}`}>
      <h3>{name}</h3>
      <p class="facts">
        {fresh ? 'Todavía no ha venido' : pages.map((page) => kindsOf(state, page)).join(' y ')}
      </p>
      <ul class="facts">
        {minorName && <li>Para {minorName}, menor de edad</li>}
        {phone && <li>{phone}</li>}
        {email && <li>{email}</li>}
      </ul>
      {twin && (
        <div class="notice">
          <p>{twin} tiene este mismo celular. ¿Es la misma persona?</p>
          <Button
            busy={busy}
            onClick={() => void change(`/clients/${id}/join`, { into: client.sameAs })}
          >
            Sí, es la misma
          </Button>
        </div>
      )}
      {erasing ? (
        <Confirm
          text="¿Borrar nombre, correo y celular de esta persona en todas sus citas? No se puede deshacer. En Google Calendar las borras tú."
          action="Sí, borrar"
          busy={busy}
          onYes={() => void change(`/contacts/${id}/erase`, {})}
          onNo={() => setErasing(false)}
        />
      ) : (
        <p class="actions">
          {message && number ? (
            <a
              class="button secondary"
              href={whatsappTo(number, message)}
              target="_blank"
              rel="noreferrer"
            >
              Enviar su enlace por WhatsApp
            </a>
          ) : (
            message && <CopyButton text={message}>Copiar su enlace</CopyButton>
          )}
          {fresh &&
            state.links.map(({ page }) => (
              <Button
                key={page}
                busy={busy}
                onClick={() => void change(`/clients/${id}/came`, { page })}
              >
                Ya venía{state.links.length > 1 && `: ${kindsOf(state, page)}`}
              </Button>
            ))}
          <Button kind="link" onClick={() => setErasing(true)}>
            Borrar
          </Button>
        </p>
      )}
      {error && <Notice kind="error">{error.text}</Notice>}
    </article>
  )
}

/** Who booked, and has not come yet. */
const isNew = (client: PanelClient) => client.pages.length === 0

/** What whoever already comes books in a page, or the page itself if it has nothing apart. */
function kindsOf(state: PanelProps['state'], page: string): string {
  const ofPage = state.eventTypes.filter((type) => type.page === page)
  const theirs = ofPage.filter((type) => type.inPrivate && !type.inPublic)
  return (theirs.length > 0 ? theirs : ofPage).map((type) => type.name).join(', ')
}

function invitation(name: string, link: string): string {
  return project.settings.texts.invitation
    .replace('{nombre}', name.split(' ')[0]!)
    .replace('{enlace}', link)
}

/** In any order, as it comes out of a spreadsheet or of somebody's notes. */
function readLine(line: string): Required<Person> {
  const parts = line
    .split(/[\t;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
  const email = parts.find((part) => part.includes('@')) ?? ''
  const phone = parts.find((part) => part !== email && /^\+?[\d\s().-]{5,}$/.test(part)) ?? ''
  const name = parts.filter((part) => part !== email && part !== phone).join(' ')
  return { name, phone: phone.replaceAll('.', ' ').trim(), email, minorName: '' }
}

function problemsOf({ name, phone, email }: Required<Person>) {
  return {
    name: name.trim().length < 2 && 'Falta el nombre.',
    phone: phone ? !isPhone(phone) && PHONE_ERROR : !email && 'Falta el celular o el correo.',
    email: email !== '' && !isEmail(email) && 'El correo no está completo.',
  }
}

function filled(person: Required<Person>): Person {
  const entries = Object.entries(person).map(([key, value]) => [key, value.trim()])
  return Object.fromEntries(entries.filter(([, value]) => value)) as unknown as Person
}

/** Without accents or capitals, to find a name however it is typed. */
function plain(text: string): string {
  return text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase().trim()
}

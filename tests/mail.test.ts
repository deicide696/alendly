import { expect, test } from 'vitest'
import { loadConfig } from '../src/config/load.ts'
import type { ProjectSettings } from '../src/shared/config.ts'
import { firstName, messages, type About, type Appointment } from '../src/worker/mail/messages.ts'
import { friday, MIN } from './start.ts'

const { settings: example } = loadConfig('config/ejemplo/alendly.json').config
const settings: ProjectSettings = {
  ...example,
  whatNext: {
    'primera-cita': { intro: 'Te espero, {nombre}.', title: 'Así será', steps: ['Uno', 'Dos'] },
  },
  mail: {
    ...example.mail,
    texts: { movedByHost: { title: '{nombre}, tuve que mover nuestra cita' } },
    signature: { farewell: 'Un abrazo,', name: 'Laura' },
    footer: 'Si es urgente, llama.',
  },
}
const text = messages(settings)
const appointment: Appointment = {
  startsAt: friday('10:00'),
  durationMin: 60,
  timeZone: 'America/Bogota',
  eventType: 'primera-cita',
  meetUrl: 'https://meet.google.com/abc',
  manageUrl: 'https://agenda.example/cita#t',
  changeUntil: friday('10:00') - 1440 * MIN,
}

test('the confirmation says when, how to enter, until when it can change and what comes next', () => {
  const { subject, text: plain } = text.booked('Marta Prueba', appointment)
  expect(subject).toBe('Tu cita: viernes 8 de enero, 10:00 a. m.')
  expect(plain).toContain('Te espero, Marta.')
  expect(plain).toContain('10:00 a. m. a 11:00 a. m.\nHora de Colombia')
  expect(plain).toContain('hasta el jueves 7 de enero, 10:00 a. m.')
  expect(plain).toContain('Así será\n1. Uno\n2. Dos')
  expect(plain).toContain('Un abrazo,\nLaura')
})

test('it tells apart who moved or canceled', () => {
  const { startsAt, durationMin, timeZone } = appointment
  const bare = { startsAt, durationMin, timeZone }
  expect(text.moved('Marta', appointment, 'client').text).toMatch(/^Hola, Marta\. Tu cita tiene/)
  expect(text.moved('Marta', appointment, 'host').text).toMatch(/^Marta, tuve que mover/)
  expect(text.canceled('Marta', bare, 'https://a.example', 'client').text).toContain('quedó')
  expect(text.canceled('Marta', bare, 'https://a.example', 'host').text).toContain('Tuvimos')
})

test('a reminder that comes too late to change the appointment does not offer it', () => {
  const late = { ...appointment, changeUntil: undefined }
  expect(text.reminder('Marta', appointment).text).toContain('Mover o cancelar la cita')
  expect(text.reminder('Marta', late).text).not.toContain('Mover o cancelar la cita')
  expect(text.reminder('Marta', late).text).toContain('meet.google.com')
})

test('a name that is not one never reaches the mailbox of somebody else', () => {
  expect(firstName(' María José ')).toBe('María')
  expect(firstName("D'Angelo Ruiz")).toBe("D'Angelo")
  for (const name of ['Gana-ya.example', 'https://malo.example', '3000000000', '<b>Hola</b>', '']) {
    expect(firstName(name)).toBe('')
  }
  const { text: plain, html } = text.booked('www.malo.example entra ya', appointment)
  expect(plain).toMatch(/^Hola\. Tu cita está confirmada/)
  expect(plain).toContain('Te espero.')
  expect(html).not.toContain('malo')
  expect(text.moved('1', appointment, 'host').text).toMatch(/^Tuve que mover nuestra cita/)
})

const bare: Appointment = {
  startsAt: appointment.startsAt,
  durationMin: 60,
  timeZone: 'America/Bogota',
}
const about: About = {
  person: { name: 'Marta Prueba', phone: '300 000 0001', email: 'marta@example.com' },
  kind: 'Cita de seguimiento',
  clientTimeZone: 'America/Bogota',
  history: { past: 3, last: friday('10:00') - 7 * 1440 * MIN, before: false },
  day: [
    {
      startsAt: friday('00:00'),
      endsAt: friday('00:00') + 1440 * MIN,
      title: 'Feria',
      allDay: true,
    },
    { startsAt: friday('08:00'), endsAt: friday('09:30'), title: 'Primera cita' },
    { startsAt: friday('11:30'), endsAt: friday('13:00'), title: '' },
    { startsAt: friday('14:00'), endsAt: friday('15:00'), title: 'Feria https://malo.example' },
  ],
}

test('the professional reads who comes, since when and how the day is left', () => {
  const { subject, text: plain, html } = text.hostBooked(bare, 'https://a.example/panel', about)
  expect(plain).toContain(
    [
      'Marta Prueba',
      'Cita de seguimiento',
      'Ha venido 3 veces. La última fue el viernes 1 de enero.',
      '300 000 0001',
      'marta@example.com',
    ].join('\n'),
  )
  expect(plain).toContain('https://wa.me/573000000001')
  expect(plain).toContain(
    [
      'Así queda tu viernes 8 de enero',
      'Todo el día: Feria',
      '8:00 a 9:30 a. m.: Primera cita',
      '10:00 a 11:00 a. m.: Marta Prueba',
      '11:30 a. m. a 1:00 p. m.: Ocupada',
      '2:00 a 3:00 p. m.: Feria\n',
    ].join('\n'),
  )
  // A locked phone shows the subject and the first line.
  expect(subject).not.toContain('Marta')
  expect(html).toMatch(/opacity:0">Ya quedó confirmada\./)
})

test('it says what is known of each person, and nothing that is not', () => {
  const plain = (changes: Partial<About>) =>
    text.hostBooked(bare, 'https://a.example/panel', { ...about, ...changes }).text
  const history = { past: 0, last: null, before: false }
  expect(plain({ history })).not.toMatch(/Ha venido|Ya venía/)
  expect(plain({ history: { ...history, before: true } })).toContain('Ya venía antes de la agenda.')
  expect(plain({ day: [] })).toContain('Es lo único que tienes ese día.')
  expect(plain({ day: null })).not.toContain('Así queda')
  expect(plain({ clientTimeZone: 'Europe/Madrid' })).toContain(
    'En su zona horaria: 4:00 p. m. (hora de Europa central)',
  )
  expect(plain({ person: { ...about.person!, minorName: 'Leo Prueba' } })).toContain(
    'Para Leo Prueba, menor de edad',
  )
  expect(plain({ person: null })).toContain('Así queda')
  // Whoever books writes their name, and this goes to the mailbox of the professional.
  const name = 'Entra a www.malo.example'
  expect(plain({ person: { ...about.person!, name } })).not.toContain('malo')
  expect(text.hostCanceled(bare, 'https://a.example/panel', about).text).not.toContain('Así queda')
})

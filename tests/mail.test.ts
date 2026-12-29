import { expect, test } from 'vitest'
import { loadConfig } from '../src/config/load.ts'
import type { ProjectSettings } from '../src/shared/config.ts'
import { firstName, messages, type Appointment } from '../src/worker/mail/messages.ts'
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
const text = messages(settings, 'https://agenda.example')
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
  expect(subject).toBe('Tu cita con Laura Ejemplo: viernes 8 de enero, 10:00 a. m.')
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

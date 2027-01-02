import { render } from 'preact'
import { BookingPages } from './booking/BookingPages.tsx'
import { project } from './project.ts'
import './styles.css'
import { later } from './ui/later.tsx'

// Clients never download the panel.
const Panel = later(() => import('./panel/Panel.tsx').then((module) => module.Panel))

const inPanel = location.pathname === '/panel'
if (inPanel) document.title = `Panel de ${project.settings.brand.name}`

render(inPanel ? <Panel /> : <BookingPages />, document.getElementById('app')!)

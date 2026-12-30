import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { BookingPages } from './booking/BookingPages.tsx'
import { project } from './project.ts'
import './styles.css'
import { EnterPage } from './ui/EnterPage.tsx'
import { later } from './ui/later.tsx'
import { Shell } from './ui/Shell.tsx'

// Clients never download the panel.
const Panel = later(() => import('./panel/Panel.tsx').then((module) => module.Panel))

function App() {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    if (path === '/panel') document.title = `Panel de ${project.settings.brand.name}`
  }, [path])

  if (path === '/panel') return <Panel />
  if (path === '/entrar') {
    // Whoever comes back from Google goes on without loading everything again.
    const goTo = (address: string) => {
      history.replaceState(null, '', address)
      setPath(location.pathname)
    }
    return (
      <Shell>
        <EnterPage goTo={goTo} />
      </Shell>
    )
  }
  return <BookingPages path={path} />
}

const page = document.getElementById('app')!
page.replaceChildren()
render(<App />, page)

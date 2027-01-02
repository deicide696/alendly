import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { HOME } from '../config/home.ts'
import { done, say } from './console.ts'

/** Leaves what an agenda needs in this folder. A file that is already there is never touched. */
export function init(): void {
  const here = process.cwd()
  const repository = repositoryOf(here)
  const folder = relative(repository, here).split(sep).join('/')
  const template = join(HOME, 'template')

  // The logo is the one that the example names.
  if (put(join(HOME, 'config/ejemplo/alendly.json'), 'alendly.json')) {
    put(join(HOME, 'config/ejemplo/logo.svg'), 'logo.svg')
  }
  put(join(template, 'deploy.json'), 'deploy.json')
  // npm leaves a .gitignore out of a package, so there it has no dot.
  put(join(template, 'gitignore'), '.gitignore')
  for (const name of ['agenda.yml', 'copia.yml']) {
    const workflow = readFileSync(join(template, 'workflows', name), 'utf8')
      .replaceAll('CARPETA/', folder && `${folder}/`)
      .replaceAll('CARPETA', folder || '.')
    put(workflow, join(repository, '.github/workflows', name), true)
  }
  say(`
Sigue con:
  npx alendly dev      para verla en este computador, sin ninguna cuenta
  npx alendly deploy   para publicarla, cuando deploy.json tenga tus datos

Los pasos, uno por uno: https://github.com/deicide696/alendly/blob/main/docs/instalacion.md`)
}

function put(from: string, to: string, isText = false): boolean {
  const shown = relative(process.cwd(), resolve(to))
  if (existsSync(to)) {
    say(`- ${shown} ya estaba: se queda como está.`)
    return false
  }
  mkdirSync(dirname(resolve(to)), { recursive: true })
  if (isText) writeFileSync(to, from)
  else copyFileSync(from, to)
  done(shown)
  return true
}

/** GitHub only reads the workflows at the top of a repository. */
function repositoryOf(folder: string): string {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at
    if (dirname(at) === at) return folder
  }
}

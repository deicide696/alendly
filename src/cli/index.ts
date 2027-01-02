#!/usr/bin/env node
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { applyConfig } from '../config/apply.ts'
import { loadDeploy } from '../config/deploy.ts'
import { HOME } from '../config/home.ts'
import { loadConfig } from '../config/load.ts'
import { migrate } from '../config/migrate.ts'
import { CommandError, done, explain, say, secrets } from './console.ts'
import { backup, restore } from './copies.ts'
import { withDatabase } from './database.ts'
import { deploy, status } from './deploy.ts'
import { init } from './init.ts'

const HELP = `Uso: npx alendly <comando>

  init                  deja en esta carpeta los archivos de una agenda de ejemplo
  dev                   la abre en este computador, sin ninguna cuenta (--fresh: desde cero)
  check                 revisa alendly.json y deploy.json
  secret                inventa un ALENDLY_SECRET
  deploy                la publica, la primera vez y todas las demás
  status                revisa la que está publicada

Por partes:
  migrate               crea las tablas, o las pone al día
  apply                 carga alendly.json (--reset-rules: también horarios, reglas y límites)
  backup <archivo>      guarda una copia de la base de datos
  restore <archivo>     la devuelve a una base de datos nueva

Los archivos son alendly.json y deploy.json de esta carpeta. Para usar otro, dilo al final:
npx alendly deploy pruebas.json`

const COMMANDS: Record<string, () => void | Promise<void>> = {
  init,
  secret: () => say(randomBytes(32).toString('base64url')),
  check: () => {
    const path = file ?? 'alendly.json'
    done(`${path}: todo en orden (agenda «${loadConfig(path).config.slug}»).`)
    const beside = join(dirname(path), 'deploy.json')
    if (existsSync(beside)) done(`${beside}: todo en orden (${loadDeploy(beside).address}).`)
  },
  // Only who tries it here needs a database of their own.
  dev: async () => (await import('./dev.ts')).dev(file ?? 'alendly.json', flags.fresh ?? false),
  deploy: () => deploy(file ?? 'deploy.json'),
  status: () => status(file ?? 'deploy.json'),
  migrate: () =>
    withDatabase(secrets('DATABASE_URL').DATABASE_URL, async (db) => {
      const applied = await migrate(db)
      done(applied.length > 0 ? `Aplicadas: ${applied.join(', ')}` : 'La base ya está al día.')
    }),
  apply: () => {
    const { config, files } = loadConfig(file ?? 'alendly.json')
    const resetRules = flags['reset-rules'] ?? false
    return withDatabase(secrets('DATABASE_URL').DATABASE_URL, async (db) => {
      await applyConfig(db, config, files, { now: Date.now(), resetRules })
      done('La configuración quedó cargada.')
    })
  },
  backup: () => backup(named()),
  restore: () => restore(named()),
}

const { command, file, flags } = read()
if (flags.version) say(version())
else if (!command || flags.help) say(HELP)
else {
  try {
    const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined
    if (!run) throw new CommandError(`No existe el comando «${command}».\n\n${HELP}`)
    await run()
  } catch (error) {
    console.error(explain(error))
    process.exitCode = 1
  }
}

function read() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        fresh: { type: 'boolean' },
        'reset-rules': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    })
    return { command: positionals[0], file: positionals[1], flags: values }
  } catch {
    console.error(HELP)
    process.exit(1)
  }
}

function named(): string {
  if (file) return file
  throw new CommandError('Di el archivo de la copia: npx alendly backup copia.json.gz')
}

function version(): string {
  const manifest = JSON.parse(readFileSync(join(HOME, 'package.json'), 'utf8'))
  return (manifest as { version: string }).version
}

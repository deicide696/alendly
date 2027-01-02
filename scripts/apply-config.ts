/**
 * Loads a configuration file into the database of DATABASE_URL.
 *
 *   node scripts/apply-config.ts <alendly.json>           loads it
 *   node scripts/apply-config.ts <alendly.json> --check   only checks the file
 *
 * Loading it again is safe. `--reset-rules` also puts hours, rules and limits back to the file, over
 * what the panel changed.
 */
import { parseArgs } from 'node:util'
import { applyConfig } from '../src/config/apply.ts'
import { ConfigError, loadConfig } from '../src/config/load.ts'
import { databaseOfOwner, fail } from './database.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { check: { type: 'boolean' }, 'reset-rules': { type: 'boolean' } },
})
const [path] = positionals
if (!path) fail('Uso: apply-config.ts <alendly.json> [--check] [--reset-rules]')

const { config, files } = read(path)
console.log(`${path}: todo en orden (proyecto «${config.slug}»).`)

if (!values.check) {
  const db = databaseOfOwner()
  try {
    await applyConfig(db, config, files, {
      now: Date.now(),
      resetRules: values['reset-rules'] ?? false,
    })
    console.log('Configuración aplicada.')
  } catch (error) {
    if (!String(error).includes('consent_text_is_final')) throw error
    fail(
      'No se aplicó. Cambiaste el texto de la autorización o su política: dale otra consentVersion, porque el anterior ya lo pudo aceptar alguien.',
    )
  } finally {
    await db.end()
  }
}

function read(file: string): ReturnType<typeof loadConfig> {
  try {
    return loadConfig(file)
  } catch (error) {
    if (error instanceof ConfigError) fail(error.message)
    throw error
  }
}

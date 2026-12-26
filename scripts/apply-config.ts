/**
 * Loads a configuration file into D1.
 *
 *   node scripts/apply-config.ts <alendly.json> --check                 only checks the file
 *   node scripts/apply-config.ts <alendly.json> --local                 into the database of `pnpm dev`
 *   node scripts/apply-config.ts <alendly.json> --remote -c <wrangler>  into the published one
 *
 * Applying it again is safe. `--reset-rules` also puts hours, rules and limits back to the file,
 * over what the panel changed. Any other option goes to `wrangler d1 execute` as it is.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigError, loadConfig } from '../src/config/load.ts'
import { configToSql } from '../src/config/to-sql.ts'

const args = process.argv.slice(2)
const take = (flag: string) => {
  const at = args.indexOf(flag)
  if (at >= 0) args.splice(at, 1)
  return at >= 0
}

// Ours come out first: the scripts of package.json put `--check` before the file.
const check = take('--check')
const resetRules = take('--reset-rules')
const path = args.shift()
if (!path || path.startsWith('-')) {
  fail('Uso: apply-config.ts <alendly.json> --check|--local|--remote')
}
if (!check && !args.includes('--local') && !args.includes('--remote')) {
  fail('Di dónde: --local para esta máquina o --remote para la base publicada.')
}

let sql: string[]
try {
  const { config, files } = loadConfig(path)
  sql = configToSql(config, files, { now: Date.now(), resetRules })
  console.log(`${path}: todo en orden (proyecto «${config.slug}»).`)
} catch (error) {
  if (error instanceof ConfigError) fail(error.message)
  throw error
}

if (!check) {
  const directory = mkdtempSync(join(tmpdir(), 'alendly-'))
  const file = join(directory, 'config.sql')
  try {
    writeFileSync(file, sql.map((statement) => `${statement};\n`).join(''), { mode: 0o600 })
    const { status } = spawnSync(
      'npx',
      ['wrangler', 'd1', 'execute', 'DB', '--yes', '--file', file, ...args],
      { stdio: ['inherit', 'ignore', 'inherit'] },
    )
    if (status !== 0) {
      fail(
        'No se aplicó. Si cambiaste el texto de la autorización, dale otra consentVersion: el anterior ya lo aceptó alguien.',
      )
    }
    console.log('Configuración aplicada.')
  } finally {
    rmSync(directory, { recursive: true })
  }
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

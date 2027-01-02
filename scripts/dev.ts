/**
 * `alendly dev` over the source: what changes here shows at once. Takes what that command takes, and
 * without a file opens the example.
 */
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'

const args = process.argv.slice(2)
const file = args.some((arg) => !arg.startsWith('--')) ? [] : ['config/ejemplo/alendly.json']

// Without npx in between, stopping this script stops it too.
const vite = 'node_modules/.bin/vite'
const built = spawnSync(vite, ['build', '--logLevel', 'warn'], { stdio: 'inherit' })
if (built.status !== 0) process.exit(1)

const pages = spawn(vite, ['build', '--watch', '--logLevel', 'warn'], { stdio: 'inherit' })
const agenda = spawn(process.execPath, ['src/cli/index.ts', 'dev', ...args, ...file], {
  stdio: 'inherit',
})
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => agenda.kill(signal))
const [code] = (await once(agenda, 'exit')) as [number | null]
pages.kill()
process.exitCode = code ?? 1

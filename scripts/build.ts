/**
 * Compiles what the package brings, because Node does not run TypeScript from `node_modules`:
 * the pages in `dist/web`, the Worker in `dist/worker` and the command in `dist/cli`.
 */
import { once } from 'node:events'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'vite'
import { wrangler, writeWorkerConfig } from '../src/cli/wrangler.ts'

/** What travels inside the package, free to go in it. Their notices have to go along. */
const BUNDLED = ['hono', 'luxon', 'postgres', 'preact', 'zod']
const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as {
  dependencies: Record<string, string>
}

rmSync('dist', { recursive: true, force: true })
mkdirSync('dist', { recursive: true })
const modules = new Set<string>()
const noteModules = {
  name: 'note-modules',
  generateBundle(_: unknown, bundle: Record<string, { type: string; moduleIds?: string[] }>) {
    for (const file of Object.values(bundle)) file.moduleIds?.forEach((id) => modules.add(id))
  },
}

await build({ logLevel: 'warn', plugins: [noteModules as never] })
await build({
  configFile: false,
  logLevel: 'warn',
  plugins: [noteModules as never],
  ssr: { noExternal: true, external: Object.keys(manifest.dependencies) },
  build: {
    ssr: 'src/cli/index.ts',
    outDir: 'dist/cli',
    target: 'node22',
    copyPublicDir: false,
    rolldownOptions: { output: { entryFileNames: 'index.js', chunkFileNames: '[name].js' } },
  },
})

const worker = wrangler([
  ...['deploy', '--dry-run', '--config', writeWorkerConfig(), '--outdir', resolve('dist/worker')],
  ...['--metafile', '.alendly/worker.json'],
])
const [code] = (await once(worker, 'exit')) as [number | null]
if (code !== 0) process.exit(1)
// Only the Worker: what Wrangler leaves beside it is of no use to anybody.
for (const name of readdirSync('dist/worker')) {
  if (name !== 'index.js') rmSync(`dist/worker/${name}`)
}
const { inputs } = JSON.parse(readFileSync('.alendly/worker.json', 'utf8')) as { inputs: object }
Object.keys(inputs).forEach((id) => modules.add(id))

const inside = new Set(
  [...modules].flatMap((id) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1] ?? []),
)
const unknown = [...inside].filter((name) => !BUNDLED.includes(name))
if (unknown.length > 0) {
  console.error(`Sin su licencia en el paquete: ${unknown.join(', ')}. Añádelos a BUNDLED.`)
  process.exit(1)
}
writeFileSync('dist/LICENCIAS-DE-TERCEROS.txt', BUNDLED.map(notice).join('\n\n'))

function notice(name: string): string {
  const folder = `node_modules/${name}`
  const file = readdirSync(folder).find((entry) => /^(un)?licen[cs]e/i.test(entry))
  if (!file) throw new Error(`${name} no trae su licencia`)
  return `${name}\n\n${readFileSync(`${folder}/${file}`, 'utf8').trim()}\n`
}

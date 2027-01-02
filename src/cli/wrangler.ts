import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import type { Deploy } from '../config/deploy.ts'
import { HOME, PACKAGED } from '../config/home.ts'

/** What Alendly leaves in the folder of whoever uses it. Git ignores it. */
export const WORKSPACE = '.alendly'

export interface Published {
  deploy: Deploy
  /** The slug of `alendly.json`. */
  project: string
  hyperdrive: string
  region: string | undefined
}

/**
 * The configuration of the Worker for Wrangler. Alendly writes it, so a new version brings what it
 * needs without anybody having to change a file. Returns where it is.
 */
export function writeWorkerConfig(published?: Published): string {
  const config = {
    main: join(HOME, PACKAGED ? 'dist/worker/index.js' : 'src/worker/index.ts'),
    no_bundle: PACKAGED,
    compatibility_date: '2026-12-01',
    assets: {
      directory: join(HOME, 'dist/web'),
      binding: 'ASSETS',
      // The Worker writes every page; only the compiled files are served as they are.
      run_worker_first: ['/*', '!/assets/*'],
      html_handling: 'none',
    },
    triggers: { crons: ['* * * * *'] },
    ratelimits: [
      { name: 'SLOTS_LIMITER', namespace_id: '1001', simple: { limit: 60, period: 60 } },
    ],
    // Only what Alendly writes itself: the record of each visit would keep addresses of people.
    observability: { enabled: true, logs: { enabled: true, invocation_logs: false } },
    ...(published
      ? address(published)
      : { name: 'alendly', hyperdrive: [{ binding: 'HYPERDRIVE', id: '0'.repeat(32) }] }),
  }
  mkdirSync(WORKSPACE, { recursive: true })
  const path = join(WORKSPACE, 'wrangler.json')
  writeFileSync(path, JSON.stringify(config, null, 2))
  return path
}

function address({ deploy, project, hyperdrive, region }: Published): object {
  const free = deploy.address.endsWith('.workers.dev')
  return {
    name: deploy.worker,
    hyperdrive: [{ binding: 'HYPERDRIVE', id: hyperdrive }],
    // Next to the database: a visit asks it several times.
    ...(region && { placement: { region } }),
    // One address, and no other that shows the same agenda.
    workers_dev: free,
    preview_urls: false,
    ...(!free && { routes: [{ pattern: deploy.address, custom_domain: true }] }),
    vars: {
      ENVIRONMENT: 'production',
      DEFAULT_PROJECT: project,
      PUBLIC_ORIGIN: `https://${deploy.address}`,
      GOOGLE_CLIENT_ID: deploy.googleClientId,
      TURNSTILE_SITE_KEY: deploy.turnstileSiteKey ?? '',
    },
  }
}

/** Wrangler comes with Alendly, in the version it was tested with. */
export function wrangler(args: string[], env: Record<string, string> = {}): ChildProcess {
  const manifest = createRequire(import.meta.url).resolve('wrangler/package.json')
  const { bin } = JSON.parse(readFileSync(manifest, 'utf8')) as { bin: { wrangler: string } }
  return spawn(process.execPath, [resolve(dirname(manifest), bin.wrangler), ...args], {
    stdio: 'inherit',
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false', ...env },
  })
}

import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

// Where a machine already brings its own Chromium.
const chromium = '/opt/pw-browsers/chromium'

export default defineConfig({
  testDir: 'e2e',
  // One agenda and one mailbox for everybody, so one test after another.
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:8787',
    locale: 'es-CO',
    timezoneId: 'America/Bogota',
    trace: 'retain-on-failure',
    ...(existsSync(chromium) ? { launchOptions: { executablePath: chromium } } : {}),
  },
  projects: [
    { name: 'preparar', testMatch: 'setup.ts' },
    {
      name: 'celular',
      use: { ...devices['iPhone 14'], defaultBrowserType: 'chromium' },
      dependencies: ['preparar'],
    },
    {
      name: 'computador',
      use: { viewport: { width: 1280, height: 800 } },
      grep: /@computador/,
      dependencies: ['preparar'],
    },
  ],
  webServer: {
    command: 'node scripts/dev.ts --fresh',
    url: 'http://localhost:8787/',
    timeout: 60_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
})

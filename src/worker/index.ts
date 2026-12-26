import { DateTime } from 'luxon'
import { createApp } from './app.ts'
import type { Env } from './env.ts'
import { clean, runJobs } from './jobs.ts'
import { createRuntime, createServices } from './services.ts'

const runtime = createRuntime()
const app = createApp(runtime)

// The first date with a time zone loads their tables. Done here it counts as start-up, which has a
// second of its own, and not against the 10 ms of the first visit.
DateTime.fromMillis(0, { zone: 'America/Bogota' }).startOf('day').toISODate()

export default {
  fetch: app.fetch,

  /** Once a minute: what is due. Once an hour: the cleaning. */
  async scheduled(controller: { scheduledTime: number }, env: Env): Promise<void> {
    await runJobs(createServices(env, runtime), env.PUBLIC_ORIGIN ?? '')
    if (new Date(controller.scheduledTime).getUTCMinutes() === 17) {
      await clean(createServices(env, runtime))
    }
  },
}

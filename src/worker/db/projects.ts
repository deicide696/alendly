import { ProjectSettingsSchema, type ProjectSettings } from '../../shared/config.ts'
import type { Database } from './client.ts'

export interface Project {
  id: string
  slug: string
  settings: ProjectSettings
  maxFuturePublic: number
  maxFuturePrivate: number
  privateLinkVersion: number
}

interface ProjectRow {
  id: string
  slug: string
  settings: string
  max_future_public: number
  max_future_private: number
  private_link_version: number
}

/** Checking the settings costs more than anything else in most requests, and they rarely change. */
const checked = new Map<string, ProjectSettings>()

function toSettings(text: string): ProjectSettings {
  let settings = checked.get(text)
  if (!settings) {
    settings = ProjectSettingsSchema.parse(JSON.parse(text))
    if (checked.size >= 100) checked.clear()
    checked.set(text, settings)
  }
  return settings
}

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    slug: row.slug,
    settings: toSettings(row.settings),
    maxFuturePublic: row.max_future_public,
    maxFuturePrivate: row.max_future_private,
    privateLinkVersion: row.private_link_version,
  }
}

const columns = (db: Database) => db`
  id, slug, settings::text AS settings, max_future_public, max_future_private, private_link_version`

export async function findProject(
  db: Database,
  hostname: string,
  defaultSlug: string | undefined,
): Promise<Project | null> {
  const [row] = await db<ProjectRow[]>`
    SELECT ${columns(db)} FROM alendly.projects
     WHERE hostname = ${hostname} OR slug = ${defaultSlug ?? ''}
     ORDER BY hostname = ${hostname} DESC NULLS LAST LIMIT 1`
  return row ? toProject(row) : null
}

export async function projectById(db: Database, id: string): Promise<Project | null> {
  const [row] = await db<ProjectRow[]>`
    SELECT ${columns(db)} FROM alendly.projects WHERE id = ${id}`
  return row ? toProject(row) : null
}

export async function projectIds(db: Database): Promise<string[]> {
  const rows = await db<{ id: string }[]>`SELECT id FROM alendly.projects`
  return rows.map((row) => row.id)
}

/** The address of a project that has a hostname of its own. */
export async function projectOrigin(db: Database, id: string): Promise<string | null> {
  const [row] = await db<{ hostname: string | null }[]>`
    SELECT hostname FROM alendly.projects WHERE id = ${id}`
  return row?.hostname ? `https://${row.hostname}` : null
}

export async function projectFile(
  db: Database,
  projectId: string,
  name: string,
): Promise<{ mime: string; hash: string; body_base64: string } | null> {
  const [file] = await db<{ mime: string; hash: string; body_base64: string }[]>`
    SELECT mime, hash, body_base64 FROM alendly.project_files
     WHERE project_id = ${projectId} AND name = ${name}`
  return file ?? null
}

export async function rotatePrivateLink(db: Database, projectId: string): Promise<number> {
  const [row] = await db<{ private_link_version: number }[]>`
    UPDATE alendly.projects SET private_link_version = private_link_version + 1
     WHERE id = ${projectId} RETURNING private_link_version`
  return row!.private_link_version
}

export async function saveLimits(
  db: Database,
  projectId: string,
  limits: { public: number; private: number },
): Promise<void> {
  await db`
    UPDATE alendly.projects
       SET max_future_public = ${limits.public}, max_future_private = ${limits.private}
     WHERE id = ${projectId}`
}

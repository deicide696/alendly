import { ProjectSettingsSchema, type ProjectSettings } from '../../shared/config.ts'
import type { Database } from '../env.ts'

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

export async function findProject(
  db: Database,
  hostname: string,
  defaultSlug: string | undefined,
): Promise<Project | null> {
  const row = await db
    .prepare(
      `SELECT * FROM projects WHERE hostname = ?1 OR slug = ?2
        ORDER BY hostname = ?1 DESC LIMIT 1`,
    )
    .bind(hostname, defaultSlug ?? '')
    .first<ProjectRow>()
  return row ? toProject(row) : null
}

export async function projectById(db: Database, id: string): Promise<Project | null> {
  const row = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<ProjectRow>()
  return row ? toProject(row) : null
}

/** Where a project answers: its own hostname, or the address of this Worker. */
export async function projectOrigin(db: Database, id: string, fallback: string): Promise<string> {
  const hostname = await db
    .prepare('SELECT hostname FROM projects WHERE id = ?')
    .bind(id)
    .first<string>('hostname')
  return hostname ? `https://${hostname}` : fallback
}

export async function projectFile(
  db: Database,
  projectId: string,
  name: string,
): Promise<{ mime: string; hash: string; body_base64: string } | null> {
  return db
    .prepare('SELECT mime, hash, body_base64 FROM project_files WHERE project_id = ? AND name = ?')
    .bind(projectId, name)
    .first()
}

export async function rotatePrivateLink(db: Database, projectId: string): Promise<number> {
  const version = await db
    .prepare(
      `UPDATE projects SET private_link_version = private_link_version + 1
        WHERE id = ? RETURNING private_link_version`,
    )
    .bind(projectId)
    .first<number>('private_link_version')
  return version!
}

export async function saveLimits(
  db: Database,
  projectId: string,
  limits: { public: number; private: number },
): Promise<void> {
  await db
    .prepare('UPDATE projects SET max_future_public = ?, max_future_private = ? WHERE id = ?')
    .bind(limits.public, limits.private, projectId)
    .run()
}

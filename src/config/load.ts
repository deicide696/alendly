import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, dirname, extname, resolve } from 'node:path'
import { z } from 'zod'
import { ConfigSchema, type Config } from '../shared/config.ts'
import type { BrandFile } from './apply.ts'

const MIMES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}
/** The page waits for them, and they travel from the database on every visit without a cache. */
const MAX_BYTES = 400_000

export class ConfigError extends Error {}

/** Reads a configuration file, with the logo and the fonts it names, and checks everything. */
export function loadConfig(path: string): { config: Config; files: BrandFile[] } {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new ConfigError(`No se pudo leer ${path}: ${(error as Error).message}`)
  }
  const parsed = ConfigSchema.safeParse(raw)
  if (!parsed.success) {
    throw new ConfigError(`${path} tiene datos por corregir:\n${z.prettifyError(parsed.error)}`)
  }

  const config = parsed.data
  const { brand } = config.settings
  const files: BrandFile[] = []
  const take = (file: string): string => {
    const mime = MIMES[extname(file).toLowerCase()]
    if (!mime) throw new ConfigError(`${file}: solo se admiten .svg, .png, .jpg, .webp y .woff2`)
    let body: Buffer
    try {
      body = readFileSync(resolve(dirname(path), file))
    } catch {
      throw new ConfigError(`No se encontró ${file} junto a ${path}`)
    }
    if (body.length > MAX_BYTES) throw new ConfigError(`${file} pesa más de 400 KB`)
    const name = basename(file).replaceAll(/[^\w.-]/g, '-')
    const hash = createHash('sha256').update(body).digest('hex').slice(0, 16)
    if (!files.some((f) => f.name === name)) {
      files.push({ name, mime, hash, base64: body.toString('base64') })
    }
    return name
  }
  if (brand.logo) brand.logo = take(brand.logo)
  if (brand.portrait) brand.portrait = take(brand.portrait)
  for (const font of [brand.fonts.heading, brand.fonts.body]) {
    if (font?.file) font.file = take(font.file)
  }
  return { config, files }
}

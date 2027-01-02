import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The folder of Alendly, from its source and from the package, where all of this is one file. */
export const HOME = folderWith('migrations', import.meta.dirname)

/** The package brings the Worker compiled; from the source, Wrangler compiles it. */
export const PACKAGED = import.meta.filename.endsWith('.js')

function folderWith(name: string, folder: string): string {
  return existsSync(join(folder, name)) ? folder : folderWith(name, dirname(folder))
}

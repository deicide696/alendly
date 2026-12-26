/** Prints a new ALENDLY_SECRET. See docs/instalacion.md. */
import { randomBytes } from 'node:crypto'

console.log(randomBytes(32).toString('base64'))

import { z } from 'zod'
import { normalizeEmail } from '../crypto.ts'

/** What a person says of themselves, or the professional of them. */

export const nameSchema = z.string().trim().min(2).max(100)

export const emailSchema = z
  .email()
  .max(200)
  .transform((value) => normalizeEmail(value))

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[\d\s()-]{7,20}$/)
  .refine((value) => value.replaceAll(/\D/g, '').length >= 7)

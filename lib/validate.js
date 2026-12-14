// lib/validate.js — zod validation that fails like FastAPI did: 422 + { detail: [...] }
import { zValidator } from '@hono/zod-validator'

export const validate = (target, schema) =>
  zValidator(target, schema, (result, c) => {
    if (!result.success) return c.json({ detail: result.error.issues }, 422)
  })

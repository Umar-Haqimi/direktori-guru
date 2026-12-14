// routes/admin/audit.js — audit log list (docs/API.md §6.4, SPEC F19). Directory admins only.
import { Hono } from 'hono'
import { z } from 'zod'
import { validate } from '../../lib/validate.js'
import { requireDirectoryAdmin } from '../../middleware/auth.js'
import { db } from '../../db.js'
import { listAudit, klDayStartUtc } from '../../queries/audit-list.js'

const router = new Hono()

const day = z.string().refine((s) => klDayStartUtc(s) !== null, { message: 'Tarikh mesti YYYY-MM-DD yang sah.' })
// the UI sends empty strings for unset filters
const opt = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional())

const Query = z
  .object({
    user: opt(z.coerce.number().int().positive()),
    app: opt(z.string().max(64)),
    action: opt(z.string().max(64)),
    from: opt(day),
    to: opt(day),
    page: opt(z.coerce.number().int().min(1).max(1_000_000)),
    pageSize: opt(z.coerce.number().int().min(1).max(200)),
  })
  .refine((q) => !(q.from && q.to) || q.from <= q.to, { message: '"from" mesti sebelum atau sama dengan "to".', path: ['to'] })

router.get('/', requireDirectoryAdmin, validate('query', Query), async (c) => {
  const q = c.req.valid('query')
  const page = q.page ?? 1
  const pageSize = q.pageSize ?? 50
  const { items, total } = await listAudit(db, { ...q, page, pageSize })
  return c.json({ items, total, page, pageSize })
})

export default router

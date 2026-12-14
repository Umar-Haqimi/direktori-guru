import { useState } from 'react'
import { toast } from 'sonner'
import { useCreateRole, useUpdateRole } from '@/api/adminApps'
import { AsyncButton } from '@/components/common/AsyncButton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { app as common } from '@/copy/common'
import { apps as copy } from '@/copy/adminRest'

const r = copy.role

function Form({ app, role, onClose }) {
  const [v, setV] = useState({
    key: role?.key ?? '',
    label: role?.label ?? '',
    rank: String(role?.rank ?? 10),
    requires2fa: role?.requires2fa ?? false,
    managesApp: role?.managesApp ?? false,
  })
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const create = useCreateRole(app.id)
  const update = useUpdateRole(app.id)
  const mutation = role ? update : create
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }))
  const check = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.checked }))

  async function submit(e) {
    e.preventDefault()
    const found = {}
    if (!role && !/^[a-z0-9_-]{2,40}$/.test(v.key)) found.key = r.errors.key
    if (!v.label.trim()) found.label = r.errors.label
    if (!/^-?\d+$/.test(v.rank.trim())) found.rank = r.errors.rank
    setErrors(found)
    if (Object.keys(found).length) return
    setError(null)
    const body = { label: v.label.trim(), rank: Number(v.rank), requires2fa: v.requires2fa, managesApp: v.managesApp }
    try {
      if (role) await update.mutateAsync({ roleId: role.id, ...body })
      else await create.mutateAsync({ key: v.key, ...body })
      toast.success(role ? r.updated : r.created)
      onClose()
    } catch (err) {
      setError(err.message)
    }
  }

  const input = 'h-11 md:h-9'
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{role ? copy.editRoleTitle : copy.addRoleTitle}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="role-key">{r.key}</Label>
        <Input id="role-key" className={input} value={v.key} onChange={set('key')} disabled={!!role} autoCapitalize="none" spellCheck={false} aria-invalid={!!errors.key} />
        {errors.key ? <p role="alert" className="text-sm text-destructive">{errors.key}</p> : !role ? <p className="text-xs text-muted-foreground">{r.keyHint}</p> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="role-label">{r.label}</Label>
        <Input id="role-label" className={input} value={v.label} onChange={set('label')} aria-invalid={!!errors.label} />
        {errors.label ? <p role="alert" className="text-sm text-destructive">{errors.label}</p> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="role-rank">{r.rank}</Label>
        <Input id="role-rank" className={input} inputMode="numeric" value={v.rank} onChange={set('rank')} aria-invalid={!!errors.rank} />
        {errors.rank ? <p role="alert" className="text-sm text-destructive">{errors.rank}</p> : null}
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3">
        <input type="checkbox" className="size-5 accent-primary" checked={v.requires2fa} onChange={check('requires2fa')} />
        <span className="text-sm">{r.requires2fa}</span>
      </label>
      <label className="flex min-h-11 cursor-pointer items-center gap-3">
        <input type="checkbox" className="size-5 accent-primary" checked={v.managesApp} onChange={check('managesApp')} />
        <span className="text-sm">{r.managesApp}</span>
      </label>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" className="h-11 md:h-8" onClick={onClose}>
          {common.cancel}
        </Button>
        <AsyncButton type="submit" className="h-11 md:h-8" pending={mutation.isPending}>
          {common.save}
        </AsyncButton>
      </DialogFooter>
    </form>
  )
}

export function RoleFormDialog({ open, onOpenChange, app, role }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open ? <Form app={app} role={role} onClose={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  )
}

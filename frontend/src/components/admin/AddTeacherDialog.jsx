import { useState } from 'react'
import { toast } from 'sonner'
import { useCreateUser } from '@/api/adminUsers'
import { AsyncButton } from '@/components/common/AsyncButton'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { app } from '@/copy/common'
import { addDialog as copy } from '@/copy/adminUsers'

const empty = { name: '', username: '', staffNo: '', phone: '' }

export function AddTeacherDialog({ open, onOpenChange, onCreated }) {
  const [form, setForm] = useState(empty)
  const [error, setError] = useState(null)
  const create = useCreateUser()
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  function close(o) {
    if (create.isPending) return
    onOpenChange(o)
    if (!o) {
      setForm(empty)
      create.reset()
      setError(null)
    }
  }

  async function submit(e) {
    e.preventDefault()
    setError(null)
    const body = { name: form.name.trim(), username: form.username.trim() }
    if (form.staffNo.trim()) body.staffNo = form.staffNo.trim()
    if (form.phone.trim()) body.phone = form.phone.trim()
    try {
      const res = await create.mutateAsync(body)
      toast.success(copy.created)
      setForm(empty)
      onOpenChange(false)
      onCreated(res.slip)
      create.reset()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{copy.description}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="add-name">{copy.name}</FieldLabel>
            <Input className="h-11 md:h-8" id="add-name" required value={form.name} onChange={set('name')} autoComplete="off" />
          </Field>
          <Field>
            <FieldLabel htmlFor="add-username">{copy.username}</FieldLabel>
            <Input
              className="h-11 md:h-8"
              id="add-username"
              required
              value={form.username}
              onChange={set('username')}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            <FieldDescription>{copy.usernameHint}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="add-staff">{copy.staffNo}</FieldLabel>
            <Input className="h-11 md:h-8" id="add-staff" value={form.staffNo} onChange={set('staffNo')} autoComplete="off" />
          </Field>
          <Field>
            <FieldLabel htmlFor="add-phone">{copy.phone}</FieldLabel>
            <Input className="h-11 md:h-8" id="add-phone" type="tel" value={form.phone} onChange={set('phone')} autoComplete="off" />
          </Field>
          {error ? (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => close(false)} disabled={create.isPending}>
              {app.cancel}
            </Button>
            <AsyncButton type="submit" pending={create.isPending} className="h-11 md:h-8">
              {copy.submit}
            </AsyncButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

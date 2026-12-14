import { useState } from 'react'
import { toast } from 'sonner'
import { useCreateGroup, useUpdateGroup } from '@/api/adminGroups'
import { AsyncButton } from '@/components/common/AsyncButton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { app } from '@/copy/common'
import { groups as copy } from '@/copy/adminRest'

function Form({ group, onClose }) {
  const [name, setName] = useState(group?.name ?? '')
  const [description, setDescription] = useState(group?.description ?? '')
  const [error, setError] = useState(null)
  const create = useCreateGroup()
  const update = useUpdateGroup(group?.id)
  const mutation = group ? update : create

  async function submit(e) {
    e.preventDefault()
    setError(null)
    try {
      await mutation.mutateAsync({ name: name.trim(), description: description.trim() })
      toast.success(group ? copy.updated : copy.created)
      onClose()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{group ? copy.editTitle : copy.createTitle}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="group-name">{copy.name}</Label>
        <Input id="group-name" className="h-11 md:h-9" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="group-desc">{copy.descriptionLabel}</Label>
        <Textarea id="group-desc" value={description ?? ''} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" className="h-11 md:h-8" onClick={onClose}>
          {app.cancel}
        </Button>
        <AsyncButton type="submit" className="h-11 md:h-8" pending={mutation.isPending} disabled={!name.trim()}>
          {app.save}
        </AsyncButton>
      </DialogFooter>
    </form>
  )
}

// Content is mounted only while open, so the fields reset every time.
export function GroupFormDialog({ open, onOpenChange, group }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open ? <Form group={group} onClose={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  )
}

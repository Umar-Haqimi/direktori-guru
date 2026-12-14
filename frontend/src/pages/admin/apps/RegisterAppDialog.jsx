import { useState } from 'react'
import { toast } from 'sonner'
import { useCreateApp } from '@/api/adminApps'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { app as common } from '@/copy/common'
import { apps as copy } from '@/copy/adminRest'
import { AppForm } from './AppForm'

export function RegisterAppDialog({ open, onOpenChange, onCreated }) {
  const create = useCreateApp()
  const [error, setError] = useState(null)

  async function submit(body) {
    setError(null)
    try {
      const res = await create.mutateAsync(body)
      toast.success(copy.created)
      onOpenChange(false)
      // Hand the secret to the page's own state; it is not kept anywhere else.
      onCreated(res.app, res.clientSecret)
      create.reset()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{copy.registerTitle}</DialogTitle>
        </DialogHeader>
        {open ? (
          <AppForm
            mode="create"
            onSubmit={submit}
            pending={create.isPending}
            error={error}
            submitLabel={copy.register}
            footer={
              <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => onOpenChange(false)}>
                {common.cancel}
              </Button>
            }
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

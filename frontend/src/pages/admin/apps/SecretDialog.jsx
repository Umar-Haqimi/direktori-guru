import { TriangleAlert } from 'lucide-react'
import { CopyButton } from '@/components/common/CopyButton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { apps as copy } from '@/copy/adminRest'

// Shows a client secret exactly once. The secret lives only in the caller's useState, never in the query cache,
// and cannot be dismissed by clicking outside or pressing Escape by accident (only the button closes it).
export function SecretDialog({ secret, appName, onClose }) {
  return (
    <Dialog open={!!secret} onOpenChange={() => {}} disablePointerDismissal>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{copy.secret.title}{appName ? `: ${appName}` : ''}</DialogTitle>
          <DialogDescription>{copy.secret.body}</DialogDescription>
        </DialogHeader>
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-absence-border bg-absence-soft p-3 text-sm font-medium text-absence">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {copy.secret.warning}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium" id="secret-label">
            {copy.secret.label}
          </span>
          <code aria-labelledby="secret-label" data-testid="client-secret" className="block rounded-lg border border-border bg-muted px-3 py-3 font-mono text-sm break-all select-all">
            {secret}
          </code>
          <CopyButton value={secret ?? ''} className="h-11 w-fit md:h-8" />
        </div>
        <DialogFooter>
          <Button className="h-11 md:h-8" onClick={onClose}>
            {copy.secret.done}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

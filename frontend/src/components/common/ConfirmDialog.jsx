import { AsyncButton } from './AsyncButton'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { app } from '@/copy/common'

export function ConfirmDialog({ open, onOpenChange, title, body, confirmLabel, onConfirm, pending, destructive, children }) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {body ? <AlertDialogDescription>{body}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{app.cancel}</AlertDialogCancel>
          <AsyncButton variant={destructive ? 'destructive' : 'default'} pending={pending} onClick={onConfirm}>
            {confirmLabel}
          </AsyncButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

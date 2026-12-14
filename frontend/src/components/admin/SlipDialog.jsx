import { LoginSlips } from './LoginSlip'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { slip as copy } from '@/copy/adminUsers'

/** Slip log masuk in a dialog. `slips` null = closed. */
export function SlipDialog({ slips, onClose, title = copy.title }) {
  return (
    <Dialog open={!!slips} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{copy.intro}</DialogDescription>
        </DialogHeader>
        {slips ? <LoginSlips slips={slips} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="h-11 md:h-8">
            {copy.done}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

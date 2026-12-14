import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

// idle → loading (spinner, disabled) → idle. Callers show errors through toasts or inline alerts.
export function AsyncButton({ pending, disabled, children, ...props }) {
  return (
    <Button disabled={pending || disabled} aria-busy={pending || undefined} {...props}>
      {pending ? <Spinner aria-hidden="true" aria-label={undefined} role={undefined} /> : null}
      {children}
    </Button>
  )
}

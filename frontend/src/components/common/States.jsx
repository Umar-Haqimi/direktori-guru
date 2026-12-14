import { CircleAlert } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { app } from '@/copy/common'

export function ErrorState({ error, onRetry }) {
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span>{error?.message || app.genericError}</span>
        {onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            {app.retry}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

export function EmptyState({ title, body, action }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-10 text-center">
      <p className="text-sm font-medium">{title}</p>
      {body ? <p className="max-w-prose text-sm text-muted-foreground">{body}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  )
}

export function TableSkeleton({ rows = 5 }) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label={app.loading}>
      <Skeleton className="h-10 w-full" />
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  )
}

export function FullPageSpinner() {
  return (
    <div className="flex min-h-svh items-center justify-center" aria-busy="true">
      <span className="sr-only">{app.loading}</span>
      <span className="size-6 animate-spin rounded-full border-2 border-border border-t-foreground" aria-hidden="true" />
    </div>
  )
}

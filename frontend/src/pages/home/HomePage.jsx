import { ShieldAlert, X } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { useDismissPasskeyNudge, useLauncher } from '@/api/launcher'
import { useMe } from '@/api/session'
import { EmptyState, ErrorState } from '@/components/common/States'
import { PageHeader } from '@/components/common/PageHeader'
import { Tag } from '@/components/common/Tag'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { home as copy } from '@/copy/home'
import { appIcon } from './icons'

function Nudge() {
  const dismiss = useDismissPasskeyNudge()
  return (
    <div role="status" className="flex items-start gap-3 rounded-lg border border-notice-border bg-notice p-3 text-notice-foreground">
      <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
        <p>{copy.nudge}</p>
        <Link to="/keselamatan" className="flex min-h-11 w-fit items-center font-medium underline underline-offset-4">
          {copy.nudgeLink}
        </Link>
      </div>
      <Button
        type="button"
        variant="ghost"
        className="size-11 shrink-0"
        aria-label={copy.nudgeDismiss}
        disabled={dismiss.isPending}
        onClick={() => dismiss.mutate(undefined, { onError: (e) => toast.error(e.message) })}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  )
}

function Tile({ tile }) {
  const Icon = appIcon(tile.icon)
  return (
    <a
      href={tile.homeUrl}
      aria-label={copy.openApp(tile.name)}
      className="flex min-h-24 items-center gap-4 rounded-xl border border-border bg-card p-4 outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-[10px] bg-primary text-primary-foreground">
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <span className="flex min-w-0 flex-col items-start gap-1.5">
        <span className="truncate text-base font-semibold">{tile.name}</span>
        <Tag>{tile.role?.label}</Tag>
      </span>
    </a>
  )
}

export function HomePage() {
  const me = useMe()
  const launcher = useLauncher()
  const name = me.data?.user?.name
  const apps = launcher.data?.apps ?? []
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={name ? copy.greeting(name) : copy.title} description={copy.lead} />
      {launcher.data?.showPasskeyNudge ? <Nudge /> : null}
      {launcher.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : launcher.isError ? (
        <ErrorState error={launcher.error} onRetry={() => launcher.refetch()} />
      ) : apps.length === 0 ? (
        <EmptyState title={copy.emptyTitle} body={copy.emptyBody} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {apps.map((t) => (
            <li key={t.clientId}>
              <Tile tile={t} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

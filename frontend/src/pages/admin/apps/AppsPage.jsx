import { KeyRound, Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useApps } from '@/api/adminApps'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/States'
import { Button } from '@/components/ui/button'
import { apps as copy } from '@/copy/adminRest'
import { AppStatus } from './AppBadges'
import { RegisterAppDialog } from './RegisterAppDialog'
import { SecretDialog } from './SecretDialog'

export function AppsPage() {
  const apps = useApps()
  const [registering, setRegistering] = useState(false)
  const [revealed, setRevealed] = useState(null) // { name, secret }, component state only
  const items = apps.data?.items ?? []

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={
          <Button className="h-11 md:h-8" onClick={() => setRegistering(true)}>
            <Plus aria-hidden="true" />
            {copy.register}
          </Button>
        }
      />

      {apps.isPending ? (
        <TableSkeleton rows={4} />
      ) : apps.error ? (
        <ErrorState error={apps.error} onRetry={apps.refetch} />
      ) : items.length === 0 ? (
        <EmptyState title={copy.empty} />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {items.map((a) => (
            <li key={a.id} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold">
                    <Link to={`/pentadbiran/aplikasi/${a.id}`} className="rounded outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                      {a.name}
                    </Link>
                  </h2>
                  <p className="font-mono text-xs text-muted-foreground">{a.clientId}</p>
                </div>
                <AppStatus app={a} />
              </div>
              <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
                <div className="flex items-center gap-1">
                  <Users aria-hidden="true" className="size-4" />
                  <dd>{copy.users(a.userCount)}</dd>
                </div>
                {a.isDirectory ? null : (
                  <>
                    <div className="flex items-center gap-1">
                      <KeyRound aria-hidden="true" className="size-4" />
                      <dd>{a.hasSecret ? copy.hasSecret : copy.noSecret}</dd>
                    </div>
                    <div>
                      <dd>{copy.redirectUris(a.redirectUris.length)}</dd>
                    </div>
                  </>
                )}
              </dl>
              {a.redirectUris?.length ? (
                <ul className="flex flex-col gap-0.5 font-mono text-xs break-all text-muted-foreground">
                  {a.redirectUris.map((u) => (
                    <li key={u}>{u}</li>
                  ))}
                </ul>
              ) : null}
              <div>
                <Link
                  to={`/pentadbiran/aplikasi/${a.id}`}
                  className="inline-flex h-11 items-center rounded-lg border border-border px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 md:h-8"
                >
                  {copy.manage}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      <RegisterAppDialog open={registering} onOpenChange={setRegistering} onCreated={(app, secret) => setRevealed({ name: app.name, secret })} />
      <SecretDialog secret={revealed?.secret} appName={revealed?.name} onClose={() => setRevealed(null)} />
    </div>
  )
}

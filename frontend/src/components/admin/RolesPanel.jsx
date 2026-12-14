import { Lock } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useSetRole, useUserRoles } from '@/api/adminUsers'
import { useMe } from '@/api/session'
import { ErrorState, TableSkeleton } from '@/components/common/States'
import { NativeSelect } from '@/components/common/NativeSelect'
import { Tag } from '@/components/common/Tag'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { rolesPanel as copy } from '@/copy/adminUsers'

const NONE = '__none__'

function AppRow({ userId, app, isDir }) {
  const set = useSetRole(userId)
  const [error, setError] = useState(null)
  const label = (key) => app.options.find((o) => o.key === key)?.label ?? key
  const effective = app.effective

  async function change(e) {
    const v = e.target.value
    setError(null)
    try {
      await set.mutateAsync({ clientId: app.clientId, roleKey: v === NONE ? null : v })
      toast.success(copy.updated)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <li className="grid gap-2 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,14rem)_minmax(0,16rem)_1fr] md:items-start">
      <div>
        <p className="font-medium">{app.name}</p>
        <p className="text-xs text-muted-foreground">
          {copy.effective}: {effective ? label(effective) : copy.none}
        </p>
      </div>
      <div className="grid gap-1">
        {app.canEdit ? (
          <NativeSelect
            aria-label={copy.roleFor(app.name)}
            value={app.direct ?? NONE}
            onChange={change}
            disabled={set.isPending}
            aria-busy={set.isPending || undefined}
          >
            <option value={NONE}>{copy.noneOption}</option>
            {app.options.map((o) => (
              <option key={o.key} value={o.key} disabled={o.protected && !isDir}>
                {o.label}
                {o.protected ? ` (${copy.protectedMark})` : ''}
                {o.requires2fa ? ` · ${copy.requires2fa}` : ''}
              </option>
            ))}
          </NativeSelect>
        ) : (
          <p className="flex items-center gap-1.5 text-sm" title={copy.readOnly}>
            <Lock aria-hidden="true" className="size-3.5 text-muted-foreground" />
            {app.direct ? label(app.direct) : copy.none}
          </p>
        )}
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {app.inherited.map((r) => (
          <Tag key={`${r.key}-${r.group.id}`} variant="muted">
            {r.label} — {copy.inherited(r.group.name)}
          </Tag>
        ))}
      </div>
    </li>
  )
}

export function RolesPanel({ userId }) {
  const isDir = useMe().data?.admin?.directory === true
  const q = useUserRoles(userId)
  if (q.isPending) return <TableSkeleton rows={3} />
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />
  const apps = q.data.apps
  if (!apps.length) return <p className="text-sm text-muted-foreground">{copy.empty}</p>
  return (
    <ul className="divide-y divide-border">
      {apps.map((a) => (
        <AppRow key={`${a.clientId}-${a.direct}`} userId={userId} app={a} isDir={isDir} />
      ))}
    </ul>
  )
}

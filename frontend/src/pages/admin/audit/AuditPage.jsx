import { X } from 'lucide-react'
import { useState } from 'react'
import { useApps } from '@/api/adminApps'
import { useAudit } from '@/api/adminAudit'
import { DataTable } from '@/components/common/DataTable'
import { FilterSelect, filterInput } from '@/components/common/FilterInputs'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/States'
import { Button } from '@/components/ui/button'
import { audit as copy, auditActions } from '@/copy/adminRest'
import { useUrlState } from '@/hooks/useUrlState'
import { formatDateTime } from '@/lib/format'
import { UserPicker } from '../groups/UserPicker'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Compact one-line summary of an audit row's `detail` object. */
export function detailText(detail) {
  if (detail === null || detail === undefined || detail === '') return ''
  if (typeof detail !== 'object') return String(detail)
  return Object.entries(detail)
    .map(([k, v]) => `${k}: ${v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(', ')
}

function target(row) {
  if (!row.targetType) return '—'
  const type = copy.targetTypes[row.targetType] ?? row.targetType
  return row.targetId != null && row.targetId !== '' ? `${type} #${row.targetId}` : type
}

export function AuditPage() {
  // `un` is only the display name of the chosen user; the request uses `user` (the id).
  const [f, setF] = useUrlState({ user: '', un: '', app: '', action: '', from: '', to: '', page: '1' })
  const [picking, setPicking] = useState(false)
  const apps = useApps()
  const page = Math.max(1, Number(f.page) || 1)
  const query = useAudit({
    user: f.user,
    app: f.app,
    action: f.action,
    from: DATE_RE.test(f.from) ? f.from : '',
    to: DATE_RE.test(f.to) ? f.to : '',
    page: page > 1 ? page : '',
  })
  const data = query.data
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const hasFilters = !!(f.user || f.app || f.action || f.from || f.to)
  const dateClass = `${filterInput} min-w-0`

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={copy.title} description={copy.description} />

      <div className="flex flex-wrap items-end gap-3" role="search">
        <div className="flex min-w-[12rem] flex-col gap-1">
          <span className="text-sm font-medium">{copy.filters.user}</span>
          {f.user ? (
            <span className="inline-flex h-11 items-center gap-2 rounded-lg border border-input px-3 text-sm md:h-9">
              <span className="truncate">{f.un || `#${f.user}`}</span>
              <button
                type="button"
                aria-label={copy.filters.clearUser}
                className="-mr-2 inline-flex size-9 items-center justify-center rounded-lg outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={() => setF({ user: '', un: '', page: '' })}
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </span>
          ) : (
            <Button variant="outline" className="h-11 justify-start font-normal text-muted-foreground md:h-9" onClick={() => setPicking((p) => !p)} aria-expanded={picking}>
              {copy.filters.userPlaceholder}
            </Button>
          )}
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {copy.filters.app}
          <FilterSelect value={f.app} onChange={(e) => setF({ app: e.target.value, page: '' })}>
            <option value="">{copy.filters.allApps}</option>
            {(apps.data?.items ?? []).map((a) => (
              <option key={a.clientId} value={a.clientId}>
                {a.name}
              </option>
            ))}
          </FilterSelect>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {copy.filters.action}
          <FilterSelect value={f.action} onChange={(e) => setF({ action: e.target.value, page: '' })}>
            <option value="">{copy.filters.allActions}</option>
            {Object.entries(auditActions).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </FilterSelect>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {copy.filters.from}
          <input type="date" className={dateClass} value={f.from} max={f.to || undefined} onChange={(e) => setF({ from: e.target.value, page: '' })} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {copy.filters.to}
          <input type="date" className={dateClass} value={f.to} min={f.from || undefined} onChange={(e) => setF({ to: e.target.value, page: '' })} />
        </label>
        {hasFilters ? (
          <Button variant="ghost" className="h-11 md:h-9" onClick={() => { setPicking(false); setF({ user: '', un: '', app: '', action: '', from: '', to: '', page: '' }) }}>
            {copy.filters.reset}
          </Button>
        ) : null}
      </div>

      {picking && !f.user ? (
        <div className="max-w-md rounded-xl border border-border bg-background p-3">
          <UserPicker
            label={copy.filters.userPlaceholder}
            autoFocus
            onPick={(u) => {
              setPicking(false)
              setF({ user: u.id, un: u.name, page: '' })
            }}
          />
        </div>
      ) : null}

      {query.isPending ? (
        <TableSkeleton rows={8} />
      ) : query.error ? (
        <ErrorState error={query.error} onRetry={query.refetch} />
      ) : data.items.length === 0 ? (
        <EmptyState title={copy.empty} body={hasFilters ? copy.emptyBody : undefined} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {copy.total(data.total)}
          </p>
          <DataTable minWidth={900} label={copy.title}>
            <thead>
              <tr>
                <th>{copy.cols.time}</th>
                <th>{copy.cols.actor}</th>
                <th>{copy.cols.action}</th>
                <th>{copy.cols.target}</th>
                <th>{copy.cols.app}</th>
                <th>{copy.cols.ip}</th>
                <th>{copy.cols.detail}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap">{formatDateTime(row.at)}</td>
                  <td>{row.actorName ?? <span className="text-muted-foreground">{copy.system}</span>}</td>
                  <td className="font-medium">{auditActions[row.action] ?? row.action}</td>
                  <td className="whitespace-nowrap">{target(row)}</td>
                  <td>{row.app?.name ?? '—'}</td>
                  <td className="font-mono text-xs whitespace-nowrap">{row.ip ?? '—'}</td>
                  <td className="max-w-64 text-xs break-words text-muted-foreground">{detailText(row.detail)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <nav className="flex flex-wrap items-center justify-between gap-2" aria-label={copy.title}>
            <Button variant="outline" className="h-11 md:h-8" disabled={page <= 1} onClick={() => setF({ page: page - 1 })}>
              {copy.prev}
            </Button>
            <span className="text-sm text-muted-foreground">{copy.page(page, pages)}</span>
            <Button variant="outline" className="h-11 md:h-8" disabled={page >= pages} onClick={() => setF({ page: page + 1 })}>
              {copy.next}
            </Button>
          </nav>
        </div>
      )}
    </div>
  )
}

import { KeyRound, ShieldCheck, Upload, UserPlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useAdminApps, useAdminGroups, useUsers } from '@/api/adminUsers'
import { useMe } from '@/api/session'
import { AddTeacherDialog } from '@/components/admin/AddTeacherDialog'
import { CsvImportDialog } from '@/components/admin/CsvImportDialog'
import { SlipDialog } from '@/components/admin/SlipDialog'
import { Avatar } from '@/components/common/Avatar'
import { DataTable } from '@/components/common/DataTable'
import { FilterSelect, SearchInput } from '@/components/common/FilterInputs'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/States'
import { Tag } from '@/components/common/Tag'
import { Button } from '@/components/ui/button'
import { users as copy } from '@/copy/adminUsers'
import { useDebounced } from '@/hooks/useDebounced'
import { useUrlState } from '@/hooks/useUrlState'
import { formatAgo } from '@/lib/format'

const PAGE_SIZE = 50

export function StatusTag({ status }) {
  return status === 'active' ? <Tag variant="outline">{copy.active}</Tag> : <Tag variant="notice">{copy.disabled}</Tag>
}

function Security({ u }) {
  const bits = []
  if (u.totpEnabled) bits.push([ShieldCheck, copy.totp])
  if (u.passkeyCount > 0) bits.push([KeyRound, copy.passkey])
  if (!bits.length) return <span className="text-muted-foreground">{copy.noSecond}</span>
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {bits.map(([Icon, label]) => (
        <span key={label} className="inline-flex items-center gap-1">
          <Icon aria-hidden="true" className="size-3.5" />
          {label}
        </span>
      ))}
    </span>
  )
}

function RoleChips({ roles }) {
  if (!roles.length) return <span className="text-muted-foreground">{copy.noRoles}</span>
  return (
    <span className="flex flex-wrap gap-1">
      {roles.map((r) => (
        <Tag key={`${r.clientId}-${r.roleKey}-${r.source}`} variant={r.source === 'group' ? 'muted' : 'outline'}>
          {r.appName}: {r.label}
        </Tag>
      ))}
    </span>
  )
}

export function UsersPage() {
  const me = useMe().data
  const isDir = me?.admin?.directory === true
  const [f, setF] = useUrlState({ q: '', status: '', app: '', role: '', group: '', page: '1' })
  const [qInput, setQInput] = useState(f.q)
  const q = useDebounced(qInput, 300)
  useEffect(() => {
    if (q !== f.q) setF({ q, page: '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [slip, setSlip] = useState(null)

  const page = Number(f.page) || 1
  const list = useUsers({ q: f.q, status: f.status, app: f.app, role: f.role, group: f.group, page, pageSize: PAGE_SIZE })
  const apps = useAdminApps().data?.items ?? []
  const groups = useAdminGroups(isDir).data?.items ?? []
  const roleOptions = (apps.find((a) => a.clientId === f.app)?.roles ?? []).map((r) => ({ key: r.key, label: r.label }))
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={
          isDir ? (
            <>
              <Button variant="outline" className="h-11 md:h-8" onClick={() => setImporting(true)}>
                <Upload aria-hidden="true" />
                {copy.importCsv}
              </Button>
              <Button className="h-11 md:h-8" onClick={() => setAdding(true)}>
                <UserPlus aria-hidden="true" />
                {copy.addTeacher}
              </Button>
            </>
          ) : null
        }
      />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_repeat(4,10rem)]">
        <SearchInput
          className="sm:col-span-2 lg:col-span-1"
          aria-label={copy.searchLabel}
          placeholder={copy.search}
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
        />
        <FilterSelect aria-label={copy.statusLabel} value={f.status} onChange={(e) => setF({ status: e.target.value, page: '' })}>
          <option value="">{copy.allStatus}</option>
          <option value="active">{copy.active}</option>
          <option value="disabled">{copy.disabled}</option>
        </FilterSelect>
        <FilterSelect aria-label={copy.appLabel} value={f.app} onChange={(e) => setF({ app: e.target.value, role: '', page: '' })}>
          <option value="">{copy.allApps}</option>
          {apps.map((a) => (
            <option key={a.clientId} value={a.clientId}>
              {a.name}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          aria-label={copy.roleLabel}
          value={f.role}
          disabled={!f.app}
          onChange={(e) => setF({ role: e.target.value, page: '' })}
        >
          <option value="">{copy.allRoles}</option>
          {roleOptions.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </FilterSelect>
        {isDir ? (
          <FilterSelect aria-label={copy.groupLabel} value={f.group} onChange={(e) => setF({ group: e.target.value, page: '' })}>
            <option value="">{copy.allGroups}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </FilterSelect>
        ) : null}
      </div>

      {list.isPending ? (
        <TableSkeleton />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={list.refetch} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title={copy.empty} body={copy.emptyBody} />
      ) : (
        <>
          <DataTable label={copy.tableLabel} minWidth={880}>
            <thead>
              <tr>
                <th>{copy.colName}</th>
                <th>{copy.colStaff}</th>
                <th>{copy.colStatus}</th>
                <th>{copy.colRoles}</th>
                <th>{copy.colSecurity}</th>
                <th>{copy.colLogin}</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((u) => (
                <tr key={u.id}>
                  <td>
                    <Link
                      to={`/pentadbiran/pengguna/${u.id}`}
                      className="flex items-center gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <Avatar name={u.name} />
                      <span className="min-w-0">
                        <span className="block font-medium">{u.name}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{u.username}</span>
                      </span>
                    </Link>
                  </td>
                  <td>{u.staffNo || '—'}</td>
                  <td>
                    <StatusTag status={u.status} />
                  </td>
                  <td>
                    <RoleChips roles={u.roles} />
                  </td>
                  <td>
                    <Security u={u} />
                  </td>
                  <td className="whitespace-nowrap">{u.lastLoginAt ? formatAgo(u.lastLoginAt) : copy.never}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>{copy.total(list.data.total)}</span>
            {pages > 1 ? (
              <span className="flex items-center gap-2">
                <Button variant="outline" disabled={page <= 1} className="h-11 md:h-8" onClick={() => setF({ page: page - 1 })}>
                  {copy.prev}
                </Button>
                <span>{copy.page(page, pages)}</span>
                <Button variant="outline" disabled={page >= pages} className="h-11 md:h-8" onClick={() => setF({ page: page + 1 })}>
                  {copy.next}
                </Button>
              </span>
            ) : null}
          </div>
        </>
      )}

      {isDir ? (
        <>
          <AddTeacherDialog open={adding} onOpenChange={setAdding} onCreated={setSlip} />
          <CsvImportDialog open={importing} onOpenChange={setImporting} />
          <SlipDialog slips={slip ? [slip] : null} onClose={() => setSlip(null)} />
        </>
      ) : null}
    </div>
  )
}

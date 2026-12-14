import { Pencil, Plus, Trash2, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { useDeleteGroup, useGroups } from '@/api/adminGroups'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/States'
import { Tag } from '@/components/common/Tag'
import { Button } from '@/components/ui/button'
import { groups as copy } from '@/copy/adminRest'
import { GroupFormDialog } from './GroupFormDialog'

export function RoleChips({ roles }) {
  if (!roles?.length) return <span className="text-sm text-muted-foreground">{copy.noRoles}</span>
  return (
    <ul className="flex flex-wrap gap-1.5">
      {roles.map((r) => (
        <li key={r.appRoleId}>
          <Tag variant="outline">
            {r.appName}: {r.label}
          </Tag>
        </li>
      ))}
    </ul>
  )
}

export function GroupsPage() {
  const groups = useGroups()
  const del = useDeleteGroup()
  const [form, setForm] = useState({ open: false, group: null })
  const [toDelete, setToDelete] = useState(null)
  const [deleteError, setDeleteError] = useState(null)
  const items = groups.data?.items ?? []

  async function confirmDelete() {
    setDeleteError(null)
    try {
      await del.mutateAsync(toDelete.id)
      toast.success(copy.deleted)
      setToDelete(null)
    } catch (err) {
      setDeleteError(err.message)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={
          <Button className="h-11 md:h-8" onClick={() => setForm({ open: true, group: null })}>
            <Plus aria-hidden="true" />
            {copy.create}
          </Button>
        }
      />

      {groups.isPending ? (
        <TableSkeleton rows={4} />
      ) : groups.error ? (
        <ErrorState error={groups.error} onRetry={groups.refetch} />
      ) : items.length === 0 ? (
        <EmptyState title={copy.empty} body={copy.emptyBody} />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {items.map((g) => (
            <li key={g.id} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold">
                    <Link to={`/pentadbiran/kumpulan/${g.id}`} className="rounded outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                      {g.name}
                    </Link>
                  </h2>
                  {g.description ? <p className="mt-0.5 text-sm text-muted-foreground">{g.description}</p> : null}
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
                  <Users aria-hidden="true" className="size-4" />
                  {copy.memberCount(g.memberCount)}
                </span>
              </div>
              <RoleChips roles={g.roles} />
              <div className="flex flex-wrap gap-2">
                <Link
                  to={`/pentadbiran/kumpulan/${g.id}`}
                  className="inline-flex h-11 items-center rounded-lg border border-border px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 md:h-8"
                >
                  {copy.members} &amp; {copy.roles.toLowerCase()}
                </Link>
                <Button variant="outline" className="h-11 md:h-8" onClick={() => setForm({ open: true, group: g })}>
                  <Pencil aria-hidden="true" />
                  {copy.edit}
                </Button>
                <Button
                  variant="destructive"
                  className="h-11 md:h-8"
                  onClick={() => {
                    setDeleteError(null)
                    setToDelete(g)
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  {copy.delete}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <GroupFormDialog open={form.open} group={form.group} onOpenChange={(open) => setForm((f) => ({ ...f, open }))} />
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={toDelete ? copy.deleteTitle(toDelete.name) : ''}
        body={copy.deleteBody}
        confirmLabel={copy.delete}
        destructive
        pending={del.isPending}
        onConfirm={confirmDelete}
      >
        {deleteError ? (
          <p role="alert" className="text-sm text-destructive">
            {deleteError}
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  )
}

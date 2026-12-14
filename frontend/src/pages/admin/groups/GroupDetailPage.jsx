import { Pencil, Plus, Trash2, UserMinus } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { useAddMembers, useDeleteGroup, useGroup, useRemoveMember, useSetGroupRoles } from '@/api/adminGroups'
import { useApps } from '@/api/adminApps'
import { AsyncButton } from '@/components/common/AsyncButton'
import { BackLink } from '@/components/common/BackLink'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/States'
import { Tag } from '@/components/common/Tag'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { app } from '@/copy/common'
import { groups as copy } from '@/copy/adminRest'
import { GroupFormDialog } from './GroupFormDialog'
import { UserPicker } from './UserPicker'

function AddMembersDialog({ open, onOpenChange, groupId, memberIds }) {
  const [picked, setPicked] = useState([])
  const [error, setError] = useState(null)
  const add = useAddMembers(groupId)

  function close(o) {
    onOpenChange(o)
    if (!o) {
      setPicked([])
      setError(null)
    }
  }
  const toggle = (u) => setPicked((p) => (p.some((x) => x.id === u.id) ? p.filter((x) => x.id !== u.id) : [...p, u]))

  async function submit() {
    setError(null)
    try {
      await add.mutateAsync(picked.map((u) => u.id))
      toast.success(copy.membersAdded)
      close(false)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.addMembersTitle}</DialogTitle>
          <DialogDescription className="sr-only">{copy.searchHint}</DialogDescription>
        </DialogHeader>
        <UserPicker onPick={toggle} selectedIds={picked.map((u) => u.id)} disabledIds={memberIds} autoFocus />
        {picked.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label={copy.members}>
            {picked.map((u) => (
              <li key={u.id}>
                <Tag variant="neutral">{u.name}</Tag>
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" className="h-11 md:h-8" onClick={() => close(false)}>
            {app.cancel}
          </Button>
          <AsyncButton className="h-11 md:h-8" pending={add.isPending} disabled={picked.length === 0} onClick={submit}>
            {copy.addSelected(picked.length)}
          </AsyncButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Members({ group, members }) {
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState(null)
  const [error, setError] = useState(null)
  const remove = useRemoveMember(group.id)

  async function confirmRemove() {
    setError(null)
    try {
      await remove.mutateAsync(removing.id)
      toast.success(copy.memberRemoved)
      setRemoving(null)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="members-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="members-h" className="text-lg font-semibold">
          {copy.membersTitle} ({members.length})
        </h2>
        <Button className="h-11 md:h-8" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />
          {copy.addMembers}
        </Button>
      </div>
      {members.length === 0 ? (
        <EmptyState title={copy.noMembers} />
      ) : (
        <DataTable minWidth={480} label={copy.membersTitle}>
          <thead>
            <tr>
              <th>{copy.colName}</th>
              <th>{copy.colUsername}</th>
              <th className="w-px">
                <span className="sr-only">{copy.remove}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id}>
                <td className="font-medium">
                  {m.name} {m.status === 'disabled' ? <Tag variant="muted">{copy.disabledUser}</Tag> : null}
                </td>
                <td className="text-muted-foreground">{m.username}</td>
                <td>
                  <Button
                    variant="ghost"
                    className="h-11 md:h-8"
                    aria-label={copy.removeLabel(m.name)}
                    onClick={() => {
                      setError(null)
                      setRemoving(m)
                    }}
                  >
                    <UserMinus aria-hidden="true" />
                    {copy.remove}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      <AddMembersDialog open={adding} onOpenChange={setAdding} groupId={group.id} memberIds={members.map((m) => m.id)} />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing ? copy.removeTitle(removing.name) : ''}
        body={copy.removeBody}
        confirmLabel={copy.remove}
        destructive
        pending={remove.isPending}
        onConfirm={confirmRemove}
      >
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </ConfirmDialog>
    </section>
  )
}

function RoleChecklist({ group, appsList }) {
  const initial = group.roles.map((r) => r.appRoleId)
  const [selected, setSelected] = useState(() => new Set(initial))
  const [error, setError] = useState(null)
  const save = useSetGroupRoles(group.id)
  const dirty = selected.size !== initial.length || initial.some((id) => !selected.has(id))

  const toggle = (id) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  async function submit() {
    setError(null)
    try {
      await save.mutateAsync([...selected])
      toast.success(copy.rolesSaved)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="roles-h">
      <div>
        <h2 id="roles-h" className="text-lg font-semibold">
          {copy.rolesTitle}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{copy.rolesIntro}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {appsList.map((a) => (
          <fieldset key={a.id} className="rounded-xl border border-border bg-background p-4">
            <legend className="px-1 text-sm font-semibold">{a.name}</legend>
            {a.roles.length === 0 ? <p className="text-sm text-muted-foreground">{copy.noAppRoles}</p> : null}
            <ul className="flex flex-col">
              {a.roles.map((r) => {
                const id = `role-${r.id}`
                return (
                  <li key={r.id}>
                    <label htmlFor={id} className={`flex min-h-11 items-start gap-3 py-2 ${r.protected ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                      <input
                        id={id}
                        type="checkbox"
                        className="mt-0.5 size-5 shrink-0 accent-primary"
                        checked={selected.has(r.id)}
                        disabled={r.protected}
                        aria-describedby={r.protected ? `${id}-note` : undefined}
                        onChange={() => toggle(r.id)}
                      />
                      <span className="text-sm">
                        <span className="font-medium">{r.label}</span>{' '}
                        <span className="text-muted-foreground">({r.key})</span>
                        {r.protected ? (
                          <span id={`${id}-note`} className="mt-0.5 block text-xs text-muted-foreground">
                            {copy.protectedRole}. {copy.protectedNote}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </fieldset>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <AsyncButton className="h-11 md:h-8" pending={save.isPending} disabled={!dirty} onClick={submit}>
          {copy.saveRoles}
        </AsyncButton>
        {dirty ? <span className="text-sm text-muted-foreground">{copy.unsaved}</span> : null}
      </div>
    </section>
  )
}

export function GroupDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const q = useGroup(id)
  const apps = useApps()
  const del = useDeleteGroup()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(null)

  async function confirmDelete() {
    setDeleteError(null)
    try {
      await del.mutateAsync(Number(id))
      toast.success(copy.deleted)
      navigate('/pentadbiran/kumpulan', { replace: true })
    } catch (err) {
      setDeleteError(err.message)
    }
  }

  if (q.isPending) return <TableSkeleton rows={4} />
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />
  const { group, members } = q.data

  return (
    <div className="flex flex-col gap-6">
      <BackLink to="/pentadbiran/kumpulan">{copy.back}</BackLink>
      <PageHeader
        title={group.name}
        description={group.description || undefined}
        actions={
          <>
            <Button variant="outline" className="h-11 md:h-8" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              {copy.edit}
            </Button>
            <Button
              variant="destructive"
              className="h-11 md:h-8"
              onClick={() => {
                setDeleteError(null)
                setDeleting(true)
              }}
            >
              <Trash2 aria-hidden="true" />
              {copy.delete}
            </Button>
          </>
        }
      />

      <Members group={group} members={members} />

      {apps.isPending ? (
        <TableSkeleton rows={3} />
      ) : apps.error ? (
        <ErrorState error={apps.error} onRetry={apps.refetch} />
      ) : (
        <RoleChecklist
          key={group.roles.map((r) => r.appRoleId).sort().join(',')}
          group={group}
          appsList={apps.data.items}
        />
      )}

      <GroupFormDialog open={editing} onOpenChange={setEditing} group={group} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={copy.deleteTitle(group.name)}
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

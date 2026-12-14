import { KeyRound, Lock, Pencil, Plus, Power, PowerOff, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useParams } from 'react-router'
import { toast } from 'sonner'
import { useActivateApp, useApps, useDeactivateApp, useDeleteRole, useRotateSecret, useUpdateApp } from '@/api/adminApps'
import { AsyncButton } from '@/components/common/AsyncButton'
import { BackLink } from '@/components/common/BackLink'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/States'
import { Tag } from '@/components/common/Tag'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { apps as copy } from '@/copy/adminRest'
import { AppForm } from './AppForm'
import { AppStatus } from './AppBadges'
import { RoleFormDialog } from './RoleFormDialog'
import { SecretDialog } from './SecretDialog'

const r = copy.role
const mark = (b) => (b ? 'Ya' : '—')

function RolesTable({ app }) {
  const [form, setForm] = useState({ open: false, role: null })
  const [deleting, setDeleting] = useState(null)
  const [error, setError] = useState(null)
  const del = useDeleteRole(app.id)

  async function confirmDelete() {
    setError(null)
    try {
      await del.mutateAsync(deleting.id)
      toast.success(r.deleted)
      setDeleting(null)
    } catch (err) {
      setError(err.message) // 409: protected or still held by someone
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="app-roles-h">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="app-roles-h" className="text-lg font-semibold">
            {copy.rolesTitle}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{copy.rolesBody}</p>
        </div>
        {app.isDirectory ? null : (
          <Button className="h-11 md:h-8" onClick={() => setForm({ open: true, role: null })}>
            <Plus aria-hidden="true" />
            {copy.addRole}
          </Button>
        )}
      </div>
      {app.roles.length === 0 ? (
        <EmptyState title={copy.noRoles} />
      ) : (
        <DataTable minWidth={640} label={copy.rolesTitle}>
          <thead>
            <tr>
              <th>{r.label}</th>
              <th>{r.key}</th>
              <th>{r.rank}</th>
              <th>2FA</th>
              <th>{r.managesApp}</th>
              {app.isDirectory ? null : (
                <th className="w-px">
                  <span className="sr-only">{copy.manage}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {app.roles.map((role) => (
              <tr key={role.id}>
                <td className="font-medium">
                  {role.label}{' '}
                  {role.protected ? (
                    <Tag variant="neutral">
                      <Lock aria-hidden="true" className="mr-1 size-3" />
                      {r.protected}
                    </Tag>
                  ) : null}
                </td>
                <td className="font-mono text-xs">{role.key}</td>
                <td>{role.rank}</td>
                <td>{mark(role.requires2fa)}</td>
                <td>{mark(role.managesApp)}</td>
                {app.isDirectory ? null : (
                  <td>
                    {role.protected ? null : (
                      <div className="flex gap-1">
                        <Button variant="ghost" className="h-11 md:h-8" aria-label={`${r.edit} ${role.label}`} onClick={() => setForm({ open: true, role })}>
                          <Pencil aria-hidden="true" />
                          {r.edit}
                        </Button>
                        <Button
                          variant="ghost"
                          className="h-11 text-destructive md:h-8"
                          aria-label={`${r.delete} ${role.label}`}
                          onClick={() => {
                            setError(null)
                            setDeleting(role)
                          }}
                        >
                          <Trash2 aria-hidden="true" />
                          {r.delete}
                        </Button>
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      <RoleFormDialog open={form.open} role={form.role} app={app} onOpenChange={(open) => setForm((f) => ({ ...f, open }))} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting ? r.deleteTitle(deleting.label) : ''}
        body={r.deleteBody}
        confirmLabel={r.delete}
        destructive
        pending={del.isPending}
        onConfirm={confirmDelete}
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

function ClientSettings({ app }) {
  const update = useUpdateApp(app.id)
  const [error, setError] = useState(null)
  async function submit(body) {
    setError(null)
    const { clientId: _ignored, ...rest } = body
    try {
      await update.mutateAsync(rest)
      toast.success(copy.updated)
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <section className="flex flex-col gap-3" aria-labelledby="client-h">
      <h2 id="client-h" className="text-lg font-semibold">
        {copy.clientSettings}
      </h2>
      <div className="max-w-xl rounded-xl border border-border bg-background p-4">
        <AppForm key={JSON.stringify(app)} app={app} mode="edit" onSubmit={submit} pending={update.isPending} error={error} submitLabel={copy.save} />
      </div>
    </section>
  )
}

function SecretAndState({ app }) {
  const rotate = useRotateSecret(app.id)
  const activate = useActivateApp(app.id)
  const deactivate = useDeactivateApp(app.id)
  const [confirmRotate, setConfirmRotate] = useState(false)
  const [confirmOff, setConfirmOff] = useState(false)
  const [revealed, setRevealed] = useState(null)
  const [rotateError, setRotateError] = useState(null)
  const [offError, setOffError] = useState(null)
  const [activateError, setActivateError] = useState(null)

  async function doRotate() {
    setRotateError(null)
    try {
      const res = await rotate.mutateAsync()
      setConfirmRotate(false)
      setRevealed(res.clientSecret)
      rotate.reset()
    } catch (err) {
      setRotateError(err.message)
    }
  }
  async function doActivate() {
    setActivateError(null)
    try {
      await activate.mutateAsync()
      toast.success(copy.activated)
    } catch (err) {
      setActivateError(err.message) // 409 app_no_secret: the server's detail tells the admin what to do
    }
  }
  async function doDeactivate() {
    setOffError(null)
    try {
      await deactivate.mutateAsync()
      toast.success(copy.deactivated)
      setConfirmOff(false)
    } catch (err) {
      setOffError(err.message)
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="secret-h">
      <h2 id="secret-h" className="text-lg font-semibold">
        {copy.secretSection}
      </h2>
      <div className="flex max-w-xl flex-col gap-4 rounded-xl border border-border bg-background p-4">
        <p className="text-sm text-muted-foreground">
          {app.hasSecret ? copy.hasSecret : copy.noSecret}. {copy.secretSectionBody}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-11 md:h-8" onClick={() => { setRotateError(null); setConfirmRotate(true) }}>
            <KeyRound aria-hidden="true" />
            {copy.rotate}
          </Button>
          {app.active ? (
            <Button variant="destructive" className="h-11 md:h-8" onClick={() => { setOffError(null); setConfirmOff(true) }}>
              <PowerOff aria-hidden="true" />
              {copy.deactivate}
            </Button>
          ) : (
            <AsyncButton className="h-11 md:h-8" pending={activate.isPending} onClick={doActivate}>
              <Power aria-hidden="true" />
              {copy.activate}
            </AsyncButton>
          )}
        </div>
        {activateError ? (
          <Alert variant="destructive">
            <AlertDescription>{activateError}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmRotate}
        onOpenChange={setConfirmRotate}
        title={copy.rotateTitle}
        body={copy.rotateBody}
        confirmLabel={copy.rotateConfirm}
        destructive
        pending={rotate.isPending}
        onConfirm={doRotate}
      >
        {rotateError ? <p role="alert" className="text-sm text-destructive">{rotateError}</p> : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title={copy.deactivateTitle}
        body={copy.deactivateBody}
        confirmLabel={copy.deactivate}
        destructive
        pending={deactivate.isPending}
        onConfirm={doDeactivate}
      >
        {offError ? <p role="alert" className="text-sm text-destructive">{offError}</p> : null}
      </ConfirmDialog>
      <SecretDialog secret={revealed} appName={app.name} onClose={() => setRevealed(null)} />
    </section>
  )
}

export function AppDetailPage() {
  const { id } = useParams()
  const apps = useApps()
  if (apps.isPending) return <TableSkeleton rows={4} />
  if (apps.error) return <ErrorState error={apps.error} onRetry={apps.refetch} />
  const app = apps.data.items.find((a) => String(a.id) === String(id))
  if (!app) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink to="/pentadbiran/aplikasi">{copy.back}</BackLink>
        <EmptyState title={copy.notFound} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <BackLink to="/pentadbiran/aplikasi">{copy.back}</BackLink>
        <PageHeader title={app.name} description={`${app.clientId} · ${copy.users(app.userCount)}`}>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <AppStatus app={app} />
            {app.dev ? <Tag variant="outline">{copy.dev}</Tag> : null}
          </div>
        </PageHeader>
      </div>
      {app.isDirectory ? (
        <Alert>
          <AlertDescription>{copy.directoryNote}</AlertDescription>
        </Alert>
      ) : (
        <>
          <SecretAndState app={app} />
          <ClientSettings app={app} />
        </>
      )}
      <RolesTable app={app} />
    </div>
  )
}

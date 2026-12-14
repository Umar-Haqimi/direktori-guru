import { useState } from 'react'
import { useParams } from 'react-router'
import { toast } from 'sonner'
import {
  useDisableUser,
  useEnableUser,
  useReset2fa,
  useResetPassword,
  useUpdateUser,
  useUser,
} from '@/api/adminUsers'
import { useMe } from '@/api/session'
import { RolesPanel } from '@/components/admin/RolesPanel'
import { SlipDialog } from '@/components/admin/SlipDialog'
import { AsyncButton } from '@/components/common/AsyncButton'
import { Avatar } from '@/components/common/Avatar'
import { BackLink } from '@/components/common/BackLink'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { ErrorState, TableSkeleton } from '@/components/common/States'
import { Tag } from '@/components/common/Tag'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { app } from '@/copy/common'
import { detail as copy, rolesPanel, users as listCopy } from '@/copy/adminUsers'
import { formatAgo, formatDateTime } from '@/lib/format'

function ProfileForm({ user, onDone }) {
  const [form, setForm] = useState({ name: user.name, username: user.username, staffNo: user.staffNo ?? '', phone: user.phone ?? '' })
  const [error, setError] = useState(null)
  const update = useUpdateUser(user.id)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  async function submit(e) {
    e.preventDefault()
    setError(null)
    try {
      await update.mutateAsync({ name: form.name.trim(), username: form.username.trim(), staffNo: form.staffNo.trim(), phone: form.phone.trim() })
      toast.success(copy.saved)
      onDone()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <Field>
        <FieldLabel htmlFor="p-name">{copy.name}</FieldLabel>
        <Input className="h-11 md:h-8" id="p-name" required value={form.name} onChange={set('name')} />
      </Field>
      <Field>
        <FieldLabel htmlFor="p-username">{copy.username}</FieldLabel>
        <Input className="h-11 md:h-8" id="p-username" required value={form.username} onChange={set('username')} autoCapitalize="none" spellCheck={false} />
      </Field>
      <Field>
        <FieldLabel htmlFor="p-staff">{copy.staffNo}</FieldLabel>
        <Input className="h-11 md:h-8" id="p-staff" value={form.staffNo} onChange={set('staffNo')} />
      </Field>
      <Field>
        <FieldLabel htmlFor="p-phone">{copy.phone}</FieldLabel>
        <Input className="h-11 md:h-8" id="p-phone" type="tel" value={form.phone} onChange={set('phone')} />
      </Field>
      {error ? (
        <Alert variant="destructive" role="alert" className="sm:col-span-2">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex gap-2 sm:col-span-2">
        <AsyncButton type="submit" pending={update.isPending} className="h-11 md:h-8">
          {app.save}
        </AsyncButton>
        <Button type="button" variant="outline" onClick={onDone} disabled={update.isPending} className="h-11 md:h-8">
          {app.cancel}
        </Button>
      </div>
    </form>
  )
}

function Row({ label, children }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

export function UserDetailPage() {
  const { id } = useParams()
  const isDir = useMe().data?.admin?.directory === true
  const q = useUser(id)
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(null) // 'disable' | 'enable' | 'password' | '2fa'
  const [actionError, setActionError] = useState(null)
  const [slip, setSlip] = useState(null)
  const disable = useDisableUser(id)
  const enable = useEnableUser(id)
  const resetPw = useResetPassword(id)
  const reset2fa = useReset2fa(id)

  if (q.isPending) return <TableSkeleton rows={4} />
  if (q.error) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink to="/pentadbiran/pengguna">{copy.back}</BackLink>
        <ErrorState error={q.error.status === 404 ? { message: copy.notFound } : q.error} onRetry={q.error.status === 404 ? undefined : q.refetch} />
      </div>
    )
  }
  const { user, groups, links } = q.data
  const isActive = user.status === 'active'

  const actions = {
    disable: { m: disable, title: copy.disableTitle, body: copy.disableBody, label: copy.disable, destructive: true, ok: () => toast.success(copy.disabledToast) },
    enable: { m: enable, title: copy.enableTitle, body: copy.enableBody, label: copy.enable, ok: () => toast.success(copy.enabledToast) },
    password: { m: resetPw, title: copy.resetPasswordTitle, body: copy.resetPasswordBody, label: copy.resetPassword, ok: (r) => setSlip(r.slip) },
    '2fa': { m: reset2fa, title: copy.reset2faTitle, body: copy.reset2faBody, label: copy.reset2fa, destructive: true, ok: () => toast.success(copy.reset2faToast) },
  }
  const current = confirm ? actions[confirm] : null

  async function run() {
    setActionError(null)
    try {
      const res = await current.m.mutateAsync()
      current.ok(res)
      setConfirm(null)
    } catch (err) {
      setActionError(err.message)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <BackLink to="/pentadbiran/pengguna">{copy.back}</BackLink>
      <PageHeader
        title={user.name}
        actions={isActive ? <Tag variant="outline">{listCopy.active}</Tag> : <Tag variant="notice">{listCopy.disabled}</Tag>}
      >
        <p className="mt-1.5 flex items-center gap-2 font-mono text-sm text-muted-foreground">
          <Avatar name={user.name} size="sm" />
          {user.username}
        </p>
      </PageHeader>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-2">
              {copy.profile}
              {isDir && !editing ? (
                <Button variant="outline" size="sm" className="h-11 md:h-8" onClick={() => setEditing(true)}>
                  {copy.edit}
                </Button>
              ) : null}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {editing ? (
              <ProfileForm user={user} onDone={() => setEditing(false)} />
            ) : (
              <dl className="grid gap-2">
                <Row label={copy.name}>{user.name}</Row>
                <Row label={copy.username}>
                  <span className="font-mono">{user.username}</span>
                </Row>
                <Row label={copy.staffNo}>{user.staffNo || '—'}</Row>
                <Row label={copy.phone}>{user.phone || '—'}</Row>
                <Row label={copy.createdAt}>{formatDateTime(user.createdAt)}</Row>
                <Row label={copy.lastLogin}>{user.lastLoginAt ? formatAgo(user.lastLoginAt) : listCopy.never}</Row>
                <Row label={copy.security}>
                  {user.totpEnabled ? copy.totpOn : copy.totpOff} · {copy.passkeys(user.passkeyCount)}
                  {user.mustChangePassword ? <span className="block text-muted-foreground">{copy.mustChange}</span> : null}
                </Row>
              </dl>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-5">
          {isDir ? (
            <Card>
              <CardHeader>
                <CardTitle>{copy.actions}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button variant="outline" className="h-11 md:h-8" onClick={() => { setActionError(null); setConfirm('password') }}>
                  {copy.resetPassword}
                </Button>
                <Button variant="outline" className="h-11 md:h-8" onClick={() => { setActionError(null); setConfirm('2fa') }}>
                  {copy.reset2fa}
                </Button>
                {isActive ? (
                  <Button variant="destructive" className="h-11 md:h-8" onClick={() => { setActionError(null); setConfirm('disable') }}>
                    {copy.disable}
                  </Button>
                ) : (
                  <Button className="h-11 md:h-8" onClick={() => { setActionError(null); setConfirm('enable') }}>{copy.enable}</Button>
                )}
              </CardContent>
            </Card>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>{copy.groups}</CardTitle>
            </CardHeader>
            <CardContent>
              {groups.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {groups.map((g) => (
                    <Tag key={g.id} variant="muted">
                      {g.name}
                    </Tag>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{copy.noGroups}</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{copy.links}</CardTitle>
            </CardHeader>
            <CardContent>
              {links.length ? (
                <ul className="grid gap-1 text-sm">
                  {links.map((l) => (
                    <li key={l.clientId}>
                      <span className="font-mono">{l.clientId}</span>: {l.legacyUserId}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{copy.noLinks}</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{rolesPanel.title}</CardTitle>
        </CardHeader>
        <CardContent>
          <RolesPanel userId={id} />
        </CardContent>
      </Card>

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={current?.title}
        body={current?.body}
        confirmLabel={current?.label ?? copy.confirm}
        destructive={current?.destructive}
        pending={current?.m.isPending}
        onConfirm={run}
      >
        {actionError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
      <SlipDialog slips={slip ? [slip] : null} onClose={() => { setSlip(null); resetPw.reset() }} />
    </div>
  )
}

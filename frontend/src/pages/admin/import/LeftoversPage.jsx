import { CircleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { useCreateLeftover, useIgnoreLeftover, useLeftovers, useLinkLeftover, useUserSearch } from '@/api/imports'
import { AsyncButton } from '@/components/common/AsyncButton'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable } from '@/components/common/DataTable'
import { filterInput, SearchInput } from '@/components/common/FilterInputs'
import { PageHeader } from '@/components/common/PageHeader'
import { Segmented } from '@/components/common/Segmented'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/States'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { app as common } from '@/copy/common'
import { leftoversCopy as t } from '@/copy/import'
import { useDebounced } from '@/hooks/useDebounced'
import { formatDateTime } from '@/lib/format'
import { ReasonTag } from './tags'

const USERNAME_RE = /^[a-z0-9._]{3,32}$/
const displayName = (l) => l.legacyName || l.legacyUsername

function InlineError({ message }) {
  if (!message) return null
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

function LinkDialog({ leftover, onClose }) {
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(null)
  const [error, setError] = useState(null)
  const dq = useDebounced(q, 250)
  const users = useUserSearch(dq)
  const link = useLinkLeftover()
  const items = users.data?.items ?? []

  function submit() {
    setError(null)
    link.mutate(
      { id: leftover.id, userId: picked },
      {
        onSuccess: () => {
          toast.success(t.linked)
          onClose()
        },
        onError: (e) => setError(e.message),
      },
    )
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !link.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.linkTitle(displayName(leftover))}</DialogTitle>
          <DialogDescription>{t.linkBody}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor="link-search">{t.searchLabel}</Label>
          <SearchInput id="link-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.searchPlaceholder} autoComplete="off" />
          {dq.trim().length < 2 ? <p className="text-sm text-muted-foreground">{t.searchHint}</p> : null}
          {users.error ? <p className="text-sm text-destructive">{users.error.message}</p> : null}
          {dq.trim().length >= 2 && !users.isPending && !users.error && items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.noUsers}</p>
          ) : null}
          {items.length > 0 ? (
            <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto" role="radiogroup" aria-label={t.searchLabel}>
              {items.map((u) => (
                <li key={u.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2 has-[:checked]:border-foreground has-[:checked]:bg-muted">
                    <input type="radio" name="link-user" checked={picked === u.id} onChange={() => setPicked(u.id)} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{u.name}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">{u.username}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <InlineError message={error} />
        <DialogFooter>
          <Button variant="outline" className="h-11 md:h-8" disabled={link.isPending} onClick={onClose}>{common.cancel}</Button>
          <AsyncButton className="h-11 md:h-8" disabled={picked == null} pending={link.isPending} onClick={submit}>
            {t.linkConfirm}
          </AsyncButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CreateDialog({ leftover, onClose }) {
  const mustRename = leftover.reason === 'invalid_username'
  const [username, setUsername] = useState(leftover.legacyUsername ?? '')
  const [needRename, setNeedRename] = useState(mustRename)
  const [error, setError] = useState(null)
  const create = useCreateLeftover()
  const value = username.trim().toLowerCase()
  const changed = value !== (leftover.legacyUsername ?? '')
  const badName = (needRename || changed) && !USERNAME_RE.test(value)
  const blocked = needRename && (!changed || badName)

  function submit() {
    setError(null)
    const body = { id: leftover.id }
    if (changed || needRename) body.username = value
    create.mutate(body, {
      onSuccess: () => {
        toast.success(t.created)
        onClose()
      },
      onError: (e) => {
        setError(e.message)
        if (e.status === 409 || e.status === 422) setNeedRename(true)
      },
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !create.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.createTitle(displayName(leftover))}</DialogTitle>
          <DialogDescription>{t.createBody}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor="create-username">{t.usernameLabel}</Label>
          <input
            id="create-username"
            className={filterInput}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={badName || undefined}
            required={needRename}
          />
          <p className={badName ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
            {badName ? t.usernameInvalid : needRename ? t.usernameRequired : t.usernameHint}
          </p>
        </div>
        <InlineError message={error} />
        <DialogFooter>
          <Button variant="outline" className="h-11 md:h-8" disabled={create.isPending} onClick={onClose}>{common.cancel}</Button>
          <AsyncButton className="h-11 md:h-8" disabled={blocked || badName} pending={create.isPending} onClick={submit}>
            {t.createConfirm}
          </AsyncButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function IgnoreDialog({ leftover, onClose }) {
  const [error, setError] = useState(null)
  const ignore = useIgnoreLeftover()
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t.ignoreTitle(displayName(leftover))}
      body={t.ignoreBody}
      confirmLabel={t.ignoreConfirm}
      destructive
      pending={ignore.isPending}
      onConfirm={() => {
        setError(null)
        ignore.mutate(
          { id: leftover.id },
          {
            onSuccess: () => {
              toast.success(t.ignored)
              onClose()
            },
            onError: (e) => setError(e.message),
          },
        )
      }}
    >
      <InlineError message={error} />
    </ConfirmDialog>
  )
}

function resolutionText(l) {
  const r = t.resolution[l.resolution] ?? l.resolution ?? '—'
  const who = l.resolvedBy?.name ?? l.resolvedBy
  return { r, by: who ? t.resolvedBy(who, formatDateTime(l.resolvedAt)) : formatDateTime(l.resolvedAt) }
}

export function LeftoversPage() {
  const [status, setStatus] = useState('open')
  const [action, setAction] = useState(null) // { kind: 'link'|'create'|'ignore', leftover }
  const q = useLeftovers(status)
  const items = q.data?.items ?? []
  const tabs = ['open', 'resolved', 'all'].map((v) => ({ value: v, label: t.tabs[v] }))
  const close = () => setAction(null)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        title={t.title}
        description={t.description}
        actions={
          <Link to="/pentadbiran/import" className={buttonVariants({ variant: 'outline', className: 'h-11 px-4 md:h-9' })}>
            {t.back}
          </Link>
        }
      />
      <div className="overflow-x-auto">
        <Segmented label={t.tabsLabel} options={tabs} value={status} onChange={setStatus} controls="leftovers-panel" />
      </div>
      <div id="leftovers-panel" role="tabpanel">
        {q.isPending ? (
          <TableSkeleton />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : items.length === 0 ? (
          <EmptyState title={t.empty[status]} />
        ) : (
          <DataTable label={t.title} minWidth={860}>
            <thead>
              <tr>
                <th>{t.colLegacy}</th>
                <th>{t.colName}</th>
                <th>{t.colRole}</th>
                <th>{t.colApp}</th>
                <th>{t.colReason}</th>
                <th>{status === 'open' ? t.colAction : t.colResolution}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((l) => {
                const resolved = Boolean(l.resolvedAt)
                const res = resolved ? resolutionText(l) : null
                return (
                  <tr key={l.id}>
                    <td className="font-mono text-sm">{l.legacyUsername}</td>
                    <td>{l.legacyName}</td>
                    <td>{l.legacyRole}</td>
                    <td>{l.appName ?? l.clientId}</td>
                    <td><ReasonTag reason={l.reason} /></td>
                    <td>
                      {resolved ? (
                        <div className="text-sm">
                          <div className="font-medium">{res.r}</div>
                          <div className="text-muted-foreground">{res.by}</div>
                          {l.resolvedUser ? (
                            <div className="text-muted-foreground">
                              {l.resolvedUser.name} ({l.resolvedUser.username})
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button variant="outline" className="h-11 px-3 md:h-8" onClick={() => setAction({ kind: 'link', leftover: l })}>
                            {t.link}
                          </Button>
                          <Button variant="outline" className="h-11 px-3 md:h-8" onClick={() => setAction({ kind: 'create', leftover: l })}>
                            {t.create}
                          </Button>
                          <Button variant="destructive" className="h-11 px-3 md:h-8" onClick={() => setAction({ kind: 'ignore', leftover: l })}>
                            {t.ignore}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
        )}
      </div>
      {action?.kind === 'link' ? <LinkDialog leftover={action.leftover} onClose={close} /> : null}
      {action?.kind === 'create' ? <CreateDialog leftover={action.leftover} onClose={close} /> : null}
      {action?.kind === 'ignore' ? <IgnoreDialog leftover={action.leftover} onClose={close} /> : null}
    </div>
  )
}

import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { Smartphone } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { isPasskeyCancel } from '@/api/auth'
import { useAddPasskey, useRemovePasskey, useRenamePasskey } from '@/api/me'
import { AsyncButton } from '@/components/common/AsyncButton'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { app } from '@/copy/common'
import { sec } from '@/copy/security'
import { formatDate } from '@/lib/format'
import { Inline, Section } from './Section'

const t = sec.passkeys

function Row({ k, onRemove }) {
  const rename = useRenamePasskey()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(k.deviceName)
  const [error, setError] = useState('')

  function save(e) {
    e.preventDefault()
    if (!name.trim()) return
    rename.mutate(
      { id: k.id, deviceName: name.trim() },
      {
        onSuccess: () => {
          toast.success(t.renamed)
          setEditing(false)
          setError('')
        },
        onError: (err) => setError(err.message),
      },
    )
  }

  return (
    <li className="flex flex-wrap items-start gap-3 px-3 py-2.5 not-first:border-t not-first:border-border">
      <Smartphone className="mt-3 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      {editing ? (
        <form onSubmit={save} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Input aria-label={t.renameLabel} className="h-11 max-w-xs flex-1 px-3" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          <AsyncButton type="submit" className="h-11 px-4" pending={rename.isPending}>
            {app.save}
          </AsyncButton>
          <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setEditing(false)}>
            {app.cancel}
          </Button>
          <div className="basis-full">
            <Inline>{error}</Inline>
          </div>
        </form>
      ) : (
        <>
          <div className="min-w-0 flex-1 py-1">
            <div className="truncate font-medium">{k.deviceName}</div>
            <div className="text-[13px] text-muted-foreground">
              {t.added(formatDate(k.createdAt))}. {k.lastUsedAt ? t.lastUsed(formatDate(k.lastUsedAt)) : t.neverUsed}
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 px-3" aria-label={`${t.rename}: ${k.deviceName}`} onClick={() => setEditing(true)}>
              {t.rename}
            </Button>
            <Button variant="outline" className="h-11 px-3" aria-label={`${t.remove}: ${k.deviceName}`} onClick={() => onRemove(k)}>
              {t.remove}
            </Button>
          </div>
        </>
      )}
    </li>
  )
}

export function PasskeySection({ security }) {
  const list = security.passkeys ?? []
  const add = useAddPasskey()
  const remove = useRemovePasskey()
  const [error, setError] = useState('')
  const [target, setTarget] = useState(null)
  const supported = browserSupportsWebAuthn()

  function onAdd() {
    setError('')
    add.mutate(undefined, {
      onSuccess: () => toast.success(t.addedToast),
      onError: (err) => setError(isPasskeyCancel(err) ? t.cancelled : err.status ? err.message : t.failed),
    })
  }
  function onRemove() {
    remove.mutate(target.id, {
      onSuccess: () => {
        toast.success(t.removed)
        setTarget(null)
      },
      onError: (err) => {
        setTarget(null)
        setError(err.message) // e.g. 409 totp_required_by_role
      },
    })
  }

  return (
    <Section id="sec-passkeys" title={t.title} note={t.note} status={{ on: list.length > 0, label: list.length ? t.count(list.length) : sec.inactive }}>
      {list.length === 0 ? <p className="text-sm text-muted-foreground">{t.none}</p> : null}
      {list.length > 0 ? (
        <ul className="flex flex-col rounded-[10px] border border-border">
          {list.map((k) => (
            <Row key={k.id} k={k} onRemove={setTarget} />
          ))}
        </ul>
      ) : null}
      <Inline>{error}</Inline>
      {supported ? (
        <AsyncButton variant="outline" className="h-11 self-start px-4" pending={add.isPending} onClick={onAdd}>
          {add.isPending ? t.adding : t.add}
        </AsyncButton>
      ) : (
        <p className="text-sm text-muted-foreground">{t.unsupported}</p>
      )}
      <ConfirmDialog
        open={Boolean(target)}
        onOpenChange={(o) => !o && setTarget(null)}
        title={target ? t.removeTitle(target.deviceName) : ''}
        body={t.removeBody}
        confirmLabel={t.remove}
        destructive
        pending={remove.isPending}
        onConfirm={onRemove}
      />
    </Section>
  )
}

import { useState } from 'react'
import { toast } from 'sonner'
import { useChangePassword } from '@/api/me'
import { AsyncButton } from '@/components/common/AsyncButton'
import { PasswordInput } from '@/components/common/PasswordInput'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { sec } from '@/copy/security'
import { formatAgo } from '@/lib/format'
import { Inline, Section } from './Section'

export function PasswordSection({ security }) {
  const t = sec.password
  const [open, setOpen] = useState(false)
  const [v, setV] = useState({ current: '', next: '', again: '' })
  const [error, setError] = useState('')
  const change = useChangePassword()
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }))

  function close() {
    setOpen(false)
    setV({ current: '', next: '', again: '' })
    setError('')
  }
  function submit(e) {
    e.preventDefault()
    setError('')
    if (!v.current) return setError(t.required)
    if (v.next.length < 8) return setError(t.tooShort)
    if (v.next !== v.again) return setError(t.mismatch)
    change.mutate(
      { currentPassword: v.current, newPassword: v.next },
      {
        onSuccess: () => {
          toast.success(t.done)
          close()
        },
        onError: (err) => setError(err.message),
      },
    )
  }

  return (
    <Section
      id="sec-password"
      title={t.title}
      note={security.passwordChangedAt ? t.changedAt(formatAgo(security.passwordChangedAt)) : t.never}
    >
      {open ? (
        <form onSubmit={submit} noValidate className="flex max-w-sm flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="pw-current">{t.current}</Label>
            <PasswordInput id="pw-current" autoComplete="current-password" autoFocus value={v.current} onChange={set('current')} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="pw-next">{t.next}</Label>
            <PasswordInput id="pw-next" autoComplete="new-password" value={v.next} onChange={set('next')} />
            <p className="text-[13px] text-muted-foreground">{t.hint}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="pw-again">{t.confirm}</Label>
            <PasswordInput id="pw-again" autoComplete="new-password" value={v.again} onChange={set('again')} />
          </div>
          <Inline>{error}</Inline>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-11 px-4" onClick={close}>
              {sec.cancel}
            </Button>
            <AsyncButton type="submit" className="h-11 px-4" pending={change.isPending}>
              {t.save}
            </AsyncButton>
          </div>
        </form>
      ) : (
        <Button variant="outline" className="h-11 self-start px-4" onClick={() => setOpen(true)}>
          {t.change}
        </Button>
      )}
    </Section>
  )
}

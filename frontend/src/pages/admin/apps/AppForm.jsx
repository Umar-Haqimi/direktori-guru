import { useState } from 'react'
import { AsyncButton } from '@/components/common/AsyncButton'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { apps as copy } from '@/copy/adminRest'
import { splitLines, validateApp } from './validate'

const f = copy.fields

function toValues(app) {
  return {
    name: app?.name ?? '',
    clientId: app?.clientId ?? '',
    homeUrl: app?.homeUrl ?? '',
    redirectUris: (app?.redirectUris ?? []).join('\n'),
    postLogoutRedirectUris: (app?.postLogoutRedirectUris ?? []).join('\n'),
    icon: app?.icon ?? '',
    dev: app?.dev ?? false,
  }
}

function Row({ id, label, hint, error, children }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

// Create (mode "create": clientId editable) or edit (clientId fixed). Calls onSubmit(body) when the local checks pass.
export function AppForm({ app, mode, onSubmit, pending, error, submitLabel, footer }) {
  const [v, setV] = useState(() => toValues(app))
  const [errors, setErrors] = useState({})
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }))
  const create = mode === 'create'

  function submit(e) {
    e.preventDefault()
    const found = validateApp(v, { requireClientId: create })
    setErrors(found)
    if (Object.keys(found).length > 0) return
    const body = {
      name: v.name.trim(),
      homeUrl: v.homeUrl.trim(),
      redirectUris: splitLines(v.redirectUris),
      postLogoutRedirectUris: splitLines(v.postLogoutRedirectUris),
      icon: v.icon.trim() || null,
      dev: v.dev,
    }
    if (create) body.clientId = v.clientId.trim()
    onSubmit(body)
  }

  const input = 'h-11 md:h-9'
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Row id="app-name" label={f.name} error={errors.name}>
        <Input id="app-name" className={input} value={v.name} onChange={set('name')} aria-invalid={!!errors.name} />
      </Row>
      <Row id="app-client-id" label={f.clientId} hint={create ? f.clientIdHint : undefined} error={errors.clientId}>
        <Input
          id="app-client-id"
          className={input}
          value={v.clientId}
          onChange={set('clientId')}
          readOnly={!create}
          disabled={!create}
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={!!errors.clientId}
        />
      </Row>
      <Row id="app-home" label={f.homeUrl} error={errors.homeUrl}>
        <Input id="app-home" className={input} inputMode="url" value={v.homeUrl} onChange={set('homeUrl')} aria-invalid={!!errors.homeUrl} />
      </Row>
      <Row id="app-redirects" label={f.redirectUris} hint={f.redirectUrisHint} error={errors.redirectUris}>
        <Textarea id="app-redirects" rows={3} spellCheck={false} value={v.redirectUris} onChange={set('redirectUris')} aria-invalid={!!errors.redirectUris} />
      </Row>
      <Row id="app-logout" label={f.postLogoutRedirectUris} hint={f.postLogoutHint} error={errors.postLogoutRedirectUris}>
        <Textarea id="app-logout" rows={2} spellCheck={false} value={v.postLogoutRedirectUris} onChange={set('postLogoutRedirectUris')} aria-invalid={!!errors.postLogoutRedirectUris} />
      </Row>
      <Row id="app-icon" label={f.icon} hint={f.iconHint}>
        <Input id="app-icon" className={input} value={v.icon} onChange={set('icon')} autoCapitalize="none" spellCheck={false} />
      </Row>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary" checked={v.dev} onChange={(e) => setV((s) => ({ ...s, dev: e.target.checked }))} />
        <span className="text-sm">
          <span className="font-medium">{f.dev}</span>
          <span className="block text-xs text-muted-foreground">{f.devHint}</span>
        </span>
      </label>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {footer}
        <AsyncButton type="submit" className="h-11 md:h-8" pending={pending}>
          {submitLabel}
        </AsyncButton>
      </div>
    </form>
  )
}

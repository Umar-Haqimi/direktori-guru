import { CircleAlert, FileUp, KeyRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import {
  useConfirmImport,
  useCreateImportCode,
  useImportableApps,
  useImportHistory,
  usePreviewImport,
} from '@/api/imports'
import { AsyncButton } from '@/components/common/AsyncButton'
import { CopyButton } from '@/components/common/CopyButton'
import { DataTable } from '@/components/common/DataTable'
import { NativeSelect } from '@/components/common/NativeSelect'
import { PageHeader } from '@/components/common/PageHeader'
import { Segmented } from '@/components/common/Segmented'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/States'
import { Tag } from '@/components/common/Tag'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { app as common } from '@/copy/common'
import { importCopy as t } from '@/copy/import'
import { formatDateTime } from '@/lib/format'
import { OutcomeTag, ReasonTag } from './tags'

const OUTCOMES = ['new', 'linked', 'merged', 'leftover']

function pad(n) {
  return String(n).padStart(2, '0')
}

/** Seconds left until `expiresAt`, ticking every second. */
function useSecondsLeft(expiresAt) {
  const calc = () => (expiresAt ? Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000)) : 0)
  const [s, setS] = useState(calc)
  useEffect(() => {
    setS(calc())
    if (!expiresAt) return undefined
    const id = setInterval(() => setS(calc()), 1000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt])
  return s
}

function Step({ title, children, dim }) {
  return (
    <Card className={dim ? 'opacity-60' : undefined}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  )
}

// Export scripts that exist in client-kit/scripts, run inside that app's container
// (see docs/IMPORT_FORMAT.md and docs/CUTOVER.md §3.2). Apps not listed get a neutral instruction.
const EXPORT_SCRIPTS = { 'kawalan-kelas': 'export-kawalan-kelas.js', laporan: 'export-laporan.js' }

function CodeBox({ code, clientId, expiresAt }) {
  const left = useSecondsLeft(expiresAt)
  const script = EXPORT_SCRIPTS[clientId]
  const command = script ? `IMPORT_CODE=${code} node scripts/${script} --out /tmp/${clientId}.bundle` : null
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t.codeOnce}</p>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">{t.codeLabel}</span>
        <div className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-foreground/80 bg-muted px-4 py-4">
          <code data-testid="import-code" className="min-w-0 flex-1 font-mono text-lg leading-7 font-semibold tracking-wide break-all md:text-xl">
            {code}
          </code>
          <CopyButton value={code} className="h-11 md:h-9" />
        </div>
      </div>
      <p className="text-sm" aria-live="off">
        {left > 0 ? (
          <>
            {t.expiresIn}{' '}
            <strong data-testid="countdown" className="font-mono text-base tabular-nums">
              {pad(Math.floor(left / 60))}:{pad(left % 60)}
            </strong>
          </>
        ) : (
          <span role="alert" className="font-medium text-destructive">{t.expired}</span>
        )}
      </p>
      <div className="flex flex-col gap-2">
        {command ? (
          <>
            <span className="text-sm font-medium">{t.commandIntro}</span>
            <div className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-background p-3">
              <code data-testid="export-command" className="min-w-0 flex-1 font-mono text-sm break-all">{command}</code>
              <CopyButton value={command} label={t.commandLabel} className="h-11 md:h-9" />
            </div>
          </>
        ) : (
          <p data-testid="export-unknown" className="text-sm">{t.commandUnknown}</p>
        )}
      </div>
      <Alert>
        <CircleAlert aria-hidden="true" />
        <AlertDescription>{t.deleteReminder}</AlertDescription>
      </Alert>
    </div>
  )
}

function PreviewTable({ preview }) {
  const [filter, setFilter] = useState('all')
  const counts = preview.counts ?? {}
  const rows = (preview.rows ?? []).filter((r) => filter === 'all' || r.outcome === filter)
  const options = [
    { value: 'all', label: `${t.filterAll} (${(preview.rows ?? []).length})` },
    ...OUTCOMES.map((o) => ({ value: o, label: `${t.outcome[o]} (${counts[o] ?? 0})` })),
  ]
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="preview-counts">
        {OUTCOMES.map((o) => (
          <div key={o} className="rounded-lg border border-border px-3 py-2">
            <dt className="text-xs text-muted-foreground">{t.outcome[o]}</dt>
            <dd className="text-xl font-semibold tabular-nums">{counts[o] ?? 0}</dd>
          </div>
        ))}
      </dl>
      <div className="overflow-x-auto">
        <Segmented label={t.previewTitle} options={options} value={filter} onChange={setFilter} />
      </div>
      {rows.length === 0 ? (
        <EmptyState title={t.noRows} />
      ) : (
        <DataTable label={t.previewTitle} minWidth={720}>
          <thead>
            <tr>
              <th>{t.colOutcome}</th>
              <th>{t.colUsername}</th>
              <th>{t.colName}</th>
              <th>{t.colRole}</th>
              <th>{t.colDirectoryUser}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.legacyId}>
                <td>
                  <span className="flex flex-wrap gap-1">
                    <OutcomeTag outcome={r.outcome} />
                    <ReasonTag reason={r.reason} />
                  </span>
                </td>
                <td className="font-mono text-sm">{r.username}</td>
                <td>
                  {r.name} {r.disabled ? <Tag variant="muted">{t.disabledTag}</Tag> : null}
                </td>
                <td>{r.role}</td>
                <td>{r.user ? `${r.user.name} (${r.user.username})` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </div>
  )
}

function Summary({ result, apps, onReset }) {
  const s = result.summary ?? {}
  const appOf = (id) => apps.find((a) => a.clientId === id)?.name ?? id
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.summaryTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="summary-counts">
          {OUTCOMES.map((o) => (
            <div key={o} className="rounded-lg border border-border px-3 py-2">
              <dt className="text-xs text-muted-foreground">{t.outcome[o]}</dt>
              <dd className="text-xl font-semibold tabular-nums">{s[o] ?? 0}</dd>
            </div>
          ))}
        </dl>

        <section className="flex flex-col gap-2">
          <h3 className="font-medium">{t.totpChangedTitle}</h3>
          {(s.totpSourceChanged ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.totpChangedNone}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm" data-testid="totp-changed">
              {s.totpSourceChanged.map((u) => (
                <li key={u.userId} className="flex flex-wrap items-baseline gap-x-2 rounded-lg border border-border px-3 py-2">
                  <span className="font-medium">{u.name}</span>
                  <span className="font-mono text-muted-foreground">{u.username}</span>
                  <span className="text-muted-foreground">{t.totpChangedBody(appOf(u.keptFrom))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {(s.passwordKeptFrom ?? []).length > 0 ? (
          <section className="flex flex-col gap-2">
            <h3 className="font-medium">{t.passwordKeptTitle}</h3>
            <ul className="flex flex-col gap-1 text-sm" data-testid="password-kept">
              {s.passwordKeptFrom.map((u) => (
                <li key={u.userId} className="rounded-lg border border-border px-3 py-2">
                  <span className="font-mono">{u.username}</span>{' '}
                  <span className="text-muted-foreground">{t.passwordKeptRow(t.keptFrom(appOf(u.keptFrom)))}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <p className="text-sm text-muted-foreground">{t.leftoversHint(s.leftover ?? 0)}</p>
        <div className="flex flex-wrap gap-2">
          <Link to="/pentadbiran/import/baki" className={buttonVariants({ className: 'h-11 px-4 md:h-9' })}>
            {t.openLeftovers}
          </Link>
          <Button variant="outline" className="h-11 px-4 md:h-9" onClick={onReset}>
            {t.importAnother}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function History() {
  const q = useImportHistory()
  const items = q.data?.items ?? []
  return (
    <section className="flex flex-col gap-3" aria-labelledby="history-h">
      <h2 id="history-h" className="text-lg font-semibold">{t.historyTitle}</h2>
      {q.isPending ? (
        <TableSkeleton rows={3} />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={q.refetch} />
      ) : items.length === 0 ? (
        <EmptyState title={t.historyEmpty} />
      ) : (
        <DataTable label={t.historyTitle} minWidth={600}>
          <thead>
            <tr>
              <th>{t.colWhen}</th>
              <th>{t.colApp}</th>
              <th>{t.colBy}</th>
              <th>{t.colSummary}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td>{formatDateTime(i.at)}</td>
                <td>{i.appName}</td>
                <td>{i.importedBy?.name ?? (typeof i.importedBy === 'object' ? '' : i.importedBy)}</td>
                <td>{t.summaryText(i.summary ?? {})}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </section>
  )
}

export function ImportPage() {
  const apps = useImportableApps()
  const [clientId, setClientId] = useState('')
  // The code lives only here: never in the URL, a query key or storage.
  const [codeInfo, setCodeInfo] = useState(null) // { code, expiresAt, clientId }
  const [bundle, setBundle] = useState('')
  const [fileName, setFileName] = useState('')
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const fileRef = useRef(null)

  const createCode = useCreateImportCode()
  const previewM = usePreviewImport()
  const confirmM = useConfirmImport()

  const appList = apps.data ?? []
  const appName = appList.find((a) => a.clientId === clientId)?.name ?? clientId

  function reset() {
    setCodeInfo(null)
    setBundle('')
    setFileName('')
    setPreview(null)
    setResult(null)
    setError(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  function onPickApp(e) {
    setClientId(e.target.value)
    reset()
  }

  function newCode() {
    setError(null)
    setPreview(null)
    createCode.mutate(
      { clientId },
      {
        onSuccess: (d) => {
          setCodeInfo({ code: d.code, expiresAt: d.expiresAt, clientId })
          toast.success(t.codeCreated)
        },
        onError: (e) => setError(e.message),
      },
    )
  }

  async function onFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setPreview(null)
    setError(null)
    try {
      setBundle(await file.text())
      setFileName(file.name)
    } catch {
      setError(common.genericError)
    }
  }

  function onPreview() {
    setError(null)
    previewM.mutate(
      { clientId, code: codeInfo.code, bundle: bundle.trim() },
      { onSuccess: setPreview, onError: (e) => { setPreview(null); setError(e.message) } },
    )
  }

  function onConfirm() {
    setError(null)
    confirmM.mutate(
      { clientId, code: codeInfo.code, bundle: bundle.trim() },
      {
        onSuccess: (d) => {
          setResult(d)
          setCodeInfo(null)
          setBundle('')
          setPreview(null)
          toast.success(t.imported)
        },
        onError: (e) => setError(e.message),
      },
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageHeader
        title={t.title}
        description={t.description}
        actions={
          <Link to="/pentadbiran/import/baki" className={buttonVariants({ variant: 'outline', className: 'h-11 px-4 md:h-9' })}>
            {t.leftoversLink}
          </Link>
        }
      />

      {result ? (
        <Summary result={result} apps={appList} onReset={reset} />
      ) : (
        <>
          <Step title={`1. ${t.stepApp}`}>
            {apps.error ? <ErrorState error={apps.error} onRetry={apps.refetch} /> : null}
            <div className="flex max-w-md flex-col gap-2">
              <Label htmlFor="import-app">{t.appLabel}</Label>
              <NativeSelect id="import-app" value={clientId} onChange={onPickApp} disabled={apps.isPending}>
                <option value="">{t.appPlaceholder}</option>
                {appList.map((a) => (
                  <option key={a.clientId} value={a.clientId}>{a.name}</option>
                ))}
              </NativeSelect>
              {!apps.isPending && !apps.error && appList.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.noApps}</p>
              ) : null}
            </div>
            <div>
              <AsyncButton className="h-11 px-4 md:h-9" disabled={!clientId} pending={createCode.isPending} onClick={newCode}>
                <KeyRound aria-hidden="true" />
                {codeInfo ? t.newCodeAgain : t.newCode}
              </AsyncButton>
            </div>
          </Step>

          {codeInfo ? (
            <Step title={`2. ${t.stepCode}`}>
              <CodeBox code={codeInfo.code} clientId={codeInfo.clientId} expiresAt={codeInfo.expiresAt} />
            </Step>
          ) : null}

          {codeInfo ? (
            <Step title={`3. ${t.stepUpload}`}>
              <div className="flex max-w-md flex-col gap-2">
                <Label htmlFor="import-file">{t.fileLabel}</Label>
                <input
                  id="import-file"
                  ref={fileRef}
                  type="file"
                  accept=".bundle,application/json,text/plain"
                  onChange={onFile}
                  className="block min-h-11 w-full rounded-lg border border-input bg-background text-sm file:mr-3 file:h-11 file:border-0 file:bg-muted file:px-4 file:text-sm file:font-medium md:min-h-10 md:file:h-10"
                />
                {fileName ? <p className="text-sm text-muted-foreground">{t.fileLoaded(fileName)}</p> : null}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="import-paste">{t.pasteLabel}</Label>
                <textarea
                  id="import-paste"
                  value={bundle}
                  onChange={(e) => {
                    setBundle(e.target.value)
                    setFileName('')
                    setPreview(null)
                  }}
                  rows={3}
                  spellCheck={false}
                  className="w-full rounded-lg border border-input bg-background p-3 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </div>
              <div>
                <AsyncButton className="h-11 px-4 md:h-9" disabled={!bundle.trim()} pending={previewM.isPending} onClick={onPreview}>
                  <FileUp aria-hidden="true" />
                  {t.previewBtn}
                </AsyncButton>
              </div>
            </Step>
          ) : null}

          {error ? (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {preview ? (
            <Step title={`4. ${t.stepPreview}`}>
              <p className="text-sm text-muted-foreground">{t.exportedAt(formatDateTime(preview.exportedAt))}</p>
              <PreviewTable preview={preview} />
              <p className="text-sm text-muted-foreground">{t.confirmBody}</p>
              <div>
                <AsyncButton className="h-11 px-4 md:h-9" pending={confirmM.isPending} onClick={onConfirm}>
                  {t.confirmBtn}
                </AsyncButton>
              </div>
            </Step>
          ) : null}
        </>
      )}

      <History />
    </div>
  )
}

import { useState } from 'react'
import { toast } from 'sonner'
import { useCsvImport, useCsvPreview } from '@/api/adminUsers'
import { AsyncButton } from '@/components/common/AsyncButton'
import { DataTable } from '@/components/common/DataTable'
import { LoginSlips } from './LoginSlip'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { app } from '@/copy/common'
import { csv as copy, slip as slipCopy } from '@/copy/adminUsers'

export function CsvImportDialog({ open, onOpenChange }) {
  const [text, setText] = useState('')
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const previewM = useCsvPreview()
  const importM = useCsvImport()
  const busy = previewM.isPending || importM.isPending

  function close(o) {
    if (busy) return
    onOpenChange(o)
    if (!o) {
      setText('')
      previewM.reset()
      importM.reset()
      setPreview(null)
      setResult(null)
      setError(null)
    }
  }

  async function onFile(e) {
    const f = e.target.files?.[0]
    if (f) setText(await f.text())
  }

  async function runPreview() {
    setError(null)
    try {
      setPreview(await previewM.mutateAsync(text))
    } catch (err) {
      setError(err.message)
    }
  }

  async function runImport() {
    setError(null)
    try {
      const res = await importM.mutateAsync(text)
      setResult(res)
      toast.success(copy.result(res.created.length, res.skipped.length))
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="grid gap-3">
            <p className="text-sm font-medium">{copy.result(result.created.length, result.skipped.length)}</p>
            {result.created.length ? (
              <>
                <h3 className="text-sm font-medium">{copy.resultSlips}</h3>
                <LoginSlips slips={result.created} />
              </>
            ) : null}
          </div>
        ) : preview ? (
          <div className="grid gap-3">
            <p className="text-sm">{copy.summary(preview.valid, preview.invalid)}</p>
            <DataTable label={copy.title} minWidth={640} className="max-h-72 overflow-y-auto">
              <thead>
                <tr>
                  <th>{copy.colLine}</th>
                  <th>{copy.colName}</th>
                  <th>{copy.colUsername}</th>
                  <th>{copy.colStaff}</th>
                  <th>{copy.colPhone}</th>
                  <th>{copy.colProblem}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line}>
                    <td>{r.line}</td>
                    <td>{r.name}</td>
                    <td className="min-h-32 font-mono text-base md:text-sm">{r.username}</td>
                    <td>{r.staffNo}</td>
                    <td>{r.phone}</td>
                    <td>
                      {r.errors.length ? (
                        <ul className="list-disc pl-4 text-destructive">
                          {r.errors.map((m) => (
                            <li key={m}>{m}</li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-muted-foreground">{copy.ok}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
        ) : (
          <div className="grid gap-3">
            <Field>
              <FieldLabel htmlFor="csv-text">{copy.paste}</FieldLabel>
              <Textarea
                id="csv-text"
                rows={8}
                className="min-h-32 font-mono text-base md:text-sm"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="nama,nama_pengguna,no_staf,telefon"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="csv-file">{copy.file}</FieldLabel>
              <input id="csv-file" type="file" accept=".csv,text/csv" onChange={onFile} className="min-h-11 w-full text-base file:mr-3 file:h-9 file:rounded-md file:border file:px-3 md:min-h-8 md:text-sm" />
            </Field>
          </div>
        )}

        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          {result ? (
            <Button className="h-11 md:h-8" onClick={() => close(false)}>{slipCopy.done}</Button>
          ) : preview ? (
            <>
              <Button variant="outline" className="h-11 md:h-8" onClick={() => setPreview(null)} disabled={busy}>
                {copy.back}
              </Button>
              <AsyncButton onClick={runImport} pending={importM.isPending} disabled={preview.valid === 0} className="h-11 md:h-8">
                {preview.valid === 0 ? copy.nothingToImport : copy.import(preview.valid)}
              </AsyncButton>
            </>
          ) : (
            <>
              <Button variant="outline" className="h-11 md:h-8" onClick={() => close(false)}>
                {app.cancel}
              </Button>
              <AsyncButton onClick={runPreview} pending={previewM.isPending} disabled={!text.trim()} className="h-11 md:h-8">
                {copy.preview}
              </AsyncButton>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

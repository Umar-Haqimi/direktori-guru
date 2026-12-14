import { REGEXP_ONLY_DIGITS } from 'input-otp'
import { useState } from 'react'
import { toast } from 'sonner'
import { BackupCodes } from '@/pages/auth/BackupCodes'
import { useRegenerateBackupCodes, useTotpDisable, useTotpEnable, useTotpSetup } from '@/api/me'
import { AsyncButton } from '@/components/common/AsyncButton'
import { PasswordInput } from '@/components/common/PasswordInput'
import { Button } from '@/components/ui/button'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { Label } from '@/components/ui/label'
import { app } from '@/copy/common'
import { sec } from '@/copy/security'
import { Inline, Section } from './Section'

const t = sec.totp
const slot = 'h-12 w-10 text-lg'

// Mode: idle | setup (QR + code) | codes (shown once) | disable | regenerate (both ask for the password).
export function TotpSection({ security }) {
  const [mode, setMode] = useState('idle')
  const [codes, setCodes] = useState(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const setup = useTotpSetup()
  const enable = useTotpEnable()
  const disable = useTotpDisable()
  const regenerate = useRegenerateBackupCodes()

  const enabled = security.totpEnabled
  const reset = (next = 'idle') => {
    setMode(next)
    setCode('')
    setPassword('')
    setError('')
  }

  function start() {
    setError('')
    setup.mutate(undefined, { onSuccess: () => reset('setup'), onError: (e) => setError(e.message) })
  }
  function verify(value = code) {
    if (enable.isPending) return
    setError('')
    if (!/^\d{6}$/.test(value)) return setError(t.codeFormat)
    enable.mutate(value, {
      onSuccess: (d) => {
        toast.success(t.enabled)
        setCodes(d.backupCodes)
        reset('codes')
      },
      onError: (e) => {
        setCode('')
        setError(e.message)
      },
    })
  }
  function submitPassword(e) {
    e.preventDefault()
    setError('')
    if (!password) return setError(t.passwordRequired)
    const m = mode === 'disable' ? disable : regenerate
    m.mutate(password, {
      onSuccess: (d) => {
        if (mode === 'disable') {
          toast.success(t.disabled)
          reset('idle')
        } else {
          setCodes(d.backupCodes)
          reset('codes')
        }
      },
      onError: (err) => {
        setPassword('')
        setError(err.message) // 400 bad_password, 409 totp_required_by_role: the server's sentence
      },
    })
  }

  const passwordPending = mode === 'disable' ? disable.isPending : regenerate.isPending

  return (
    <Section id="sec-totp" title={t.title} note={t.note} status={{ on: enabled, label: enabled ? sec.active : sec.inactive }}>
      {mode === 'setup' && setup.data ? (
        <div className="flex max-w-sm flex-col gap-4">
          <p className="text-sm">{t.step1}</p>
          <div className="flex flex-wrap items-center gap-4">
            <img src={setup.data.qr} alt={t.qrAlt} width={168} height={168} className="rounded-lg border border-border bg-white p-1.5" />
            <p className="min-w-40 flex-1 text-[13px] text-muted-foreground">
              {t.manual}
              <span className="mt-1 block font-mono text-base font-semibold tracking-wider text-foreground [overflow-wrap:anywhere]">{setup.data.secret}</span>
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sec-otp">{t.step2}</Label>
            <InputOTP id="sec-otp" maxLength={6} pattern={REGEXP_ONLY_DIGITS} inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={setCode} onComplete={verify} disabled={enable.isPending} containerClassName="gap-1.5">
              <InputOTPGroup>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <InputOTPSlot key={i} index={i} className={slot} />
                ))}
              </InputOTPGroup>
            </InputOTP>
          </div>
          <Inline>{error}</Inline>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="h-11 px-4" onClick={() => reset()}>
              {app.cancel}
            </Button>
            <AsyncButton className="h-11 px-4" pending={enable.isPending} onClick={() => verify()}>
              {t.verify}
            </AsyncButton>
          </div>
        </div>
      ) : mode === 'codes' && codes ? (
        <div className="flex max-w-md flex-col gap-3">
          <div>
            <h3 className="font-semibold">{t.codesTitle}</h3>
            <p className="text-sm text-muted-foreground">{t.codesBody}</p>
          </div>
          <BackupCodes codes={codes} title={t.codesTitle} copyLabel={t.copyAll} printLabel={t.print} printTitle={t.printTitle} />
          <Button
            className="h-11 self-start px-4"
            onClick={() => {
              setCodes(null)
              reset()
            }}
          >
            {t.saved}
          </Button>
        </div>
      ) : mode === 'disable' || mode === 'regenerate' ? (
        <form onSubmit={submitPassword} noValidate className="flex max-w-sm flex-col gap-4">
          <p className="text-sm">{mode === 'disable' ? t.disableBody : t.regenerateBody}</p>
          <div className="flex flex-col gap-2">
            <Label htmlFor="totp-password">{t.password}</Label>
            <PasswordInput id="totp-password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <Inline>{error}</Inline>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-11 px-4" onClick={() => reset()}>
              {app.cancel}
            </Button>
            <AsyncButton type="submit" variant={mode === 'disable' ? 'destructive' : 'default'} className="h-11 px-4" pending={passwordPending}>
              {mode === 'disable' ? t.disableConfirm : t.regenerateConfirm}
            </AsyncButton>
          </div>
        </form>
      ) : enabled ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{t.backupLeft(security.backupCodesRemaining ?? 0)}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="h-11 px-4" onClick={() => reset('regenerate')}>
              {t.regenerate}
            </Button>
            <Button variant="outline" className="h-11 px-4 text-destructive" onClick={() => reset('disable')}>
              {t.disable}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <Inline>{error}</Inline>
          <AsyncButton variant="outline" className="h-11 self-start px-4" pending={setup.isPending} onClick={start}>
            {t.enable}
          </AsyncButton>
        </>
      )}
    </Section>
  )
}

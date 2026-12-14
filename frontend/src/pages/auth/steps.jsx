// The individual sign-in steps. Each calls onStage(stage) with the `stage` the server returned.
import { REGEXP_ONLY_DIGITS } from 'input-otp'
import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { KeyRound, ShieldCheck, Smartphone } from 'lucide-react'
import { useRef, useState } from 'react'
import {
  useBackupLogin,
  useForcedPasswordChange,
  useForcedTotpFinish,
  useForcedTotpStart,
  usePasskeyLogin,
  usePasswordLogin,
  useTotpLogin,
  isPasskeyCancel,
} from '@/api/auth'
import { AsyncButton } from '@/components/common/AsyncButton'
import { PasswordInput } from '@/components/common/PasswordInput'
import { Input } from '@/components/ui/input'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { Label } from '@/components/ui/label'
import { change as changeCopy, login as copy, setup as setupCopy, totp as totpCopy } from '@/copy/auth'
import { errors } from '@/copy/common'
import { AuthLayout, FormError } from './AuthLayout'
import { BackupCodes } from './BackupCodes'

const slot = 'h-[52px] w-11 text-xl data-[active=true]:border-2 data-[active=true]:border-ring'

function OtpField({ id, value, onChange, onComplete, disabled, invalid, inputRef }) {
  return (
    <InputOTP
      id={id}
      ref={inputRef}
      maxLength={6}
      pattern={REGEXP_ONLY_DIGITS}
      inputMode="numeric"
      autoComplete="one-time-code"
      autoFocus
      value={value}
      onChange={onChange}
      onComplete={onComplete}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      containerClassName="gap-2"
    >
      <InputOTPGroup>
        <InputOTPSlot index={0} className={slot} />
        <InputOTPSlot index={1} className={slot} />
        <InputOTPSlot index={2} className={slot} />
      </InputOTPGroup>
      <span aria-hidden="true" className="h-0.5 w-2 bg-[#a3a3a3]" />
      <InputOTPGroup>
        <InputOTPSlot index={3} className={slot} />
        <InputOTPSlot index={4} className={slot} />
        <InputOTPSlot index={5} className={slot} />
      </InputOTPGroup>
    </InputOTP>
  )
}

export function PasswordStep({ appName, onStage, onError }) {
  const password = usePasswordLogin()
  const passkey = usePasskeyLogin()
  const [username, setUsername] = useState('')
  const [secret, setSecret] = useState('')
  const [error, setError] = useState(onError ?? '')
  const supported = browserSupportsWebAuthn()
  const busy = password.isPending || passkey.isPending

  function submit(e) {
    e.preventDefault()
    setError('')
    if (!username.trim() || !secret) return setError(copy.required)
    password.mutate(
      { username: username.trim(), password: secret },
      {
        onSuccess: (d) => onStage(d.stage),
        onError: (err) => {
          setError(err.message)
          setSecret('')
        },
      },
    )
  }

  function usePasskey() {
    setError('')
    passkey.mutate(undefined, {
      onSuccess: (d) => onStage(d.stage),
      onError: (err) => setError(isPasskeyCancel(err) ? errors.passkeyCancelled : err.status ? err.message : copy.passkeyFailed),
    })
  }

  return (
    <AuthLayout
      icon={<ShieldCheck aria-hidden="true" className="size-[22px]" />}
      title={copy.title}
      subtitle={appName ? copy.forApp(appName) : copy.subtitle}
      footer={copy.forgot}
    >
      {supported ? (
        <>
          <AsyncButton type="button" className="h-11 text-sm" pending={passkey.isPending} disabled={busy} onClick={usePasskey}>
            {passkey.isPending ? null : <KeyRound aria-hidden="true" />}
            {copy.passkey}
          </AsyncButton>
          <div className="flex items-center gap-3 text-xs text-muted-foreground" role="separator">
            <span className="h-px flex-1 bg-border" />
            {copy.divider}
            <span className="h-px flex-1 bg-border" />
          </div>
        </>
      ) : (
        <p className="text-[13px] leading-5 text-muted-foreground">{errors.passkeyUnsupported}</p>
      )}
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="username">{copy.username}</Label>
          <Input
            id="username"
            name="username"
            autoComplete="username webauthn"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-11 px-3 shadow-xs"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">{copy.password}</Label>
          <PasswordInput id="password" name="password" autoComplete="current-password" value={secret} onChange={(e) => setSecret(e.target.value)} />
        </div>
        <FormError>{error}</FormError>
        <AsyncButton type="submit" variant="outline" className="h-11 text-sm shadow-xs" pending={password.isPending} disabled={busy}>
          {copy.submit}
        </AsyncButton>
      </form>
    </AuthLayout>
  )
}

export function TotpStep({ onStage, onRestart }) {
  const [backup, setBackup] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const inputRef = useRef(null)
  const totp = useTotpLogin()
  const backupMut = useBackupLogin()
  const mutation = backup ? backupMut : totp

  function submit(value = code) {
    if (mutation.isPending) return
    setError('')
    if (!backup && !/^\d{6}$/.test(value)) return setError(totpCopy.invalid)
    if (backup && value.trim().length < 4) return setError(totpCopy.backupInvalid)
    mutation.mutate(value.trim(), {
      onSuccess: (d) => onStage(d.stage),
      onError: (err) => {
        setCode('')
        setError(err.message)
        requestAnimationFrame(() => inputRef.current?.focus())
      },
    })
  }

  return (
    <AuthLayout
      iconTone="light"
      icon={backup ? <KeyRound aria-hidden="true" className="size-[22px]" /> : <Smartphone aria-hidden="true" className="size-[22px]" />}
      title={backup ? totpCopy.backupTitle : totpCopy.title}
      subtitle={backup ? totpCopy.backupSubtitle : totpCopy.subtitle}
      footer={
        <button type="button" onClick={onRestart} className="min-h-11 underline underline-offset-4">
          {totpCopy.notYou}
        </button>
      }
    >
      <form
        className="flex flex-col gap-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {backup ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor="backup">{totpCopy.backupLabel}</Label>
            <Input
              id="backup"
              ref={inputRef}
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={totpCopy.backupPlaceholder}
              className="h-11 px-3 font-mono tracking-wider shadow-xs"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={error ? true : undefined}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Label htmlFor="otp">{totpCopy.codeLabel}</Label>
            <OtpField id="otp" inputRef={inputRef} value={code} onChange={setCode} onComplete={submit} disabled={mutation.isPending} invalid={Boolean(error)} />
            <p className="text-[13px] leading-5 text-muted-foreground">{totpCopy.hint}</p>
          </div>
        )}
        <FormError>{error}</FormError>
        <AsyncButton type="submit" className="h-11 text-sm" pending={mutation.isPending}>
          {totpCopy.submit}
        </AsyncButton>
        <button
          type="button"
          onClick={() => {
            setBackup((b) => !b)
            setCode('')
            setError('')
          }}
          className="min-h-11 text-center text-sm font-medium underline underline-offset-4"
        >
          {backup ? totpCopy.useApp : totpCopy.useBackup}
        </button>
      </form>
    </AuthLayout>
  )
}

export function ChangePasswordStep({ onStage, onRestart }) {
  const change = useForcedPasswordChange()
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')

  function submit(e) {
    e.preventDefault()
    setError('')
    if (next.length < 8) return setError(changeCopy.tooShort)
    if (next !== confirm) return setError(changeCopy.mismatch)
    change.mutate(next, {
      onSuccess: (d) => onStage(d.stage),
      onError: (err) => setError(err.message),
    })
  }

  return (
    <AuthLayout
      iconTone="light"
      icon={<KeyRound aria-hidden="true" className="size-[22px]" />}
      title={changeCopy.title}
      subtitle={changeCopy.subtitle}
      footer={
        <button type="button" onClick={onRestart} className="min-h-11 underline underline-offset-4">
          {totpCopy.notYou}
        </button>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-password">{changeCopy.next}</Label>
          <PasswordInput id="new-password" autoComplete="new-password" autoFocus value={next} onChange={(e) => setNext(e.target.value)} />
          <p className="text-[13px] text-muted-foreground">{changeCopy.hint}</p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="confirm-password">{changeCopy.confirm}</Label>
          <PasswordInput id="confirm-password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <FormError>{error}</FormError>
        <AsyncButton type="submit" className="h-11 text-sm" pending={change.isPending}>
          {changeCopy.submit}
        </AsyncButton>
      </form>
    </AuthLayout>
  )
}

export function TotpSetupStep({ onFinished, onRestart }) {
  const start = useForcedTotpStart(true)
  const finish = useForcedTotpFinish()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')

  function submit(value = code) {
    if (finish.isPending) return
    setError('')
    if (!/^\d{6}$/.test(value)) return setError(totpCopy.invalid)
    finish.mutate(value, {
      onSuccess: (d) => onFinished(d),
      onError: (err) => {
        setCode('')
        setError(err.message)
      },
    })
  }

  return (
    <AuthLayout
      iconTone="light"
      icon={<Smartphone aria-hidden="true" className="size-[22px]" />}
      title={setupCopy.title}
      subtitle={setupCopy.subtitle}
      footer={
        <button type="button" onClick={onRestart} className="min-h-11 underline underline-offset-4">
          {totpCopy.notYou}
        </button>
      }
    >
      {start.isError ? <FormError>{start.error.message}</FormError> : null}
      {start.isPending ? <p className="text-sm text-muted-foreground">{setupCopy.loading}</p> : null}
      {start.data ? (
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <p className="text-sm">{setupCopy.step1}</p>
          <div className="flex flex-col items-center gap-3">
            <img src={start.data.qr} alt={setupCopy.qrAlt} width={176} height={176} className="rounded-lg border border-border bg-white p-1.5" />
            <p className="text-center text-[13px] text-muted-foreground">
              {setupCopy.manual}
              <span className="mt-1 block font-mono text-base font-semibold tracking-wider text-foreground [overflow-wrap:anywhere]">
                {start.data.secret}
              </span>
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="setup-otp">{setupCopy.step2}</Label>
            <OtpField id="setup-otp" value={code} onChange={setCode} onComplete={submit} disabled={finish.isPending} invalid={Boolean(error)} />
          </div>
          <FormError>{error}</FormError>
          <AsyncButton type="submit" className="h-11 text-sm" pending={finish.isPending}>
            {setupCopy.submit}
          </AsyncButton>
        </form>
      ) : null}
    </AuthLayout>
  )
}

export function BackupCodesStep({ codes, onContinue }) {
  return (
    <AuthLayout
      iconTone="light"
      icon={<KeyRound aria-hidden="true" className="size-[22px]" />}
      title={setupCopy.codesTitle}
      subtitle={setupCopy.codesBody}
    >
      <BackupCodes
        codes={codes}
        title={setupCopy.codesTitle}
        copyLabel={setupCopy.copyAll}
        printLabel={setupCopy.print}
        printTitle={setupCopy.printTitle}
      />
      <AsyncButton type="button" className="h-11 text-sm" onClick={onContinue}>
        {setupCopy.proceed}
      </AsyncButton>
    </AuthLayout>
  )
}

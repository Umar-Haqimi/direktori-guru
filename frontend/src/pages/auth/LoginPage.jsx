// Log masuk: every sign-in step on one route (/log-masuk). ?uid= = an app sent the teacher (OIDC interaction);
// ?next= = a directory page. The server's `stage` decides which step shows.
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { finishInteraction, hardNavigate, useInteraction, useLogout } from '@/api/auth'
import { safeNext } from '@/api/client'
import { ME, useMe } from '@/api/session'
import { FullPageSpinner } from '@/components/common/States'
import { login as copy } from '@/copy/auth'
import { AuthLayout, FormError } from './AuthLayout'
import { BackupCodesStep, ChangePasswordStep, PasswordStep, TotpSetupStep, TotpStep } from './steps'

export function LoginPage() {
  const [params] = useSearchParams()
  const uid = params.get('uid')
  const next = safeNext(params.get('next'))
  const navigate = useNavigate()
  const qc = useQueryClient()
  const me = useMe()
  const details = useInteraction(uid)
  const logout = useLogout()
  const [stage, setStage] = useState(null) // from the latest POST; null = trust /auth/me
  const [codes, setCodes] = useState(null) // backup codes awaiting "Teruskan"
  const [finishError, setFinishError] = useState('')
  const started = useRef(false)

  const current = stage ?? me.data?.stage ?? 'none'
  const appName = details.data?.client?.name
  const noAccessQuery = new URLSearchParams()
  if (appName) noAccessQuery.set('app', appName)
  if (uid) noAccessQuery.set('uid', uid) // NoAccessPage aborts the interaction so the app gets access_denied
  const noAccessPath = `/tiada-akses${noAccessQuery.size ? `?${noAccessQuery}` : ''}`

  const complete = useCallback(async () => {
    if (started.current) return
    started.current = true
    if (!uid) return navigate(next, { replace: true })
    try {
      const { redirectTo } = await finishInteraction(uid)
      hardNavigate(redirectTo)
    } catch (err) {
      if (err.code === 'no_access') return navigate(noAccessPath, { replace: true })
      started.current = false
      if (err.code === 'wrong_stage') {
        // the session is not at the full stage (anymore): refetch it so the page shows the step that is still due
        setStage(null)
        qc.invalidateQueries({ queryKey: ME })
        return
      }
      setFinishError(err.message)
    }
  }, [uid, next, navigate, noAccessPath, qc])

  const waiting = me.isPending || (uid && details.isPending)
  useEffect(() => {
    if (waiting || codes) return
    if (uid && details.data?.noAccess) return void navigate(noAccessPath, { replace: true })
    if (details.data?.canFinish || current === 'full') complete()
  }, [waiting, codes, uid, details.data, current, complete, navigate, noAccessPath])

  function restart() {
    logout.mutate(undefined, { onSettled: () => setStage('none') })
  }

  function onFinished(data) {
    setCodes(data.backupCodes)
    setStage(data.stage)
  }

  if (uid && details.isError) {
    return (
      <AuthLayout title={copy.title} subtitle={null}>
        <FormError>{details.error.message || copy.interactionExpired}</FormError>
      </AuthLayout>
    )
  }
  if (waiting) return <FullPageSpinner />
  if (codes) return <BackupCodesStep codes={codes} onContinue={() => setCodes(null)} />
  if (finishError) {
    return (
      <AuthLayout title={copy.title} subtitle={appName ? copy.forApp(appName) : null}>
        <FormError>{finishError}</FormError>
      </AuthLayout>
    )
  }
  if (current === 'full' || details.data?.canFinish || details.data?.noAccess) {
    return (
      <div className="flex min-h-svh items-center justify-center" aria-busy="true">
        <span className="sr-only">{copy.finishing}</span>
        <span className="size-6 animate-spin rounded-full border-2 border-border border-t-foreground" aria-hidden="true" />
      </div>
    )
  }

  const onStage = (s) => {
    qc.invalidateQueries({ queryKey: ['interaction', uid] })
    setStage(s)
  }
  switch (current) {
    case 'password_ok':
      return <TotpStep onStage={onStage} onRestart={restart} />
    case 'needs_password_change':
      return <ChangePasswordStep onStage={onStage} onRestart={restart} />
    case 'needs_totp_setup':
      return <TotpSetupStep onFinished={onFinished} onRestart={restart} />
    default:
      return <PasswordStep appName={appName} onStage={onStage} />
  }
}

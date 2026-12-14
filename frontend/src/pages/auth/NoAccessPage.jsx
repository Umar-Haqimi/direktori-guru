import { Lock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { abortInteraction } from '@/api/auth'
import { buttonVariants } from '@/components/ui/button'
import { noAccess as copy } from '@/copy/auth'
import { AuthLayout } from './AuthLayout'

export function NoAccessPage() {
  const [params] = useSearchParams()
  const app = params.get('app') || copy.fallbackApp
  const uid = params.get('uid')
  const [backTo, setBackTo] = useState(null)
  const aborted = useRef(false)

  // Came from an app's sign-in: tell the provider once, so the app gets access_denied and the user can go back.
  useEffect(() => {
    if (!uid || aborted.current) return
    aborted.current = true
    abortInteraction(uid)
      .then((r) => setBackTo(r?.redirectTo ?? null))
      .catch(() => {}) // already expired: nothing to go back to
  }, [uid])

  return (
    <AuthLayout iconTone="light" icon={<Lock aria-hidden="true" className="size-[22px]" />} title={copy.title}>
      <p className="text-center text-sm leading-6">{copy.body(app)}</p>
      {backTo && (
        <a href={backTo} className={buttonVariants({ variant: 'outline', className: 'h-11 text-sm' })}>
          {copy.backToApp(app)}
        </a>
      )}
      <Link to="/" className={buttonVariants({ className: 'h-11 text-sm' })}>
        {copy.home}
      </Link>
    </AuthLayout>
  )
}

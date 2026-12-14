import { Lock } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { buttonVariants } from '@/components/ui/button'
import { noAccess as copy } from '@/copy/auth'
import { AuthLayout } from './AuthLayout'

export function NoAccessPage() {
  const [params] = useSearchParams()
  const app = params.get('app') || copy.fallbackApp
  return (
    <AuthLayout iconTone="light" icon={<Lock aria-hidden="true" className="size-[22px]" />} title={copy.title}>
      <p className="text-center text-sm leading-6">{copy.body(app)}</p>
      <Link to="/" className={buttonVariants({ className: 'h-11 text-sm' })}>
        {copy.home}
      </Link>
    </AuthLayout>
  )
}

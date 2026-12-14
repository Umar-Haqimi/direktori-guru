import { LogOut } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { useLogout } from '@/api/auth'
import { ErrorState } from '@/components/common/States'
import { buttonVariants } from '@/components/ui/button'
import { logout as copy } from '@/copy/auth'
import { AuthLayout } from './AuthLayout'

export function LogoutPage() {
  const logout = useLogout()
  const ran = useRef(false)
  useEffect(() => {
    if (ran.current) return
    ran.current = true
    logout.mutate()
  }, [logout])

  return (
    <AuthLayout
      iconTone="light"
      icon={<LogOut aria-hidden="true" className="size-[22px]" />}
      title={logout.isSuccess ? copy.title : copy.working}
      subtitle={logout.isSuccess ? copy.body : null}
    >
      {logout.isError ? <ErrorState error={logout.error} onRetry={() => logout.mutate()} /> : null}
      {logout.isSuccess ? (
        <Link to="/log-masuk" className={buttonVariants({ className: 'h-11 text-sm' })}>
          {copy.again}
        </Link>
      ) : null}
    </AuthLayout>
  )
}

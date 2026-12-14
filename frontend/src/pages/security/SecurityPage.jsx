import { useMe } from '@/api/session'
import { useSecurity } from '@/api/me'
import { BackLink } from '@/components/common/BackLink'
import { ErrorState } from '@/components/common/States'
import { PageHeader } from '@/components/common/PageHeader'
import { Skeleton } from '@/components/ui/skeleton'
import { sec } from '@/copy/security'
import { DevicesSection } from './DevicesSection'
import { PasskeySection } from './PasskeySection'
import { PasswordSection } from './PasswordSection'
import { TotpSection } from './TotpSection'

export function SecurityPage() {
  const me = useMe()
  const security = useSecurity()
  const user = me.data?.user
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <BackLink to="/">{sec.back}</BackLink>
      <PageHeader title={sec.title} description={user ? `${user.name}, @${user.username}` : undefined} />
      {security.isPending ? (
        <div className="flex flex-col gap-4" aria-busy="true">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      ) : security.isError ? (
        <ErrorState error={security.error} onRetry={() => security.refetch()} />
      ) : (
        <>
          <PasswordSection security={security.data} />
          <PasskeySection security={security.data} />
          <TotpSection security={security.data} />
          <DevicesSection />
        </>
      )}
    </div>
  )
}

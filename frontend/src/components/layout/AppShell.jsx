import { Link, Outlet, useOutletContext } from 'react-router'
import { useMe } from '@/api/session'
import { app } from '@/copy/common'
import { ProfileMenu } from './ProfileMenu'

// Header (app name + profile menu) over the routed page. Guarded passes `me`; fall back to the shared query.
export function AppShell() {
  const ctx = useOutletContext()
  const query = useMe()
  const me = ctx?.me ?? query.data
  return (
    <div className="min-h-svh bg-background">
      <a
        href="#kandungan"
        className="sr-only z-50 rounded-lg bg-background px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        {app.skip}
      </a>
      <header className="border-b border-border">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between px-4 md:px-6">
          <Link to="/" className="flex min-h-11 items-center text-[15px] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            {app.name}
          </Link>
          {me ? <ProfileMenu me={me} /> : null}
        </div>
      </header>
      <main id="kandungan" tabIndex={-1} className="mx-auto w-full max-w-7xl p-4 outline-none md:p-6">
        <Outlet context={ctx} />
      </main>
    </div>
  )
}

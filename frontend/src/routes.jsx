// FROZEN CONTRACT: every SPA route and its guard. Pages are owned by lanes (docs/ORCHESTRATION.md).
import { lazy, Suspense } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { canUseAdmin, isFull, useMe } from '@/api/session'
import { ErrorState, FullPageSpinner } from '@/components/common/States'
import { AppShell } from '@/components/layout/AppShell'
import { LoginPage } from '@/pages/auth/LoginPage'
import { NoAccessPage } from '@/pages/auth/NoAccessPage'
import { LogoutPage } from '@/pages/auth/LogoutPage'

// Admin screens load on demand, so a teacher's phone only downloads the teacher screens.
const named = (loader, name) => lazy(() => loader().then((m) => ({ default: m[name] })))
const HomePage = named(() => import('@/pages/home/HomePage'), 'HomePage')
const SecurityPage = named(() => import('@/pages/security/SecurityPage'), 'SecurityPage')
const AdminLayout = named(() => import('@/pages/admin/AdminLayout'), 'AdminLayout')
const UsersPage = named(() => import('@/pages/admin/users/UsersPage'), 'UsersPage')
const UserDetailPage = named(() => import('@/pages/admin/users/UserDetailPage'), 'UserDetailPage')
const GroupsPage = named(() => import('@/pages/admin/groups/GroupsPage'), 'GroupsPage')
const GroupDetailPage = named(() => import('@/pages/admin/groups/GroupDetailPage'), 'GroupDetailPage')
const AppsPage = named(() => import('@/pages/admin/apps/AppsPage'), 'AppsPage')
const AppDetailPage = named(() => import('@/pages/admin/apps/AppDetailPage'), 'AppDetailPage')
const AuditPage = named(() => import('@/pages/admin/audit/AuditPage'), 'AuditPage')
const ImportPage = named(() => import('@/pages/admin/import/ImportPage'), 'ImportPage')
const LeftoversPage = named(() => import('@/pages/admin/import/LeftoversPage'), 'LeftoversPage')

function useGuard() {
  const me = useMe()
  return { me: me.data, isPending: me.isPending, error: me.error, refetch: me.refetch }
}

function Guarded({ allow }) {
  const { me, isPending, error, refetch } = useGuard()
  const location = useLocation()
  if (isPending) return <FullPageSpinner />
  if (error) {
    return (
      <div className="mx-auto max-w-md p-6">
        <ErrorState error={error} onRetry={refetch} />
      </div>
    )
  }
  if (!isFull(me)) {
    const next = location.pathname + location.search
    return <Navigate to={`/log-masuk?next=${encodeURIComponent(next)}`} replace />
  }
  if (allow && !allow(me)) return <Navigate to="/" replace />
  return <Outlet context={{ me }} />
}

const directoryAdmin = (me) => me.admin?.directory === true

export function AppRoutes() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Routes>
        {/* Sign-in: all steps on one page; ?uid= when an app sent the teacher, ?next= for directory pages. */}
        <Route path="/log-masuk" element={<LoginPage />} />
        <Route path="/tiada-akses" element={<NoAccessPage />} />
        <Route path="/log-keluar" element={<LogoutPage />} />

        <Route element={<Guarded />}>
          <Route element={<AppShell />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/keselamatan" element={<SecurityPage />} />
            <Route element={<Guarded allow={canUseAdmin} />}>
              <Route path="/pentadbiran" element={<AdminLayout />}>
                <Route index element={<Navigate to="pengguna" replace />} />
                <Route path="pengguna" element={<UsersPage />} />
                <Route path="pengguna/:id" element={<UserDetailPage />} />
                <Route element={<Guarded allow={directoryAdmin} />}>
                  <Route path="kumpulan" element={<GroupsPage />} />
                  <Route path="kumpulan/:id" element={<GroupDetailPage />} />
                  <Route path="aplikasi" element={<AppsPage />} />
                  <Route path="aplikasi/:id" element={<AppDetailPage />} />
                  <Route path="log-audit" element={<AuditPage />} />
                  <Route path="import" element={<ImportPage />} />
                  <Route path="import/baki" element={<LeftoversPage />} />
                </Route>
              </Route>
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

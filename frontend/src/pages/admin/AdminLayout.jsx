import { NavLink, Outlet } from 'react-router'
import { cn } from 'cn'
import { useMe } from '@/api/session'
import { adminTabs as copy } from '@/copy/adminUsers'

const TABS = [
  { to: '/pentadbiran/pengguna', label: copy.users, always: true },
  { to: '/pentadbiran/kumpulan', label: copy.groups },
  { to: '/pentadbiran/aplikasi', label: copy.apps },
  { to: '/pentadbiran/import', label: copy.import },
  { to: '/pentadbiran/log-audit', label: copy.audit },
]

// Tabs by role: directory admins see all, app managers only Pengguna (the server enforces it too).
export function AdminLayout() {
  const me = useMe().data
  const tabs = TABS.filter((t) => t.always || me?.admin?.directory)
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6">
      <nav aria-label={copy.label} className="-mx-4 overflow-x-auto border-b border-border px-4 md:mx-0 md:px-0">
        <ul className="flex min-w-max gap-1">
          {tabs.map((t) => (
            <li key={t.to}>
              <NavLink
                to={t.to}
                className={({ isActive }) =>
                  cn(
                    '-mb-px inline-flex h-11 items-center border-b-2 px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                    isActive
                      ? 'border-foreground text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )
                }
              >
                {t.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Outlet />
    </div>
  )
}

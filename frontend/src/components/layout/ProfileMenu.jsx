import { Home, LogOut, Settings, Shield } from 'lucide-react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { useLogout } from '@/api/auth'
import { canUseAdmin } from '@/api/session'
import { Avatar } from '@/components/common/Avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { shell } from '@/copy/auth'
import { app } from '@/copy/common'

export function ProfileMenu({ me }) {
  const navigate = useNavigate()
  const logout = useLogout()
  const user = me.user

  function doLogout() {
    logout.mutate(undefined, {
      onSettled: () => {
        toast(shell.loggedOut)
        navigate('/log-masuk', { replace: true })
      },
    })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`${shell.profileOpen}: ${user.name}`}
            className="flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        }
      >
        <Avatar name={user.name} className="bg-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-68 p-1">
        <div className="flex items-center gap-2.5 px-2 py-2.5">
          <Avatar name={user.name} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-semibold text-foreground">{user.name}</span>
            <span className="truncate text-[13px] text-muted-foreground">@{user.username}</span>
          </div>
        </div>
        <DropdownMenuSeparator className="-mx-1" />
        <DropdownMenuItem className="h-11 gap-2.5" onClick={() => navigate('/')}>
          <Home aria-hidden="true" />
          {app.home}
        </DropdownMenuItem>
        <DropdownMenuItem className="h-11 gap-2.5" onClick={() => navigate('/keselamatan')}>
          <Shield aria-hidden="true" />
          {app.security}
        </DropdownMenuItem>
        {canUseAdmin(me) ? (
          <DropdownMenuItem className="h-11 gap-2.5" onClick={() => navigate('/pentadbiran')}>
            <Settings aria-hidden="true" />
            {app.admin}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator className="-mx-1" />
        <DropdownMenuItem className="h-11 gap-2.5" onClick={doLogout}>
          <LogOut aria-hidden="true" />
          {app.logout}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

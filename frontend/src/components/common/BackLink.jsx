import { ChevronLeft } from 'lucide-react'
import { Link } from 'react-router'

export function BackLink({ to, children }) {
  return (
    <Link
      to={to}
      className="-ml-1 inline-flex h-9 w-fit items-center gap-1 rounded-lg pr-2 pl-1 text-sm font-medium text-[#525252] outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ChevronLeft aria-hidden="true" className="size-4" />
      {children}
    </Link>
  )
}

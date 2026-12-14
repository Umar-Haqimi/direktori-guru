import { Search } from 'lucide-react'
import { cn } from 'cn'
import { NativeSelect } from './NativeSelect'

export const filterInput =
  'h-11 rounded-lg border border-input bg-background px-3 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9 md:text-sm'

export function SearchInput({ className, ...props }) {
  return (
    <div className={cn('relative', className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input type="search" className={cn(filterInput, 'w-full pl-9')} {...props} />
    </div>
  )
}

export function FilterSelect({ className, ...props }) {
  return <NativeSelect size="sm" className={cn('[&_select]:h-11 md:[&_select]:h-9', className)} {...props} />
}

// Courses for the chosen form (or every course when no form is chosen), from the classes list.
export function coursesFor(classes, form) {
  const list = classes.filter((c) => !form || String(c.form) === String(form)).map((c) => c.course)
  return [...new Set(list)].sort((a, b) => a.localeCompare(b, 'ms'))
}

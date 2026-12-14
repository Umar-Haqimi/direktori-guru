import { ChevronDown } from 'lucide-react'
import { cn } from 'cn'

// Native <select> styled like the design's form controls: the phone's own picker is the best UX here.
export function NativeSelect({ className, children, size = 'md', ...props }) {
  return (
    <div className={cn('relative', className)}>
      <select
        className={cn(
          'w-full appearance-none rounded-lg border border-input bg-background pr-9 pl-3 text-sm text-foreground shadow-xs outline-none',
          'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
          'aria-invalid:border-destructive',
          size === 'sm' ? 'h-9' : 'h-11 md:h-10',
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  )
}

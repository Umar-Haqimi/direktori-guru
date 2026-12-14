import { cn } from 'cn'
import { initials } from '@/lib/format'

const sizes = {
  sm: 'size-8 text-xs',
  md: 'size-9 text-[13px]',
  lg: 'size-14 text-lg',
}

export function Avatar({ name, size = 'md', className }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-border font-semibold text-foreground',
        sizes[size],
        className,
      )}
    >
      {initials(name)}
    </span>
  )
}

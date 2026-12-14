import { cn } from 'cn'

const variants = {
  outline: 'border border-border text-foreground',
  muted: 'bg-muted text-[#525252]',
  notice: 'bg-notice-strong text-notice-strong-foreground',
  absence: 'bg-absence font-semibold text-absence-foreground',
  'absence-outline': 'border border-absence-border bg-absence-soft text-absence',
  neutral: 'bg-muted text-[#404040]',
}

export function Tag({ variant = 'outline', className, ...props }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-lg px-2 text-xs leading-4 font-medium whitespace-nowrap',
        variants[variant],
        className,
      )}
      {...props}
    />
  )
}

// "{n} tiada" chip: 3+ solid orange, 2 outlined orange, 1 neutral (design levels). 0 → "Semua ada".
export function TiadaChip({ count, label, className }) {
  const variant = count >= 3 ? 'absence' : count === 2 ? 'absence-outline' : count === 1 ? 'neutral' : 'muted'
  return (
    <Tag variant={variant} className={className}>
      {label}
    </Tag>
  )
}

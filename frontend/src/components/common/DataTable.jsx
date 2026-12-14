import { cn } from 'cn'

// Bordered, horizontally scrollable table card in the design's `.t` style.
export function DataTable({ minWidth = 640, className, children, label }) {
  return (
    <div
      className={cn('overflow-x-auto rounded-xl border border-border bg-background', className)}
      role="region"
      aria-label={label}
      tabIndex={label ? 0 : undefined}
    >
      <table className="t" style={{ minWidth }}>
        {children}
      </table>
    </div>
  )
}

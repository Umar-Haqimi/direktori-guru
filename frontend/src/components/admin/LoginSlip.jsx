import { Printer } from 'lucide-react'
import { createPortal } from 'react-dom'
import { CopyButton } from '@/components/common/CopyButton'
import { Button } from '@/components/ui/button'
import { slip as copy } from '@/copy/adminUsers'
import { formatDateTime } from '@/lib/format'

const PRINT_CSS = '@media print { body > :not([data-slip-print]) { display: none !important; } }'

function SlipCard({ slip, className = '' }) {
  return (
    <section
      aria-label={`${copy.title}: ${slip.name}`}
      className={`rounded-xl border border-border bg-background p-4 print:break-inside-avoid print:rounded-none print:border-black print:break-after-page ${className}`}
    >
      <h3 className="text-base font-semibold">{copy.title}</h3>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">{copy.name}</dt>
        <dd className="font-medium">{slip.name}</dd>
        <dt className="text-muted-foreground">{copy.username}</dt>
        <dd className="font-mono">{slip.username}</dd>
        <dt className="text-muted-foreground">{copy.password}</dt>
        <dd className="font-mono text-2xl leading-8 font-semibold tracking-wide break-all" data-testid="temp-password">
          {slip.tempPassword}
        </dd>
        <dt className="text-muted-foreground">{copy.expires}</dt>
        <dd>{formatDateTime(slip.expiresAt)}</dd>
        <dt className="text-muted-foreground">{copy.address}</dt>
        <dd className="font-mono break-all">{slip.address}</dd>
      </dl>
      <p className="mt-3 text-xs text-muted-foreground print:text-black">{copy.note}</p>
    </section>
  )
}

export const slipText = (s) => copy.text(s, formatDateTime(s.expiresAt))

/** One or many slips, on screen, with Print (print-only copy; everything else is hidden) and Copy. */
export function LoginSlips({ slips }) {
  const many = slips.length > 1
  const text = slips.map(slipText).join('\n\n')
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{copy.intro}</p>
      <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
        {slips.map((s) => (
          <SlipCard key={s.username} slip={s} />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="h-11 md:h-8" onClick={() => window.print()}>
          <Printer aria-hidden="true" />
          {many ? copy.printAll : copy.print}
        </Button>
        <CopyButton value={text} label={copy.copy} className="h-11 md:h-8" />
      </div>
      {createPortal(
        <div data-slip-print className="hidden print:block">
          <style>{PRINT_CSS}</style>
          {slips.map((s) => (
            <SlipCard key={s.username} slip={s} />
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}

export const LoginSlip = ({ slip }) => <LoginSlips slips={[slip]} />

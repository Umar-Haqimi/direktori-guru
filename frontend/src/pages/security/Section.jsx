import { Tag } from '@/components/common/Tag'

export function Section({ id, title, note, status, children }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 md:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="text-[17px] font-semibold">
            {title}
          </h2>
          {note ? <p className="mt-0.5 text-sm text-muted-foreground">{note}</p> : null}
        </div>
        {status ? <Tag variant={status.on ? 'neutral' : 'muted'}>{status.label}</Tag> : null}
      </div>
      {children}
    </section>
  )
}

export function Inline({ children }) {
  if (!children) return null
  return (
    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      {children}
    </p>
  )
}

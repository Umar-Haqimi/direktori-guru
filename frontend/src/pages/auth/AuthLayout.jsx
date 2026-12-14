import { cn } from 'cn'

// Centred column on the quiet page tone; the same frame for every sign-in step.
export function AuthLayout({ icon, iconTone = 'dark', title, subtitle, children, footer }) {
  return (
    <div className="min-h-svh bg-sidebar">
      <main className="mx-auto flex w-full max-w-[400px] flex-col gap-7 px-5 pt-14 pb-8 md:pt-[72px]">
        <div className="flex flex-col items-center gap-3 text-center">
          <div
            className={cn(
              'flex size-11 items-center justify-center rounded-[10px]',
              iconTone === 'dark' ? 'bg-primary text-primary-foreground' : 'border border-border bg-muted text-foreground',
            )}
          >
            {icon}
          </div>
          <h1 className="text-2xl leading-8 font-semibold">{title}</h1>
          {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        <div className="flex flex-col gap-5 rounded-[14px] border border-border bg-card p-6 shadow-sm">{children}</div>
        {footer ? <div className="text-center text-[13px] leading-5 text-muted-foreground">{footer}</div> : null}
      </main>
    </div>
  )
}

export function FormError({ children, id }) {
  if (!children) return null
  return (
    <p id={id} role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      {children}
    </p>
  )
}

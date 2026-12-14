import { useId, useState } from 'react'
import { cn } from 'cn'
import { common as login } from '@/copy/common'

// Input with the design's inline "Papar" toggle, inside one bordered box.
export function PasswordInput({ id, className, invalid, ...props }) {
  const [show, setShow] = useState(false)
  const fallback = useId()
  const inputId = id ?? fallback
  return (
    <div
      className={cn(
        'flex h-11 overflow-hidden rounded-lg border border-input bg-background shadow-xs focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50',
        invalid && 'border-destructive',
        className,
      )}
    >
      <input
        id={inputId}
        type={show ? 'text' : 'password'}
        aria-invalid={invalid || undefined}
        className="min-w-0 flex-1 bg-transparent px-3 text-base outline-none md:text-sm"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...props}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-controls={inputId}
        aria-label={show ? login.hideLabel : login.showLabel}
        aria-pressed={show}
        className="px-3.5 text-[13px] font-medium text-[#525252] outline-none hover:text-foreground focus-visible:bg-muted"
      >
        {show ? login.hide : login.show}
      </button>
    </div>
  )
}

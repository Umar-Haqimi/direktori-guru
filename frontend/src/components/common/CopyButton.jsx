import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { app } from '@/copy/common'

export function CopyButton({ value, label = app.copy, ...props }) {
  const [done, setDone] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setDone(true)
      setTimeout(() => setDone(false), 2000)
    } catch {
      // Clipboard blocked (non-secure context); the value stays visible to copy by hand.
    }
  }
  return (
    <Button type="button" variant="outline" onClick={copy} {...props}>
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {done ? app.copied : label}
    </Button>
  )
}

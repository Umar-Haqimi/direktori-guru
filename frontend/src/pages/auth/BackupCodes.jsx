import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/common/CopyButton'

// The 10 backup codes, shown once. Print opens a bare window so only the codes reach the paper.
export function BackupCodes({ codes, title, copyLabel, printLabel, printTitle }) {
  function print() {
    const w = window.open('', '_blank', 'width=480,height=640')
    if (!w) return window.print()
    const items = codes.map((c) => `<li>${c.replace(/[<>&]/g, '')}</li>`).join('')
    w.document.write(
      `<title>${printTitle}</title><body style="font-family:monospace;padding:24px"><h1 style="font:600 18px sans-serif">${printTitle}</h1><ul style="list-style:none;padding:0;font-size:18px;line-height:2">${items}</ul></body>`,
    )
    w.document.close()
    w.focus()
    w.print()
  }
  return (
    <div className="flex flex-col gap-3">
      <ul
        aria-label={title}
        className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-dashed border-border bg-muted px-4 py-3 font-mono text-[15px] tracking-wider"
      >
        {codes.map((c) => (
          <li key={c} className="select-all">
            {c}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={codes.join('\n')} label={copyLabel} className="h-11 px-4" />
        <Button type="button" variant="outline" className="h-11 px-4" onClick={print}>
          <Printer aria-hidden="true" />
          {printLabel}
        </Button>
      </div>
    </div>
  )
}

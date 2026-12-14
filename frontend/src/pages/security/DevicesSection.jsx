import { Laptop } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useDevices, useEndOtherSessions, useEndSession } from '@/api/me'
import { AsyncButton } from '@/components/common/AsyncButton'
import { ErrorState } from '@/components/common/States'
import { Tag } from '@/components/common/Tag'
import { Skeleton } from '@/components/ui/skeleton'
import { sec } from '@/copy/security'
import { formatAgo, formatDateTime } from '@/lib/format'
import { Inline, Section } from './Section'

const t = sec.devices

export function DevicesSection() {
  const devices = useDevices()
  const end = useEndSession()
  const endOthers = useEndOtherSessions()
  const [error, setError] = useState('')
  const items = devices.data?.items ?? []
  const others = items.filter((d) => !d.current)

  function onEnd(d) {
    setError('')
    end.mutate(d.id, { onSuccess: () => toast.success(t.ended), onError: (e) => setError(e.message) })
  }
  function onEndOthers() {
    setError('')
    endOthers.mutate(undefined, {
      onSuccess: (r) => toast.success(t.endOthersDone(r.ended)),
      onError: (e) => setError(e.message),
    })
  }

  return (
    <Section id="sec-devices" title={t.title} note={t.note}>
      {devices.isPending ? <Skeleton className="h-16 w-full" /> : null}
      {devices.isError ? <ErrorState error={devices.error} onRetry={() => devices.refetch()} /> : null}
      {items.length > 0 ? (
        <ul className="flex flex-col rounded-[10px] border border-border">
          {items.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 not-first:border-t not-first:border-border">
              <Laptop className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  <span className="truncate">{d.deviceName || t.unknown}</span>
                  {d.current ? <Tag variant="neutral">{t.current}</Tag> : null}
                </div>
                <div className="text-[13px] text-muted-foreground">
                  {d.ip ? `${d.ip}. ` : ''}
                  {t.signedIn(formatDateTime(d.createdAt))}. {t.lastSeen(formatAgo(d.lastSeenAt))}
                </div>
              </div>
              {d.current ? null : (
                <AsyncButton
                  variant="outline"
                  className="h-11 px-3"
                  aria-label={`${t.end}: ${d.deviceName || t.unknown}`}
                  pending={end.isPending && end.variables === d.id}
                  disabled={end.isPending}
                  onClick={() => onEnd(d)}
                >
                  {t.end}
                </AsyncButton>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <Inline>{error}</Inline>
      {others.length > 0 ? (
        <AsyncButton variant="outline" className="h-11 self-start px-4" pending={endOthers.isPending} onClick={onEndOthers}>
          {t.endOthers}
        </AsyncButton>
      ) : null}
    </Section>
  )
}

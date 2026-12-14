import { Tag } from '@/components/common/Tag'
import { apps as copy } from '@/copy/adminRest'

// "Belum diaktifkan" = seeded inactive app with no secret yet; plain "Tidak aktif" once a secret exists.
export function AppStatus({ app }) {
  if (app.isDirectory) return <Tag variant="neutral">{copy.directory}</Tag>
  if (app.active) return <Tag variant="notice">{copy.active}</Tag>
  return <Tag variant="muted">{app.hasSecret ? copy.inactive : copy.notActivated}</Tag>
}

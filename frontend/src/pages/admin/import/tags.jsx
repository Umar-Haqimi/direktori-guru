import { Tag } from '@/components/common/Tag'
import { importCopy as t } from '@/copy/import'

const outcomeVariant = { new: 'neutral', linked: 'outline', merged: 'outline', leftover: 'absence-outline' }

export function OutcomeTag({ outcome }) {
  return <Tag variant={outcomeVariant[outcome] ?? 'outline'}>{t.outcome[outcome] ?? outcome}</Tag>
}

export function ReasonTag({ reason }) {
  if (!reason) return null
  return <Tag variant="muted">{t.reason[reason] ?? reason}</Tag>
}

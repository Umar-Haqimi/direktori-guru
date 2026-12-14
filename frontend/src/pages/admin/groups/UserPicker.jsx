import { Check } from 'lucide-react'
import { useState } from 'react'
import { useUserSearch } from '@/api/adminGroups'
import { SearchInput } from '@/components/common/FilterInputs'
import { ErrorState } from '@/components/common/States'
import { Skeleton } from '@/components/ui/skeleton'
import { groups as copy } from '@/copy/adminRest'
import { useDebounced } from '@/hooks/useDebounced'
import { cn } from 'cn'

// Search users (GET /api/admin/users?q=) and pick from the results. `selectedIds` are highlighted,
// `disabledIds` cannot be picked (already members).
export function UserPicker({ onPick, selectedIds = [], disabledIds = [], label = copy.searchUsers, autoFocus }) {
  const [q, setQ] = useState('')
  const term = useDebounced(q.trim(), 250)
  const search = useUserSearch(term)
  const items = search.data?.items ?? []

  return (
    <div className="flex flex-col gap-2">
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={label} aria-label={label} autoFocus={autoFocus} />
      {term.length < 2 ? (
        <p className="text-sm text-muted-foreground">{copy.searchHint}</p>
      ) : search.isPending ? (
        <Skeleton className="h-11 w-full" />
      ) : search.error ? (
        <ErrorState error={search.error} onRetry={search.refetch} />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{copy.noResults}</p>
      ) : (
        <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {items.map((u) => {
            const isDisabled = disabledIds.includes(u.id)
            const selected = selectedIds.includes(u.id)
            return (
              <li key={u.id}>
                <button
                  type="button"
                  disabled={isDisabled}
                  aria-pressed={selected}
                  onClick={() => onPick(u)}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted disabled:cursor-not-allowed disabled:opacity-50',
                    selected && 'bg-muted',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{u.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{u.username}</span>
                  </span>
                  {isDisabled ? <span className="text-xs text-muted-foreground">{copy.alreadyMember}</span> : null}
                  {selected ? <Check aria-hidden="true" className="size-4" /> : null}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api, qs } from '@/api/client'

/** filters: { user, app, action, from, to, page, pageSize } (docs/API.md §6.4). */
export function useAudit(filters) {
  const query = qs({ pageSize: 50, ...filters })
  return useQuery({
    queryKey: ['admin', 'audit', query],
    queryFn: () => api(`/admin/audit${query}`),
    placeholderData: keepPreviousData,
  })
}

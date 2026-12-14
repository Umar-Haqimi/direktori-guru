// TanStack Query hooks for /api/admin/users (docs/API.md §6.1).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, qs } from '@/api/client'

export const usersKey = ['admin', 'users']

export function useUsers(params) {
  return useQuery({
    queryKey: [...usersKey, 'list', params],
    queryFn: ({ signal }) => api(`/admin/users${qs(params)}`, { signal }),
    placeholderData: (prev) => prev,
  })
}

export function useUser(id) {
  return useQuery({ queryKey: [...usersKey, 'one', String(id)], queryFn: () => api(`/admin/users/${id}`) })
}

export function useUserRoles(id) {
  return useQuery({ queryKey: [...usersKey, 'roles', String(id)], queryFn: () => api(`/admin/users/${id}/roles`) })
}

/** Filter sources: apps (admin area) and groups (directory admins only). */
export function useAdminApps() {
  return useQuery({ queryKey: ['admin', 'apps', 'filter'], queryFn: () => api('/admin/apps'), staleTime: 60_000 })
}
export function useAdminGroups(enabled) {
  return useQuery({ queryKey: ['admin', 'groups', 'filter'], queryFn: () => api('/admin/groups'), staleTime: 60_000, enabled })
}

// Responses carrying temp passwords must not linger in the mutation cache.
const SECRET = { gcTime: 0 }

function useUserMutation(fn, options = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    ...options,
    onSuccess: () => qc.invalidateQueries({ queryKey: usersKey }),
  })
}

export const useCreateUser = () => useUserMutation((body) => api('/admin/users', { method: 'POST', body }), SECRET)
export const useUpdateUser = (id) => useUserMutation((body) => api(`/admin/users/${id}`, { method: 'PATCH', body }))
export const useDisableUser = (id) => useUserMutation(() => api(`/admin/users/${id}/disable`, { method: 'POST' }))
export const useEnableUser = (id) => useUserMutation(() => api(`/admin/users/${id}/enable`, { method: 'POST' }))
export const useResetPassword = (id) => useUserMutation(() => api(`/admin/users/${id}/reset-password`, { method: 'POST' }), SECRET)
export const useReset2fa = (id) => useUserMutation(() => api(`/admin/users/${id}/reset-2fa`, { method: 'POST' }))
export const useSetRole = (id) =>
  useUserMutation(({ clientId, roleKey }) =>
    api(`/admin/users/${id}/roles/${encodeURIComponent(clientId)}`, { method: 'PUT', body: { roleKey } }),
  )

export function useCsvPreview() {
  return useMutation({ mutationFn: (csv) => api('/admin/users/csv/preview', { method: 'POST', body: { csv } }) })
}
export const useCsvImport = () => useUserMutation((csv) => api('/admin/users/csv/import', { method: 'POST', body: { csv } }), SECRET)

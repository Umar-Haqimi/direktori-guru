import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'

const KEY = ['admin', 'apps']

export const useApps = () => useQuery({ queryKey: KEY, queryFn: () => api('/admin/apps') })

function useAppMutation(fn, options = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
    ...options,
  })
}

// Secrets come back once. gcTime 0 drops the response from the mutation cache as soon as nobody observes it;
// the page copies the secret into its own state and calls reset().
const once = { gcTime: 0 }

export const useCreateApp = () => useAppMutation((body) => api('/admin/apps', { method: 'POST', body }), once)
export const useRotateSecret = (id) => useAppMutation(() => api(`/admin/apps/${id}/secret`, { method: 'POST' }), once)
export const useUpdateApp = (id) => useAppMutation((body) => api(`/admin/apps/${id}`, { method: 'PATCH', body }))
export const useActivateApp = (id) => useAppMutation(() => api(`/admin/apps/${id}/activate`, { method: 'POST' }))
export const useDeactivateApp = (id) => useAppMutation(() => api(`/admin/apps/${id}/deactivate`, { method: 'POST' }))
export const useCreateRole = (id) => useAppMutation((body) => api(`/admin/apps/${id}/roles`, { method: 'POST', body }))
export const useUpdateRole = (id) =>
  useAppMutation(({ roleId, ...body }) => api(`/admin/apps/${id}/roles/${roleId}`, { method: 'PATCH', body }))
export const useDeleteRole = (id) => useAppMutation((roleId) => api(`/admin/apps/${id}/roles/${roleId}`, { method: 'DELETE' }))

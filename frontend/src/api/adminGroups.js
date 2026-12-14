import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, qs } from '@/api/client'

const KEY = ['admin', 'groups']

export const useGroups = () => useQuery({ queryKey: KEY, queryFn: () => api('/admin/groups') })

export const useGroup = (id) =>
  useQuery({ queryKey: [...KEY, String(id)], queryFn: () => api(`/admin/groups/${id}`), enabled: id != null })

/** Search users by name or username (Pengguna list endpoint). Used by group members and the audit filter. */
export function useUserSearch(q) {
  const term = (q ?? '').trim()
  return useQuery({
    queryKey: ['admin', 'user-search', term],
    queryFn: () => api(`/admin/users${qs({ q: term, pageSize: 20 })}`),
    enabled: term.length >= 2,
  })
}

function useGroupMutation(fn) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

export const useCreateGroup = () => useGroupMutation((body) => api('/admin/groups', { method: 'POST', body }))
export const useUpdateGroup = (id) => useGroupMutation((body) => api(`/admin/groups/${id}`, { method: 'PATCH', body }))
export const useDeleteGroup = () => useGroupMutation((id) => api(`/admin/groups/${id}`, { method: 'DELETE' }))
export const useAddMembers = (id) =>
  useGroupMutation((userIds) => api(`/admin/groups/${id}/members`, { method: 'POST', body: { userIds } }))
export const useRemoveMember = (id) =>
  useGroupMutation((userId) => api(`/admin/groups/${id}/members/${userId}`, { method: 'DELETE' }))
export const useSetGroupRoles = (id) =>
  useGroupMutation((appRoleIds) => api(`/admin/groups/${id}/roles`, { method: 'PUT', body: { appRoleIds } }))

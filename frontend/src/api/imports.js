// TanStack Query hooks for Pentadbiran → Import (docs/API.md §6.5). Import codes never go in a query key.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, qs } from '@/api/client'

export const importKeys = {
  apps: ['admin', 'apps'],
  history: ['admin', 'imports'],
  leftovers: (status) => ['admin', 'import-leftovers', status],
  leftoversAll: ['admin', 'import-leftovers'],
  users: (q) => ['admin', 'users', 'search', q],
}

export function useImportableApps() {
  return useQuery({
    queryKey: importKeys.apps,
    queryFn: () => api('/admin/apps'),
    select: (d) => (d.items ?? []).filter((a) => !a.isDirectory),
  })
}

export function useImportHistory() {
  return useQuery({ queryKey: importKeys.history, queryFn: () => api('/admin/imports') })
}

export function useCreateImportCode() {
  return useMutation({
    mutationFn: ({ clientId }) => api('/admin/imports/codes', { method: 'POST', body: { clientId } }),
  })
}

export function usePreviewImport() {
  return useMutation({
    mutationFn: ({ clientId, code, bundle }) => api('/admin/imports/preview', { method: 'POST', body: { clientId, code, bundle } }),
  })
}

export function useConfirmImport() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ clientId, code, bundle }) => api('/admin/imports/confirm', { method: 'POST', body: { clientId, code, bundle } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: importKeys.history })
      qc.invalidateQueries({ queryKey: importKeys.leftoversAll })
    },
  })
}

export function useLeftovers(status) {
  return useQuery({
    queryKey: importKeys.leftovers(status),
    queryFn: () => api(`/admin/import-leftovers${qs({ status })}`),
  })
}

export function useUserSearch(q) {
  return useQuery({
    queryKey: importKeys.users(q),
    queryFn: () => api(`/admin/users${qs({ q, pageSize: 8 })}`),
    enabled: q.trim().length >= 2,
  })
}

function useLeftoverAction(action) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }) =>
      api(`/admin/import-leftovers/${id}/${action}`, { method: 'POST', body: Object.keys(body).length ? body : undefined }),
    onSettled: () => qc.invalidateQueries({ queryKey: importKeys.leftoversAll }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'users'] }),
  })
}

export const useLinkLeftover = () => useLeftoverAction('link')
export const useCreateLeftover = () => useLeftoverAction('create')
export const useIgnoreLeftover = () => useLeftoverAction('ignore')

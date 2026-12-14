import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { ME } from '@/api/session'

export const LAUNCHER = ['launcher']

export const useLauncher = () => useQuery({ queryKey: LAUNCHER, queryFn: () => api('/launcher') })

export function useDismissPasskeyNudge() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api('/me/passkey-nudge/dismiss', { method: 'POST' }),
    onSuccess: () => {
      qc.setQueryData(LAUNCHER, (old) => (old ? { ...old, showPasskeyNudge: false } : old))
      qc.invalidateQueries({ queryKey: ME })
    },
  })
}

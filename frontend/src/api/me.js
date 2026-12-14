// Keselamatan akaun hooks (docs/API.md §4).
import { startRegistration } from '@simplewebauthn/browser'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { ME } from '@/api/session'

export const SECURITY = ['me', 'security']
export const SESSIONS = ['me', 'sessions']

export const useSecurity = () => useQuery({ queryKey: SECURITY, queryFn: () => api('/me/security') })
export const useDevices = () => useQuery({ queryKey: SESSIONS, queryFn: () => api('/me/sessions') })

function useAction(fn, { keys = [SECURITY], me = false } = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of keys) qc.invalidateQueries({ queryKey: key })
      if (me) qc.invalidateQueries({ queryKey: ME })
    },
  })
}

export const useChangePassword = () =>
  useAction((body) => api('/me/password', { method: 'POST', body }), { keys: [SECURITY, SESSIONS] })

export function useAddPasskey() {
  return useAction(
    async (deviceName) => {
      const { options } = await api('/me/passkeys/options', { method: 'POST' })
      const response = await startRegistration({ optionsJSON: options })
      return api('/me/passkeys', { method: 'POST', body: { response, deviceName: deviceName || undefined } })
    },
    { me: true },
  )
}
export const useRenamePasskey = () =>
  useAction(({ id, deviceName }) => api(`/me/passkeys/${id}`, { method: 'PATCH', body: { deviceName } }))
export const useRemovePasskey = () => useAction((id) => api(`/me/passkeys/${id}`, { method: 'DELETE' }), { me: true })

export const useTotpSetup = () => useMutation({ mutationFn: () => api('/me/totp/setup', { method: 'POST' }) })
export const useTotpEnable = () => useAction((code) => api('/me/totp/enable', { method: 'POST', body: { code } }), { me: true })
export const useTotpDisable = () =>
  useAction((password) => api('/me/totp/disable', { method: 'POST', body: { password } }), { me: true })
export const useRegenerateBackupCodes = () =>
  useAction((password) => api('/me/backup-codes', { method: 'POST', body: { password } }))

export const useEndSession = () => useAction((id) => api(`/me/sessions/${id}`, { method: 'DELETE' }), { keys: [SESSIONS] })
export const useEndOtherSessions = () =>
  useAction(() => api('/me/sessions/end-others', { method: 'POST' }), { keys: [SESSIONS] })

// Sign-in hooks (docs/API.md §2–3). Every stage POST returns { stage }; the page drives the steps from it.
import { startAuthentication } from '@simplewebauthn/browser'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { ME } from '@/api/session'

export const interactionKey = (uid) => ['interaction', uid]

export function useInteraction(uid) {
  return useQuery({
    queryKey: interactionKey(uid),
    queryFn: () => api(`/interaction/${encodeURIComponent(uid)}/details`),
    enabled: Boolean(uid),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  })
}

export const finishInteraction = (uid) => api(`/interaction/${encodeURIComponent(uid)}/finish`, { method: 'POST' })

/** The teacher backs out of an interaction: the app receives error=access_denied. @returns {Promise<{redirectTo}>} */
export const abortInteraction = (uid) => api(`/interaction/${encodeURIComponent(uid)}/abort`, { method: 'POST' })

/** Full-page navigation (back into /oidc/auth/...). Kept in one place so tests can see it. */
export function hardNavigate(url) {
  window.location.assign(url)
}

function useStageMutation(fn) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    // The cookie rotated: whatever ME held is stale.
    onSuccess: () => qc.invalidateQueries({ queryKey: ME }),
  })
}

export const usePasswordLogin = () => useStageMutation((body) => api('/auth/password', { method: 'POST', body }))
export const useTotpLogin = () => useStageMutation((code) => api('/auth/totp', { method: 'POST', body: { code } }))
export const useBackupLogin = () => useStageMutation((code) => api('/auth/backup-code', { method: 'POST', body: { code } }))
export const useForcedPasswordChange = () =>
  useStageMutation((newPassword) => api('/auth/password-change', { method: 'POST', body: { newPassword } }))
export const useForcedTotpFinish = () =>
  useStageMutation((code) => api('/auth/totp-setup/finish', { method: 'POST', body: { code } }))

export function useForcedTotpStart(enabled) {
  return useQuery({
    queryKey: ['auth', 'totp-setup'],
    queryFn: () => api('/auth/totp-setup/start', { method: 'POST' }),
    enabled,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
}

export function usePasskeyLogin() {
  return useStageMutation(async () => {
    const { options } = await api('/auth/options/passkey', { method: 'POST' })
    const response = await startAuthentication({ optionsJSON: options })
    return api('/auth/passkey', { method: 'POST', body: { response } })
  })
}

/** True when the user closed or dismissed the browser's passkey prompt. */
export function isPasskeyCancel(err) {
  const name = err?.cause?.name ?? err?.name
  return name === 'NotAllowedError' || name === 'AbortError' || err?.code === 'ERROR_CEREMONY_ABORTED'
}

export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST' }),
    onSettled: () => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
      qc.setQueryData(ME, null)
    },
  })
}

// The signed-in state: one query everyone shares. FROZEN CONTRACT (docs/API.md §2 `Me`).
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'

export const ME = ['me']

/** Me | null (null = no session). Other errors surface as query errors. */
export async function fetchMe() {
  try {
    return await api('/auth/me')
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null
    throw err
  }
}

export function useMe() {
  return useQuery({ queryKey: ME, queryFn: fetchMe, staleTime: 30_000 })
}

export const isFull = (me) => me?.stage === 'full'
export const canUseAdmin = (me) => isFull(me) && (me.admin?.directory || me.admin?.apps?.length > 0)

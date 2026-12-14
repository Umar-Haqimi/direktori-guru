// FROZEN CONTRACT: providers, session-expiry handling and the route table (routes.jsx).
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { BrowserRouter, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { setSessionExpiredHandler } from '@/api/client'
import { ME } from '@/api/session'
import { Toaster } from '@/components/ui/sonner'
import { app } from '@/copy/common'
import { AppRoutes } from '@/routes'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => count < 2 && (err?.status === 0 || err?.status >= 500),
      refetchOnWindowFocus: true,
      staleTime: 15_000,
    },
  },
})

// Any 401 not_authenticated → forget the user, say so once, go to the sign-in screen.
function SessionExpiry() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  useEffect(() => {
    setSessionExpiredHandler(() => {
      qc.cancelQueries()
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
      qc.setQueryData(ME, null)
      toast.error(app.sessionExpired, { id: 'session-expired' })
      // Keep an in-flight OIDC interaction (?uid=) so the user returns to the app after signing in again.
      const uid = new URLSearchParams(window.location.search).get('uid')
      navigate(uid ? `/log-masuk?uid=${encodeURIComponent(uid)}` : '/log-masuk', { replace: true })
    })
    return () => setSessionExpiredHandler(null)
  }, [qc, navigate])
  return null
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SessionExpiry />
        <AppRoutes />
      </BrowserRouter>
      <Toaster position="top-center" richColors={false} closeButton={false} />
    </QueryClientProvider>
  )
}

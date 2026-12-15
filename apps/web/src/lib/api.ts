import { QueryClient } from '@tanstack/react-query'
import { createTRPCClient, httpLink } from '@trpc/client'
import { createTRPCOptionsProxy } from '@trpc/tanstack-react-query'
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '../../../api/src/router'

// This is the only frontend import of the backend router, and it is type-only.
export type ApiOutputs = inferRouterOutputs<AppRouter>
export type ApiInputs = inferRouterInputs<AppRouter>
export type { AppRouter }
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } },
})
export const apiClient = createTRPCClient<AppRouter>({
  links: [httpLink({ url: '/trpc', fetch: (url, options) => fetch(url, { ...options, credentials: 'same-origin' }) })],
})
export const trpc = createTRPCOptionsProxy<AppRouter>({ client: apiClient, queryClient })

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return '處理失敗，請稍後重試。'
  try {
    const issues: unknown = JSON.parse(error.message)
    if (Array.isArray(issues) && typeof issues[0]?.message === 'string') return issues[0].message
  } catch { /* Most server messages are plain text. */ }
  return error.message
}

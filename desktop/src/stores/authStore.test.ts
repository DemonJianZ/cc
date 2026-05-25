import { describe, it, expect, beforeEach, vi } from 'vitest'

// Mock the gateway API
vi.mock('../api/gatewayAuth', () => ({
  gatewayAuthApi: {
    getFeishuUrl: vi.fn().mockResolvedValue({ url: 'https://feishu.test/auth', state: 'nonce' }),
    pollToken: vi.fn().mockResolvedValue({ pending: true }),
    refresh: vi.fn().mockResolvedValue({ token: 'new-access-token' }),
    logout: vi.fn().mockResolvedValue({ ok: true }),
  },
  getGatewayUrl: vi.fn().mockReturnValue('http://localhost:8080'),
}))

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v },
    removeItem: (k: string) => { delete store[k] },
    clear: () => { store = {} },
  }
})()
Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock })

describe('authStore', () => {
  beforeEach(() => {
    localStorageMock.clear()
    vi.resetModules()
  })

  it('starts with no token when localStorage is empty', async () => {
    const { useAuthStore } = await import('./authStore')
    const state = useAuthStore.getState()
    expect(state.accessToken).toBeNull()
    expect(state.isAuthenticated).toBe(false)
  })

  it('setTokens stores tokens and marks authenticated', async () => {
    const { useAuthStore } = await import('./authStore')
    useAuthStore.getState().setTokens('access-123', 'refresh-456')
    const state = useAuthStore.getState()
    expect(state.accessToken).toBe('access-123')
    expect(state.isAuthenticated).toBe(true)
    expect(localStorage.getItem('cc_haha_access_token')).toBe('access-123')
  })

  it('clearTokens removes tokens and marks unauthenticated', async () => {
    const { useAuthStore } = await import('./authStore')
    useAuthStore.getState().setTokens('access-123', 'refresh-456')
    useAuthStore.getState().clearTokens()
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(localStorage.getItem('cc_haha_access_token')).toBeNull()
  })
})

import { create } from 'zustand'
import { gatewayAuthApi } from '../api/gatewayAuth'
import { setAuthToken } from '../api/client'

// Phase 1: localStorage. TODO(Phase 2): migrate to OS keychain via tauri-plugin-stronghold.
const ACCESS_KEY = 'cc_haha_access_token'
const REFRESH_KEY = 'cc_haha_refresh_token'
const POLL_INTERVAL_MS = 1500

type AuthState = {
  accessToken: string | null
  isAuthenticated: boolean
  isLoading: boolean
  error: string | null
  pollState: string | null

  /** Call on app start: restore tokens from storage and inject into API client. */
  initialize: () => void

  /** Persist tokens and mark authenticated. */
  setTokens: (accessToken: string, refreshToken: string) => void

  /** Remove tokens from storage and deauthenticate. */
  clearTokens: () => void

  /** Start polling gateway for token after user opens browser auth. */
  startPolling: (state: string) => void

  /** Stop polling (called after token received or on unmount). */
  stopPolling: () => void

  /** Silently attempt to refresh the access token using the stored refresh token. */
  silentRefresh: () => Promise<boolean>

  /** Call gateway logout, blacklist current token, then clear local storage. */
  logout: () => Promise<void>
}

export const useAuthStore = create<AuthState>((set, get) => {
  let pollTimer: ReturnType<typeof setTimeout> | null = null

  return {
    accessToken: null,
    isAuthenticated: false,
    isLoading: false,
    error: null,
    pollState: null,

    initialize() {
      const token = localStorage.getItem(ACCESS_KEY)
      if (token) {
        set({ accessToken: token, isAuthenticated: true })
        setAuthToken(token)
      }
    },

    setTokens(accessToken, refreshToken) {
      localStorage.setItem(ACCESS_KEY, accessToken)
      localStorage.setItem(REFRESH_KEY, refreshToken)
      setAuthToken(accessToken)
      set({ accessToken, isAuthenticated: true, error: null })
    },

    clearTokens() {
      localStorage.removeItem(ACCESS_KEY)
      localStorage.removeItem(REFRESH_KEY)
      setAuthToken(null)
      set({ accessToken: null, isAuthenticated: false })
    },

    startPolling(pollStateKey) {
      if (pollTimer) clearTimeout(pollTimer)
      set({ pollState: pollStateKey, isLoading: true })

      const schedulePoll = () => {
        pollTimer = setTimeout(async () => {
          const currentPollState = get().pollState
          if (!currentPollState) return  // stopPolling was called

          try {
            const res = await gatewayAuthApi.pollToken(currentPollState)
            if (res.token && res.refresh) {
              get().setTokens(res.token, res.refresh)
              get().stopPolling()
              return
            }
          } catch {
            // Network error — retry
          }
          if (get().pollState) schedulePoll()
        }, POLL_INTERVAL_MS)
      }

      schedulePoll()
    },

    stopPolling() {
      if (pollTimer) {
        clearTimeout(pollTimer)
        pollTimer = null
      }
      set({ pollState: null, isLoading: false })
    },

    async silentRefresh() {
      const refreshToken = localStorage.getItem(REFRESH_KEY)
      if (!refreshToken) return false
      try {
        const { token } = await gatewayAuthApi.refresh(refreshToken)
        const storedRefresh = localStorage.getItem(REFRESH_KEY) ?? refreshToken
        get().setTokens(token, storedRefresh)
        return true
      } catch {
        get().clearTokens()
        return false
      }
    },

    async logout() {
      const { accessToken } = get()
      set({ isLoading: true })
      try {
        if (accessToken) {
          await gatewayAuthApi.logout(accessToken)
        }
      } catch { /* swallow — server-side blacklist is best-effort on logout */ }
      get().clearTokens()
      set({ isLoading: false })
    },
  }
})

import { create } from 'zustand'
import { gatewayAuthApi, GatewayError } from '../api/gatewayAuth'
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
  let pollGeneration = 0  // Bug 2: generation counter to detect stale poll callbacks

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
      // Bug 2: capture the generation for this polling session before scheduling
      const generation = ++pollGeneration
      set({ pollState: pollStateKey, isLoading: true })

      const schedulePoll = () => {
        pollTimer = setTimeout(async () => {
          // Bug 2: if a newer startPolling was called, this callback is stale — bail out
          if (pollGeneration !== generation) return
          const currentPollState = get().pollState
          if (!currentPollState) return  // stopPolling was called

          try {
            const res = await gatewayAuthApi.pollToken(currentPollState)
            if (pollGeneration !== generation) return  // stale callback: stop/restart occurred during fetch
            if (res.token && res.refresh) {
              get().setTokens(res.token, res.refresh)
              get().stopPolling()
              return
            }
          } catch (err) {
            // Bug 1: distinguish terminal 4xx errors (won't resolve on retry) from transient errors
            if (err instanceof GatewayError && err.status >= 400 && err.status < 500) {
              get().stopPolling()
              set({ error: err.message })
              return
            }
            // Transient network error — fall through to retry
          }
          if (get().pollState) schedulePoll()
        }, POLL_INTERVAL_MS)
      }

      schedulePoll()
    },

    stopPolling() {
      pollGeneration++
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
      // Bug 3: stop any active poll before proceeding — prevents post-logout re-authentication
      get().stopPolling()
      const { accessToken } = get()
      set({ isLoading: true })
      try {
        if (accessToken) {
          await gatewayAuthApi.logout(accessToken)
        }
      } catch (err) {
        // Server-side blacklisting failed (Redis unavailable). Clear local tokens anyway
        // but surface the error so the user knows the server-side revocation failed.
        const msg = err instanceof Error ? err.message : 'Logout partially failed'
        get().clearTokens()
        set({ isLoading: false, error: msg })
        return
      }
      get().clearTokens()
      set({ isLoading: false })
    },
  }
})

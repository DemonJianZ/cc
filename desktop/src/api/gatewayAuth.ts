// Calls to the Auth Gateway (port 8080), NOT the cc-haha server (port 3456).
// The gateway URL is configured via VITE_GATEWAY_URL env var; defaults to localhost:8080.

export class GatewayError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'GatewayError'
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

const GATEWAY_URL =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env?.VITE_GATEWAY_URL === 'string' &&
  import.meta.env.VITE_GATEWAY_URL.length > 0
    ? import.meta.env.VITE_GATEWAY_URL.replace(/\/$/, '')
    : 'http://localhost:8080'

async function gatewayRequest<T>(
  method: string,
  path: string,
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${GATEWAY_URL}${path}`, { method, headers })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new GatewayError(res.status, (body as { error?: string }).error ?? `Gateway error ${res.status}`)
  }
  return res.json() as Promise<T>
}

export const gatewayAuthApi = {
  /** Step 1 of login: get Feishu authorize URL from gateway. */
  getFeishuUrl(): Promise<{ url: string; state: string }> {
    return gatewayRequest('GET', '/auth/feishu/url')
  },

  /** Poll for tokens after browser auth completes. Returns { token, refresh } or { pending: true }. */
  pollToken(state: string): Promise<{ token?: string; refresh?: string; pending?: boolean }> {
    return gatewayRequest('GET', `/auth/token?state=${encodeURIComponent(state)}`)
  },

  /** Refresh the access token using the stored refresh token. */
  refresh(refreshToken: string): Promise<{ token: string }> {
    return gatewayRequest('POST', '/auth/refresh', refreshToken)
  },

  /** Invalidate the current access token. */
  logout(accessToken: string): Promise<{ ok: boolean }> {
    return gatewayRequest('POST', '/auth/logout', accessToken)
  },

  /** Fetch the current user's profile from the gateway. */
  getMe(accessToken: string): Promise<{
    id: string
    name: string
    email: string
    department: string
    avatarUrl: string
    role: 'user' | 'admin'
  }> {
    return gatewayRequest('GET', '/api/me', accessToken)
  },
}

export function getGatewayUrl(): string {
  return GATEWAY_URL
}

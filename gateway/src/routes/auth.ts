import { buildAuthUrl, exchangeCode, getUserInfo } from '../services/feishu'
import { signJWT, verifyJWT } from '../services/jwt'
import { addToBlacklist } from '../services/redis'
import { findOrCreateUser } from '../services/db'
import { decodeJwt } from 'jose'

// In-memory nonce store (Phase 1). Phase 2 moves to Redis.
const pendingStates = new Map<string, number>()
const STATE_TTL_MS = 10 * 60 * 1000

// Short-lived token store — desktop polls GET /auth/token?state=X after browser auth
const pendingTokens = new Map<string, { token: string; refresh: string; ts: number }>()
const TOKEN_TTL_MS = 2 * 60 * 1000

export async function handleGetFeishuUrl(_req: Request): Promise<Response> {
  const { url, state } = buildAuthUrl()
  pendingStates.set(state, Date.now())
  return Response.json({ url, state })
}

export async function handleFeishuCallback(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')

  if (!code || !state) {
    return Response.json({ error: 'Missing code or state' }, { status: 400 })
  }

  const stateTs = pendingStates.get(state)
  if (!stateTs || Date.now() - stateTs > STATE_TTL_MS) {
    return Response.json({ error: 'Invalid or expired state' }, { status: 400 })
  }
  // NOTE: Don't delete state yet — keep it for error recovery

  try {
    const accessToken = await exchangeCode(code)
    const feishuUser = await getUserInfo(accessToken)
    const user = await findOrCreateUser({
      feishu_user_id: feishuUser.open_id,
      name: feishuUser.name,
      email: feishuUser.email,
      department: feishuUser.department_path,
      avatar_url: feishuUser.avatar_url,
    })

    if (user.status === 'suspended') {
      pendingStates.delete(state)  // Clean up on definitive rejection
      return Response.json({ error: 'Account suspended. Contact IT.' }, { status: 403 })
    }

    const jwt = await signJWT({
      sub: user.id,
      name: user.name,
      dept: user.department,
      role: user.role,
      quota_plan: user.quota_plan_id,
    })

    const refreshToken = await signJWT(
      { sub: user.id, name: user.name, dept: user.department, role: user.role, quota_plan: user.quota_plan_id },
      { isRefresh: true }
    )

    // Store tokens, THEN consume the state nonce
    pendingTokens.set(state, { token: jwt, refresh: refreshToken, ts: Date.now() })
    pendingStates.delete(state)

    // Show success page — user returns to desktop app
    const baseUrl = (process.env.GATEWAY_BASE_URL ?? 'http://localhost:8080').replace(/\/$/, '')
    return Response.redirect(`${baseUrl}/auth/success`, 302)
  } catch (err) {
    console.error('Feishu callback error:', err)
    // Leave state in pendingStates so user can retry
    return Response.json({ error: 'Authentication failed' }, { status: 500 })
  }
}

export async function handlePickupToken(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url)
  const state = searchParams.get('state')
  if (!state) return Response.json({ error: 'Missing state' }, { status: 400 })

  const entry = pendingTokens.get(state)
  if (!entry) return Response.json({ pending: true })
  if (Date.now() - entry.ts > TOKEN_TTL_MS) {
    pendingTokens.delete(state)
    return Response.json({ error: 'Expired' }, { status: 410 })
  }
  pendingTokens.delete(state)
  return Response.json({ token: entry.token, refresh: entry.refresh })
}

export async function handleRefresh(req: Request): Promise<Response> {
  const authHeader = req.headers.get('Authorization')
  const refreshToken = authHeader?.replace('Bearer ', '')
  if (!refreshToken) return Response.json({ error: 'Missing token' }, { status: 401 })

  const payload = await verifyJWT(refreshToken)
  if (!payload || payload.type !== 'refresh') {
    return Response.json({ error: 'Invalid or expired refresh token' }, { status: 401 })
  }

  const newToken = await signJWT({
    sub: payload.sub,
    name: payload.name,
    dept: payload.dept,
    role: payload.role,
    quota_plan: payload.quota_plan,
  })
  return Response.json({ token: newToken })
}

export async function handleLogout(req: Request): Promise<Response> {
  const authHeader = req.headers.get('Authorization')
  const token = authHeader?.replace('Bearer ', '')
  if (!token) return Response.json({ error: 'Missing token' }, { status: 401 })

  const payload = await verifyJWT(token)
  if (payload) {
    // Use token's remaining lifetime as blacklist TTL (covers both 8h access and 7d refresh)
    const decoded = decodeJwt(token)
    const remainingTtl = decoded.exp
      ? Math.max(1, decoded.exp - Math.floor(Date.now() / 1000))
      : 7 * 24 * 60 * 60  // fallback: 7 days
    try {
      await addToBlacklist(payload.jti, remainingTtl)
    } catch (err) {
      console.error('Failed to blacklist token (Redis unavailable):', err)
      return Response.json(
        { error: 'Logout failed: token blacklist unavailable. Please try again.' },
        { status: 503 }
      )
    }
  }
  return Response.json({ ok: true })
}

// Sweep stale entries from in-memory Maps every 5 minutes to prevent unbounded growth
setInterval(() => {
  const now = Date.now()
  for (const [state, ts] of pendingStates) {
    if (now - ts > STATE_TTL_MS) pendingStates.delete(state)
  }
  for (const [state, entry] of pendingTokens) {
    if (now - entry.ts > TOKEN_TTL_MS) pendingTokens.delete(state)
  }
}, 5 * 60 * 1000).unref()  // .unref() so this doesn't prevent process exit

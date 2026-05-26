export type User = {
  id: string
  feishu_user_id: string
  name: string
  email: string
  department: string
  avatar_url: string
  role: 'user' | 'admin'
  quota_plan_id: string | null
  status: 'active' | 'suspended'
  created_at: Date
}

export type JWTPayload = {
  sub: string      // user_id (UUID)
  name: string
  dept: string
  role: 'user' | 'admin'
  quota_plan: string | null
  iss: string      // issuer — always 'cc-haha-gateway'
  jti: string      // JWT ID — required for blacklist-based logout
  type: 'access' | 'refresh'  // discriminator — prevents access tokens being used for refresh
  // standard claims: exp, iat, jti (jti required for blacklist logout)
}

export type AuthedRequest = Request & { user: JWTPayload }

/** Type guard to check if a Request has been authenticated (has user attached). */
export function isAuthedRequest(req: Request): req is AuthedRequest {
  return 'user' in req && req.user !== undefined
}

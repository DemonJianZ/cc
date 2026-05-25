export type User = {
  id: string
  feishu_user_id: string
  name: string
  email: string
  department: string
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
  // standard claims: exp, iat
}

export type AuthedRequest = Request & { user: JWTPayload }

import { SignJWT, jwtVerify, type JWTPayload as JosePayload } from 'jose'
import { isBlacklisted } from './redis'
import type { JWTPayload } from '../types'

function getSecret(): Uint8Array {
  const s = process.env.JWT_SECRET
  if (!s || s.length < 32) throw new Error('JWT_SECRET must be at least 32 characters')
  return new TextEncoder().encode(s)
}

const ACCESS_TTL = '8h'
const REFRESH_TTL = '7d'
const ISSUER = 'cc-haha-gateway'

/** Business fields only — jti, iss, and type are set internally */
type SignPayload = Omit<JWTPayload, 'jti' | 'iss' | 'type'>

export async function signJWT(
  payload: SignPayload,
  options: { expiresIn?: string; isRefresh?: boolean } = {}
): Promise<string> {
  const ttl = options.isRefresh ? REFRESH_TTL : (options.expiresIn ?? ACCESS_TTL)
  const tokenType: 'access' | 'refresh' = options.isRefresh ? 'refresh' : 'access'
  return new SignJWT({ ...payload, type: tokenType })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setJti(crypto.randomUUID())
    .setExpirationTime(ttl)
    .sign(getSecret())
}

/** Returns the full JWTPayload (including jti + iss + type) or null if invalid/expired/blacklisted. */
export async function verifyJWT(token: string): Promise<JWTPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret(), { issuer: ISSUER })
    const p = payload as JosePayload & SignPayload
    if (!p.jti) return null
    if (await isBlacklisted(p.jti)) return null
    return {
      sub: p.sub as string,
      name: p.name as string,
      dept: p.dept as string,
      role: p.role as 'user' | 'admin',
      quota_plan: (p.quota_plan as string | null) ?? null,
      iss: ISSUER,
      jti: p.jti,
      type: (p.type as 'access' | 'refresh') ?? 'access',
    }
  } catch {
    return null
  }
}

/**
 * Authentication middleware
 *
 * Dual-mode auth: accepts either a company JWT (enterprise mode, JWT_SECRET must be set)
 * or the legacy ANTHROPIC_API_KEY (local dev / direct mode).
 */

import { jwtVerify } from 'jose'
import { H5AccessService } from '../services/h5AccessService.js'

type AuthResult = { valid: boolean; error?: string }

function parseBearerToken(authHeader: string | null): AuthResult & { token?: string } {
  if (!authHeader) {
    return { valid: false, error: 'Missing Authorization header' }
  }

  const [scheme, token] = authHeader.split(' ')

  if (scheme !== 'Bearer' || !token) {
    return { valid: false, error: 'Invalid Authorization format. Use: Bearer <token>' }
  }

  return { valid: true, token }
}

function getJwtSecret(): Uint8Array | null {
  const s = process.env.JWT_SECRET
  if (!s || s.length < 32) return null
  return new TextEncoder().encode(s)
}

async function validateCompanyJWT(token: string): Promise<boolean> {
  const secret = getJwtSecret()
  if (!secret) return false
  try {
    await jwtVerify(token, secret, { issuer: 'cc-haha-gateway', algorithms: ['HS256'] })
    return true
  } catch {
    return false
  }
}

export async function validateAuth(req: Request): Promise<AuthResult> {
  const parsedAuth = parseBearerToken(req.headers.get('Authorization'))
  if (!parsedAuth.valid || !parsedAuth.token) {
    return parsedAuth
  }

  // 1. Exact API key match (local dev / legacy mode)
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (apiKey && parsedAuth.token === apiKey) return { valid: true }

  // 2. Company JWT (enterprise mode)
  if (await validateCompanyJWT(parsedAuth.token)) return { valid: true }

  return { valid: false, error: 'Invalid token' }
}

/**
 * Helper to check auth and return 401 if invalid
 */
export async function validateRequestAuth(
  req: Request,
  tokenOverride?: string | null,
): Promise<AuthResult> {
  const anthropicAuth = await validateAuth(req)
  if (anthropicAuth.valid) {
    return anthropicAuth
  }

  const parsedAuth = parseBearerToken(req.headers.get('Authorization'))
  const h5Token = tokenOverride ?? parsedAuth.token
  if (h5Token) {
    const h5AccessService = new H5AccessService()
    if (await h5AccessService.validateToken(h5Token)) {
      return { valid: true }
    }
    return { valid: false, error: 'Invalid H5 access token' }
  }

  return anthropicAuth
}

export async function requireAuth(req: Request, tokenOverride?: string | null): Promise<Response | null> {
  const { valid, error } = await validateRequestAuth(req, tokenOverride)
  if (!valid) {
    return Response.json({ error: 'Unauthorized', message: error }, { status: 401 })
  }
  return null
}

export async function requireH5Token(req: Request, tokenOverride?: string | null): Promise<Response | null> {
  const parsedAuth = parseBearerToken(req.headers.get('Authorization'))
  const h5Token = tokenOverride ?? parsedAuth.token
  if (!h5Token) {
    return Response.json(
      { error: 'Unauthorized', message: 'Missing H5 access token' },
      { status: 401 },
    )
  }

  const h5AccessService = new H5AccessService()
  if (!await h5AccessService.validateToken(h5Token)) {
    return Response.json(
      { error: 'Unauthorized', message: 'Invalid H5 access token' },
      { status: 401 },
    )
  }

  return null
}

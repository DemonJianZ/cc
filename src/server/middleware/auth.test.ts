import { describe, it, expect } from 'bun:test'
import { SignJWT } from 'jose'

process.env.JWT_SECRET = 'test-secret-32-chars-long-xxxxxxxxxxx'
process.env.ANTHROPIC_API_KEY = 'sk-ant-test-key'

describe('validateAuth — API key path', () => {
  it('accepts valid ANTHROPIC_API_KEY', async () => {
    const { validateAuth } = await import('./auth.js')
    const req = new Request('http://localhost', {
      headers: { Authorization: 'Bearer sk-ant-test-key' },
    })
    const result = await validateAuth(req)
    expect(result.valid).toBe(true)
  })

  it('rejects wrong API key', async () => {
    const { validateAuth } = await import('./auth.js')
    const req = new Request('http://localhost', {
      headers: { Authorization: 'Bearer wrong-key' },
    })
    const result = await validateAuth(req)
    expect(result.valid).toBe(false)
  })

  it('rejects missing Authorization header', async () => {
    const { validateAuth } = await import('./auth.js')
    const req = new Request('http://localhost')
    const result = await validateAuth(req)
    expect(result.valid).toBe(false)
  })
})

describe('validateAuth — company JWT path', () => {
  it('accepts a valid company JWT when JWT_SECRET is set', async () => {
    const secret = new TextEncoder().encode('test-secret-32-chars-long-xxxxxxxxxxx')
    const token = await new SignJWT({
      sub: 'user-1', name: 'Test User', dept: 'Engineering',
      role: 'user', quota_plan: null, type: 'access',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('cc-haha-gateway')
      .setExpirationTime('8h')
      .setJti('test-jti-1')
      .sign(secret)

    const { validateAuth } = await import('./auth.js')
    const req = new Request('http://localhost', {
      headers: { Authorization: `Bearer ${token}` },
    })
    const result = await validateAuth(req)
    expect(result.valid).toBe(true)
  })

  it('rejects a JWT with wrong issuer', async () => {
    const secret = new TextEncoder().encode('test-secret-32-chars-long-xxxxxxxxxxx')
    const token = await new SignJWT({ sub: 'user-1', type: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('some-other-service')
      .setExpirationTime('8h')
      .sign(secret)

    const { validateAuth } = await import('./auth.js')
    const req = new Request('http://localhost', {
      headers: { Authorization: `Bearer ${token}` },
    })
    const result = await validateAuth(req)
    expect(result.valid).toBe(false)
  })

  it('rejects JWT when JWT_SECRET is not set', async () => {
    const originalSecret = process.env.JWT_SECRET
    delete process.env.JWT_SECRET
    try {
      const secret = new TextEncoder().encode('test-secret-32-chars-long-xxxxxxxxxxx')
      const token = await new SignJWT({ sub: 'user-1', type: 'access' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuer('cc-haha-gateway')
        .setExpirationTime('8h')
        .sign(secret)

      // Re-import to get a fresh module instance with the modified env
      // Since bun:test caches modules, we test via the exported function directly
      // The function reads process.env.JWT_SECRET at call time, not at import time
      const { validateAuth } = await import('./auth.js')
      const req = new Request('http://localhost', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const result = await validateAuth(req)
      expect(result.valid).toBe(false)
    } finally {
      process.env.JWT_SECRET = originalSecret
    }
  })

  it('rejects an expired JWT', async () => {
    const secret = new TextEncoder().encode('test-secret-32-chars-long-xxxxxxxxxxx')
    const token = await new SignJWT({ sub: 'user-1', type: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('cc-haha-gateway')
      .setExpirationTime('-1s')
      .sign(secret)

    const { validateAuth } = await import('./auth.js')
    const req = new Request('http://localhost', {
      headers: { Authorization: `Bearer ${token}` },
    })
    const result = await validateAuth(req)
    expect(result.valid).toBe(false)
  })
})

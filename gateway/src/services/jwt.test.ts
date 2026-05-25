import { describe, it, expect } from 'bun:test'

process.env.JWT_SECRET = 'test-secret-32-chars-long-xxxxxxxxxxx'

describe('jwt service', () => {
  it('signs a payload and verifies it back', async () => {
    const { signJWT, verifyJWT } = await import('./jwt')
    const token = await signJWT({ sub: 'user-1', name: 'Alice', dept: 'Eng', role: 'user', quota_plan: null })
    const payload = await verifyJWT(token)
    expect(payload?.sub).toBe('user-1')
    expect(payload?.name).toBe('Alice')
  })

  it('returns null for an invalid token', async () => {
    const { verifyJWT } = await import('./jwt')
    const result = await verifyJWT('not.a.jwt')
    expect(result).toBeNull()
  })

  it('returns null for an expired token', async () => {
    const { signJWT, verifyJWT } = await import('./jwt')
    const token = await signJWT(
      { sub: 'user-1', name: 'Alice', dept: 'Eng', role: 'user', quota_plan: null },
      { expiresIn: '-1s' }
    )
    const result = await verifyJWT(token)
    expect(result).toBeNull()
  })

  it('includes jti in the signed token and verifyJWT returns it', async () => {
    const { signJWT, verifyJWT } = await import('./jwt')
    const token = await signJWT({ sub: 'user-2', name: 'Bob', dept: 'PM', role: 'user', quota_plan: null })
    const payload = await verifyJWT(token)
    expect(typeof payload?.jti).toBe('string')
    expect(payload?.jti.length).toBeGreaterThan(0)
  })
})

import { describe, it, expect } from 'bun:test'

process.env.JWT_SECRET = 'test-secret-32-chars-long-xxxxxxxxxxx'
process.env.FEISHU_APP_ID = 'cli_test'
process.env.GATEWAY_BASE_URL = 'http://localhost:8080'

describe('GET /auth/feishu/url handler', () => {
  it('returns url and state', async () => {
    const { handleGetFeishuUrl } = await import('./auth')
    const req = new Request('http://localhost:8080/auth/feishu/url')
    const res = await handleGetFeishuUrl(req)
    expect(res.status).toBe(200)
    const body = await res.json() as { url: string; state: string }
    expect(body.url).toContain('open.feishu.cn')
    expect(typeof body.state).toBe('string')
  })
})

describe('POST /auth/logout handler', () => {
  it('returns 401 with no Authorization header', async () => {
    const { handleLogout } = await import('./auth')
    const req = new Request('http://localhost:8080/auth/logout', { method: 'POST' })
    const res = await handleLogout(req)
    expect(res.status).toBe(401)
  })
})

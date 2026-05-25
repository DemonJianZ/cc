import { describe, it, expect } from 'bun:test'

process.env.FEISHU_APP_ID = 'cli_test_app_id'
process.env.FEISHU_APP_SECRET = 'test_secret'
process.env.GATEWAY_BASE_URL = 'http://localhost:8080'

describe('feishu service', () => {
  it('buildAuthUrl returns URL with app_id, redirect_uri and state', () => {
    const { buildAuthUrl } = require('./feishu')
    const { url, state } = buildAuthUrl()
    expect(url).toContain('open.feishu.cn')
    expect(url).toContain('cli_test_app_id')
    expect(url).toContain(encodeURIComponent('http://localhost:8080/auth/feishu/callback'))
    expect(typeof state).toBe('string')
    expect(state.length).toBeGreaterThan(8)
  })
})

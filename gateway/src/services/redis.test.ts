import { describe, it, expect } from 'bun:test'

if (process.env.TEST_REDIS_URL) {
  process.env.REDIS_URL = process.env.TEST_REDIS_URL
}

const skip = !process.env.TEST_REDIS_URL

describe('redis service', () => {
  it('can set and get a blacklist entry', async () => {
    if (skip) return
    const { getRedis, addToBlacklist, isBlacklisted } = await import('./redis')
    const redis = getRedis()
    const jti = `test-${Date.now()}`
    await addToBlacklist(jti, 60)
    const result = await isBlacklisted(jti)
    expect(result).toBe(true)
    await redis.del(`blacklist:${jti}`)
    await redis.quit()
  })
})

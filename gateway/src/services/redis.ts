import Redis from 'ioredis'

let _redis: Redis | null = null

export function getRedis(): Redis {
  if (!_redis) {
    const url = process.env.REDIS_URL
    if (!url) throw new Error('REDIS_URL environment variable is required')
    _redis = new Redis(url, { lazyConnect: true })
  }
  return _redis
}

/**
 * Add a JWT JTI to the Redis blacklist with the given TTL (seconds).
 *
 * Fail-closed: throws if Redis is unavailable. Callers (logout, account suspension)
 * must not silently swallow this error — a failed blacklist write means the token
 * remains valid and the operation should be surfaced as a failure.
 */
export async function addToBlacklist(jti: string, ttlSeconds: number): Promise<void> {
  await getRedis().set(`blacklist:${jti}`, '1', 'EX', ttlSeconds)
}

/**
 * Check whether a JTI is blacklisted.
 *
 * Fail-open: returns false (not blacklisted) if Redis is unavailable.
 * Tradeoff: a Redis outage opens a temporary window where logged-out tokens
 * are re-accepted, rather than locking out all authenticated users.
 * Acceptable for a company-internal tool where availability > revocation latency.
 */
export async function isBlacklisted(jti: string): Promise<boolean> {
  try {
    const val = await getRedis().get(`blacklist:${jti}`)
    return val !== null
  } catch {
    return false
  }
}

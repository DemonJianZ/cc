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
 * Add a JWT ID to the blacklist with TTL seconds.
 * Intentionally throws if Redis is unavailable — logout/blacklist operations must be durable.
 */
export async function addToBlacklist(jti: string, ttlSeconds: number): Promise<void> {
  await getRedis().set(`blacklist:${jti}`, '1', 'EX', ttlSeconds)
}

/** Returns true if the JWT ID is blacklisted (user was logged out or banned). */
export async function isBlacklisted(jti: string): Promise<boolean> {
  try {
    const val = await getRedis().get(`blacklist:${jti}`)
    return val !== null
  } catch {
    return false  // Redis unavailable: fail open during dev
  }
}

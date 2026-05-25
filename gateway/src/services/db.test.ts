import { describe, it, expect, beforeAll, afterAll } from 'bun:test'

// This test requires a real PostgreSQL instance.
// Set TEST_DATABASE_URL env or skip in CI without Postgres.
const skip = !process.env.TEST_DATABASE_URL

describe('db service', () => {
  it('connects and runs a simple query', async () => {
    if (skip) return
    const { getDb } = await import('./db')
    const db = getDb()
    const result = await db`SELECT 1 AS one`
    expect(result[0].one).toBe(1)
    await db.end()
  })
})

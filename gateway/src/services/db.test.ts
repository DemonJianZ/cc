import { describe, it, expect, afterAll } from 'bun:test'

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
}

const skip = !process.env.TEST_DATABASE_URL

describe('db service', () => {
  it('connects and runs a simple query', async () => {
    if (skip) return
    const { getDb } = await import('./db')
    const db = getDb()
    const result = await db`SELECT 1 AS one`
    expect(result[0].one).toBe(1)
  })

  it('findOrCreateUser inserts a new user on first call', async () => {
    if (skip) return
    const { getDb, findOrCreateUser } = await import('./db')
    const db = getDb()
    const testId = `test-feishu-${Date.now()}`
    try {
      const user = await findOrCreateUser({
        feishu_user_id: testId,
        name: 'Test User',
        email: 'test@example.com',
        department: 'Engineering',
      })
      expect(user.feishu_user_id).toBe(testId)
      expect(user.name).toBe('Test User')
      expect(user.role).toBe('user')
      expect(user.status).toBe('active')
    } finally {
      await db`DELETE FROM users WHERE feishu_user_id = ${testId}`
    }
  })

  it('findOrCreateUser updates name/email on second call (same feishu_user_id)', async () => {
    if (skip) return
    const { getDb, findOrCreateUser } = await import('./db')
    const db = getDb()
    const testId = `test-feishu-update-${Date.now()}`
    try {
      await findOrCreateUser({ feishu_user_id: testId, name: 'Old Name', email: 'old@example.com', department: 'Sales' })
      const updated = await findOrCreateUser({ feishu_user_id: testId, name: 'New Name', email: 'new@example.com', department: 'Engineering' })
      expect(updated.name).toBe('New Name')
      expect(updated.email).toBe('new@example.com')
      expect(updated.department).toBe('Engineering')
    } finally {
      await db`DELETE FROM users WHERE feishu_user_id = ${testId}`
    }
  })

  afterAll(async () => {
    if (skip) return
    const { getDb } = await import('./db')
    await getDb().end()
  })
})

import postgres from 'postgres'

let _db: postgres.Sql | null = null

export function getDb(): postgres.Sql {
  if (!_db) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL environment variable is required')
    _db = postgres(url, { max: 10 })
  }
  return _db
}

export async function findOrCreateUser(params: {
  feishu_user_id: string
  name: string
  email: string
  department: string
}): Promise<import('../types').User> {
  const db = getDb()
  const existing = await db<import('../types').User[]>`
    SELECT * FROM users WHERE feishu_user_id = ${params.feishu_user_id}
  `
  if (existing.length > 0) {
    // Update name/dept in case they changed in Feishu
    const updated = await db<import('../types').User[]>`
      UPDATE users
      SET name = ${params.name}, email = ${params.email}, department = ${params.department}
      WHERE feishu_user_id = ${params.feishu_user_id}
      RETURNING *
    `
    return updated[0]
  }

  const created = await db<import('../types').User[]>`
    INSERT INTO users (feishu_user_id, name, email, department)
    VALUES (${params.feishu_user_id}, ${params.name}, ${params.email}, ${params.department})
    RETURNING *
  `
  return created[0]
}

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
  avatar_url?: string
}): Promise<import('../types').User> {
  const db = getDb()
  const result = await db<import('../types').User[]>`
    INSERT INTO users (feishu_user_id, name, email, department, avatar_url)
    VALUES (${params.feishu_user_id}, ${params.name}, ${params.email}, ${params.department}, ${params.avatar_url ?? ''})
    ON CONFLICT (feishu_user_id) DO UPDATE SET
      name       = EXCLUDED.name,
      email      = EXCLUDED.email,
      department = EXCLUDED.department,
      avatar_url = EXCLUDED.avatar_url
    RETURNING *
  `
  return result[0]
}

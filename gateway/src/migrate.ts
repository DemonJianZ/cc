import { readdir, readFile } from 'fs/promises'
import path from 'path'
import { getDb } from './services/db'

async function migrate() {
  const db = getDb()
  await db`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `

  const dir = path.join(import.meta.dir, 'migrations')
  const files = (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()

  for (const file of files) {
    const applied = await db`SELECT 1 FROM _migrations WHERE name = ${file}`
    if (applied.length > 0) continue
    const sql = await readFile(path.join(dir, file), 'utf-8')
    await db.unsafe(sql)
    await db`INSERT INTO _migrations (name) VALUES (${file})`
    console.log(`Applied: ${file}`)
  }

  console.log('Migrations complete')
  process.exit(0)
}

migrate().catch(err => { console.error(err); process.exit(1) })

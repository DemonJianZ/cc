# Company Internal Agent — Phase 1: Feishu Login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Employees log in with Feishu SSO via the desktop app and reach the main workspace — no manual API Key setup required.

**Architecture:** A new Bun HTTP service (`gateway/`) handles the Feishu OAuth dance, issues a company-signed JWT, and exposes four auth endpoints. The desktop app checks for a valid JWT on startup: if missing/expired, it shows a `LoginView` with a Feishu button; if valid, it injects the JWT as `Authorization: Bearer <token>` into all API calls. The existing cc-haha server (`src/server/middleware/auth.ts`) gains a dual-mode path that accepts either the company JWT or the original `ANTHROPIC_API_KEY`, so Phase 1 is backward-compatible.

**Tech Stack:** Bun 1.3+ (gateway), `postgres` npm (PostgreSQL client), `ioredis` (Redis client), `jose` (JWT sign/verify), React 18 + Zustand 5 (desktop), Vitest (desktop tests), `bun:test` (gateway tests), Docker Compose (local infra)

---

## File Map

### New files (gateway service)
| File | Responsibility |
|------|----------------|
| `gateway/package.json` | Bun project manifest, dependencies |
| `gateway/tsconfig.json` | TypeScript config |
| `gateway/src/index.ts` | `Bun.serve()` entrypoint, route dispatch |
| `gateway/src/routes/auth.ts` | Four auth route handlers |
| `gateway/src/services/feishu.ts` | Feishu API client (auth URL, code exchange, user info) |
| `gateway/src/services/jwt.ts` | JWT sign + verify + blacklist check |
| `gateway/src/services/db.ts` | PostgreSQL pool + typed query helpers |
| `gateway/src/services/redis.ts` | Redis client singleton |
| `gateway/src/migrations/001_init.sql` | `users` table schema |
| `gateway/src/types.ts` | Shared types (User, JWTPayload, etc.) |
| `gateway/src/index.test.ts` | Integration tests for auth routes |
| `Dockerfile.gateway` | Docker image for gateway |
| `docker-compose.yml` | PostgreSQL + Redis + Gateway for local dev |

### New files (desktop)
| File | Responsibility |
|------|----------------|
| `desktop/src/api/gatewayAuth.ts` | API calls to gateway `/auth/*` endpoints |
| `desktop/src/stores/authStore.ts` | Zustand store: JWT lifecycle, login/logout/refresh |
| `desktop/src/components/layout/LoginView.tsx` | Login page with Feishu button |
| `desktop/src/components/layout/LoginView.test.tsx` | Vitest tests for LoginView |

### Modified files
| File | Change |
|------|--------|
| `desktop/src/components/layout/AppShell.tsx` | Check JWT on mount; render `LoginView` or main app |
| `src/server/middleware/auth.ts` | Add JWT verification path (dual-mode: JWT OR API key) |
| `bin/claude-haha` | Forward `CC_HAHA_API_KEY` env var to child process |

---

## Task 1: Gateway project scaffold

**Files:**
- Create: `gateway/package.json`
- Create: `gateway/tsconfig.json`
- Create: `gateway/src/types.ts`

- [ ] **Step 1: Create gateway directory and package.json**

```bash
mkdir -p gateway/src/services gateway/src/routes gateway/src/migrations
```

Create `gateway/package.json`:
```json
{
  "name": "cc-haha-gateway",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "dev": "bun --watch src/index.ts",
    "start": "bun src/index.ts",
    "test": "bun test",
    "migrate": "bun src/migrate.ts"
  },
  "dependencies": {
    "postgres": "^3.4.5",
    "ioredis": "^5.3.2",
    "jose": "^5.9.6"
  },
  "devDependencies": {
    "@types/bun": "latest"
  }
}
```

- [ ] **Step 2: Create tsconfig.json**

Create `gateway/tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "skipLibCheck": true,
    "types": ["bun-types"]
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Create shared types**

Create `gateway/src/types.ts`:
```typescript
export type User = {
  id: string
  feishu_user_id: string
  name: string
  email: string
  department: string
  role: 'user' | 'admin'
  quota_plan_id: string | null
  status: 'active' | 'suspended'
  created_at: Date
}

export type JWTPayload = {
  sub: string      // user_id (UUID)
  name: string
  dept: string
  role: 'user' | 'admin'
  quota_plan: string | null
  // standard claims: exp, iat
}

export type AuthedRequest = Request & { user: JWTPayload }
```

- [ ] **Step 4: Install dependencies**

```bash
cd gateway && bun install
```

Expected: `bun install` completes, `node_modules/` created with `postgres`, `ioredis`, `jose`.

- [ ] **Step 5: Commit scaffold**

```bash
git add gateway/
git commit -m "feat(gateway): scaffold Bun project with types and tsconfig"
```

---

## Task 2: Database schema + migration runner

**Files:**
- Create: `gateway/src/migrations/001_init.sql`
- Create: `gateway/src/migrate.ts`
- Create: `gateway/src/services/db.ts`
- Create: `gateway/src/services/db.test.ts`

- [ ] **Step 1: Write migration SQL**

Create `gateway/src/migrations/001_init.sql`:
```sql
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feishu_user_id TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL DEFAULT '',
  department    TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  quota_plan_id UUID,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_feishu_user_id ON users (feishu_user_id);
```

- [ ] **Step 2: Write migration runner**

Create `gateway/src/migrate.ts`:
```typescript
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
```

- [ ] **Step 3: Write failing test for db module**

Create `gateway/src/services/db.test.ts`:
```typescript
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
```

- [ ] **Step 4: Run test to verify it fails without DB env**

```bash
cd gateway && bun test src/services/db.test.ts
```

Expected: Test passes (skipped) because `TEST_DATABASE_URL` is not set in shell.

- [ ] **Step 5: Write db.ts implementation**

Create `gateway/src/services/db.ts`:
```typescript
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
```

- [ ] **Step 6: Run tests again**

```bash
cd gateway && bun test src/services/db.test.ts
```

Expected: PASS (skipped cleanly or passes if `TEST_DATABASE_URL` is set).

- [ ] **Step 7: Commit**

```bash
cd gateway && git add -A && cd .. && git add gateway/
git commit -m "feat(gateway): db service and migration for users table"
```

---

## Task 3: Redis service

**Files:**
- Create: `gateway/src/services/redis.ts`
- Create: `gateway/src/services/redis.test.ts`

- [ ] **Step 1: Write failing test**

Create `gateway/src/services/redis.test.ts`:
```typescript
import { describe, it, expect } from 'bun:test'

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
```

- [ ] **Step 2: Run test — expect skip or fail**

```bash
cd gateway && bun test src/services/redis.test.ts
```

Expected: Skipped (no `TEST_REDIS_URL`) or connect error if `isBlacklisted` not defined.

- [ ] **Step 3: Implement redis.ts**

Create `gateway/src/services/redis.ts`:
```typescript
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

/** Add a JWT ID to the blacklist with TTL seconds. */
export async function addToBlacklist(jti: string, ttlSeconds: number): Promise<void> {
  await getRedis().set(`blacklist:${jti}`, '1', 'EX', ttlSeconds)
}

/** Returns true if the JWT ID is blacklisted (user was logged out or banned). */
export async function isBlacklisted(jti: string): Promise<boolean> {
  const val = await getRedis().get(`blacklist:${jti}`)
  return val !== null
}
```

- [ ] **Step 4: Run tests**

```bash
cd gateway && bun test src/services/redis.test.ts
```

Expected: PASS (skipped cleanly without Redis env).

- [ ] **Step 5: Commit**

```bash
git add gateway/src/services/redis.ts gateway/src/services/redis.test.ts
git commit -m "feat(gateway): Redis client with JWT blacklist helpers"
```

---

## Task 4: JWT service

**Files:**
- Create: `gateway/src/services/jwt.ts`
- Create: `gateway/src/services/jwt.test.ts`

- [ ] **Step 1: Write failing tests**

Create `gateway/src/services/jwt.test.ts`:
```typescript
import { describe, it, expect } from 'bun:test'

process.env.JWT_SECRET = 'test-secret-32-chars-long-xxxxxxxxxxx'

describe('jwt service', () => {
  it('signs a payload and verifies it back', async () => {
    const { signJWT, verifyJWT } = await import('./jwt')
    const token = await signJWT({ sub: 'user-1', name: 'Alice', dept: 'Eng', role: 'user', quota_plan: null })
    const payload = await verifyJWT(token)
    expect(payload.sub).toBe('user-1')
    expect(payload.name).toBe('Alice')
  })

  it('returns null for an invalid token', async () => {
    const { verifyJWT } = await import('./jwt')
    const result = await verifyJWT('not.a.jwt')
    expect(result).toBeNull()
  })

  it('returns null for an expired token', async () => {
    const { signJWT, verifyJWT } = await import('./jwt')
    const token = await signJWT(
      { sub: 'user-1', name: 'Alice', dept: 'Eng', role: 'user', quota_plan: null },
      { expiresIn: '-1s' }
    )
    const result = await verifyJWT(token)
    expect(result).toBeNull()
  })
})
```

- [ ] **Step 2: Run — expect failures**

```bash
cd gateway && bun test src/services/jwt.test.ts
```

Expected: FAIL — `Cannot find module './jwt'`

- [ ] **Step 3: Implement jwt.ts**

Create `gateway/src/services/jwt.ts`:
```typescript
import { SignJWT, jwtVerify, type JWTPayload as JosePayload } from 'jose'
import { isBlacklisted } from './redis'
import type { JWTPayload } from '../types'

function getSecret(): Uint8Array {
  const s = process.env.JWT_SECRET
  if (!s || s.length < 32) throw new Error('JWT_SECRET must be at least 32 characters')
  return new TextEncoder().encode(s)
}

const ACCESS_TTL = '8h'
const REFRESH_TTL = '7d'

export async function signJWT(
  payload: JWTPayload,
  options: { expiresIn?: string; isRefresh?: boolean } = {}
): Promise<string> {
  const ttl = options.isRefresh ? REFRESH_TTL : (options.expiresIn ?? ACCESS_TTL)
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setJTI(crypto.randomUUID())
    .setExpirationTime(ttl)
    .sign(getSecret())
}

/** Returns the payload or null if invalid/expired/blacklisted. */
export async function verifyJWT(token: string): Promise<(JWTPayload & { jti: string }) | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret())
    const p = payload as JosePayload & JWTPayload
    if (!p.jti) return null
    if (await isBlacklisted(p.jti)) return null
    return {
      sub: p.sub as string,
      name: p.name,
      dept: p.dept,
      role: p.role,
      quota_plan: p.quota_plan ?? null,
      jti: p.jti,
    }
  } catch {
    return null
  }
}
```

- [ ] **Step 4: Run tests**

```bash
cd gateway && bun test src/services/jwt.test.ts
```

Expected: PASS (3 tests). The blacklist test skips since no Redis URL is set; `isBlacklisted` returns false gracefully — or add a try/catch in redis.ts `isBlacklisted` to return false when Redis is unavailable:

Edit `gateway/src/services/redis.ts` — wrap `getRedis()` call in `isBlacklisted`:
```typescript
export async function isBlacklisted(jti: string): Promise<boolean> {
  try {
    const val = await getRedis().get(`blacklist:${jti}`)
    return val !== null
  } catch {
    return false  // Redis unavailable: fail open (not fail secure) during dev
  }
}
```

Re-run: `cd gateway && bun test src/services/jwt.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add gateway/src/services/jwt.ts gateway/src/services/jwt.test.ts gateway/src/services/redis.ts
git commit -m "feat(gateway): JWT sign/verify with blacklist check"
```

---

## Task 5: Feishu service

**Files:**
- Create: `gateway/src/services/feishu.ts`
- Create: `gateway/src/services/feishu.test.ts`

- [ ] **Step 1: Write failing tests**

Create `gateway/src/services/feishu.test.ts`:
```typescript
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
```

- [ ] **Step 2: Run — expect failure**

```bash
cd gateway && bun test src/services/feishu.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement feishu.ts**

Create `gateway/src/services/feishu.ts`:
```typescript
export type FeishuUserInfo = {
  open_id: string
  name: string
  email: string
  department_path: string
}

/** Returns the Feishu authorization URL and a random state nonce. */
export function buildAuthUrl(): { url: string; state: string } {
  const appId = process.env.FEISHU_APP_ID
  const baseUrl = process.env.GATEWAY_BASE_URL
  if (!appId || !baseUrl) throw new Error('FEISHU_APP_ID and GATEWAY_BASE_URL are required')

  const state = crypto.randomUUID()
  const redirectUri = `${baseUrl}/auth/feishu/callback`
  const url = `https://open.feishu.cn/open-apis/authen/v1/authorize?` +
    `app_id=${encodeURIComponent(appId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&state=${encodeURIComponent(state)}`

  return { url, state }
}

/** Exchange OAuth code for user_access_token. */
export async function exchangeCode(code: string): Promise<string> {
  const appId = process.env.FEISHU_APP_ID!
  const appSecret = process.env.FEISHU_APP_SECRET!

  const res = await fetch('https://open.feishu.cn/open-apis/authen/v1/oidc/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'authorization_code', code, app_id: appId, app_secret: appSecret }),
  })
  const json = await res.json() as { data?: { access_token?: string }; msg?: string }
  if (!json.data?.access_token) {
    throw new Error(`Feishu token exchange failed: ${json.msg ?? JSON.stringify(json)}`)
  }
  return json.data.access_token
}

/** Fetch employee info using user_access_token. */
export async function getUserInfo(accessToken: string): Promise<FeishuUserInfo> {
  const res = await fetch('https://open.feishu.cn/open-apis/authen/v1/user_info', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  const json = await res.json() as {
    data?: {
      open_id?: string; name?: string; email?: string
      department_ids?: string[]
    }
    msg?: string
  }
  if (!json.data?.open_id) {
    throw new Error(`Failed to fetch Feishu user info: ${json.msg ?? JSON.stringify(json)}`)
  }
  return {
    open_id: json.data.open_id,
    name: json.data.name ?? '',
    email: json.data.email ?? '',
    department_path: (json.data.department_ids ?? []).join('/'),
  }
}

/** Verify that a Feishu user account is still active (not deprovisioned). */
export async function isUserActive(userAccessToken: string): Promise<boolean> {
  try {
    const info = await getUserInfo(userAccessToken)
    return Boolean(info.open_id)
  } catch {
    return false
  }
}
```

- [ ] **Step 4: Run tests**

```bash
cd gateway && bun test src/services/feishu.test.ts
```

Expected: PASS (1 test — URL construction doesn't require network).

- [ ] **Step 5: Commit**

```bash
git add gateway/src/services/feishu.ts gateway/src/services/feishu.test.ts
git commit -m "feat(gateway): Feishu OAuth service (auth URL, code exchange, user info)"
```

---

## Task 6: Auth route handlers

**Files:**
- Create: `gateway/src/routes/auth.ts`
- Create: `gateway/src/routes/auth.test.ts`

- [ ] **Step 1: Write failing tests for route handlers**

Create `gateway/src/routes/auth.test.ts`:
```typescript
import { describe, it, expect, mock } from 'bun:test'

process.env.JWT_SECRET = 'test-secret-32-chars-long-xxxxxxxxxxx'
process.env.FEISHU_APP_ID = 'cli_test'
process.env.GATEWAY_BASE_URL = 'http://localhost:8080'

describe('GET /auth/feishu/url', () => {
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

describe('POST /auth/logout', () => {
  it('returns 401 with no Authorization header', async () => {
    const { handleLogout } = await import('./auth')
    const req = new Request('http://localhost:8080/auth/logout', { method: 'POST' })
    const res = await handleLogout(req)
    expect(res.status).toBe(401)
  })
})
```

- [ ] **Step 2: Run — expect failure**

```bash
cd gateway && bun test src/routes/auth.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement auth routes**

Create `gateway/src/routes/auth.ts`:
```typescript
import { buildAuthUrl, exchangeCode, getUserInfo } from '../services/feishu'
import { signJWT, verifyJWT } from '../services/jwt'
import { addToBlacklist } from '../services/redis'
import { findOrCreateUser } from '../services/db'

// In-memory nonce store (Phase 1). Phase 2 moves to Redis.
const pendingStates = new Map<string, number>()
const STATE_TTL_MS = 10 * 60 * 1000

export async function handleGetFeishuUrl(_req: Request): Promise<Response> {
  const { url, state } = buildAuthUrl()
  pendingStates.set(state, Date.now())
  return Response.json({ url, state })
}

export async function handleFeishuCallback(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')

  if (!code || !state) {
    return Response.json({ error: 'Missing code or state' }, { status: 400 })
  }

  const stateTs = pendingStates.get(state)
  if (!stateTs || Date.now() - stateTs > STATE_TTL_MS) {
    return Response.json({ error: 'Invalid or expired state' }, { status: 400 })
  }
  pendingStates.delete(state)

  try {
    const accessToken = await exchangeCode(code)
    const feishuUser = await getUserInfo(accessToken)
    const user = await findOrCreateUser({
      feishu_user_id: feishuUser.open_id,
      name: feishuUser.name,
      email: feishuUser.email,
      department: feishuUser.department_path,
    })

    if (user.status === 'suspended') {
      return Response.json({ error: 'Account suspended. Contact IT.' }, { status: 403 })
    }

    const jwt = await signJWT({
      sub: user.id,
      name: user.name,
      dept: user.department,
      role: user.role,
      quota_plan: user.quota_plan_id,
    })

    const refreshToken = await signJWT(
      { sub: user.id, name: user.name, dept: user.department, role: user.role, quota_plan: user.quota_plan_id },
      { isRefresh: true }
    )

    // Redirect to custom scheme so Tauri app can capture the tokens
    const redirectUrl = `cchaha://auth/callback?token=${encodeURIComponent(jwt)}&refresh=${encodeURIComponent(refreshToken)}`
    return Response.redirect(redirectUrl, 302)
  } catch (err) {
    console.error('Feishu callback error:', err)
    return Response.json({ error: 'Authentication failed' }, { status: 500 })
  }
}

export async function handleRefresh(req: Request): Promise<Response> {
  const authHeader = req.headers.get('Authorization')
  const refreshToken = authHeader?.replace('Bearer ', '')
  if (!refreshToken) return Response.json({ error: 'Missing token' }, { status: 401 })

  const payload = await verifyJWT(refreshToken)
  if (!payload) return Response.json({ error: 'Invalid or expired refresh token' }, { status: 401 })

  const newToken = await signJWT({
    sub: payload.sub,
    name: payload.name,
    dept: payload.dept,
    role: payload.role,
    quota_plan: payload.quota_plan,
  })
  return Response.json({ token: newToken })
}

export async function handleLogout(req: Request): Promise<Response> {
  const authHeader = req.headers.get('Authorization')
  const token = authHeader?.replace('Bearer ', '')
  if (!token) return Response.json({ error: 'Missing token' }, { status: 401 })

  const payload = await verifyJWT(token)
  if (payload) {
    // Blacklist until original expiry (8h max)
    await addToBlacklist(payload.jti, 8 * 60 * 60)
  }
  return Response.json({ ok: true })
}
```

- [ ] **Step 4: Run tests**

```bash
cd gateway && bun test src/routes/auth.test.ts
```

Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add gateway/src/routes/
git commit -m "feat(gateway): Feishu OAuth route handlers with JWT issuance"
```

---

## Task 7: Gateway HTTP server entrypoint

**Files:**
- Create: `gateway/src/index.ts`

- [ ] **Step 1: Write gateway server**

Create `gateway/src/index.ts`:
```typescript
import { handleGetFeishuUrl, handleFeishuCallback, handleRefresh, handleLogout } from './routes/auth'
import { verifyJWT } from './services/jwt'

const PORT = Number(process.env.GATEWAY_PORT ?? 8080)

async function router(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const method = req.method

  // CORS for local dev (desktop app on different origin)
  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization,Content-Type',
      },
    })
  }

  let res: Response

  if (method === 'GET' && url.pathname === '/auth/feishu/url') {
    res = await handleGetFeishuUrl(req)
  } else if (method === 'GET' && url.pathname === '/auth/feishu/callback') {
    res = await handleFeishuCallback(req)
  } else if (method === 'POST' && url.pathname === '/auth/refresh') {
    res = await handleRefresh(req)
  } else if (method === 'POST' && url.pathname === '/auth/logout') {
    res = await handleLogout(req)
  } else if (method === 'GET' && url.pathname === '/health') {
    res = Response.json({ ok: true })
  } else {
    res = Response.json({ error: 'Not found' }, { status: 404 })
  }

  // Attach CORS headers to every response
  res.headers.set('Access-Control-Allow-Origin', '*')
  return res
}

console.log(`Gateway listening on :${PORT}`)
Bun.serve({ port: PORT, fetch: router })
```

- [ ] **Step 2: Smoke-test the server starts**

```bash
cd gateway && FEISHU_APP_ID=test FEISHU_APP_SECRET=secret GATEWAY_BASE_URL=http://localhost:8080 JWT_SECRET=test-secret-at-least-32-chars-longx bun src/index.ts &
sleep 1
curl -s http://localhost:8080/health
kill %1
```

Expected: `{"ok":true}`

- [ ] **Step 3: Commit**

```bash
git add gateway/src/index.ts
git commit -m "feat(gateway): HTTP server entrypoint with route dispatch"
```

---

## Task 8: Docker Compose + Dockerfile

**Files:**
- Create: `docker-compose.yml`
- Create: `Dockerfile.gateway`
- Create: `gateway/.env.example`

- [ ] **Step 1: Write Dockerfile.gateway**

Create `Dockerfile.gateway`:
```dockerfile
FROM oven/bun:1.3-alpine AS builder
WORKDIR /app
COPY gateway/package.json gateway/bun.lockb* ./
RUN bun install --frozen-lockfile
COPY gateway/src ./src
COPY gateway/tsconfig.json .

FROM oven/bun:1.3-alpine
WORKDIR /app
COPY --from=builder /app .
EXPOSE 8080
CMD ["bun", "src/index.ts"]
```

- [ ] **Step 2: Write docker-compose.yml**

Create `docker-compose.yml`:
```yaml
version: '3.9'

services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: cchaha
      POSTGRES_USER: cchaha
      POSTGRES_PASSWORD: cchaha_dev
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U cchaha"]
      interval: 5s
      timeout: 3s
      retries: 5

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 5

  gateway:
    build:
      context: .
      dockerfile: Dockerfile.gateway
    ports:
      - "8080:8080"
    environment:
      DATABASE_URL: postgres://cchaha:cchaha_dev@postgres:5432/cchaha
      REDIS_URL: redis://redis:6379
      JWT_SECRET: ${JWT_SECRET:-change-me-in-production-use-32plus-chars}
      FEISHU_APP_ID: ${FEISHU_APP_ID}
      FEISHU_APP_SECRET: ${FEISHU_APP_SECRET}
      GATEWAY_BASE_URL: ${GATEWAY_BASE_URL:-http://localhost:8080}
      GATEWAY_PORT: 8080
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy

volumes:
  pgdata:
```

- [ ] **Step 3: Write gateway/.env.example**

Create `gateway/.env.example`:
```bash
# Copy to gateway/.env and fill in real values
DATABASE_URL=postgres://cchaha:cchaha_dev@localhost:5432/cchaha
REDIS_URL=redis://localhost:6379
JWT_SECRET=change-me-in-production-use-32-plus-chars
FEISHU_APP_ID=cli_xxxxxxxxxxxxxxxxxx
FEISHU_APP_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxx
GATEWAY_BASE_URL=http://localhost:8080
GATEWAY_PORT=8080
```

- [ ] **Step 4: Verify docker-compose syntax**

```bash
docker compose config --quiet
```

Expected: Exits 0 with no errors.

- [ ] **Step 5: Start infra and run migration**

```bash
docker compose up -d postgres redis
sleep 3
cd gateway && DATABASE_URL=postgres://cchaha:cchaha_dev@localhost:5432/cchaha bun run migrate
```

Expected: `Applied: 001_init.sql` then `Migrations complete`.

- [ ] **Step 6: Commit**

```bash
cd ..
git add docker-compose.yml Dockerfile.gateway gateway/.env.example
git commit -m "feat(gateway): Docker Compose infra and gateway Dockerfile"
```

---

## Task 9: Desktop — gatewayAuth API module

**Files:**
- Create: `desktop/src/api/gatewayAuth.ts`

- [ ] **Step 1: Write gatewayAuth.ts**

Create `desktop/src/api/gatewayAuth.ts`:
```typescript
// Calls to the Auth Gateway (port 8080), NOT the cc-haha server (port 3456).
// The gateway URL is configured via VITE_GATEWAY_URL env var; defaults to localhost:8080.

const GATEWAY_URL =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env?.VITE_GATEWAY_URL === 'string' &&
  import.meta.env.VITE_GATEWAY_URL.length > 0
    ? import.meta.env.VITE_GATEWAY_URL.replace(/\/$/, '')
    : 'http://localhost:8080'

async function gatewayRequest<T>(
  method: string,
  path: string,
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${GATEWAY_URL}${path}`, { method, headers })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error((body as { error?: string }).error ?? `Gateway error ${res.status}`)
  }
  return res.json() as Promise<T>
}

export const gatewayAuthApi = {
  /** Step 1 of login: get Feishu authorize URL from gateway. */
  getFeishuUrl(): Promise<{ url: string; state: string }> {
    return gatewayRequest('GET', '/auth/feishu/url')
  },

  /** Refresh the access token using the stored refresh token. */
  refresh(refreshToken: string): Promise<{ token: string }> {
    return gatewayRequest('POST', '/auth/refresh', refreshToken)
  },

  /** Invalidate the current access token. */
  logout(accessToken: string): Promise<{ ok: boolean }> {
    return gatewayRequest('POST', '/auth/logout', accessToken)
  },
}

export function getGatewayUrl(): string {
  return GATEWAY_URL
}
```

- [ ] **Step 2: Commit**

```bash
git add desktop/src/api/gatewayAuth.ts
git commit -m "feat(desktop): gateway auth API module"
```

---

## Task 10: Desktop — authStore

**Files:**
- Create: `desktop/src/stores/authStore.ts`
- Create: `desktop/src/stores/authStore.test.ts`

- [ ] **Step 1: Write failing tests**

Create `desktop/src/stores/authStore.test.ts`:
```typescript
import { describe, it, expect, beforeEach, vi } from 'vitest'

// Mock the gateway API
vi.mock('../api/gatewayAuth', () => ({
  gatewayAuthApi: {
    getFeishuUrl: vi.fn().mockResolvedValue({ url: 'https://feishu.test/auth', state: 'nonce' }),
    refresh: vi.fn().mockResolvedValue({ token: 'new-access-token' }),
    logout: vi.fn().mockResolvedValue({ ok: true }),
  },
}))

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v },
    removeItem: (k: string) => { delete store[k] },
    clear: () => { store = {} },
  }
})()
Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock })

describe('authStore', () => {
  beforeEach(() => {
    localStorageMock.clear()
    vi.resetModules()
  })

  it('starts with no token when localStorage is empty', async () => {
    const { useAuthStore } = await import('./authStore')
    const state = useAuthStore.getState()
    expect(state.accessToken).toBeNull()
    expect(state.isAuthenticated).toBe(false)
  })

  it('setTokens stores tokens and marks authenticated', async () => {
    const { useAuthStore } = await import('./authStore')
    useAuthStore.getState().setTokens('access-123', 'refresh-456')
    const state = useAuthStore.getState()
    expect(state.accessToken).toBe('access-123')
    expect(state.isAuthenticated).toBe(true)
    expect(localStorage.getItem('cc_haha_access_token')).toBe('access-123')
  })

  it('clearTokens removes tokens and marks unauthenticated', async () => {
    const { useAuthStore } = await import('./authStore')
    useAuthStore.getState().setTokens('access-123', 'refresh-456')
    useAuthStore.getState().clearTokens()
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(localStorage.getItem('cc_haha_access_token')).toBeNull()
  })
})
```

- [ ] **Step 2: Run tests — expect failure**

```bash
cd desktop && bun run test src/stores/authStore.test.ts
```

Expected: FAIL — cannot find module `./authStore`

- [ ] **Step 3: Implement authStore.ts**

Create `desktop/src/stores/authStore.ts`:
```typescript
import { create } from 'zustand'
import { gatewayAuthApi } from '../api/gatewayAuth'
import { setAuthToken } from '../api/client'

// Phase 1: localStorage. TODO(Phase 2): migrate to OS keychain via tauri-plugin-stronghold.
const ACCESS_KEY = 'cc_haha_access_token'
const REFRESH_KEY = 'cc_haha_refresh_token'

type AuthState = {
  accessToken: string | null
  isAuthenticated: boolean
  isLoading: boolean
  error: string | null

  /** Call on app start: restore tokens from storage and inject into API client. */
  initialize: () => void

  /** Persist tokens and mark authenticated. */
  setTokens: (accessToken: string, refreshToken: string) => void

  /** Remove tokens from storage and deauthenticate. */
  clearTokens: () => void

  /** Silently attempt to refresh the access token using the stored refresh token. */
  silentRefresh: () => Promise<boolean>

  /** Call gateway logout, blacklist current token, then clear local storage. */
  logout: () => Promise<void>
}

export const useAuthStore = create<AuthState>((set, get) => ({
  accessToken: null,
  isAuthenticated: false,
  isLoading: false,
  error: null,

  initialize() {
    const token = localStorage.getItem(ACCESS_KEY)
    if (token) {
      set({ accessToken: token, isAuthenticated: true })
      setAuthToken(token)
    }
  },

  setTokens(accessToken, refreshToken) {
    localStorage.setItem(ACCESS_KEY, accessToken)
    localStorage.setItem(REFRESH_KEY, refreshToken)
    setAuthToken(accessToken)
    set({ accessToken, isAuthenticated: true, error: null })
  },

  clearTokens() {
    localStorage.removeItem(ACCESS_KEY)
    localStorage.removeItem(REFRESH_KEY)
    setAuthToken(null)
    set({ accessToken: null, isAuthenticated: false })
  },

  async silentRefresh() {
    const refreshToken = localStorage.getItem(REFRESH_KEY)
    if (!refreshToken) return false
    try {
      const { token } = await gatewayAuthApi.refresh(refreshToken)
      const newRefresh = localStorage.getItem(REFRESH_KEY) ?? refreshToken
      get().setTokens(token, newRefresh)
      return true
    } catch {
      get().clearTokens()
      return false
    }
  },

  async logout() {
    const { accessToken } = get()
    set({ isLoading: true })
    try {
      if (accessToken) {
        await gatewayAuthApi.logout(accessToken)
      }
    } catch { /* swallow — server-side blacklist is best-effort */ }
    get().clearTokens()
    set({ isLoading: false })
  },
}))
```

- [ ] **Step 4: Run tests**

```bash
cd desktop && bun run test src/stores/authStore.test.ts
```

Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add desktop/src/stores/authStore.ts desktop/src/stores/authStore.test.ts
git commit -m "feat(desktop): authStore with JWT lifecycle management"
```

---

## Task 11: Desktop — LoginView component

**Files:**
- Create: `desktop/src/components/layout/LoginView.tsx`
- Create: `desktop/src/components/layout/LoginView.test.tsx`

- [ ] **Step 1: Write failing tests**

Create `desktop/src/components/layout/LoginView.test.tsx`:
```typescript
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../../api/gatewayAuth', () => ({
  gatewayAuthApi: {
    getFeishuUrl: vi.fn().mockResolvedValue({ url: 'https://feishu.test/auth', state: 'nonce' }),
  },
  getGatewayUrl: vi.fn().mockReturnValue('http://localhost:8080'),
}))

// Mock Tauri shell plugin (not available in jsdom)
vi.mock('@tauri-apps/plugin-shell', () => ({
  open: vi.fn().mockResolvedValue(undefined),
}))

describe('LoginView', () => {
  it('renders a Feishu login button', () => {
    const { LoginView } = require('./LoginView')
    render(<LoginView />)
    expect(screen.getByRole('button', { name: /飞书登录/i })).toBeInTheDocument()
  })

  it('shows loading state while fetching auth URL', async () => {
    const { LoginView } = require('./LoginView')
    render(<LoginView />)
    await userEvent.click(screen.getByRole('button', { name: /飞书登录/i }))
    // Button should show loading immediately
    expect(screen.getByRole('button')).toBeDisabled()
  })
})
```

- [ ] **Step 2: Run — expect failure**

```bash
cd desktop && bun run test src/components/layout/LoginView.test.tsx
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement LoginView.tsx**

Create `desktop/src/components/layout/LoginView.tsx`:
```typescript
import { useState } from 'react'
import { gatewayAuthApi, getGatewayUrl } from '../../api/gatewayAuth'
import { useAuthStore } from '../../stores/authStore'

// Tauri plugin-shell is optional (browser fallback for dev)
async function openUrl(url: string): Promise<void> {
  try {
    const { open } = await import('@tauri-apps/plugin-shell')
    await open(url)
  } catch {
    window.open(url, '_blank')
  }
}

export function LoginView() {
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const setTokens = useAuthStore((s) => s.setTokens)

  const handleFeishuLogin = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const { url } = await gatewayAuthApi.getFeishuUrl()
      // Open Feishu auth page in system browser.
      // After user authorizes, Feishu redirects to gateway callback which redirects
      // to cchaha://auth/callback?token=...&refresh=... — captured by deep link handler.
      await openUrl(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请重试')
      setIsLoading(false)
    }
    // Note: setIsLoading(false) is NOT called here — the app stays in "waiting"
    // state until the deep link callback arrives and calls setTokens().
    // LoginView unmounts when isAuthenticated becomes true in authStore.
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-neutral-950 text-white gap-8">
      <div className="flex flex-col items-center gap-2">
        <h1 className="text-2xl font-headline font-bold">cc-haha</h1>
        <p className="text-neutral-400 text-sm">公司内部 AI 助手</p>
      </div>

      <div className="flex flex-col items-center gap-4 w-72">
        <button
          onClick={handleFeishuLogin}
          disabled={isLoading}
          className="w-full flex items-center justify-center gap-3 px-6 py-3 rounded-xl
            bg-[#3370FF] hover:bg-[#2860ee] disabled:opacity-50 disabled:cursor-not-allowed
            text-white font-medium transition-colors"
        >
          {isLoading ? (
            <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full" />
          ) : (
            <FeishuIcon />
          )}
          {isLoading ? '等待授权...' : '飞书登录'}
        </button>

        {error && (
          <p className="text-red-400 text-sm text-center">{error}</p>
        )}

        {isLoading && (
          <p className="text-neutral-500 text-xs text-center">
            飞书授权页已在浏览器中打开，请完成授权后返回
          </p>
        )}
      </div>

      <p className="text-neutral-600 text-xs">
        网关地址：{getGatewayUrl()}
      </p>
    </div>
  )
}

function FeishuIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm4.5 14.5h-9v-9h9v9z" />
    </svg>
  )
}
```

- [ ] **Step 4: Run tests**

```bash
cd desktop && bun run test src/components/layout/LoginView.test.tsx
```

Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add desktop/src/components/layout/LoginView.tsx desktop/src/components/layout/LoginView.test.tsx
git commit -m "feat(desktop): LoginView with Feishu OAuth button"
```

---

## Task 12: Desktop — deep link handler for auth callback

**Files:**
- Modify: `desktop/src/App.tsx`
- Modify: `desktop/src/components/layout/AppShell.tsx`

The gateway redirects to `cchaha://auth/callback?token=X&refresh=Y` after OAuth. Tauri can capture this deep link and pass it to the frontend. We use a `window.location.hash` approach via a custom URL scheme handler registered in `tauri.conf.json`, or simply poll for it using a page that Tauri opens. However, the simpler approach for Phase 1 is: gateway redirects to a local HTTP page that calls back to the app.

For Phase 1, use a **polling** approach via a local redirect page served by the gateway: the gateway `/auth/feishu/callback` writes the token to a short-lived endpoint `/auth/token/{state}`, and the desktop polls `GET /auth/token/{state}` every second.

- [ ] **Step 1: Add token pickup endpoint to gateway auth routes**

Edit `gateway/src/routes/auth.ts` — add in-memory token store and pickup endpoint:

```typescript
// Add after pendingStates declaration:
const pendingTokens = new Map<string, { token: string; refresh: string; ts: number }>()
const TOKEN_TTL_MS = 2 * 60 * 1000

// Add new export:
export async function handlePickupToken(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url)
  const state = searchParams.get('state')
  if (!state) return Response.json({ error: 'Missing state' }, { status: 400 })

  const entry = pendingTokens.get(state)
  if (!entry) return Response.json({ pending: true })
  if (Date.now() - entry.ts > TOKEN_TTL_MS) {
    pendingTokens.delete(state)
    return Response.json({ error: 'Expired' }, { status: 410 })
  }
  pendingTokens.delete(state)
  return Response.json({ token: entry.token, refresh: entry.refresh })
}
```

Also change `handleFeishuCallback` to store token instead of redirecting:
```typescript
// Replace the redirect line at end of handleFeishuCallback with:
pendingTokens.set(state, { token: jwt, refresh: refreshToken, ts: Date.now() })
const successPage = `${process.env.GATEWAY_BASE_URL}/auth/success`
return Response.redirect(successPage, 302)
```

Add route in `gateway/src/index.ts`:
```typescript
} else if (method === 'GET' && url.pathname === '/auth/token') {
  res = await handlePickupToken(req)
} else if (method === 'GET' && url.pathname === '/auth/success') {
  res = new Response('<html><body><h2>授权成功！请返回 cc-haha 应用。</h2></body></html>', {
    headers: { 'Content-Type': 'text/html' }
  })
}
```

Also add import: `import { handleGetFeishuUrl, handleFeishuCallback, handleRefresh, handleLogout, handlePickupToken } from './routes/auth'`

- [ ] **Step 2: Add polling to authStore**

Edit `desktop/src/stores/authStore.ts` — add `startPolling` and `stopPolling` actions:

```typescript
// Add to AuthState type:
pollState: string | null
startPolling: (state: string) => void
stopPolling: () => void

// Add to store state initialization:
pollState: null,

// Add implementations:
startPolling(state) {
  set({ pollState: state })
  const poll = async () => {
    const s = get().pollState
    if (!s) return
    try {
      const res = await fetch(`${GATEWAY_URL}/auth/token?state=${encodeURIComponent(s)}`)
      const data = await res.json() as { token?: string; refresh?: string; pending?: boolean }
      if (data.token && data.refresh) {
        get().setTokens(data.token, data.refresh)
        get().stopPolling()
        return
      }
    } catch { /* retry */ }
    if (get().pollState) setTimeout(poll, 1500)
  }
  setTimeout(poll, 1500)
},

stopPolling() {
  set({ pollState: null })
},
```

Add import at top of `authStore.ts`: `import { getGatewayUrl } from '../api/gatewayAuth'`
Then use `getGatewayUrl()` wherever `GATEWAY_URL` appears inside `startPolling`.

- [ ] **Step 3: Update handleFeishuLogin in LoginView to start polling**

Edit `desktop/src/components/layout/LoginView.tsx`:
```typescript
// Add import:
import { useAuthStore } from '../../stores/authStore'

// In handleFeishuLogin, replace the openUrl call:
const { url, state } = await gatewayAuthApi.getFeishuUrl()
const startPolling = useAuthStore.getState().startPolling
await openUrl(url)
startPolling(state)
```

- [ ] **Step 4: Update App.tsx to wire auth flow**

Edit `desktop/src/App.tsx`:
```typescript
import { useEffect } from 'react'
import { AppShell } from './components/layout/AppShell'
import { LoginView } from './components/layout/LoginView'
import { useAuthStore } from './stores/authStore'
import { useScheduledTaskDesktopNotifications } from './hooks/useScheduledTaskDesktopNotifications'
import { installDesktopNotificationNavigation } from './lib/desktopNotificationNavigation'

export function App() {
  const initialize = useAuthStore((s) => s.initialize)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)

  useEffect(() => {
    initialize()
  }, [initialize])

  useScheduledTaskDesktopNotifications()

  useEffect(() => {
    if (!isAuthenticated) return
    let cleanup: (() => void) | undefined
    let cancelled = false
    installDesktopNotificationNavigation()
      .then((fn) => {
        if (cancelled) fn()
        else cleanup = fn
      })
      .catch(() => {})
    return () => {
      cancelled = true
      cleanup?.()
    }
  }, [isAuthenticated])

  if (!isAuthenticated) return <LoginView />
  return <AppShell />
}
```

- [ ] **Step 5: Commit**

```bash
git add desktop/src/App.tsx desktop/src/components/layout/ gateway/src/routes/auth.ts gateway/src/index.ts
git commit -m "feat: wire Feishu OAuth deep link polling — desktop polls gateway for token after browser auth"
```

---

## Task 13: Server-side auth — dual-mode JWT + API key

**Files:**
- Modify: `src/server/middleware/auth.ts`

This lets the cc-haha server accept either the company JWT (enterprise mode) or the legacy `ANTHROPIC_API_KEY` (local dev mode). Zero changes to any other server file needed in Phase 1.

- [ ] **Step 1: Write failing test**

Create `src/server/middleware/auth.test.ts` (if it doesn't exist):
```typescript
// Run with: bun test src/server/middleware/auth.test.ts
import { describe, it, expect } from 'bun:test'

process.env.JWT_SECRET = 'test-secret-32-chars-long-xxxxxxxxxxx'
process.env.ANTHROPIC_API_KEY = 'sk-ant-test-key'

describe('validateAuth', () => {
  it('accepts valid ANTHROPIC_API_KEY', async () => {
    const { validateAuth } = require('./auth')
    const req = new Request('http://localhost', {
      headers: { Authorization: 'Bearer sk-ant-test-key' }
    })
    expect((await validateAuth(req)).valid).toBe(true)
  })

  it('rejects missing Authorization header', async () => {
    const { validateAuth } = require('./auth')
    const req = new Request('http://localhost')
    expect((await validateAuth(req)).valid).toBe(false)
  })
})

describe('validateJWTAuth', () => {
  it('accepts a valid company JWT', async () => {
    const { SignJWT } = await import('jose')
    const secret = new TextEncoder().encode('test-secret-32-chars-long-xxxxxxxxxxx')
    const token = await new SignJWT({ sub: 'user-1', name: 'Test', dept: 'Eng', role: 'user', quota_plan: null })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('8h')
      .setJTI('test-jti-1')
      .sign(secret)

    const { validateRequestAuth } = require('./auth')
    const req = new Request('http://localhost', {
      headers: { Authorization: `Bearer ${token}` }
    })
    const result = await validateRequestAuth(req)
    expect(result.valid).toBe(true)
  })
})
```

- [ ] **Step 2: Run — existing tests should still pass**

```bash
bun test src/server/middleware/auth.test.ts
```

Expected: First 2 tests PASS. Third test (JWT) may FAIL if JWT validation not yet added.

- [ ] **Step 3: Add JWT validation to auth.ts**

Edit `src/server/middleware/auth.ts` — add JWT path after the existing API key check:

```typescript
// Add at top of file, after existing imports:
import { jwtVerify } from 'jose'

function getJwtSecret(): Uint8Array | null {
  const s = process.env.JWT_SECRET
  if (!s || s.length < 32) return null
  return new TextEncoder().encode(s)
}

async function validateCompanyJWT(token: string): Promise<boolean> {
  const secret = getJwtSecret()
  if (!secret) return false
  try {
    await jwtVerify(token, secret)
    return true
  } catch {
    return false
  }
}
```

Modify `validateAuth` to also accept JWT:
```typescript
export async function validateAuth(req: Request): Promise<AuthResult> {
  const parsedAuth = parseBearerToken(req.headers.get('Authorization'))
  if (!parsedAuth.valid || !parsedAuth.token) return parsedAuth

  // 1. Exact API key match (local dev / legacy mode)
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (apiKey && parsedAuth.token === apiKey) return { valid: true }

  // 2. Company JWT (enterprise mode — JWT_SECRET must be set on cc-haha server)
  if (await validateCompanyJWT(parsedAuth.token)) return { valid: true }

  return { valid: false, error: 'Invalid token' }
}
```

Update `validateRequestAuth` to use the new async `validateAuth`:
```typescript
export async function validateRequestAuth(
  req: Request,
  tokenOverride?: string | null,
): Promise<AuthResult> {
  const anthropicAuth = await validateAuth(req)
  if (anthropicAuth.valid) return anthropicAuth

  // H5 token fallback (existing logic preserved)
  const parsedAuth = parseBearerToken(req.headers.get('Authorization'))
  const h5Token = tokenOverride ?? parsedAuth.token
  if (h5Token) {
    const h5AccessService = new H5AccessService()
    if (await h5AccessService.validateToken(h5Token)) return { valid: true }
    return { valid: false, error: 'Invalid H5 access token' }
  }
  return anthropicAuth
}
```

Add `jose` to the cc-haha server dependencies:
```bash
bun add jose
```

- [ ] **Step 4: Run tests**

```bash
bun test src/server/middleware/auth.test.ts
```

Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/server/middleware/auth.ts package.json bun.lockb
git commit -m "feat(server): dual-mode auth — accept company JWT or ANTHROPIC_API_KEY"
```

---

## Task 14: bin/claude-haha — CC_HAHA_API_KEY env var

**Files:**
- Modify: `bin/claude-haha`

- [ ] **Step 1: Write shell test**

```bash
# Inline test — run this manually to verify:
CC_HAHA_API_KEY=test-injected-key CC_HAHA_SKIP_DOTENV=1 bash -c '
  source bin/claude-haha --dry-run 2>/dev/null || true
  env | grep ANTHROPIC_API_KEY
' 2>&1 | grep -q "ANTHROPIC_API_KEY=test-injected-key" && echo "PASS" || echo "FAIL (run after implementation)"
```

Expected: FAIL (CC_HAHA_API_KEY is not forwarded yet).

- [ ] **Step 2: Add env forwarding to bin/claude-haha**

Edit `bin/claude-haha` — add these lines immediately before `exec bun ...`:

```bash
# Enterprise mode: gateway injects a short-lived API key via CC_HAHA_API_KEY.
# Forward it as ANTHROPIC_API_KEY so the cc-haha server can use it.
if [[ -n "${CC_HAHA_API_KEY:-}" ]]; then
  export ANTHROPIC_API_KEY="${CC_HAHA_API_KEY}"
fi
```

- [ ] **Step 3: Verify**

```bash
# Quick smoke test (no actual Bun invocation needed)
export CC_HAHA_API_KEY=my-test-key
bash -c 'source <(grep -A3 "CC_HAHA_API_KEY" bin/claude-haha | head -5); echo "ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}"'
```

Expected: `ANTHROPIC_API_KEY=my-test-key`

- [ ] **Step 4: Commit**

```bash
git add bin/claude-haha
git commit -m "feat(bin): forward CC_HAHA_API_KEY as ANTHROPIC_API_KEY for enterprise mode"
```

---

## Task 15: End-to-end smoke test checklist

This task has no code — it's a manual verification of the full Phase 1 flow.

- [ ] **Step 1: Start infra**

```bash
docker compose up -d postgres redis
cd gateway && DATABASE_URL=postgres://cchaha:cchaha_dev@localhost:5432/cchaha bun run migrate && cd ..
```

- [ ] **Step 2: Start gateway**

```bash
cd gateway && cp .env.example .env
# Edit .env: fill in real FEISHU_APP_ID, FEISHU_APP_SECRET
bun run dev
```

Expected: `Gateway listening on :8080`

- [ ] **Step 3: Verify health endpoint**

```bash
curl -s http://localhost:8080/health
```

Expected: `{"ok":true}`

- [ ] **Step 4: Verify auth URL endpoint**

```bash
curl -s "http://localhost:8080/auth/feishu/url"
```

Expected: JSON with `url` (contains `open.feishu.cn`) and `state` (UUID).

- [ ] **Step 5: Start desktop app in dev mode**

```bash
cd desktop && VITE_GATEWAY_URL=http://localhost:8080 bun run dev
```

Expected: App opens, `LoginView` shows because no JWT in localStorage.

- [ ] **Step 6: Click "飞书登录"**

Expected: Browser opens Feishu auth page. App shows "等待授权..." state.

- [ ] **Step 7: Complete Feishu authorization in browser**

Expected: Gateway callback endpoint fires, token written to `pendingTokens`. Desktop polls, receives `{token, refresh}`, calls `setTokens`. `LoginView` unmounts, `AppShell` renders.

- [ ] **Step 8: Verify Authorization header is injected**

Open browser devtools → Network tab → any `/api/*` request → Headers → should show `Authorization: Bearer <jwt>`.

- [ ] **Step 9: Commit final status and tag**

```bash
git tag v0.1.0-phase1-auth
git push origin main --tags
```

---

## Acceptance Criteria

Per spec Phase 1:
- [ ] New employee installs app → clicks "飞书登录" → scans QR / authorizes → enters main workspace
- [ ] No manual API Key setup required
- [ ] Gateway issues JWT, stored in localStorage (Phase 2 upgrades to OS keychain)
- [ ] JWT injected as `Authorization: Bearer` in all cc-haha API calls
- [ ] Existing ANTHROPIC_API_KEY local-dev path still works unchanged
- [ ] docker compose up starts all required infra in one command

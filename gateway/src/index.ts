import { handleGetFeishuUrl, handleFeishuCallback, handleRefresh, handleLogout, handlePickupToken } from './routes/auth'
import { verifyJWT } from './services/jwt'
import { getDb } from './services/db'

const PORT = Number(process.env.GATEWAY_PORT ?? 8080)

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type',
}

function withCors(res: Response): Response {
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: { ...Object.fromEntries(res.headers.entries()), ...CORS_HEADERS },
  })
}

async function router(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const method = req.method

  // CORS preflight
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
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
  } else if (method === 'GET' && url.pathname === '/auth/token') {
    res = await handlePickupToken(req)
  } else if (method === 'GET' && url.pathname === '/auth/success') {
    res = new Response(
      '<html><body style="font-family:sans-serif;text-align:center;padding:40px"><h2>授权成功！</h2><p>请返回 cc-haha 应用。</p></body></html>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    )
  } else if (method === 'GET' && url.pathname === '/api/me') {
    res = await handleGetMe(req)
  } else if (method === 'GET' && url.pathname === '/health') {
    res = Response.json({ ok: true })
  } else {
    res = Response.json({ error: 'Not found' }, { status: 404 })
  }

  // Attach CORS headers to all responses
  return withCors(res)
}

async function handleGetMe(req: Request): Promise<Response> {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '')
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const payload = await verifyJWT(token)
  if (!payload || payload.type !== 'access') {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = getDb()
  const rows = await db<import('./types').User[]>`
    SELECT id, name, email, department, avatar_url, role, quota_plan_id
    FROM users WHERE id = ${payload.sub}
  `
  if (!rows[0]) return Response.json({ error: 'User not found' }, { status: 404 })

  const u = rows[0]
  return Response.json({
    id: u.id,
    name: u.name,
    email: u.email,
    department: u.department,
    avatarUrl: u.avatar_url,
    role: u.role,
  })
}

console.log(`Gateway listening on 0.0.0.0:${PORT}`)
Bun.serve({ port: PORT, hostname: '0.0.0.0', fetch: router })

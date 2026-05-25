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
  const appId = process.env.FEISHU_APP_ID
  const appSecret = process.env.FEISHU_APP_SECRET
  if (!appId || !appSecret) throw new Error('FEISHU_APP_ID and FEISHU_APP_SECRET are required')

  const res = await fetch('https://open.feishu.cn/open-apis/authen/v1/oidc/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'authorization_code', code, app_id: appId, app_secret: appSecret }),
  })
  if (!res.ok) {
    throw new Error(`Feishu token exchange HTTP error: ${res.status} ${res.statusText}`)
  }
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
  if (!res.ok) {
    throw new Error(`Feishu user_info HTTP error: ${res.status} ${res.statusText}`)
  }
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
    await getUserInfo(userAccessToken)
    return true
  } catch {
    return false
  }
}

export type FeishuUserInfo = {
  open_id: string
  name: string
  email: string
  department_path: string
  avatar_url: string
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

/** Fetch tenant_access_token using App ID + App Secret. */
async function getTenantAccessToken(): Promise<string> {
  const appId = process.env.FEISHU_APP_ID
  const appSecret = process.env.FEISHU_APP_SECRET
  if (!appId || !appSecret) throw new Error('FEISHU_APP_ID and FEISHU_APP_SECRET are required')

  const res = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  })
  if (!res.ok) throw new Error(`Feishu tenant token HTTP error: ${res.status}`)
  const json = await res.json() as { tenant_access_token?: string; msg?: string; code?: number }
  if (!json.tenant_access_token) {
    throw new Error(`Feishu tenant token failed: ${json.msg ?? JSON.stringify(json)}`)
  }
  return json.tenant_access_token
}

/** Exchange OAuth code for user_access_token. */
export async function exchangeCode(code: string): Promise<string> {
  const tenantToken = await getTenantAccessToken()

  const res = await fetch('https://open.feishu.cn/open-apis/authen/v1/oidc/access_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${tenantToken}`,
    },
    body: JSON.stringify({ grant_type: 'authorization_code', code }),
  })
  if (!res.ok) {
    throw new Error(`Feishu token exchange HTTP error: ${res.status} ${res.statusText}`)
  }
  const json = await res.json() as { data?: { access_token?: string }; msg?: string; code?: number }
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
      avatar_url?: string
      avatar_thumb?: string
    }
    msg?: string
  }
  if (!json.data?.open_id) {
    throw new Error(`Failed to fetch Feishu user info: ${json.msg ?? JSON.stringify(json)}`)
  }

  const open_id = json.data.open_id
  const departmentIds = json.data.department_ids ?? []

  // Try to resolve human-readable department names via Contact API (tenant token).
  // Fails gracefully if the app lacks contact:contact:readonly_as_app permission.
  let department_path = ''
  try {
    const tenantToken = await getTenantAccessToken()
    department_path = await resolveUserDepartment(open_id, departmentIds, tenantToken)
  } catch {
    // Permissions not granted — leave department empty
  }

  return {
    open_id,
    name: json.data.name ?? '',
    email: json.data.email ?? '',
    department_path,
    avatar_url: json.data.avatar_url ?? json.data.avatar_thumb ?? '',
  }
}

/**
 * Resolve a human-readable department string for a user.
 * 1. Calls /contact/v3/users/{open_id} for job_title + department_ids
 * 2. Resolves first department name via /contact/v3/departments/{dept_id}
 * 3. Falls back to job_title if department name resolution fails
 */
async function resolveUserDepartment(
  openId: string,
  fallbackDeptIds: string[],
  tenantToken: string,
): Promise<string> {
  // Fetch full user profile from address book
  const userRes = await fetch(
    `https://open.feishu.cn/open-apis/contact/v3/users/${openId}?user_id_type=open_id`,
    { headers: { Authorization: `Bearer ${tenantToken}` } },
  )
  const userJson = await userRes.json() as {
    data?: {
      user?: {
        job_title?: string
        department_ids?: string[]
        email?: string
      }
    }
    code?: number
    msg?: string
  }

  const contactUser = userJson.data?.user
  const jobTitle = contactUser?.job_title ?? ''
  const deptIds = (contactUser?.department_ids ?? fallbackDeptIds).filter(Boolean)

  if (deptIds.length === 0) {
    return jobTitle
  }

  // Resolve the first department's name
  try {
    const deptRes = await fetch(
      `https://open.feishu.cn/open-apis/contact/v3/departments/${encodeURIComponent(deptIds[0])}?department_id_type=open_department_id`,
      { headers: { Authorization: `Bearer ${tenantToken}` } },
    )
    const deptJson = await deptRes.json() as {
      data?: { department?: { name?: string } }
      code?: number
    }
    const deptName = deptJson.data?.department?.name ?? ''
    if (deptName) {
      return jobTitle ? `${deptName} · ${jobTitle}` : deptName
    }
  } catch {
    // Ignore department name resolution failure
  }

  // Fall back to job_title or raw IDs
  return jobTitle || deptIds.join('/')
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

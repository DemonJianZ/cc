import { useState } from 'react'
import { gatewayAuthApi, getGatewayUrl } from '../../api/gatewayAuth'
import { useAuthStore } from '../../stores/authStore'

async function openUrl(url: string): Promise<void> {
  let tauriAvailable = false
  try {
    const { open } = await import('@tauri-apps/plugin-shell')
    tauriAvailable = true
    await open(url)
    return
  } catch (err) {
    if (tauriAvailable) throw err  // Tauri present but OS-level open failed — propagate
    // Tauri module not installed (browser dev mode) — fall through to window.open
  }
  const w = window.open(url, '_blank')
  if (!w) throw new Error('无法打开浏览器，请检查是否有弹窗拦截')
}

export function LoginView() {
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const startPolling = useAuthStore((s) => s.startPolling)

  const handleFeishuLogin = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const { url, state } = await gatewayAuthApi.getFeishuUrl()
      await openUrl(url)
      startPolling(state)
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请重试')
      setIsLoading(false)
    }
    // setIsLoading(false) intentionally not called on success path —
    // the component shows "waiting for auth" until unmounted by parent.
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-neutral-950 text-white gap-8">
      <div className="flex flex-col items-center gap-2">
        <h1 className="text-2xl font-bold">cc-haha</h1>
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

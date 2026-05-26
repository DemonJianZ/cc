import { useState } from 'react'
import { LogOut } from 'lucide-react'
import { useAuthStore } from '../../stores/authStore'

type UserInfoPanelProps = {
  collapsed?: boolean
}

export function UserInfoPanel({ collapsed = false }: UserInfoPanelProps) {
  const userInfo = useAuthStore((s) => s.userInfo)
  const logout = useAuthStore((s) => s.logout)
  const [imgError, setImgError] = useState(false)

  if (!userInfo) return null

  const initials = userInfo.name
    ? userInfo.name
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase()
    : '?'

  const avatar =
    userInfo.avatarUrl && !imgError ? (
      <img
        src={userInfo.avatarUrl}
        alt={userInfo.name}
        className="h-7 w-7 rounded-full object-cover flex-shrink-0"
        onError={() => setImgError(true)}
      />
    ) : (
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-accent)] text-[10px] font-semibold text-white flex-shrink-0">
        {initials}
      </span>
    )

  if (collapsed) {
    return (
      <div className="flex justify-center py-2">
        <button
          title={`${userInfo.name}${userInfo.email ? ` · ${userInfo.email}` : ''}`}
          className="rounded-full transition-opacity hover:opacity-80"
        >
          {avatar}
        </button>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2 px-1 py-1 rounded-[var(--radius-md)] group">
      <div className="flex-shrink-0">{avatar}</div>

      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-xs font-medium text-[var(--color-text-primary)] leading-tight">
          {userInfo.name}
        </span>
        {userInfo.department && (
          <span
            className="truncate text-[10px] text-[var(--color-text-secondary)] leading-tight"
            title={userInfo.department}
          >
            {userInfo.department}
          </span>
        )}
      </div>

      <button
        title="退出登录"
        onClick={() => logout()}
        className="flex-shrink-0 rounded p-1 text-[var(--color-text-secondary)] opacity-0 transition-all hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] group-hover:opacity-100"
      >
        <LogOut size={13} />
      </button>
    </div>
  )
}

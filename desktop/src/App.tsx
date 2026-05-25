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

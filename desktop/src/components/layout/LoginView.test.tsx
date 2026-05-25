import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import userEvent from '@testing-library/user-event'

vi.mock('../../api/gatewayAuth', () => ({
  gatewayAuthApi: {
    getFeishuUrl: vi.fn().mockResolvedValue({ url: 'https://feishu.test/auth', state: 'nonce' }),
  },
  getGatewayUrl: vi.fn().mockReturnValue('http://localhost:8080'),
}))

vi.mock('@tauri-apps/plugin-shell', () => ({
  open: vi.fn().mockResolvedValue(undefined),
}))

// Mock authStore to spy on startPolling
const mockStartPolling = vi.fn()
vi.mock('../../stores/authStore', () => ({
  useAuthStore: vi.fn((selector: (s: any) => any) => {
    const store = {
      startPolling: mockStartPolling,
      setTokens: vi.fn(),
    }
    return selector(store)
  }),
}))

describe('LoginView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders a Feishu login button', async () => {
    const { LoginView } = await import('./LoginView')
    render(<LoginView />)
    expect(screen.getByRole('button', { name: /飞书登录/i })).toBeInTheDocument()
  })

  it('shows loading state and calls startPolling after clicking login', async () => {
    const { LoginView } = await import('./LoginView')
    render(<LoginView />)
    await userEvent.click(screen.getByRole('button', { name: /飞书登录/i }))
    expect(screen.getByRole('button')).toBeDisabled()
    // startPolling should be called with the state nonce
    expect(mockStartPolling).toHaveBeenCalledWith('nonce')
  })
})

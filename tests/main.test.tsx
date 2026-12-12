/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockRender = vi.fn()
const mockCreateRoot = vi.fn(() => ({
  render: mockRender,
}))

vi.mock('react-dom/client', () => ({
  createRoot: mockCreateRoot,
}))

vi.mock('posthog-js', () => ({
  default: {
    init: vi.fn(),
  },
}))

vi.mock('../src/App.tsx', () => ({
  default: () => <div data-testid="mock-app">Concatenator App</div>,
}))

vi.mock('../src/web/context/ModeContext.tsx', () => ({
  ModeProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}))

vi.mock('../src/web/index.css', () => ({}))

describe('Root Shell Entrypoint (src/main.tsx)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules() // <-- CRITICAL: Flushes ESM cache
    sessionStorage.clear()
    document.body.innerHTML = '<div id="root"></div>'
  })

  it('hydrates zero-trust token from URL search params and initializes React root', async () => {
    delete (window as any).location
    window.location = new URL(
      'http://localhost:5173/?t=test-token-7788-valid'
    ) as any

    const replaceStateSpy = vi.spyOn(window.history, 'replaceState')

    await import('../src/main.tsx')

    expect(sessionStorage.getItem('CONCATENATOR_TOKEN')).toBe(
      'test-token-7788-valid'
    )
    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/')
    expect(mockCreateRoot).toHaveBeenCalledWith(document.getElementById('root'))
    expect(mockRender).toHaveBeenCalled()
  })

  it('rejects malformed token at perimeter and emits security warning', async () => {
    delete (window as any).location
    window.location = new URL('http://localhost:5173/?t=invalid!short') as any
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await import('../src/main.tsx')

    expect(sessionStorage.getItem('CONCATENATOR_TOKEN')).toBeNull()
    expect(warnSpy).toHaveBeenCalledWith(
      '[SECURITY] Malformed token rejected at perimeter.'
    )
  })
})

import React from 'react'
import { render, renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { ApiClient } from '../src/web/services/ApiClient'
import { useHeartbeat } from '../src/web/hooks/useHeartbeat'
import { ModeProvider } from '../src/web/context/ModeContext'
import { ModeContext } from '../src/web/context/ModeContextCore'

describe('Static deployment guards (hasLocalBackend === false)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('detects localhost, loopback, remote hosts, and SSR in hasLocalBackend()', () => {
    vi.stubGlobal('window', { location: { hostname: 'localhost' } })
    expect(ApiClient.hasLocalBackend()).toBe(true)

    vi.stubGlobal('window', { location: { hostname: '127.0.0.1' } })
    expect(ApiClient.hasLocalBackend()).toBe(true)

    vi.stubGlobal('window', { location: { hostname: '::1' } })
    expect(ApiClient.hasLocalBackend()).toBe(true)

    vi.stubGlobal('window', {
      location: { hostname: 'concatenator.kolla-engineering-labs.dev' },
    })
    expect(ApiClient.hasLocalBackend()).toBe(false)

    vi.stubGlobal('window', undefined)
    expect(ApiClient.hasLocalBackend()).toBe(false)
  })

  it('short-circuits getPulse() and getSecurityInfo() when no local backend exists', async () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(false)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    expect(await ApiClient.getPulse()).toBeNull()
    expect(await ApiClient.getSecurityInfo()).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('sets isConnected=false without fetching config in useHeartbeat()', async () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(false)
    const configSpy = vi.spyOn(ApiClient, 'getConfig')

    const { result } = renderHook(() => useHeartbeat())

    await waitFor(() => {
      expect(result.current.isConnected).toBe(false)
    })
    expect(configSpy).not.toHaveBeenCalled()
  })

  it('skips server ignore-list and VFS fetches in ModeProvider', async () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(false)
    const ignoreSpy = vi.spyOn(ApiClient, 'getIgnoreList')
    const vfsSpy = vi.spyOn(ApiClient, 'fetchVFS')

    let ctx: any
    render(
      <ModeProvider>
        <ModeContext.Consumer>
          {(value) => {
            ctx = value
            return null
          }}
        </ModeContext.Consumer>
      </ModeProvider>
    )

    await ctx.refreshVFS()

    expect(ignoreSpy).not.toHaveBeenCalled()
    expect(vfsSpy).not.toHaveBeenCalled()
  })
})

describe('ApiClient.triggerConcatenate static host guard', () => {
  it('throws immediately without calling fetch when hasLocalBackend() is false', async () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(false)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    await expect(
      ApiClient.triggerConcatenate({ outputFormat: 'markdown' })
    ).rejects.toThrow(/Local backend unavailable in Browser Mode/i)

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('invokes POST /api/concatenate when hasLocalBackend() is true', async () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)
    const mockRes = new Response('bundle-data', {
      status: 200,
      headers: { 'X-Kolla-Stream': 'active' },
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockRes)

    const res = await ApiClient.triggerConcatenate({ outputFormat: 'markdown' })
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/concatenate',
      expect.objectContaining({ method: 'POST' })
    )
    expect(res.ok).toBe(true)
  })
})

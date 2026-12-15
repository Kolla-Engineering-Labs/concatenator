import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ApiClient } from '../src/web/services/ApiClient'

describe('ApiClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })

  describe('getIgnoreList', () => {
    it('fetches ignore list successfully', async () => {
      const mockList = ['node_modules', '.git']
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => mockList,
      } as Response)

      const result = await ApiClient.getIgnoreList()
      expect(fetch).toHaveBeenCalledWith('/api/ignore-list', { headers: {} })
      expect(result).toEqual(mockList)
    })

    it('throws error when fetch fails', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
      } as Response)

      await expect(ApiClient.getIgnoreList()).rejects.toThrow(
        'Failed to fetch ignore list'
      )
    })
  })

  describe('updateIgnoreList', () => {
    it('sends POST request to update ignore list', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
      } as Response)

      const newList = ['dist', 'coverage']
      await ApiClient.updateIgnoreList(newList)

      expect(fetch).toHaveBeenCalledWith('/api/ignore-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ patterns: newList }),
      })
    })

    it('throws error when update fails', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
      } as Response)

      await expect(ApiClient.updateIgnoreList([])).rejects.toThrow(
        'Failed to update ignore list'
      )
    })
  })

  describe('getVfsState', () => {
    it('fetches VFS state successfully', async () => {
      const mockState = {
        tree: { name: 'root', kind: 'directory' },
        partial: false,
      }
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => mockState,
      } as Response)

      const result = await ApiClient.getVfsState()
      expect(fetch).toHaveBeenCalledWith('/api/vfs', { headers: {} })
      expect(result).toEqual(mockState)
    })

    it('throws error when VFS fetch fails', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
      } as Response)

      await expect(ApiClient.getVfsState()).rejects.toThrow(
        'Failed to fetch VFS tree'
      )
    })
  })

  describe('getConfig', () => {
    it('fetches config successfully', async () => {
      const mockConfig = { maxFiles: 500 }
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => mockConfig,
      } as Response)

      const result = await ApiClient.getConfig()
      expect(fetch).toHaveBeenCalledWith('/api/config', { headers: {} })
      expect(result).toEqual(mockConfig)
    })

    it('throws error when config fetch fails', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
      } as Response)

      await expect(ApiClient.getConfig()).rejects.toThrow(
        'Failed to fetch config'
      )
    })
  })

  describe('getFileBlob', () => {
    it('fetches file blob successfully', async () => {
      const mockBlob = new Blob(['content'], { type: 'text/plain' })
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        blob: async () => mockBlob,
      } as Response)

      const result = await ApiClient.getFileBlob('src/main.ts')
      expect(fetch).toHaveBeenCalledWith('/api/vfs/file?path=src%2Fmain.ts', {
        headers: {},
      })
      expect(result).toBe(mockBlob)
    })

    it('throws error when file fetch fails', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
      } as Response)

      await expect(ApiClient.getFileBlob('missing.ts')).rejects.toThrow(
        'Failed to fetch file: missing.ts'
      )
    })
  })

  describe('sendHeartbeat', () => {
    it('sends POST request with token header', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
      } as Response)

      await ApiClient.sendHeartbeat('secret-token')

      expect(fetch).toHaveBeenCalledWith('/api/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Concatenator-Token': 'secret-token',
        },
        body: '{}',
      })
    })

    it('throws error when heartbeat fails', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
      } as Response)

      await expect(ApiClient.sendHeartbeat('token')).rejects.toThrow(
        'Heartbeat failed'
      )
    })
  })

  describe('getPulse', () => {
    it('fetches pulse data successfully', async () => {
      const mockPulse = { ts: 123, op: 'Test', progress: 50, active: true }
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => mockPulse,
      } as Response)

      const result = await ApiClient.getPulse()
      expect(fetch).toHaveBeenCalledWith('/api/pulse', { headers: {} })
      expect(result).toEqual(mockPulse)
    })

    it('returns null if pulse not found', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 404,
      } as Response)

      const result = await ApiClient.getPulse()
      expect(result).toBeNull()
    })
  })

  describe('getSecurityInfo', () => {
    it('returns security info successfully', async () => {
      const mockInfo = {
        version: '1.0.0',
        buildHash: 'abc123',
        fingerprint: 'DEAD BEEF',
      }
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockInfo,
      } as Response)

      const result = await ApiClient.getSecurityInfo()
      expect(fetch).toHaveBeenCalledWith('/api/security/info', { headers: {} })
      expect(result).toEqual(mockInfo)
    })

    it('returns null silently on 404 (dev mode / no CLI server)', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 404,
      } as Response)

      const result = await ApiClient.getSecurityInfo()
      expect(result).toBeNull()
    })

    it('throws on non-404 errors', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 500,
      } as Response)

      await expect(ApiClient.getSecurityInfo()).rejects.toThrow(
        'Failed to fetch security info'
      )
    })
  })

  describe('concatenate', () => {
    it('dispatches concatenation request and returns blob on valid response', async () => {
      const mockBlob = new Blob(['concatenated data'], { type: 'text/plain' })
      const mockHeaders = new Headers({
        'X-Kolla-Stream': 'active',
      })

      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        headers: mockHeaders,
        blob: async () => mockBlob,
      } as unknown as Response)

      const matrix = {
        outputFormat: 'markdown' as const,
        enableNeutralization: true,
        injectManifest: false,
      }

      const result = await ApiClient.concatenate(matrix)

      expect(fetch).toHaveBeenCalledWith('/api/concatenate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(matrix),
      })
      expect(result).toBe(mockBlob)
    })

    it('warns when X-Kolla-Stream header is missing or invalid', async () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {})
      const mockBlob = new Blob(['data'], { type: 'text/plain' })
      const mockHeaders = new Headers()

      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        headers: mockHeaders,
        blob: async () => mockBlob,
      } as unknown as Response)

      const matrix = {
        outputFormat: 'xml' as const,
        enableNeutralization: false,
        injectManifest: true,
      }

      await ApiClient.concatenate(matrix)

      expect(consoleWarnSpy).toHaveBeenCalledWith(
        '[KEL Protocol] Warning: Backend stream signature missing or invalid.'
      )
      consoleWarnSpy.mockRestore()
    })

    it('throws actionable error on network failure when server is unreachable', async () => {
      vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

      const matrix = {
        outputFormat: 'markdown' as const,
        enableNeutralization: true,
        injectManifest: true,
      }

      await expect(ApiClient.concatenate(matrix)).rejects.toThrow(
        'Cannot reach the local Concatenator server (Failed to fetch). Ensure "concatenator ui" is still running and try again.'
      )
    })

    it('throws error with backend error field from JSON', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        text: async () =>
          JSON.stringify({ error: 'Zero-Trust Perimeter Violation' }),
      } as unknown as Response)

      const matrix = {
        outputFormat: 'markdown' as const,
        enableNeutralization: true,
        injectManifest: true,
      }

      await expect(ApiClient.concatenate(matrix)).rejects.toThrow(
        'Concatenation failed (HTTP 403): Zero-Trust Perimeter Violation'
      )
    })

    it('throws error with backend message field from JSON', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 400,
        statusText: '',
        text: async () =>
          JSON.stringify({ message: 'No readable files found' }),
      } as unknown as Response)

      const matrix = {
        outputFormat: 'markdown' as const,
        enableNeutralization: true,
        injectManifest: false,
      }

      await expect(ApiClient.concatenate(matrix)).rejects.toThrow(
        'Concatenation failed (HTTP 400): No readable files found'
      )
    })

    it('surfaces plain-text error bodies when response is not JSON', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 500,
        statusText: '',
        text: async () => 'ENOSPC: no space left on device',
      } as unknown as Response)

      const matrix = {
        outputFormat: 'markdown' as const,
        enableNeutralization: true,
        injectManifest: false,
      }

      await expect(ApiClient.concatenate(matrix)).rejects.toThrow(
        'Concatenation failed (HTTP 500): ENOSPC: no space left on device'
      )
    })

    it('ignores HTML error pages and falls back to status-specific guidance', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 502,
        statusText: '',
        text: async () => '<html><body>502 Bad Gateway</body></html>',
      } as unknown as Response)

      const matrix = {
        outputFormat: 'markdown' as const,
        enableNeutralization: true,
        injectManifest: false,
      }

      await expect(ApiClient.concatenate(matrix)).rejects.toThrow(
        'Concatenation failed (HTTP 502): Local server proxy error. Ensure the Concatenator CLI process is running.'
      )
    })

    it('falls back to statusText or generic guidance for unmapped status codes and unreadable bodies', async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 418,
        statusText: "I'm a teapot",
        text: async () => {
          throw new Error('Stream already consumed')
        },
      } as unknown as Response)

      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 599,
        statusText: '',
        text: async () => '',
      } as unknown as Response)

      const matrix = {
        outputFormat: 'markdown' as const,
        enableNeutralization: true,
        injectManifest: false,
      }

      await expect(ApiClient.concatenate(matrix)).rejects.toThrow(
        "Concatenation failed (HTTP 418): I'm a teapot"
      )
      await expect(ApiClient.concatenate(matrix)).rejects.toThrow(
        'Concatenation failed (HTTP 599): Unexpected server error. Check the terminal running "concatenator" for details.'
      )
    })
  })
})

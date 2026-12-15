/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export class ApiClient {
  static hasLocalBackend(): boolean {
    if (typeof window === 'undefined') return false
    const host = window.location.hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '::1'
  }

  private static getHeaders(
    extra: Record<string, string> = {}
  ): Record<string, string> {
    const token =
      typeof window !== 'undefined'
        ? sessionStorage.getItem('CONCATENATOR_TOKEN')
        : null
    const workerId =
      typeof window !== 'undefined' ? sessionStorage.getItem('WORKER_ID') : null

    return {
      ...extra,
      ...(token ? { 'X-Concatenator-Token': token } : {}),
      ...(workerId ? { 'X-Worker-Id': workerId } : {}),
    }
  }

  static async triggerConcatenate(
    config: Record<string, unknown>
  ): Promise<Response> {
    if (!this.hasLocalBackend()) {
      throw new Error(
        'Local backend unavailable in Browser Mode. Use @concatenator/core directly.'
      )
    }

    let res: Response
    try {
      res = await fetch('/api/concatenate', {
        method: 'POST',
        headers: this.getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(config),
      })
    } catch (err) {
      const detail =
        err instanceof Error && err.message ? ` (${err.message})` : ''
      throw new Error(
        `Cannot reach the local Concatenator server${detail}. Ensure "concatenator ui" is still running and try again.`
      )
    }

    if (!res.ok) {
      throw new Error(await this.formatConcatenateError(res))
    }

    // KEL Protocol Signature Verification
    const streamSignature = res.headers.get('X-Kolla-Stream')
    if (streamSignature !== 'active') {
      console.warn(
        '[KEL Protocol] Warning: Backend stream signature missing or invalid.'
      )
    }

    return res
  }

  private static async formatConcatenateError(res: Response): Promise<string> {
    let serverDetail = ''
    try {
      const rawBody = (await res.text()).trim()
      if (rawBody) {
        try {
          const parsed = JSON.parse(rawBody)
          serverDetail = parsed?.error || parsed?.message || ''
        } catch {
          // Use plain-text body if it isn't an HTML error page
          if (!rawBody.startsWith('<')) {
            serverDetail = rawBody.slice(0, 200)
          }
        }
      }
    } catch {
      // Body unreadable; fall through to status-based guidance
    }

    if (serverDetail) {
      return `Concatenation failed (HTTP ${res.status}): ${serverDetail}`
    }

    const statusHints: Record<number, string> = {
      400: 'Invalid export configuration or file selection. Check your selected files and ignore patterns.',
      401: 'Local session token is missing or expired. Restart "concatenator ui" to refresh your session.',
      403: 'Access denied by the local server. Verify file permissions or restart "concatenator ui".',
      404: 'Local concatenation endpoint not found. Ensure the CLI server is running.',
      413: 'Selected files exceed the server payload limit. Exclude large directories or reduce your selection.',
      500: 'Internal server error while bundling files. Check the terminal running "concatenator" for details.',
      502: 'Local server proxy error. Ensure the Concatenator CLI process is running.',
      503: 'Local server is temporarily unavailable. Wait a moment and try again.',
    }

    const hint =
      statusHints[res.status] ||
      res.statusText ||
      'Unexpected server error. Check the terminal running "concatenator" for details.'

    return `Concatenation failed (HTTP ${res.status}): ${hint}`
  }

  static async concatenate(matrix: {
    outputFormat: 'markdown' | 'xml'
    enableNeutralization: boolean
    injectManifest: boolean
  }): Promise<Blob> {
    const res = await this.triggerConcatenate(matrix)
    return res.blob()
  }

  static async getIgnoreList(): Promise<string[]> {
    const res = await fetch('/api/ignore-list', {
      headers: this.getHeaders(),
    })
    if (!res.ok) {
      throw new Error('Failed to fetch ignore list')
    }
    return res.json()
  }

  static async addIgnorePattern(pattern: string): Promise<void> {
    const list = await this.getIgnoreList()
    if (!list.includes(pattern)) {
      await this.updateIgnoreList([...list, pattern])
    }
  }

  static async updateIgnoreList(list: string[]): Promise<void> {
    const res = await fetch('/api/ignore-list', {
      method: 'POST',
      headers: this.getHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ patterns: list }),
    })
    if (!res.ok) {
      throw new Error('Failed to update ignore list')
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  static async getVfsState(): Promise<{ tree: any; partial: boolean }> {
    const res = await fetch('/api/vfs', {
      headers: this.getHeaders(),
    })
    if (!res.ok) {
      throw new Error('Failed to fetch VFS tree')
    }
    return res.json()
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  static async fetchVFS(): Promise<{ tree: any; partial: boolean }> {
    return this.getVfsState()
  }

  static async getConfig(): Promise<{
    maxFiles?: number
    ignoreFile?: string
    token?: string
  }> {
    const res = await fetch('/api/config', {
      headers: this.getHeaders(),
    })
    if (!res.ok) {
      throw new Error('Failed to fetch config')
    }
    return res.json()
  }

  static async sendHeartbeat(token: string): Promise<void> {
    const res = await fetch('/api/heartbeat', {
      method: 'POST',
      headers: this.getHeaders({
        'Content-Type': 'application/json',
        'X-Concatenator-Token': token,
      }),
      body: '{}',
    })
    if (!res.ok) {
      throw new Error('Heartbeat failed')
    }
  }

  static async getPulse(): Promise<{
    ts: number
    op: string
    progress: number
    active: boolean
  } | null> {
    if (!this.hasLocalBackend()) return null

    const res = await fetch('/api/pulse', {
      headers: this.getHeaders(),
    })
    if (res.status === 404) return null
    if (!res.ok) {
      throw new Error('Pulse fetch failed')
    }
    return res.json()
  }

  static async getFileBlob(path: string): Promise<Blob> {
    const res = await fetch(`/api/vfs/file?path=${encodeURIComponent(path)}`, {
      headers: this.getHeaders(),
    })
    if (!res.ok) {
      throw new Error(`Failed to fetch file: ${path}`)
    }
    return res.blob()
  }

  static async getSecurityInfo(): Promise<{
    version: string
    buildHash: string
    fingerprint: string
  } | null> {
    if (!this.hasLocalBackend()) return null
    const res = await fetch('/api/security/info', {
      headers: this.getHeaders(),
    })
    // 404 = not running via CLI binary; return null silently
    if (res.status === 404) return null
    if (!res.ok) {
      throw new Error('Failed to fetch security info')
    }
    return res.json()
  }

  static purgeToken(): void {
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('CONCATENATOR_TOKEN')
    }
  }
}

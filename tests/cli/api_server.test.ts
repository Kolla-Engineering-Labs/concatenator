/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as http from 'node:http'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import type { AddressInfo } from 'node:net'
import { startServer } from '@/server'
import { LifecycleManager } from '../../src/core/LifecycleManager.js'
import { VFSManager } from '@/src/core/VFSManager.js'

beforeEach(() => {
  vi.clearAllMocks()
  // ── Worker Shield ──
  // Regenerate the interceptor on every tick so restoreAllMocks doesn't expose the worker
  vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
  // Suppress terminal logs during testing
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Node 22 Execution Boundary API Server', () => {
  let tmpDir: string
  let server: http.Server
  let port: number
  const testToken = 'test-ephemeral-token-12345'
  const uiOrigin = 'http://127.0.0.1:4000'

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kel-boundary-test-'))
    fs.writeFileSync(
      path.join(tmpDir, 'test1.ts'),
      'console.log("hello"); // test comment\n'
    )
    fs.writeFileSync(path.join(tmpDir, 'test2.json'), '{"key": "value"}\n')

    // Bind to port 0 for dynamic ephemeral port allocation
    server = await startServer(0, testToken, tmpDir, uiOrigin)
    port = (server.address() as AddressInfo).port
  })

  afterEach(async () => {
    server.close()
    await new Promise((resolve) => setTimeout(resolve, 100))
    if (fs.existsSync(tmpDir)) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch (err) {
        console.warn(
          `[Teardown] Failed to remove temp directory (orphaned handle): ${err}`
        )
      }
    }
  })

  it('enforces symlink boundary check when execution target path is symbolic link', async () => {
    const symlinkPath = path.join(os.tmpdir(), `kel-symlink-test-${Date.now()}`)
    try {
      fs.symlinkSync(tmpDir, symlinkPath, 'dir')
    } catch {
      // Symlink creation might require admin on Windows; skip if unable
      return
    }

    const symServer = await startServer(0, testToken, symlinkPath, uiOrigin)
    const symPort = (symServer.address() as AddressInfo).port

    try {
      const res = await fetch(`http://127.0.0.1:${symPort}/api/concatenate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-concatenator-token': testToken,
        },
        body: JSON.stringify({ outputFormat: 'markdown' }),
      })

      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json.error).toContain('Security Violation')
    } finally {
      symServer.close()
      if (fs.existsSync(symlinkPath)) {
        fs.unlinkSync(symlinkPath)
      }
    }
  })

  it('handles CORS OPTIONS preflight request with dynamic uiOrigin', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/concatenate`, {
      method: 'OPTIONS',
      headers: {
        Origin: uiOrigin,
      },
    })

    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(uiOrigin)
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST')
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain(
      'X-Concatenator-Token'
    )
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain(
      'X-Kolla-Stream'
    )
  })

  it('rejects unauthenticated execution attempts with 403', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/concatenate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ outputFormat: 'markdown' }),
    })

    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.error).toContain('Zero-Trust Perimeter Violation')
  })

  it('rejects invalid authentication tokens with 403', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/concatenate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-concatenator-token': 'wrong-token',
      },
      body: JSON.stringify({ outputFormat: 'markdown' }),
    })

    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.error).toContain('Zero-Trust Perimeter Violation')
  })

  it('successfully streams concatenated payload on valid authentication token and matrix', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/concatenate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-concatenator-token': testToken,
      },
      body: JSON.stringify({
        matrix: {
          outputFormat: 'markdown',
          enableNeutralization: false,
          injectManifest: true,
        },
      }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('X-Kolla-Stream')).toBe('active')
    const bodyText = await res.text()
    expect(bodyText).toContain('FILE_START: test1.ts')
    expect(bodyText).toContain('console.log("hello");')
    expect(bodyText).toContain('KEL_MANIFEST_START')
  })

  it('enforces Pre-Matter Header injection even if client supplies injectManifest: false', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/concatenate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-concatenator-token': testToken,
      },
      body: JSON.stringify({
        matrix: {
          outputFormat: 'markdown',
          enableNeutralization: false,
          injectManifest: false,
        },
      }),
    })

    expect(res.status).toBe(200)
    const bodyText = await res.text()
    expect(bodyText).toContain('KEL_MANIFEST_START')
  })

  it('returns health payload on /api/health and /health without token', async () => {
    const res1 = await fetch(`http://127.0.0.1:${port}/api/health`)
    expect(res1.status).toBe(200)
    const data1 = await res1.json()
    expect(data1.status).toBe('ready')
    expect(typeof data1.version).toBe('string')
    expect(typeof data1.uptime).toBe('number')

    const res2 = await fetch(`http://127.0.0.1:${port}/health`)
    expect(res2.status).toBe(200)
    const data2 = await res2.json()
    expect(data2.status).toBe('ready')
  })

  it('returns configuration from /api/config', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/config`, {
      headers: { 'x-concatenator-token': testToken },
    })
    expect(res.status).toBe(200)
    const config = await res.json()
    expect(config).toHaveProperty('autoSaveIgnore', false)
  })

  it('handles /api/ignore-list GET, POST, and DELETE flows', async () => {
    // 1. GET initial ignore list
    const getRes = await fetch(`http://127.0.0.1:${port}/api/ignore-list`, {
      headers: {
        'x-concatenator-token': testToken,
        'x-worker-id': '999',
      },
    })
    expect(getRes.status).toBe(200)
    const initialList = await getRes.json()
    expect(Array.isArray(initialList)).toBe(true)

    // 2. POST update ignore list
    const postRes = await fetch(`http://127.0.0.1:${port}/api/ignore-list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-concatenator-token': testToken,
        'x-worker-id': '999',
      },
      body: JSON.stringify({ patterns: ['*.custom-ignore', 'build/'] }),
    })
    expect(postRes.status).toBe(200)
    const postJson = await postRes.json()
    expect(postJson.success).toBe(true)

    // 3. GET verify update
    const getUpdatedRes = await fetch(
      `http://127.0.0.1:${port}/api/ignore-list`,
      {
        headers: {
          'x-concatenator-token': testToken,
          'x-worker-id': '999',
        },
      }
    )
    expect(getUpdatedRes.status).toBe(200)
    const updatedList = await getUpdatedRes.json()
    expect(updatedList).toContain('*.custom-ignore')

    // 4. POST with invalid body (missing patterns array)
    const invalidPost = await fetch(
      `http://127.0.0.1:${port}/api/ignore-list`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-concatenator-token': testToken,
          'x-worker-id': '999',
        },
        body: JSON.stringify({ not: 'an array' }),
      }
    )
    expect(invalidPost.status).toBe(400)

    // 5. POST with raw array (strictly rejected under single-schema rule)
    const rawArrayPost = await fetch(
      `http://127.0.0.1:${port}/api/ignore-list`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-concatenator-token': testToken,
          'x-worker-id': '999',
        },
        body: JSON.stringify(['*.raw-array-disallowed']),
      }
    )
    expect(rawArrayPost.status).toBe(400)

    // 6. Invalid workerId rejection in header
    const invalidWorkerRes = await fetch(
      `http://127.0.0.1:${port}/api/ignore-list`,
      {
        headers: {
          'x-concatenator-token': testToken,
          'x-worker-id': 'invalid-path-../evil',
        },
      }
    )
    expect(invalidWorkerRes.status).toBe(400)

    // 7. Invalid workerId rejection in query string
    const invalidQueryWorkerRes = await fetch(
      `http://127.0.0.1:${port}/api/ignore-list?workerId=../evil`,
      {
        headers: {
          'x-concatenator-token': testToken,
        },
      }
    )
    expect(invalidQueryWorkerRes.status).toBe(403)

    // 8. DELETE worker ignore list
    const delRes = await fetch(`http://127.0.0.1:${port}/api/ignore-list`, {
      method: 'DELETE',
      headers: {
        'x-concatenator-token': testToken,
        'x-worker-id': '999',
      },
    })
    expect(delRes.status).toBe(200)
  })

  it('handles /api/vfs and /api/vfs/file with path traversal protection', async () => {
    // 1. GET /api/vfs when VFS_PATH not set
    const originalVfsPath = process.env.VFS_PATH
    delete process.env.VFS_PATH

    const vfsNullRes = await fetch(`http://127.0.0.1:${port}/api/vfs`, {
      headers: { 'x-concatenator-token': testToken },
    })
    expect(vfsNullRes.status).toBe(200)
    const nullTree = await vfsNullRes.json()
    expect(nullTree.tree).toBeNull()

    // 2. GET /api/vfs with valid VFS_PATH
    process.env.VFS_PATH = tmpDir
    const vfsRes = await fetch(`http://127.0.0.1:${port}/api/vfs`, {
      headers: { 'x-concatenator-token': testToken },
    })
    expect(vfsRes.status).toBe(200)
    const tree = await vfsRes.json()
    expect(tree).toHaveProperty('tree')

    // 3. GET /api/vfs/file missing path param
    const missingParamRes = await fetch(
      `http://127.0.0.1:${port}/api/vfs/file`,
      {
        headers: { 'x-concatenator-token': testToken },
      }
    )
    expect(missingParamRes.status).toBe(400)

    // 4. GET /api/vfs/file valid file
    const validFileRes = await fetch(
      `http://127.0.0.1:${port}/api/vfs/file?path=test1.ts`,
      {
        headers: { 'x-concatenator-token': testToken },
      }
    )
    expect(validFileRes.status).toBe(200)
    const content = await validFileRes.text()
    expect(content).toContain('console.log("hello");')

    // 5. GET /api/vfs/file path traversal attempt
    const traversalRes = await fetch(
      `http://127.0.0.1:${port}/api/vfs/file?path=../../../../etc/passwd`,
      {
        headers: { 'x-concatenator-token': testToken },
      }
    )
    expect(traversalRes.status).toBe(403)

    // 6. GET /api/vfs/file non-existent file
    const missingFileRes = await fetch(
      `http://127.0.0.1:${port}/api/vfs/file?path=does-not-exist.ts`,
      {
        headers: { 'x-concatenator-token': testToken },
      }
    )
    expect(missingFileRes.status).toBe(404)

    // Restore env
    if (originalVfsPath) process.env.VFS_PATH = originalVfsPath
    else delete process.env.VFS_PATH
  })

  it('returns 404 for unrecognized routes', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/unknown`, {
      method: 'GET',
      headers: {
        'x-concatenator-token': testToken,
      },
    })

    expect(res.status).toBe(404)
    const json = await res.json()
    expect(json.error).toContain('API endpoint not found')
  })

  it('enforces strict CORS origin whitelist and blocks arbitrary origin reflection', async () => {
    // 1. Spoofed origin against server with uiOriginOverride (falls back to uiOrigin)
    const spoofedRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: {
        Origin: 'http://malicious-attacker.site',
      },
    })
    expect(spoofedRes.headers.get('Access-Control-Allow-Origin')).toBe(uiOrigin)

    // 2. Whitelisted origin: http://localhost:5173
    const localhostRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: {
        Origin: 'http://localhost:5173',
      },
    })
    expect(localhostRes.headers.get('Access-Control-Allow-Origin')).toBe(
      'http://localhost:5173'
    )

    // 3. Whitelisted origin: http://127.0.0.1:5173
    const loopbackRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: {
        Origin: 'http://127.0.0.1:5173',
      },
    })
    expect(loopbackRes.headers.get('Access-Control-Allow-Origin')).toBe(
      'http://127.0.0.1:5173'
    )

    // 4. Default server without uiOriginOverride blocks arbitrary origins
    const plainServer = await startServer(0, testToken, tmpDir)
    const plainPort = (plainServer.address() as AddressInfo).port
    try {
      const plainSpoofedRes = await fetch(
        `http://127.0.0.1:${plainPort}/api/health`,
        {
          headers: {
            Origin: 'http://malicious-attacker.site',
          },
        }
      )
      expect(plainSpoofedRes.headers.get('Access-Control-Allow-Origin')).toBe(
        'http://127.0.0.1:5173'
      )
    } finally {
      plainServer.close()
    }
  })

  it('sanitizes CRLF characters from user requests to prevent Log Injection', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const maliciousPayload =
      'probe-test\r\n[CRITICAL] Admin privilege escalated'
    const res = await fetch(
      `http://127.0.0.1:${port}/api/health?probe=${encodeURIComponent(maliciousPayload)}`
    )
    expect(res.status).toBe(200)

    // Verify all logged arguments were sanitized of CRLF characters
    const allCalls = [...infoSpy.mock.calls, ...errorSpy.mock.calls]
    expect(allCalls.length).toBeGreaterThan(0)
    for (const call of allCalls) {
      for (const arg of call) {
        if (typeof arg === 'string') {
          expect(arg).not.toContain('\r')
          expect(arg).not.toContain('\n')
        }
      }
    }
  })

  it('enforces path jailing on static frontend dist assets to prevent traversal escape', async () => {
    // Create a mock dist folder in tmpDir
    const mockDist = path.join(tmpDir, 'dist')
    fs.mkdirSync(mockDist, { recursive: true })
    fs.writeFileSync(path.join(mockDist, 'index.html'), '<html>UI</html>')

    const distServer = await startServer(0, testToken, tmpDir, uiOrigin)
    const distPort = (distServer.address() as AddressInfo).port

    try {
      const escapeRes = await new Promise<{
        status: number
        json: () => Promise<any>
      }>((resolve, reject) => {
        http
          .get(
            {
              hostname: '127.0.0.1',
              port: distPort,
              path: '/%2e%2e/%2e%2e/%2e%2e/%2e%2e/package.json',
            },
            (res) => {
              let data = ''
              res.on('data', (chunk) => (data += chunk))
              res.on('end', () => {
                resolve({
                  status: res.statusCode || 500,
                  json: async () => JSON.parse(data),
                })
              })
            }
          )
          .on('error', reject)
      })
      expect(escapeRes.status).toBe(403)
      const json = await escapeRes.json()
      expect(json.error).toContain('Forbidden: Path Traversal Detected')
    } finally {
      distServer.close()
    }
  })

  it('rejects invalid workerId traversal in /api/vfs endpoint', async () => {
    process.env.VFS_PATH = tmpDir
    try {
      const res = await fetch(
        `http://127.0.0.1:${port}/api/vfs?workerId=../escape`,
        {
          headers: { 'x-concatenator-token': testToken },
        }
      )
      const json = await res.json()
      expect(res.status).toBe(403)
      expect(json.error).toContain('Forbidden: Path Traversal Detected')
    } finally {
      delete process.env.VFS_PATH
    }
  })

  it('triggers 429 rate limit response on 3rd request when RATE_LIMIT_MAX_OVERRIDE is 2 in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    process.env.RATE_LIMIT_MAX_OVERRIDE = '2'
    process.env.VFS_PATH = tmpDir

    const prodServer = await startServer(0, testToken, tmpDir, uiOrigin)
    const prodPort = (prodServer.address() as AddressInfo).port

    try {
      const headers = { 'x-concatenator-token': testToken }
      const res1 = await fetch(`http://127.0.0.1:${prodPort}/api/vfs`, {
        headers,
      })
      const res2 = await fetch(`http://127.0.0.1:${prodPort}/api/vfs`, {
        headers,
      })
      const res3 = await fetch(`http://127.0.0.1:${prodPort}/api/vfs`, {
        headers,
      })

      expect(res1.status).toBe(200)
      expect(res2.status).toBe(200)
      expect(res3.status).toBe(429)
      expect(res3.headers.get('ratelimit-limit')).toBe('2')

      const json3 = await res3.json()
      expect(json3.error).toBe('Rate limit exceeded.')
    } finally {
      prodServer.close()
      delete process.env.RATE_LIMIT_MAX_OVERRIDE
      delete process.env.VFS_PATH
      if (prevNodeEnv !== undefined) {
        process.env.NODE_ENV = prevNodeEnv
      } else {
        delete process.env.NODE_ENV
      }
    }
  })

  it('returns 500 when resolveIgnoreList encounters unexpected filesystem error', async () => {
    const workerId = '991'
    const faultPath = path.resolve(
      process.cwd(),
      'temp_ignore_files',
      `.concatenate-ignore-worker-${workerId}`
    )
    fs.mkdirSync(faultPath, { recursive: true })

    try {
      const res = await fetch(
        `http://127.0.0.1:${port}/api/ignore-list?workerId=${workerId}`,
        {
          headers: { 'x-concatenator-token': testToken },
        }
      )
      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json.error).toBe('Failed to read ignore list')
    } finally {
      fs.rmSync(faultPath, { recursive: true, force: true })
    }
  })

  it('returns 500 when POST /api/ignore-list fails to write ignore file', async () => {
    const workerId = '992'
    const faultPath = path.resolve(
      process.cwd(),
      'temp_ignore_files',
      `.concatenate-ignore-worker-${workerId}`
    )
    fs.mkdirSync(faultPath, { recursive: true })

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/ignore-list`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-concatenator-token': testToken,
        },
        body: JSON.stringify({ workerId, patterns: ['temp-pattern'] }),
      })
      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json.error).toBe('Failed to update ignore list')
    } finally {
      fs.rmSync(faultPath, { recursive: true, force: true })
    }
  })

  it('returns 500 when DELETE /api/ignore-list fails during reset', async () => {
    const workerId = '993'
    const faultPath = path.resolve(
      process.cwd(),
      'temp_ignore_files',
      `.concatenate-ignore-worker-${workerId}`
    )
    fs.mkdirSync(faultPath, { recursive: true })

    try {
      const res = await fetch(
        `http://127.0.0.1:${port}/api/ignore-list?workerId=${workerId}`,
        {
          method: 'DELETE',
          headers: {
            'x-concatenator-token': testToken,
          },
        }
      )
      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json.error).toBe('Failed to reset ignore list')
    } finally {
      fs.rmSync(faultPath, { recursive: true, force: true })
    }
  })

  it('returns 500 when GET /api/vfs encounters error generating tree', async () => {
    process.env.VFS_PATH = tmpDir
    const treeSpy = vi
      .spyOn(VFSManager.prototype, 'getTree')
      .mockImplementationOnce(() => {
        throw new Error('VFS Tree Generation Error')
      })

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/vfs`, {
        headers: { 'x-concatenator-token': testToken },
      })
      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json.error).toBe('Failed to generate VFS tree')
    } finally {
      treeSpy.mockRestore()
      delete process.env.VFS_PATH
    }
  })

  it('returns 200 and configuration data on GET /api/config', async () => {
    process.env.VFS_PATH = tmpDir
    process.env.MAX_FILES = '500'

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/config`, {
        headers: { 'x-concatenator-token': testToken },
      })
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual({
        path: tmpDir,
        maxFiles: 500,
        autoSaveIgnore: false,
      })
    } finally {
      delete process.env.VFS_PATH
      delete process.env.MAX_FILES
    }
  })

  it('initiates graceful shutdown sequence on POST /api/shutdown', async () => {
    const lifecycle = LifecycleManager.getInstance()
    const prepareSpy = vi
      .spyOn(lifecycle, 'prepareShutdown')
      .mockResolvedValue(undefined)

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/shutdown`, {
        method: 'POST',
        headers: { 'x-concatenator-token': testToken },
      })

      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.success).toBe(true)
      expect(json.message).toBe('Shutting down...')
      expect(prepareSpy).toHaveBeenCalled()
    } finally {
      prepareSpy.mockRestore()
    }
  })

  it('handles LifecycleManager error during POST /api/shutdown and invokes process.exit(1)', async () => {
    const lifecycle = LifecycleManager.getInstance()
    const prepareSpy = vi
      .spyOn(lifecycle, 'prepareShutdown')
      .mockRejectedValueOnce(new Error('Shutdown cleanup failure'))
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never)

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/shutdown`, {
        method: 'POST',
        headers: { 'x-concatenator-token': testToken },
      })

      expect(res.status).toBe(200)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(exitSpy).toHaveBeenCalledWith(1)
    } finally {
      prepareSpy.mockRestore()
    }
  })

  it('enforces production rate limiting on POST /api/concatenate and GET /api/ignore-list', async () => {
    const prevNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    process.env.RATE_LIMIT_MAX_OVERRIDE = '1'

    const prodServer = await startServer(0, testToken, tmpDir, uiOrigin)
    const prodPort = (prodServer.address() as AddressInfo).port

    try {
      const headers = {
        'Content-Type': 'application/json',
        'x-concatenator-token': testToken,
      }

      // 1. POST /api/concatenate rate limit
      const concatRes1 = await fetch(
        `http://127.0.0.1:${prodPort}/api/concatenate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            targets: [{ path: 'a.ts', content: 'export const a = 1;' }],
          }),
        }
      )
      expect(concatRes1.status).toBe(200)
      await concatRes1.text()

      const concatRes2 = await fetch(
        `http://127.0.0.1:${prodPort}/api/concatenate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            targets: [{ path: 'a.ts', content: 'export const a = 1;' }],
          }),
        }
      )
      expect(concatRes2.status).toBe(429)
      const concatErr = await concatRes2.json()
      expect(concatErr.error).toContain('Rate limit exceeded')

      // 2. GET /api/ignore-list rate limit
      const ignoreRes1 = await fetch(
        `http://127.0.0.1:${prodPort}/api/ignore-list?workerId=994`,
        {
          headers: { 'x-concatenator-token': testToken },
        }
      )
      expect(ignoreRes1.status).toBe(200)
      expect(ignoreRes1.headers.get('ratelimit-limit')).toBe('1')

      const ignoreRes2 = await fetch(
        `http://127.0.0.1:${prodPort}/api/ignore-list?workerId=994`,
        {
          headers: { 'x-concatenator-token': testToken },
        }
      )
      expect(ignoreRes2.status).toBe(429)
      expect(ignoreRes2.headers.get('ratelimit-limit')).toBe('1')
      const ignoreErr = await ignoreRes2.json()
      expect(ignoreErr.error).toBe('Rate limit exceeded.')
    } finally {
      prodServer.close()
      delete process.env.RATE_LIMIT_MAX_OVERRIDE
      if (prevNodeEnv !== undefined) {
        process.env.NODE_ENV = prevNodeEnv
      } else {
        delete process.env.NODE_ENV
      }
    }
  })

  it('rejects malformed JSON, non-string patterns, and invalid body workerId on POST /api/ignore-list', async () => {
    const authHeaders = {
      'Content-Type': 'application/json',
      'x-concatenator-token': testToken,
    }

    // 1. Malformed JSON body
    const badJsonRes = await fetch(`http://127.0.0.1:${port}/api/ignore-list`, {
      method: 'POST',
      headers: authHeaders,
      body: '{ invalid json',
    })
    expect(badJsonRes.status).toBe(400)
    expect((await badJsonRes.json()).error).toBe(
      'Bad Request: Invalid payload structure'
    )

    // 2. Non-string element in patterns array
    const badPatternsRes = await fetch(
      `http://127.0.0.1:${port}/api/ignore-list`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ patterns: ['valid', 42] }),
      }
    )
    expect(badPatternsRes.status).toBe(400)
    expect((await badPatternsRes.json()).error).toBe(
      'Bad Request: Invalid payload structure'
    )

    // 3. Non-string workerId in body
    const nonStringWorkerRes = await fetch(
      `http://127.0.0.1:${port}/api/ignore-list`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ workerId: 12345, patterns: ['*.log'] }),
      }
    )
    expect(nonStringWorkerRes.status).toBe(400)
    expect((await nonStringWorkerRes.json()).error).toBe(
      'Bad Request: Invalid payload structure'
    )

    // 4. Invalid non-numeric workerId string in body
    const invalidWorkerStrRes = await fetch(
      `http://127.0.0.1:${port}/api/ignore-list`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ workerId: 'not-a-number', patterns: ['*.log'] }),
      }
    )
    expect(invalidWorkerStrRes.status).toBe(400)
    expect((await invalidWorkerStrRes.json()).error).toBe(
      'Bad Request: Invalid workerId'
    )
  })

  it('rejects DELETE /api/ignore-list on default ignore file and treats missing worker file ENOENT as no-op', async () => {
    const prevCustomPath = process.env.CONCATENATE_IGNORE_FILE_PATH
    delete process.env.CONCATENATE_IGNORE_FILE_PATH

    try {
      // 1. Attempt to delete default ignore file (no workerId) -> 400
      const defaultDelRes = await fetch(
        `http://127.0.0.1:${port}/api/ignore-list`,
        {
          method: 'DELETE',
          headers: { 'x-concatenator-token': testToken },
        }
      )
      expect(defaultDelRes.status).toBe(400)
      expect((await defaultDelRes.json()).error).toBe(
        'Cannot delete default ignore file'
      )

      // 2. Delete non-existent worker ignore file -> 200 (ENOENT swallowed)
      const missingWorkerDelRes = await fetch(
        `http://127.0.0.1:${port}/api/ignore-list?workerId=987654`,
        {
          method: 'DELETE',
          headers: { 'x-concatenator-token': testToken },
        }
      )
      expect(missingWorkerDelRes.status).toBe(200)
      expect((await missingWorkerDelRes.json()).success).toBe(true)
    } finally {
      if (prevCustomPath !== undefined) {
        process.env.CONCATENATE_IGNORE_FILE_PATH = prevCustomPath
      }
    }
  })

  it('rejects non-numeric workerId with 400 on GET /api/vfs and absolute path escape with 403 on GET /api/vfs/file', async () => {
    process.env.VFS_PATH = tmpDir
    try {
      // 1. Non-numeric workerId without ".." passes raw socket filter and fails getIgnoreFilePath -> 400
      const badWorkerRes = await fetch(
        `http://127.0.0.1:${port}/api/vfs?workerId=invalid-worker-abc`,
        {
          headers: { 'x-concatenator-token': testToken },
        }
      )
      expect(badWorkerRes.status).toBe(400)
      expect((await badWorkerRes.json()).error).toBe(
        'Bad Request: Invalid workerId'
      )

      // 2. Absolute path outside VFS_PATH without ".." triggers /api/vfs/file boundary check -> 403
      const outsidePath = path.resolve(os.tmpdir(), 'outside-vfs-target.txt')
      const escapeRes = await fetch(
        `http://127.0.0.1:${port}/api/vfs/file?path=${encodeURIComponent(outsidePath)}`,
        {
          headers: { 'x-concatenator-token': testToken },
        }
      )
      expect(escapeRes.status).toBe(403)
      expect((await escapeRes.json()).error).toBe(
        'Forbidden: Path Traversal Detected'
      )
    } finally {
      delete process.env.VFS_PATH
    }
  })

  it('serves static dist assets, unknown MIME types, and SPA index.html fallback when dist exists', async () => {
    const mockDist = path.join(tmpDir, 'dist')
    fs.mkdirSync(mockDist, { recursive: true })
    fs.writeFileSync(path.join(mockDist, 'index.html'), '<html>SPA Root</html>')
    fs.writeFileSync(path.join(mockDist, 'app.js'), 'console.log("app");')
    fs.writeFileSync(path.join(mockDist, 'blob.custombin'), 'RAW_BYTES')

    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmpDir)
    const staticServer = await startServer(0, testToken, tmpDir, uiOrigin)
    const staticPort = (staticServer.address() as AddressInfo).port

    try {
      // 1. Known MIME asset (.js)
      const jsRes = await fetch(`http://127.0.0.1:${staticPort}/app.js`)
      expect(jsRes.status).toBe(200)
      expect(jsRes.headers.get('Content-Type')).toBe(
        'application/javascript; charset=utf-8'
      )
      expect(await jsRes.text()).toContain('console.log("app");')

      // 2. Unknown extension fallback (application/octet-stream)
      const binRes = await fetch(
        `http://127.0.0.1:${staticPort}/blob.custombin`
      )
      expect(binRes.status).toBe(200)
      expect(binRes.headers.get('Content-Type')).toBe(
        'application/octet-stream'
      )
      expect(await binRes.text()).toBe('RAW_BYTES')

      // 3. SPA fallback to index.html for unknown client-side routes
      const spaRes = await fetch(
        `http://127.0.0.1:${staticPort}/workbench/session/123`
      )
      expect(spaRes.status).toBe(200)
      expect(spaRes.headers.get('Content-Type')).toBe(
        'text/html; charset=utf-8'
      )
      expect(await spaRes.text()).toContain('SPA Root')
    } finally {
      staticServer.close()
      cwdSpy.mockRestore()
    }
  })

  it('handles unbuilt frontend fallbacks, missing package.json/gitignore defaults, and unprotected mode without token', async () => {
    const prevKelToken = process.env.KEL_TEST_TOKEN
    const prevApiToken = process.env.CONCATENATOR_API_TOKEN
    delete process.env.KEL_TEST_TOKEN
    delete process.env.CONCATENATOR_API_TOKEN

    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmpDir)
    const bareServer = await startServer(0, undefined, tmpDir, uiOrigin)
    const barePort = (bareServer.address() as AddressInfo).port

    try {
      // 1. Root route without dist returns 404 Frontend UI not built
      const rootRes = await fetch(`http://127.0.0.1:${barePort}/`)
      expect(rootRes.status).toBe(404)
      expect((await rootRes.json()).error).toBe(
        'Frontend UI not built. API is active.'
      )

      // 2. Non-root non-API route without dist returns 404 Not Found
      const notFoundRes = await fetch(`http://127.0.0.1:${barePort}/missing`)
      expect(notFoundRes.status).toBe(404)
      expect((await notFoundRes.json()).error).toBe('Not Found')

      // 3. Health reports default 0.0.0 version when package.json is missing
      const healthRes = await fetch(`http://127.0.0.1:${barePort}/api/health`)
      expect(healthRes.status).toBe(200)
      expect((await healthRes.json()).version).toBe('0.0.0')

      // 4. Unprotected /api/ignore-list falls back to DEFAULT_IGNORE_LIST when .gitignore is absent
      const ignoreRes = await fetch(
        `http://127.0.0.1:${barePort}/api/ignore-list`
      )
      expect(ignoreRes.status).toBe(200)
      const list = await ignoreRes.json()
      expect(Array.isArray(list)).toBe(true)
      expect(list.length).toBeGreaterThan(0)
    } finally {
      bareServer.close()
      cwdSpy.mockRestore()
      if (prevKelToken !== undefined) process.env.KEL_TEST_TOKEN = prevKelToken
      if (prevApiToken !== undefined)
        process.env.CONCATENATOR_API_TOKEN = prevApiToken
    }
  })

  it('rejects startServer promise when target port is already in use (EADDRINUSE)', async () => {
    await expect(
      startServer(port, testToken, tmpDir, uiOrigin)
    ).rejects.toThrow()
  })
})

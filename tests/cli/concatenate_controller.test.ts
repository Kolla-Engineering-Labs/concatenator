/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as http from 'node:http'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { EventEmitter } from 'node:events'
import { Readable, Writable } from 'node:stream'
import {
  handleConcatenate,
  parseJSONBody,
} from '../../src/cli/api/controllers/concatenate.js'
import { OUTPUT_FORMATS } from '../../src/core/constants.js'
import type { OutputFormat } from '../../src/core/types.js'

describe('Concatenate Controller & Parser Unit/Integration', () => {
  let tmpDir: string

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kel-concat-ctrl-'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (fs.existsSync(tmpDir)) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch {}
    }
  })

  describe('parseJSONBody', () => {
    it('successfully parses valid JSON chunks', async () => {
      const readable = Readable.from([
        Buffer.from('{"key":'),
        Buffer.from('"value",'),
        Buffer.from('"num":123}'),
      ]) as unknown as http.IncomingMessage

      const result = await parseJSONBody<{ key: string; num: number }>(readable)
      expect(result).toEqual({ key: 'value', num: 123 })
    })

    it('returns empty object when payload is empty or whitespace', async () => {
      const readable = Readable.from([
        Buffer.from('   '),
      ]) as unknown as http.IncomingMessage

      const result = await parseJSONBody<Record<string, unknown>>(readable)
      expect(result).toEqual({})
    })

    it('throws Invalid JSON Payload on malformed JSON', async () => {
      const readable = Readable.from([
        Buffer.from('{ malformed json '),
      ]) as unknown as http.IncomingMessage

      await expect(parseJSONBody(readable)).rejects.toThrow(
        'Invalid JSON Payload'
      )
    })

    it('throws Payload Too Large when exceeding maxBytes ceiling', async () => {
      const readable = Readable.from([
        Buffer.from('{"data": "'),
        Buffer.from('x'.repeat(100)),
        Buffer.from('"}'),
      ]) as unknown as http.IncomingMessage

      await expect(parseJSONBody(readable, 50)).rejects.toThrow(
        'Payload Too Large'
      )
    })

    it('parses string chunks in addition to Buffer chunks', async () => {
      const readable = Readable.from([
        '{"hello":',
        '"world"}',
      ]) as unknown as http.IncomingMessage

      const result = await parseJSONBody<{ hello: string }>(readable)
      expect(result).toEqual({ hello: 'world' })
    })
  })

  describe('handleConcatenate HTTP handler', () => {
    it('blocks execution when client token does not match expectedToken', async () => {
      const req = {
        headers: {
          'x-concatenator-token': 'invalid-token',
        },
      } as unknown as http.IncomingMessage

      let responseStatus = 0
      let responseBody = ''
      const res = {
        writeHead: vi.fn((status: number) => {
          responseStatus = status
        }),
        end: vi.fn((data: string) => {
          responseBody = data
        }),
      } as unknown as http.ServerResponse

      await handleConcatenate(req, res, 'expected-token-xyz', tmpDir)

      expect(responseStatus).toBe(403)
      expect(JSON.parse(responseBody).error).toBe(
        'Zero-Trust Perimeter Violation'
      )
    })

    it('processes drag-and-drop virtual files with in-memory content', async () => {
      const payload = {
        targets: [
          {
            path: 'virtual/file1.ts',
            content: 'export const v = 42;\n',
          },
        ],
        matrix: {
          outputFormat: 'xml',
          enableNeutralization: false,
        },
      }

      const req = Readable.from([
        Buffer.from(JSON.stringify(payload)),
      ]) as unknown as http.IncomingMessage
      ;(req as any).headers = {}

      const headers: Record<string, string> = {}
      const chunks: Buffer[] = []

      const res = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: vi.fn((key: string, value: string) => {
          headers[key] = value
        }),
        writeHead: vi.fn(),
        write: vi.fn((chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          return true
        }),
        end: vi.fn((chunk?: Buffer | string) => {
          if (chunk) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          }
          ;(res as any).writableEnded = true
        }),
        on: vi.fn(),
        once: vi.fn(),
        emit: vi.fn(),
        removeListener: vi.fn(),
      } as unknown as http.ServerResponse

      await handleConcatenate(req, res, undefined, tmpDir)

      // Allow stream to flush
      await new Promise((resolve) => setTimeout(resolve, 100))

      expect(res.statusCode).toBe(200)
      expect(headers['Content-Type']).toBe('application/xml; charset=utf-8')
      expect(headers['X-Kolla-Stream']).toBe('active')
      expect(headers['Content-Disposition']).toMatch(
        /concatenator-export-\d+\.xml/
      )

      const output = Buffer.concat(chunks).toString('utf-8')
      expect(output).toContain('export const v = 42;')
    })

    it('processes all Core output formats with matching extensions and Content-Type headers', async () => {
      const expectedByFormat: Record<
        OutputFormat,
        { ext: string; contentType: string }
      > = {
        text: { ext: 'txt', contentType: 'text/plain; charset=utf-8' },
        markdown: { ext: 'md', contentType: 'text/markdown; charset=utf-8' },
        xml: { ext: 'xml', contentType: 'application/xml; charset=utf-8' },
      }

      for (const format of OUTPUT_FORMATS) {
        const payload = {
          targets: [
            {
              path: 'virtual/test.txt',
              content: 'hello world',
            },
          ],
          matrix: {
            outputFormat: format,
          },
        }

        const req = Readable.from([
          Buffer.from(JSON.stringify(payload)),
        ]) as unknown as http.IncomingMessage
        ;(req as any).headers = {}

        const headers: Record<string, string> = {}
        const res = {
          statusCode: 200,
          headersSent: false,
          writableEnded: false,
          setHeader: vi.fn((key: string, value: string) => {
            headers[key] = value
          }),
          writeHead: vi.fn(),
          write: vi.fn(),
          end: vi.fn(),
          on: vi.fn(),
          once: vi.fn(),
          emit: vi.fn(),
          removeListener: vi.fn(),
        } as unknown as http.ServerResponse

        await handleConcatenate(req, res, undefined, tmpDir)
        await new Promise((resolve) => setTimeout(resolve, 50))

        const { ext: expectedExt, contentType } = expectedByFormat[format]
        expect(headers['Content-Disposition']).toMatch(
          new RegExp(`concatenator-export-\\d+\\.${expectedExt}"$`)
        )
        expect(headers['Content-Type']).toBe(contentType)
      }
    })

    it('rejects unsupported output formats (e.g. pdf) with 400', async () => {
      const payload = {
        targets: [{ path: 'virtual/test.txt', content: 'hello world' }],
        matrix: { outputFormat: 'pdf' },
      }

      const req = Readable.from([
        Buffer.from(JSON.stringify(payload)),
      ]) as unknown as http.IncomingMessage
      ;(req as any).headers = {}

      const writeHead = vi.fn()
      const end = vi.fn()
      const res = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: vi.fn(),
        writeHead,
        write: vi.fn(),
        end,
        on: vi.fn(),
        once: vi.fn(),
        emit: vi.fn(),
        removeListener: vi.fn(),
      } as unknown as http.ServerResponse

      await handleConcatenate(req, res, undefined, tmpDir)

      expect(writeHead).toHaveBeenCalledWith(400, {
        'Content-Type': 'application/json',
      })
      const body = JSON.parse(end.mock.calls[0][0] as string)
      expect(body.error).toContain("Unsupported outputFormat 'pdf'")
    })

    it('falls back to crawler when no targets provided', async () => {
      fs.writeFileSync(
        path.join(tmpDir, 'crawled.ts'),
        'export const crawled = true;\n'
      )

      const payload = {
        customIgnores: ['*.ignored'],
        matrix: {
          outputFormat: 'markdown',
        },
      }

      const req = Readable.from([
        Buffer.from(JSON.stringify(payload)),
      ]) as unknown as http.IncomingMessage
      ;(req as any).headers = {}

      const chunks: Buffer[] = []
      let resolveEnd!: () => void
      const ended = new Promise<void>((resolve) => {
        resolveEnd = resolve
      })
      const res = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: vi.fn(),
        writeHead: vi.fn(),
        write: vi.fn((chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          return true
        }),
        end: vi.fn((chunk?: Buffer | string) => {
          if (chunk) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          }
          ;(res as any).writableEnded = true
          resolveEnd()
        }),
        on: vi.fn(),
        once: vi.fn(),
        emit: vi.fn(),
        removeListener: vi.fn(),
      } as unknown as http.ServerResponse

      await handleConcatenate(req, res, undefined, tmpDir)
      await ended

      const output = Buffer.concat(chunks).toString('utf-8')
      expect(output).toContain('crawled.ts')
      expect(output).toContain('export const crawled = true;')
    })

    it('returns 400 when JSON body is malformed', async () => {
      const req = Readable.from([
        Buffer.from('not valid json'),
      ]) as unknown as http.IncomingMessage
      ;(req as any).headers = {}

      let status = 0
      let body = ''
      const res = {
        headersSent: false,
        writeHead: vi.fn((code: number) => {
          status = code
        }),
        end: vi.fn((data: string) => {
          body = data
        }),
      } as unknown as http.ServerResponse

      await handleConcatenate(req, res, undefined, tmpDir)

      expect(status).toBe(400)
      expect(JSON.parse(body).error).toBe('Invalid JSON Payload')
    })

    it('returns 500 when filesystem boundary check encounters unexpected system fault', async () => {
      const req = Readable.from([
        Buffer.from(JSON.stringify({ targets: ['some-file.ts'] })),
      ]) as unknown as http.IncomingMessage
      ;(req as any).headers = {}

      let status = 0
      let body = ''

      // ── Synthetic Socket Upcast ──
      const res = new Writable({
        write(chunk, encoding, callback) {
          body += chunk.toString()
          callback()
        },
      }) as unknown as http.ServerResponse

      // ── Compiler Override ──
      // Bypass strict readonly/overload signatures for the synthetic socket
      Object.defineProperty(res, 'headersSent', {
        value: false,
        writable: true,
      })

      // Trap direct assignments to res.statusCode
      Object.defineProperty(res, 'statusCode', {
        set(code: number) {
          status = code
        },
        get() {
          return status
        },
      })

      res.writeHead = vi.fn((code: number) => {
        status = code
      }) as any
      res.setHeader = vi.fn() // Explicitly mock the missing header function
      res.end = vi.fn((data?: string) => {
        if (data) body += data
      }) as any

      // ── Physical OS Fault Injection ──
      // Provoke kernel-level ENOENT during pre-flight fs.lstatSync(targetDir)
      const missingDir = path.join(tmpDir, 'non-existent-boundary-fault')

      await handleConcatenate(req, res, undefined, missingDir)

      expect(status).toBe(500)
      expect(JSON.parse(body).error).toContain('ENOENT')
    })

    it('blocks execution when client token header is missing', async () => {
      const req = {
        headers: {},
      } as unknown as http.IncomingMessage

      let responseStatus = 0
      let responseBody = ''
      const res = {
        writeHead: vi.fn((status: number) => {
          responseStatus = status
        }),
        end: vi.fn((data: string) => {
          responseBody = data
        }),
      } as unknown as http.ServerResponse

      await handleConcatenate(req, res, 'expected-token-xyz', tmpDir)

      expect(responseStatus).toBe(403)
      expect(JSON.parse(responseBody).error).toBe(
        'Zero-Trust Perimeter Violation'
      )
    })

    it('rejects symbolic link root execution directory with SecurityViolation', async () => {
      const symlinkPath = path.join(
        os.tmpdir(),
        `kel-ctrl-symlink-${Date.now()}`
      )
      try {
        fs.symlinkSync(
          tmpDir,
          symlinkPath,
          process.platform === 'win32' ? 'junction' : 'dir'
        )
      } catch {
        return
      }

      const req = Readable.from([
        Buffer.from(JSON.stringify({ outputFormat: 'markdown' })),
      ]) as unknown as http.IncomingMessage
      ;(req as unknown as { headers: Record<string, string> }).headers = {}

      let status = 0
      let body = ''
      const res = {
        headersSent: false,
        writeHead: vi.fn((code: number) => {
          status = code
        }),
        end: vi.fn((data: string) => {
          body = data
        }),
      } as unknown as http.ServerResponse

      try {
        await handleConcatenate(req, res, undefined, symlinkPath)
        expect(status).toBe(500)
        expect(JSON.parse(body).error).toContain('Security Violation')
      } finally {
        if (fs.existsSync(symlinkPath)) {
          fs.unlinkSync(symlinkPath)
        }
      }
    })

    it('reads local VFS targets, skips missing/directory entries, and blocks nested path traversal', async () => {
      fs.writeFileSync(
        path.join(tmpDir, 'real.ts'),
        'export const realFile = 1;\n'
      )
      fs.mkdirSync(path.join(tmpDir, 'subdir'), { recursive: true })

      const payload = {
        targets: [
          'real.ts',
          'subdir',
          'does-not-exist.ts',
          'sub/../../../outside.txt',
        ],
      }

      const req = Readable.from([
        Buffer.from(JSON.stringify(payload)),
      ]) as unknown as http.IncomingMessage
      ;(req as unknown as { headers: Record<string, string> }).headers = {}

      const chunks: Buffer[] = []
      const res = new Writable({
        write(chunk, _encoding, callback) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          callback()
        },
      }) as unknown as http.ServerResponse
      res.setHeader = vi.fn()
      res.writeHead = vi.fn() as unknown as typeof res.writeHead

      const finished = new Promise<void>((resolve) => {
        res.on('finish', () => resolve())
      })

      await handleConcatenate(req, res, undefined, tmpDir)
      await finished

      const output = Buffer.concat(chunks).toString('utf-8')
      expect(output).toContain('real.ts')
      expect(output).toContain('export const realFile = 1;')
      expect(output).not.toContain('outside.txt')
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('[SECURITY] Path traversal blocked')
      )
    })

    it('destroys nodeReadable stream on premature client close before writableEnded', async () => {
      const destroySpy = vi.fn()
      const slowStream = new Readable({
        read() {
          // Keep stream open until destroyed
        },
      })
      const originalDestroy = slowStream.destroy.bind(slowStream)
      slowStream.destroy = ((err?: Error) => {
        destroySpy()
        return originalDestroy(err)
      }) as typeof slowStream.destroy

      vi.spyOn(Readable, 'fromWeb').mockReturnValueOnce(slowStream)

      const req = Readable.from([
        Buffer.from(
          JSON.stringify({
            targets: [{ path: 'a.ts', content: 'const a = 1;' }],
          })
        ),
      ]) as unknown as http.IncomingMessage
      ;(req as unknown as { headers: Record<string, string> }).headers = {}

      const resEmitter = new EventEmitter()
      const res = Object.assign(resEmitter, {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: vi.fn(),
        writeHead: vi.fn(),
        write: vi.fn(() => true),
        end: vi.fn(),
        destroy: vi.fn(),
      }) as unknown as http.ServerResponse

      await handleConcatenate(req, res, undefined, tmpDir)
      resEmitter.emit('close')

      expect(destroySpy).toHaveBeenCalled()
    })

    it('returns 500 JSON when nodeReadable emits error before headersSent', async () => {
      const failingStream = new Readable({
        read() {},
      })
      vi.spyOn(Readable, 'fromWeb').mockReturnValueOnce(failingStream)

      const req = Readable.from([
        Buffer.from(
          JSON.stringify({
            targets: [{ path: 'a.ts', content: 'const a = 1;' }],
          })
        ),
      ]) as unknown as http.IncomingMessage
      ;(req as unknown as { headers: Record<string, string> }).headers = {}

      let status = 0
      let body = ''
      const resEmitter = new EventEmitter()
      const res = Object.assign(resEmitter, {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: vi.fn(),
        writeHead: vi.fn((code: number) => {
          status = code
        }),
        write: vi.fn(() => true),
        end: vi.fn((data?: string) => {
          if (data) body = data
        }),
        destroy: vi.fn(),
      }) as unknown as http.ServerResponse

      await handleConcatenate(req, res, undefined, tmpDir)
      failingStream.emit('error', new Error('Simulated upstream stream fault'))

      expect(status).toBe(500)
      expect(JSON.parse(body).error).toBe('Simulated upstream stream fault')
    })

    it('destroys response when nodeReadable emits error after headersSent', async () => {
      const failingStream = new Readable({
        read() {},
      })
      vi.spyOn(Readable, 'fromWeb').mockReturnValueOnce(failingStream)

      const req = Readable.from([
        Buffer.from(
          JSON.stringify({
            targets: [{ path: 'a.ts', content: 'const a = 1;' }],
          })
        ),
      ]) as unknown as http.IncomingMessage
      ;(req as unknown as { headers: Record<string, string> }).headers = {}

      const destroySpy = vi.fn()
      const resEmitter = new EventEmitter()
      const res = Object.assign(resEmitter, {
        statusCode: 200,
        headersSent: true,
        writableEnded: false,
        setHeader: vi.fn(),
        writeHead: vi.fn(),
        write: vi.fn(() => true),
        end: vi.fn(),
        destroy: destroySpy,
      }) as unknown as http.ServerResponse

      await handleConcatenate(req, res, undefined, tmpDir)
      const streamErr = new Error('Mid-stream socket failure')
      failingStream.emit('error', streamErr)

      expect(destroySpy).toHaveBeenCalledWith(streamErr)
    })

    it('destroys response in catch block when headersSent is already true and maps message-based 413 status', async () => {
      // 1. headersSent = true in catch block -> res.destroy(err)
      const req1 = Readable.from([
        Buffer.from('invalid-json'),
      ]) as unknown as http.IncomingMessage
      ;(req1 as unknown as { headers: Record<string, string> }).headers = {}

      const destroySpy = vi.fn()
      const res1 = {
        headersSent: true,
        writeHead: vi.fn(),
        end: vi.fn(),
        destroy: destroySpy,
      } as unknown as http.ServerResponse

      await handleConcatenate(req1, res1, undefined, tmpDir)
      expect(destroySpy).toHaveBeenCalled()

      // 2. Fallback message-based 413 mapping when err.statusCode is undefined
      const failingReq = new Readable({
        read() {
          this.destroy(new Error('Payload Too Large'))
        },
      }) as unknown as http.IncomingMessage
      ;(failingReq as unknown as { headers: Record<string, string> }).headers =
        {}

      let status2 = 0
      let body2 = ''
      const res2 = {
        headersSent: false,
        writeHead: vi.fn((code: number) => {
          status2 = code
        }),
        end: vi.fn((data: string) => {
          body2 = data
        }),
      } as unknown as http.ServerResponse

      await handleConcatenate(failingReq, res2, undefined, tmpDir)
      expect(status2).toBe(413)
      expect(JSON.parse(body2).error).toBe('Payload Too Large')
    })
  })
})

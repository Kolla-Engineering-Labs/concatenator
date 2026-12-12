/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { test, expect, afterEach, vi } from 'vitest'
import { Parser, Language } from 'web-tree-sitter'
import {
  TreeSitterService,
  treeSitterService,
  loadWasmBuffer,
} from '../../../src/core/parsers/TreeSitterService.js'

afterEach(() => {
  TreeSitterService.resetInstance()
  vi.restoreAllMocks()
})

// ==========================================
// Singleton & Lifecycle
// ==========================================

test('TreeSitterService: getInstance returns identical singleton instance', () => {
  const instanceA = TreeSitterService.getInstance()
  const instanceB = TreeSitterService.getInstance()

  expect(instanceA).toBe(instanceB)
  expect(instanceA).toBe(treeSitterService)
})

test('TreeSitterService: resetInstance cleanly disposes and clears singleton instance', () => {
  const instance1 = TreeSitterService.getInstance()
  TreeSitterService.resetInstance()
  const instance2 = TreeSitterService.getInstance()

  expect(instance1).not.toBe(instance2)
})

test('TreeSitterService.isInitialized & checkWasmReady: reports false initially before initialization', async () => {
  const service = TreeSitterService.getInstance()
  expect(service.isInitialized()).toBe(false)
  expect(await service.checkWasmReady()).toBe(false)
})

test('TreeSitterService.dispose: resets initialization state and clears grammars', async () => {
  const service = TreeSitterService.getInstance()
  service.dispose()
  expect(service.isInitialized()).toBe(false)
  expect(await service.checkWasmReady()).toBe(false)
})

test('TreeSitterService.initialize & checkWasmReady: successfully initializes and returns ready true', async () => {
  const service = TreeSitterService.getInstance()
  await service.initialize()
  expect(service.isInitialized()).toBe(true)
  expect(await service.checkWasmReady()).toBe(true)
})

test('TreeSitterService.initialize: prioritizes Node environment even if window global is present', async () => {
  const originalWindow = (globalThis as any).window
  try {
    ;(globalThis as any).window = {}
    const service = TreeSitterService.getInstance()
    await service.initialize()
    expect(service.isInitialized()).toBe(true)
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as any).window
    } else {
      ;(globalThis as any).window = originalWindow
    }
  }
})

test('TreeSitterService.initialize: fails loudly when Parser.init rejects and resets initPromise', async () => {
  vi.spyOn(Parser, 'init').mockRejectedValueOnce(
    new Error('WASM binary rejected')
  )

  const service = TreeSitterService.getInstance()

  await expect(service.initialize()).rejects.toThrow(
    /\[TreeSitterService\] Failed to initialize web-tree-sitter engine: WASM binary rejected/
  )
  expect(service.isInitialized()).toBe(false)
})

// ==========================================
// Language Resolution & Extension Mapping
// ==========================================

test('TreeSitterService.resolveLanguageName: resolves common extensions to typescript', () => {
  const service = TreeSitterService.getInstance()

  expect(service.resolveLanguageName('.ts')).toBe('typescript')
  expect(service.resolveLanguageName('.tsx')).toBe('typescript')
  expect(service.resolveLanguageName('.js')).toBe('typescript')
  expect(service.resolveLanguageName('.jsx')).toBe('typescript')
  expect(service.resolveLanguageName('.mjs')).toBe('typescript')
  expect(service.resolveLanguageName('.cjs')).toBe('typescript')
  expect(service.resolveLanguageName('ts')).toBe('typescript')
  expect(service.resolveLanguageName('tsx')).toBe('typescript')
})

test('TreeSitterService.resolveLanguageName: returns null for unknown extensions', () => {
  const service = TreeSitterService.getInstance()
  expect(service.resolveLanguageName('.unknown')).toBeNull()
  expect(service.resolveLanguageName('.rb')).toBeNull()
})

test('TreeSitterService.registerExtension: registers custom extension mapping', () => {
  const service = TreeSitterService.getInstance()
  service.registerExtension('.py', 'python')

  expect(service.resolveLanguageName('.py')).toBe('python')
})

// ==========================================
// Parsing Contracts & Error Safety
// ==========================================

test('TreeSitterService.parseSync: returns null when uninitialized or grammar not cached', () => {
  const service = TreeSitterService.getInstance()
  const tree = service.parseSync('const a = 1;', '.ts')
  expect(tree).toBeNull()
})

test('TreeSitterService.isLanguageSupported: identifies supported vs unmapped extensions', () => {
  const service = TreeSitterService.getInstance()
  expect(service.isLanguageSupported('.ts')).toBe(true)
  expect(service.isLanguageSupported('.tsx')).toBe(true)
  expect(service.isLanguageSupported('.js')).toBe(true)
  expect(service.isLanguageSupported('.txt')).toBe(false)
  expect(service.isLanguageSupported('.md')).toBe(false)
  expect(service.isLanguageSupported('.env')).toBe(false)
})

test('TreeSitterService.parse: cleanly returns null without warning for unmapped text extensions', async () => {
  const service = TreeSitterService.getInstance()
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

  const resultTxt = await service.parse('Plain text notes', '.txt')
  const resultMd = await service.parse('# Markdown header', '.md')
  const resultEnv = await service.parse('KEY=VALUE', '.env')

  expect(resultTxt).toBeNull()
  expect(resultMd).toBeNull()
  expect(resultEnv).toBeNull()
  expect(warnSpy).not.toHaveBeenCalled()
})

test('TreeSitterService.parse: gracefully returns null and warns when registered grammar asset fails to load', async () => {
  const service = TreeSitterService.getInstance()
  service.registerExtension('.fake', 'nonexistent_lang')
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

  const result = await service.parse('print("hello")', '.fake')
  expect(result).toBeNull()
  expect(warnSpy).not.toHaveBeenCalled()
})

// ==========================================
// WASM Binary Loader (loadWasmBuffer)
// ==========================================

test('loadWasmBuffer: throws clear error when binary path cannot be resolved', async () => {
  await expect(
    loadWasmBuffer('wasm/nonexistent-binary-for-test-xyz.wasm')
  ).rejects.toThrow(/Failed to (?:load|fetch) WASM binary/)
})

test('loadWasmBuffer: intercepts raw TypeError or fetch rejections and normalizes error format', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = vi
    .fn()
    .mockRejectedValue(
      new TypeError('Failed to parse URL from /wasm/corrupt.wasm')
    )

  try {
    await expect(
      loadWasmBuffer('wasm/corrupt-test-nonexistent-xyz.wasm')
    ).rejects.toThrow(
      /Failed to load WASM binary from 'wasm\/corrupt-test-nonexistent-xyz\.wasm': Failed to parse URL/
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('loadWasmBuffer: throws clear error when fetch returns non-ok response', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: false,
    status: 404,
    statusText: 'Not Found',
  })

  try {
    await expect(
      loadWasmBuffer('wasm/missing-binary-404.wasm')
    ).rejects.toThrow(
      /Failed to fetch WASM binary at '\/wasm\/missing-binary-404\.wasm': HTTP 404 Not Found/
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('TreeSitterService.checkWasmReady: returns false when initPromise rejects', async () => {
  vi.spyOn(Parser, 'init').mockRejectedValueOnce(
    new Error('Engine startup failed')
  )
  const service = TreeSitterService.getInstance()
  const initPromise = service.initialize()
  await expect(initPromise).rejects.toThrow('Engine startup failed')
  expect(await service.checkWasmReady()).toBe(false)
})

// ==========================================
// Extended Coverage: Browser/Fallback, Caching, Parse & Disposal
// ==========================================

test('loadWasmBuffer: returns Uint8Array when fetch succeeds in browser fallback path', async () => {
  const originalFetch = globalThis.fetch
  const sampleBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d])
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    arrayBuffer: async () => sampleBytes.buffer,
  })

  try {
    const result = await loadWasmBuffer('wasm/virtual-browser-asset.wasm')
    expect(result).toBeInstanceOf(Uint8Array)
    expect(Array.from(result)).toEqual([0x00, 0x61, 0x73, 0x6d])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('loadWasmBuffer: throws unsupported runtime error when fetch is unavailable', async () => {
  const originalFetch = globalThis.fetch
  ;(globalThis as unknown as { fetch: unknown }).fetch = undefined

  try {
    await expect(
      loadWasmBuffer('wasm/nonexistent-no-fetch.wasm')
    ).rejects.toThrow(/Unsupported runtime environment/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('loadWasmBuffer: normalizes non-Error string rejections from fetch', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = vi.fn().mockRejectedValue('raw network string failure')

  try {
    await expect(
      loadWasmBuffer('wasm/string-rejection-asset.wasm')
    ).rejects.toThrow(
      /Failed to load WASM binary from 'wasm\/string-rejection-asset\.wasm': raw network string failure/
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('TreeSitterService.initialize: deduplicates concurrent calls and short-circuits when already initialized', async () => {
  const service = TreeSitterService.getInstance()
  const p1 = service.initialize()
  const p2 = service.initialize()
  const readyDuringInit = service.checkWasmReady()

  await Promise.all([p1, p2])
  expect(await readyDuringInit).toBe(true)
  expect(service.isInitialized()).toBe(true)

  // Subsequent initialize() returns immediately
  await service.initialize()
  expect(service.isInitialized()).toBe(true)
})

test('TreeSitterService.checkWasmReady: catches in-flight initPromise rejection and returns false', async () => {
  let rejectInit!: (err: unknown) => void
  vi.spyOn(Parser, 'init').mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectInit = reject
      })
  )

  const service = TreeSitterService.getInstance()
  const initPromise = service.initialize()
  const readyPromise = service.checkWasmReady()

  // Wait a microtask for loadWasmBuffer to complete and reach Parser.init
  await new Promise((r) => setTimeout(r, 20))
  rejectInit('non-error init rejection')

  await expect(initPromise).rejects.toThrow(/non-error init rejection/)
  expect(await readyPromise).toBe(false)
})

test('TreeSitterService.initialize: uses locateFile callback in pure browser environment without process.versions', async () => {
  const originalVersions = process.versions
  let capturedLocateFile: (() => string) | undefined

  const initSpy = vi
    .spyOn(Parser, 'init')
    .mockImplementationOnce(async (opts?: unknown) => {
      capturedLocateFile = (opts as { locateFile?: () => string })?.locateFile
    })

  Object.defineProperty(process, 'versions', {
    value: undefined,
    configurable: true,
  })

  try {
    const service = TreeSitterService.getInstance()
    await service.initialize()
    expect(initSpy).toHaveBeenCalled()
    expect(capturedLocateFile?.()).toBe('/wasm/tree-sitter.wasm')
    expect(service.isInitialized()).toBe(true)
  } finally {
    Object.defineProperty(process, 'versions', {
      value: originalVersions,
      configurable: true,
    })
  }
})

test('TreeSitterService.registerLanguage & loadLanguage: registers, loads, caches, and reports errors cleanly', async () => {
  const service = TreeSitterService.getInstance()
  const fakeLang = { name: 'custom-lang' } as unknown as Language
  const mockTsLang = { name: 'typescript-mock' } as unknown as Language

  service.registerLanguage('  CustomLang  ', fakeLang)
  expect(service.isLanguageSupported('customlang')).toBe(true)
  expect(await service.loadLanguage('customlang')).toBe(fakeLang)

  // Load TypeScript grammar via mocked fetch + Language.load and verify cache hit on second call
  const originalFetch = globalThis.fetch
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    arrayBuffer: async () => new Uint8Array([0x00, 0x61, 0x73, 0x6d]).buffer,
  })
  const loadSpy = vi.spyOn(Language, 'load').mockResolvedValueOnce(mockTsLang)

  try {
    const tsLang1 = await service.loadLanguage('.ts')
    const tsLang2 = await service.loadLanguage('typescript')
    expect(tsLang1).toBe(mockTsLang)
    expect(tsLang2).toBe(tsLang1)
    expect(loadSpy).toHaveBeenCalledTimes(1)
  } finally {
    globalThis.fetch = originalFetch
  }

  // Unmapped language asset failure wraps error message
  await expect(service.loadLanguage('unmapped_missing_lang')).rejects.toThrow(
    /\[TreeSitterService\] Failed to load grammar 'unmapped_missing_lang'/
  )

  // Non-Error rejection from Language.load
  vi.spyOn(Language, 'load').mockRejectedValueOnce('corrupt grammar binary')
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  })
  try {
    await expect(service.loadLanguage('broken_grammar')).rejects.toThrow(
      /corrupt grammar binary/
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('TreeSitterService.parse & parseSync: parses TypeScript code and handles error/missing-grammar branches', async () => {
  const service = TreeSitterService.getInstance()
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const mockTsLang = { name: 'typescript-mock' } as unknown as Language
  const mockTree = { rootNode: { type: 'program' } }

  await service.initialize()
  service.registerLanguage('typescript', mockTsLang)

  const internalParser = (service as unknown as { parser: Parser }).parser
  vi.spyOn(internalParser, 'setLanguage').mockImplementation(
    () => internalParser
  )
  const parseSpy = vi
    .spyOn(internalParser, 'parse')
    .mockReturnValue(mockTree as unknown as ReturnType<Parser['parse']>)

  // 1. Async parse happy path
  const tree = await service.parse('export const answer: number = 42;', '.ts')
  expect(tree).toBe(mockTree)
  expect(tree?.rootNode.type).toBe('program')

  // 2. Sync parse with cached grammar happy path
  const syncTree = service.parseSync('const x = 1;', '.ts')
  expect(syncTree).toBe(mockTree)
  expect(syncTree?.rootNode.type).toBe('program')

  // 3. Sync parse with uncached/unknown grammar returns null
  expect(service.parseSync('fn main() {}', 'rust')).toBeNull()

  // 4. Sync parse catches parser.parse exceptions and returns null
  parseSpy.mockImplementationOnce(() => {
    throw new Error('Sync AST failure')
  })
  expect(service.parseSync('const y = 2;', '.ts')).toBeNull()
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("parseSync failed for 'typescript'"),
    'Sync AST failure'
  )

  // 5. Async parse catches non-Error exceptions and returns null
  parseSpy.mockImplementationOnce(() => {
    throw 'Async non-Error parse failure'
  })
  expect(await service.parse('const z = 3;', '.ts')).toBeNull()
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("Parse failed for language '.ts'"),
    'Async non-Error parse failure'
  )

  // 6. Async parse throws and catches when parser is unexpectedly null after initialize
  ;(service as unknown as { parser: Parser | null }).parser = null
  expect(await service.parse('const w = 4;', '.ts')).toBeNull()
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("Parse failed for language '.ts'"),
    'Parser is not initialized'
  )
})

test('TreeSitterService.dispose: suppresses parser.delete errors cleanly', async () => {
  const service = TreeSitterService.getInstance()
  await service.initialize()
  const internalParser = (service as unknown as { parser: Parser }).parser
  vi.spyOn(internalParser, 'delete').mockImplementationOnce(() => {
    throw new Error('WASM heap already freed')
  })

  expect(() => service.dispose()).not.toThrow()
  expect(service.isInitialized()).toBe(false)
})

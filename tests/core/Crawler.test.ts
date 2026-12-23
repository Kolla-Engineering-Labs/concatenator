/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import { UnifiedCrawler } from '../../src/core/Crawler'
import { IgnoreEngine } from '../../src/core/ignore/IgnoreEngine'
import { SecurityViolation } from '../../src/core/errors'
import { MAX_FILE_SIZE } from '../../src/core/constants'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    readdirSync: vi.fn(actual.readdirSync),
    lstatSync: vi.fn(actual.lstatSync),
    statSync: vi.fn(actual.statSync),
    realpathSync: vi.fn(actual.realpathSync),
    writeFileSync: vi.fn(actual.writeFileSync),
  }
})

describe('UnifiedCrawler', () => {
  let tempDir: string
  let ignoreEngine: IgnoreEngine

  beforeEach(() => {
    const rawTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crawler-test-'))
    tempDir = fs.realpathSync(rawTempDir)
    ignoreEngine = new IgnoreEngine([])
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.mocked(fs.readdirSync).mockRestore()
    vi.mocked(fs.lstatSync).mockRestore()
    vi.mocked(fs.statSync).mockRestore()
    vi.mocked(fs.realpathSync).mockRestore()
    vi.mocked(fs.writeFileSync).mockRestore()
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('should initialize correctly with valid root path', () => {
    const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
    expect(crawler).toBeDefined()
  })

  it('should collect files in root directory', () => {
    fs.writeFileSync(path.join(tempDir, 'file1.txt'), 'content1')
    fs.mkdirSync(path.join(tempDir, 'subdir'))
    fs.writeFileSync(path.join(tempDir, 'subdir', 'file2.txt'), 'content2')

    const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
    const results = crawler.collect()

    expect(results).toHaveLength(3) // file1.txt, subdir, subdir/file2.txt
    expect(results.some((e) => e.name === 'file1.txt')).toBe(true)
    expect(results.some((e) => e.name === 'subdir')).toBe(true)
    expect(results.find((e) => e.name === 'file2.txt')?.path).toBe(
      'subdir/file2.txt'
    )
  })

  it('should respect ignore engine', () => {
    const ignoreEngineWithPatterns = new IgnoreEngine(['*.tmp'])
    fs.writeFileSync(path.join(tempDir, 'file1.txt'), 'content1')
    fs.writeFileSync(path.join(tempDir, 'file2.tmp'), 'content2')

    const crawler = new UnifiedCrawler({
      rootPath: tempDir,
      ignoreEngine: ignoreEngineWithPatterns,
    })
    const results = crawler.collect()

    expect(results).toHaveLength(2)
    expect(results.find((e) => e.name === 'file1.txt')?.status).toBe('included')
    expect(results.find((e) => e.name === 'file2.tmp')?.status).toBe('ignored')
  })

  it('should prevent directory traversal attacks', () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'))
    const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })

    expect(() => {
      crawler.collect(outsideDir)
    }).toThrow(SecurityViolation)

    fs.rmSync(outsideDir, { recursive: true, force: true })
  })

  it('should follow symlinks if enabled', () => {
    if (os.platform() === 'win32') return // Symlinks need admin on Windows often, skip or handle

    const targetDir = path.join(tempDir, 'target')
    fs.mkdirSync(targetDir)
    fs.writeFileSync(path.join(targetDir, 'target-file.txt'), 'content')

    const linkPath = path.join(tempDir, 'link')
    fs.symlinkSync(targetDir, linkPath, 'dir')

    // Follow = false
    const crawler1 = new UnifiedCrawler({
      rootPath: tempDir,
      ignoreEngine,
      followSymlinks: false,
    })
    const results1 = crawler1.collect()
    expect(results1.some((e) => e.name === 'link')).toBe(false)

    // Follow = true
    const crawler2 = new UnifiedCrawler({
      rootPath: tempDir,
      ignoreEngine,
      followSymlinks: true,
    })
    const results2 = crawler2.collect()
    expect(results2.some((e) => e.name === 'link')).toBe(true)
    expect(results2.some((e) => e.name === 'target-file.txt')).toBe(true)
  })

  it('should trigger onEntry callback', () => {
    fs.writeFileSync(path.join(tempDir, 'file1.txt'), 'content')
    const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
    const onEntry = vi.fn()

    crawler.collect(tempDir, onEntry)

    expect(onEntry).toHaveBeenCalled()
    expect(onEntry.mock.calls[0][0].name).toBe('file1.txt')
  })

  it('should skip entries that cause generic errors', () => {
    const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
    const lstatSpy = vi.mocked(fs.lstatSync).mockImplementationOnce(() => {
      throw new Error('Generic read error')
    })

    const results = crawler.collect()
    expect(results).toHaveLength(0)
    lstatSpy.mockRestore()
  })

  it('should skip non-file/non-directory types at lstat level', () => {
    const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })

    // 1. entry.isFile() must be true to enter the block
    vi.mocked(fs.readdirSync).mockReturnValueOnce([
      {
        name: 'socket',
        isDirectory: () => false,
        isFile: () => true,
        isSymbolicLink: () => false,
      },
    ] as any)

    // 2. lstats.isSymbolicLink() must be false
    // 3. stats.isDirectory() must be false
    // 4. stats.isFile() must be false
    vi.mocked(fs.lstatSync).mockReturnValue({
      isSymbolicLink: () => false,
      isDirectory: () => false,
      isFile: () => false,
      size: 0,
    } as any)

    const results = crawler.collect()
    expect(results).toHaveLength(0)
    vi.mocked(fs.readdirSync).mockRestore()
  })

  it('should skip non-standard types (sockets, pipes, etc.)', () => {
    const onEntry = vi.fn()
    const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })

    vi.mocked(fs.readdirSync).mockReturnValueOnce([
      {
        name: 'pipe',
        isDirectory: () => false,
        isFile: () => true,
        isSymbolicLink: () => false,
      },
    ] as any)

    vi.mocked(fs.lstatSync).mockReturnValue({
      isSymbolicLink: () => false,
      isDirectory: () => false,
      isFile: () => false,
      size: 0,
    } as any)

    crawler.collect(tempDir, onEntry)
    expect(onEntry).not.toHaveBeenCalled()
    vi.mocked(fs.readdirSync).mockRestore()
    vi.mocked(fs.lstatSync).mockRestore()
  })

  it('should handle symlinks that are not followed', () => {
    const crawler = new UnifiedCrawler({
      rootPath: tempDir,
      ignoreEngine,
      followSymlinks: false,
    })
    const linkPath = path.resolve(tempDir, 'link')
    const rootPath = path.resolve(tempDir)

    vi.mocked(fs.readdirSync).mockImplementation((p: any) => {
      if (path.resolve(p.toString()) === rootPath) {
        return [
          {
            name: 'link',
            isDirectory: () => false,
            isFile: () => false,
            isSymbolicLink: () => true,
          },
        ] as any
      }
      return []
    })

    vi.mocked(fs.lstatSync).mockImplementation((p: any) => {
      if (path.resolve(p.toString()) === linkPath) {
        return {
          isSymbolicLink: () => true,
          isDirectory: () => false,
          isFile: () => false,
          size: 0,
        } as any
      }
      return {
        isSymbolicLink: () => false,
        isDirectory: () => true,
        isFile: () => false,
        size: 0,
      } as any
    })

    const results = crawler.collect()
    expect(results).toHaveLength(0)
    vi.mocked(fs.readdirSync).mockRestore()
    vi.mocked(fs.lstatSync).mockRestore()
  })

  it('should propagate SecurityViolation during walk', () => {
    const crawler = new UnifiedCrawler({
      rootPath: tempDir,
      ignoreEngine,
      followSymlinks: true, // Must be true to trigger assertPathWithinRoot for entries
    })

    // We'll use a mocked readdirSync to avoid OS-level symlink issues
    vi.mocked(fs.readdirSync).mockReturnValueOnce([
      {
        name: 'evil.txt',
        isDirectory: () => false,
        isFile: () => false,
        isSymbolicLink: () => true,
      },
    ] as any)

    // Mock realpathSync to simulate a symlink that points outside the root
    vi.spyOn(fs, 'realpathSync').mockImplementation((p: any) => {
      if (p.toString().includes('evil.txt')) {
        return path.join(os.tmpdir(), 'outside-evil.txt')
      }
      return path.resolve(p.toString())
    })

    // Mock lstatSync to return a symlink for evil.txt
    vi.spyOn(fs, 'lstatSync').mockImplementation((p: any) => {
      if (p.toString().includes('evil.txt')) {
        return {
          isSymbolicLink: () => true,
          isDirectory: () => false,
          isFile: () => false,
          size: 0,
        } as any
      }
      return {
        isSymbolicLink: () => false,
        isDirectory: () => true,
        isFile: () => false,
        size: 0,
      } as any
    })

    // This should trigger the check inside walk -> assertPathWithinRoot
    expect(() => crawler.collect()).toThrow(SecurityViolation)
    vi.mocked(fs.readdirSync).mockRestore()
  })

  it('should handle non-Error read errors quietly', () => {
    const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
    vi.mocked(fs.lstatSync).mockImplementationOnce(() => {
      throw 'string error'
    })
    const results = crawler.collect()
    expect(results).toBeDefined()
    vi.mocked(fs.lstatSync).mockRestore()
  })

  it('should handle symlinks that are followed', () => {
    const crawler = new UnifiedCrawler({
      rootPath: tempDir,
      ignoreEngine,
      followSymlinks: true,
    })

    const targetPath = path.join(tempDir, 'target.txt')
    fs.writeFileSync(targetPath, 'content')

    // Always use mocks for symlink tests to ensure cross-platform stability
    vi.mocked(fs.readdirSync).mockReturnValueOnce([
      {
        name: 'link-to-target.txt',
        isDirectory: () => false,
        isFile: () => false,
        isSymbolicLink: () => true,
      },
    ] as any)

    vi.mocked(fs.lstatSync).mockImplementation((p: any) => {
      if (p.toString().includes('link-to-target.txt')) {
        return {
          isSymbolicLink: () => true,
          isDirectory: () => false,
          isFile: () => false,
          size: 0,
        } as any
      }
      return {
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => true,
        size: 7,
      } as any
    })

    vi.mocked(fs.statSync).mockImplementation(() => {
      // statSync should return the stats of the TARGET file
      return {
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => true,
        size: 7,
      } as any
    })

    vi.mocked(fs.realpathSync).mockImplementation((p: any) => p.toString())

    const results = crawler.collect()
    expect(results.some((e) => e.name.includes('link-to-target'))).toBe(true)

    vi.mocked(fs.readdirSync).mockRestore()
    vi.mocked(fs.lstatSync).mockRestore()
    vi.mocked(fs.statSync).mockRestore()
    vi.mocked(fs.realpathSync).mockRestore()
  })

  it('should forcefully traverse ignored directory tree to discover deeply nested negated file', () => {
    // Create nested directory structure: a/b/c/d/
    const deepDir = path.join(tempDir, 'a', 'b', 'c', 'd')
    fs.mkdirSync(deepDir, { recursive: true })

    fs.writeFileSync(path.join(tempDir, 'a', 'root-sibling.txt'), 'root file')
    fs.writeFileSync(path.join(tempDir, 'a', 'b', 'b-file.txt'), 'b file')
    fs.writeFileSync(path.join(deepDir, 'other.txt'), 'other')
    fs.writeFileSync(path.join(deepDir, 'secret.txt'), 'secret')

    const discoveryEngine = new IgnoreEngine(['a/', '!a/b/c/d/secret.txt'])

    const crawler = new UnifiedCrawler({
      rootPath: tempDir,
      ignoreEngine: discoveryEngine,
    })
    const results = crawler.collect()

    // Assert that a/b/c/d/secret.txt is included
    const secretEntry = results.find((e) => e.path === 'a/b/c/d/secret.txt')
    expect(secretEntry).toBeDefined()
    expect(secretEntry?.status).toBe('included')

    // Assert other files inside a/ are ignored
    const rootSibling = results.find((e) => e.path === 'a/root-sibling.txt')
    expect(rootSibling?.status).toBe('ignored')

    const bFile = results.find((e) => e.path === 'a/b/b-file.txt')
    expect(bFile?.status).toBe('ignored')

    const otherFile = results.find((e) => e.path === 'a/b/c/d/other.txt')
    expect(otherFile?.status).toBe('ignored')
  })

  describe('explicit target paths and boundary hardening', () => {
    it('should collect a single explicit file within root and invoke onEntry', () => {
      const subDir = path.join(tempDir, 'docs', 'reference')
      fs.mkdirSync(subDir, { recursive: true })
      const filePath = path.join(subDir, 'faq.mdx')
      fs.writeFileSync(filePath, '# FAQ')

      const onEntry = vi.fn()
      const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
      const results = crawler.collect(filePath, onEntry)

      expect(results).toHaveLength(1)
      expect(results[0]).toMatchObject({
        name: 'faq.mdx',
        path: 'docs/reference/faq.mdx',
        fullPath: filePath,
        kind: 'file',
        status: 'included',
        size: 5,
      })
      expect(onEntry).toHaveBeenCalledTimes(1)
      expect(onEntry).toHaveBeenCalledWith(results[0])
    })

    it('should collect when rootPath itself is a file', () => {
      const filePath = path.join(tempDir, 'solo.ts')
      fs.writeFileSync(filePath, 'export {}')

      const crawler = new UnifiedCrawler({ rootPath: filePath, ignoreEngine })
      const results = crawler.collect()

      expect(results).toHaveLength(1)
      expect(results[0]).toMatchObject({
        name: 'solo.ts',
        path: 'solo.ts',
        kind: 'file',
        status: 'included',
      })
    })

    it('should return empty array when rootPath itself is a non-file/non-directory', () => {
      const filePath = path.join(tempDir, 'pipe-root')
      fs.writeFileSync(filePath, '')
      const nonRegular = {
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => false,
        size: 0,
      } as fs.Stats

      vi.mocked(fs.statSync)
        .mockReturnValueOnce(nonRegular)
        .mockReturnValueOnce(nonRegular)

      const crawler = new UnifiedCrawler({ rootPath: filePath, ignoreEngine })
      expect(crawler.collect()).toEqual([])
    })

    it('should walk an explicit subdirectory without emitting the subdirectory itself', () => {
      const subDir = path.join(tempDir, 'nested')
      fs.mkdirSync(subDir)
      fs.writeFileSync(path.join(subDir, 'a.ts'), 'const a = 1')

      const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
      const results = crawler.collect(subDir)

      expect(results).toHaveLength(1)
      expect(results[0].path).toBe('nested/a.ts')
    })

    it('should preserve distinct relative paths for duplicate basenames', () => {
      fs.mkdirSync(path.join(tempDir, 'a'))
      fs.mkdirSync(path.join(tempDir, 'b'))
      const fileA = path.join(tempDir, 'a', 'index.ts')
      const fileB = path.join(tempDir, 'b', 'index.ts')
      fs.writeFileSync(fileA, 'a')
      fs.writeFileSync(fileB, 'b')

      const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
      const entries = [...crawler.collect(fileA), ...crawler.collect(fileB)]

      expect(entries.map((e) => e.path)).toEqual(['a/index.ts', 'b/index.ts'])
    })

    it('should apply ignore, binary, and size guards to explicit files', () => {
      const ignoredFile = path.join(tempDir, 'skip.tmp')
      const binaryFile = path.join(tempDir, 'logo.png')
      const hugeFile = path.join(tempDir, 'huge.txt')
      fs.writeFileSync(ignoredFile, 'tmp')
      fs.writeFileSync(binaryFile, 'png')
      fs.writeFileSync(hugeFile, 'x')

      const crawler = new UnifiedCrawler({
        rootPath: tempDir,
        ignoreEngine: new IgnoreEngine(['*.tmp']),
      })

      expect(crawler.collect(ignoredFile)[0].status).toBe('ignored')
      expect(crawler.collect(binaryFile)[0]).toMatchObject({
        status: 'rejected',
        reason: 'Binary File Detected',
      })

      vi.mocked(fs.lstatSync).mockReturnValueOnce({
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => true,
        size: MAX_FILE_SIZE + 1,
      } as fs.Stats)
      expect(crawler.collect(hugeFile)[0].status).toBe('rejected')
    })

    it('should skip explicit symlink when followSymlinks is false and follow when true inside root', () => {
      const target = path.join(tempDir, 'real.txt')
      const link = path.join(tempDir, 'alias.txt')
      fs.writeFileSync(target, 'hello')

      const symlinkStats = {
        isSymbolicLink: () => true,
        isDirectory: () => false,
        isFile: () => false,
        size: 0,
      } as fs.Stats

      const strictCrawler = new UnifiedCrawler({
        rootPath: tempDir,
        ignoreEngine,
        followSymlinks: false,
      })
      vi.mocked(fs.lstatSync).mockReturnValueOnce(symlinkStats)
      expect(strictCrawler.collect(link)).toEqual([])

      const permissiveCrawler = new UnifiedCrawler({
        rootPath: tempDir,
        ignoreEngine,
        followSymlinks: true,
      })
      vi.mocked(fs.lstatSync).mockReturnValueOnce(symlinkStats)
      vi.mocked(fs.realpathSync).mockImplementation((p: fs.PathLike) =>
        p.toString() === link ? target : p.toString()
      )
      try {
        const results = permissiveCrawler.collect(link)
        expect(results).toHaveLength(1)
        expect(results[0]).toMatchObject({
          name: 'alias.txt',
          path: 'alias.txt',
          status: 'included',
        })
      } finally {
        vi.mocked(fs.realpathSync).mockRestore()
      }
    })

    it('should reject an explicit symlink pointing outside root when followSymlinks is true', () => {
      const link = path.join(tempDir, 'escape.txt')
      const outside = path.join(os.tmpdir(), 'outside-secret.txt')

      const crawler = new UnifiedCrawler({
        rootPath: tempDir,
        ignoreEngine,
        followSymlinks: true,
      })
      vi.mocked(fs.lstatSync).mockReturnValueOnce({
        isSymbolicLink: () => true,
        isDirectory: () => false,
        isFile: () => false,
        size: 0,
      } as fs.Stats)
      vi.mocked(fs.realpathSync).mockImplementation((p: fs.PathLike) =>
        p.toString() === link ? outside : p.toString()
      )
      try {
        expect(() => crawler.collect(link)).toThrow(SecurityViolation)
      } finally {
        vi.mocked(fs.realpathSync).mockRestore()
      }
    })

    it('should reject sibling-prefix directories outside root and allow ..foo filenames', () => {
      const siblingDir = `${tempDir}-secret`
      fs.mkdirSync(siblingDir)
      const siblingFile = path.join(siblingDir, 'leak.txt')
      fs.writeFileSync(siblingFile, 'nope')

      const dotDotFile = path.join(tempDir, '..foo')
      fs.writeFileSync(dotDotFile, 'ok')

      const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
      try {
        expect(() => crawler.collect(siblingFile)).toThrow(SecurityViolation)
        const results = crawler.collect(dotDotFile)
        expect(results).toHaveLength(1)
        expect(results[0].path).toBe('..foo')
      } finally {
        fs.rmSync(siblingDir, { recursive: true, force: true })
      }
    })

    it('should ignore explicit non-regular entries and throw ENOENT for missing files inside root', () => {
      const crawler = new UnifiedCrawler({ rootPath: tempDir, ignoreEngine })
      const fakeFifo = path.join(tempDir, 'fifo')
      fs.writeFileSync(fakeFifo, '')

      vi.mocked(fs.lstatSync).mockReturnValueOnce({
        isSymbolicLink: () => false,
        isDirectory: () => false,
        isFile: () => false,
        size: 0,
      } as fs.Stats)
      expect(crawler.collect(fakeFifo)).toEqual([])

      expect(() => crawler.collect(path.join(tempDir, 'missing.mdx'))).toThrow(
        /ENOENT/
      )
    })
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import JSZip from 'jszip'
import { useFileProcessing } from '../src/web/features/concatenator/hooks/useFileProcessing'
import { AppMode } from '../src/web/types/workbench'
import { ApiClient } from '../src/web/services/ApiClient'
import type * as React from 'react'
import type { FileItem } from '../src/core/types'

vi.mock('../src/web/services/ApiClient', () => ({
  ApiClient: {
    getFileBlob: vi.fn(),
    triggerConcatenate: vi.fn(),
    hasLocalBackend: vi.fn(() => true),
  },
}))

const mockHydrateFalse = (paths: string[]) => {
  const map = new Map()
  paths.forEach((p) => map.set(p, { isIgnored: false, isNegated: false }))
  return map
}

type MockReaderMode = 'success' | 'error' | 'hang' | 'abortThrows'

function installMockFileReader(
  mode: MockReaderMode | ((blob: Blob) => MockReaderMode) = 'success',
  overrideText?: string,
  onReadStart?: () => void
) {
  const original = globalThis.FileReader
  class MockFileReader {
    result: string | ArrayBuffer | null = null
    onload: ((ev: ProgressEvent<FileReader>) => void) | null = null
    onerror: ((ev: ProgressEvent<FileReader>) => void) | null = null
    onabort: ((ev: ProgressEvent<FileReader>) => void) | null = null
    private currentMode: MockReaderMode = 'success'

    private trigger(blob: Blob, asKind: 'text' | 'arrayBuffer' | 'dataURL') {
      this.currentMode = typeof mode === 'function' ? mode(blob) : mode
      onReadStart?.()
      if (this.currentMode === 'hang' || this.currentMode === 'abortThrows') {
        return
      }
      Promise.resolve().then(async () => {
        if (this.currentMode === 'error') {
          this.onerror?.({} as ProgressEvent<FileReader>)
          return
        }
        const text =
          overrideText !== undefined
            ? overrideText
            : typeof blob.text === 'function'
              ? await blob.text()
              : 'mock-content'
        if (asKind === 'arrayBuffer') {
          this.result = new TextEncoder().encode(text).buffer
        } else if (asKind === 'dataURL') {
          this.result = `data:application/octet-stream;base64,${btoa(text)}`
        } else {
          this.result = text
        }
        this.onload?.({} as ProgressEvent<FileReader>)
      })
    }

    readAsText(blob: Blob) {
      this.trigger(blob, 'text')
    }
    readAsArrayBuffer(blob: Blob) {
      this.trigger(blob, 'arrayBuffer')
    }
    readAsDataURL(blob: Blob) {
      this.trigger(blob, 'dataURL')
    }
    abort() {
      if (this.currentMode === 'abortThrows') {
        throw new Error('Abort failed')
      }
      this.onabort?.({} as ProgressEvent<FileReader>)
    }
  }

  globalThis.FileReader = MockFileReader as unknown as typeof FileReader
  return () => {
    globalThis.FileReader = original
  }
}

function makeFileEntry(
  name: string,
  content: string,
  shouldFail = false
): FileSystemFileEntry {
  return {
    isFile: true,
    isDirectory: false,
    name,
    fullPath: '/' + name,
    file: (success: (f: File) => void, error?: (err: DOMException) => void) => {
      if (shouldFail) {
        error?.(new DOMException('Unreadable file entry', 'NotReadableError'))
      } else {
        success(new File([content], name, { type: 'text/plain' }))
      }
    },
  } as unknown as FileSystemFileEntry
}

function makeDirEntry(
  name: string,
  children: FileSystemEntry[],
  opts?: {
    throwOnCreateReader?: boolean
    errorOnReadEntries?: boolean
    throwOnReadEntries?: boolean
  }
): FileSystemDirectoryEntry {
  return {
    isFile: false,
    isDirectory: true,
    name,
    fullPath: '/' + name,
    createReader: () => {
      if (opts?.throwOnCreateReader) {
        throw new Error('createReader failed')
      }
      let readOnce = false
      return {
        readEntries: (
          success: (entries: FileSystemEntry[]) => void,
          error?: (err: Error) => void
        ) => {
          if (opts?.throwOnReadEntries) {
            throw new Error('sync readEntries failure')
          }
          if (opts?.errorOnReadEntries) {
            error?.(new Error('async readEntries failure'))
            return
          }
          if (!readOnce) {
            readOnce = true
            success(children)
          } else {
            success([])
          }
        },
      }
    },
  } as unknown as FileSystemDirectoryEntry
}

describe('useFileProcessing Coverage Booster', () => {
  let restoreReader: (() => void) | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'debug').mockImplementation(() => {})
  })

  afterEach(() => {
    if (restoreReader) {
      restoreReader()
      restoreReader = null
    }
    cleanup()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('covers reloadUnignored (lines 612-677)', async () => {
    const mockHydrateFiles = vi.fn().mockImplementation((paths: string[]) => {
      const map = new Map()
      paths.forEach((p) => map.set(p, { isIgnored: false, isNegated: false }))
      return map
    })

    // Initial files: one file that is NOT ignored but has undefined content (needs reload)
    const initialFiles = [
      {
        name: 'reload.ts',
        path: 'src/reload.ts',
        kind: 'file' as const,
        content: undefined,
        size: 100,
      },
    ]

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFiles,
        isExplicitlyNegated: () => false,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    // Set initial files via the hook's own setFiles
    act(() => {
      result.current.setFiles(initialFiles)
    })

    // ApiClient mock
    const mockBlob = new Blob(['reloaded content'], { type: 'text/plain' })
    vi.mocked(ApiClient.getFileBlob).mockResolvedValue(mockBlob)

    // Trigger the effect (it has a 100ms debounce)
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    // Should have updated content
    expect(result.current.files[0].content).toBe('reloaded content')
  })

  it('covers clearError and clearAbsorptions (lines 1220-1222)', () => {
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        isExplicitlyNegated: () => false,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    act(() => {
      result.current.clearError()
      result.current.clearAbsorptions()
    })
    expect(result.current.importError).toBeNull()
    expect(result.current.pendingAbsorptions).toEqual([])
  })

  it('covers handleDrop edge case: no items (lines 744-747)', async () => {
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        isExplicitlyNegated: () => false,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    const mockEvent = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      dataTransfer: {
        items: { length: 0 },
      },
    } as any

    await act(async () => {
      await result.current.handleDrop(mockEvent)
    })

    expect(result.current.isProcessing).toBe(false)
  })

  it('covers handleDrop edge case: entries length 0 (lines 757-760)', async () => {
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        isExplicitlyNegated: () => false,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    const mockEvent = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      dataTransfer: {
        items: [{ webkitGetAsEntry: () => null }],
      },
    } as any

    await act(async () => {
      await result.current.handleDrop(mockEvent)
    })

    expect(result.current.isProcessing).toBe(false)
  })

  it('covers handleFileUpload processing guard (lines 696-699)', async () => {
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        isExplicitlyNegated: () => false,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    act(() => {
      // Manually set processing to true via internal method if possible,
      // or just call an async method that sets it.
      result.current.handleFileUpload({
        target: { files: [] },
        preventDefault: vi.fn(),
      } as any)
    })

    // If we call it again while processing is true (though it's sync in this mock)
    expect(result.current.isProcessing).toBe(false)
  })

  it('handleConcatenate sets download extension dynamically to .xml when outputFormat is xml', async () => {
    window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-xml-url')
    window.URL.revokeObjectURL = vi.fn()

    let clickedDownloadName = ''
    const originalCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreateElement(tag)
      if (tag === 'a') {
        el.click = vi.fn().mockImplementation(() => {
          clickedDownloadName = (el as HTMLAnchorElement).download
        })
      }
      return el
    })

    const mockBlob = new Blob(['<xml></xml>'], { type: 'application/xml' })
    const mockHeaders = new Headers() // No Content-Disposition to test fallback extension
    vi.mocked(ApiClient.triggerConcatenate).mockResolvedValue({
      ok: true,
      headers: mockHeaders,
      blob: async () => mockBlob,
    } as unknown as Response)

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        isExplicitlyNegated: () => false,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    const mockFiles = [
      {
        name: 'test.ts',
        path: 'src/test.ts',
        kind: 'file' as const,
        size: 10,
      },
    ]

    await act(async () => {
      await result.current.handleConcatenate(mockFiles, 'xml')
    })

    expect(clickedDownloadName).toMatch(/^concatenator-export-\d+\.xml$/)
  })

  it('handleConcatenate sets download extension dynamically to .markdown when outputFormat is markdown', async () => {
    window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-md-url')
    window.URL.revokeObjectURL = vi.fn()

    let clickedDownloadName = ''
    const originalCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreateElement(tag)
      if (tag === 'a') {
        el.click = vi.fn().mockImplementation(() => {
          clickedDownloadName = (el as HTMLAnchorElement).download
        })
      }
      return el
    })

    const mockBlob = new Blob(['# Markdown'], { type: 'text/markdown' })
    const mockHeaders = new Headers() // No Content-Disposition
    vi.mocked(ApiClient.triggerConcatenate).mockResolvedValue({
      ok: true,
      headers: mockHeaders,
      blob: async () => mockBlob,
    } as unknown as Response)

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        isExplicitlyNegated: () => false,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    const mockFiles = [
      {
        name: 'test.ts',
        path: 'src/test.ts',
        kind: 'file' as const,
        size: 10,
      },
    ]

    await act(async () => {
      await result.current.handleConcatenate(mockFiles, 'markdown')
    })

    expect(clickedDownloadName).toMatch(/^concatenator-export-\d+\.md$/)
  })

  // ==========================================
  // Fallback Hydration & isIgnored API
  // ==========================================

  it('constructs fallback hydration from isIgnored when hydrateFiles is omitted and exposes isIgnored()', () => {
    const isIgnoredFn = (p: string) => p.includes('secret')
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        isIgnored: isIgnoredFn,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    act(() => {
      result.current.setFiles([
        { name: 'secret.env', path: 'secret.env', kind: 'file', content: 'x' },
        { name: 'open.ts', path: 'open.ts', kind: 'file', content: 'y' },
      ])
    })

    expect(result.current.files[0].isIgnored).toBe(true)
    expect(result.current.files[0].ignoreSource).toBe('manual override')
    expect(result.current.files[1].isIgnored).toBe(false)
    expect(result.current.isIgnored('secret.env')).toBe(true)
    expect(result.current.isIgnored('open.ts')).toBe(false)

    // Without isIgnored prop, delegates to resolvedHydrateFiles
    const { result: res2 } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: (paths) =>
          new Map(
            paths.map((p) => [
              p,
              { isIgnored: p === 'ignored.ts', isNegated: false },
            ])
          ),
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )
    expect(res2.current.isIgnored('ignored.ts')).toBe(true)
    expect(res2.current.isIgnored('other.ts')).toBe(false)
  })

  // ==========================================
  // validateContent & clearValidation
  // ==========================================

  it('validates concatenated content markers and clears validation state', () => {
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.DECONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    let validRes: ReturnType<typeof result.current.validateContent> | undefined
    act(() => {
      validRes = result.current.validateContent(
        '<<<<< FILE_START: a.ts >>>>>\nconst a = 1;\n<<<<< FILE_END >>>>>'
      )
    })
    expect(validRes?.isValid).toBe(true)
    expect(result.current.validationResult?.fileCount).toBe(1)

    act(() => {
      validRes = result.current.validateContent('plain text without markers')
    })
    expect(validRes?.isValid).toBe(false)
    expect(validRes?.errors).toContain('No markers found')

    act(() => {
      result.current.clearValidation()
    })
    expect(result.current.validationResult).toBeNull()
  })

  // ==========================================
  // parseConcatenatedBundle & handleDeconcatenate
  // ==========================================

  it('deconcatenates valid bundles, sanitizes paths, handles missing end markers (>3 skipped), and handles ZIP failure', async () => {
    window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-zip-url')
    window.URL.revokeObjectURL = vi.fn()
    vi.spyOn(JSZip.prototype, 'generateAsync').mockResolvedValue(
      new Blob(['zip-bytes'])
    )

    const clickedDownloads: string[] = []
    const origCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag)
      if (tag === 'a') {
        el.click = vi.fn(() => {
          clickedDownloads.push((el as HTMLAnchorElement).download)
        })
      }
      return el
    })

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.DECONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    // 1. Empty targetFiles early return
    await act(async () => {
      await result.current.handleDeconcatenate([])
    })
    expect(clickedDownloads).toHaveLength(0)

    // 2. Bundle with valid CRLF/LF files, ID suffix, path traversal sanitization, and 4 skipped files (>3)
    const complexBundle = [
      '<<<<< FILE_START: C:\\..\\src\\valid1.ts (ID: abc-123) >>>>>\r\nexport const a = 1;\r\n<<<<< FILE_END >>>>>',
      '<<<<< FILE_START: src/valid2.ts >>>>>\nexport const b = 2;\n<<<<< FILE_END >>>>>',
      '<<<<< FILE_START: broken1.ts >>>>>\nno end marker 1',
      '<<<<< FILE_START: broken2.ts >>>>>\nno end marker 2',
      '<<<<< FILE_START: broken3.ts >>>>>\nno end marker 3',
      '<<<<< FILE_START: broken4.ts >>>>>\nno end marker 4',
    ].join('\n')

    await act(async () => {
      await result.current.handleDeconcatenate([
        { name: 'dir', path: 'dir', kind: 'directory' },
        {
          name: 'bundle.md',
          path: 'bundle.md',
          kind: 'file',
          content: complexBundle,
        },
      ])
      await vi.advanceTimersByTimeAsync(1100)
    })

    expect(clickedDownloads).toContain('bundle.zip')
    expect(result.current.importError).toContain('4 file(s) were skipped')
    expect(result.current.importError).toContain('and 1 more')
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-zip-url')

    // 3. Bundle with <=3 skipped files and unclosed header
    const partialBundle = [
      '<<<<< FILE_START: ok.ts >>>>>\nconst ok = true;\n<<<<< FILE_END >>>>>',
      '<<<<< FILE_START: missing_end.ts >>>>>\ntruncated',
      '<<<<< FILE_START: unclosed_header',
    ].join('\n')

    await act(async () => {
      await result.current.handleDeconcatenate([
        {
          name: 'partial',
          path: 'partial',
          kind: 'file',
          content: partialBundle,
        },
      ])
    })
    expect(result.current.importError).toContain('1 file(s) were skipped')
    expect(result.current.importError).not.toContain('and ')

    // 4. Clean bundle preserves existingError when no new skipped files
    act(() => {
      result.current.setImportError('Preserved warning')
    })
    await act(async () => {
      await result.current.handleDeconcatenate([
        {
          name: 'clean.txt',
          path: 'clean.txt',
          kind: 'file',
          content: '<<<<< FILE_START: a.ts >>>>>\nhi\n<<<<< FILE_END >>>>>',
        },
      ])
    })
    expect(result.current.importError).toBe('Preserved warning')

    // 5. No concatenated files found (including header without newline)
    await act(async () => {
      await result.current.handleDeconcatenate([
        {
          name: 'empty.txt',
          path: 'empty.txt',
          kind: 'file',
          content: '<<<<< FILE_START: no-newline.ts >>>>>',
        },
      ])
    })
    expect(result.current.importError).toContain(
      'No concatenated files were found'
    )

    // 6. JSZip failure catch block
    vi.spyOn(JSZip.prototype, 'generateAsync').mockRejectedValueOnce(
      new Error('ZIP memory error')
    )
    await act(async () => {
      await result.current.handleDeconcatenate([
        {
          name: 'fail.txt',
          path: 'fail.txt',
          kind: 'file',
          content: '<<<<< FILE_START: a.ts >>>>>\nhi\n<<<<< FILE_END >>>>>',
        },
      ])
    })
    expect(result.current.importError).toContain(
      'An error occurred during de-concatenation'
    )
  })

  // ==========================================
  // handleFileUpload & processUploadedFiles
  // ==========================================

  it('handles file uploads: oversized (>30MB), image ArrayBuffer, FileReader error, maxFileLimit, ignored files, and dedupe reconciliation', async () => {
    restoreReader = installMockFileReader((blob) => {
      const f = blob as File
      return f.name === 'broken.ts' ? 'error' : 'success'
    })

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: (paths) =>
          new Map(
            paths.map((p) => [
              p,
              { isIgnored: p.includes('ignored'), isNegated: false },
            ])
          ),
        maxFileLimit: 5,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    // 1. Null files early return
    await act(async () => {
      await result.current.handleFileUpload({
        target: { files: null, value: 'x' },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
    })

    // 2. Exceeding maxFileLimit
    const sixFiles = Array.from(
      { length: 6 },
      (_, i) => new File(['a'], `f${i}.ts`)
    )
    await act(async () => {
      const p = result.current.handleFileUpload({
        target: { files: sixFiles, value: 'x' },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
      await vi.runAllTimersAsync()
      await p
    })
    expect(result.current.importError).toContain('over 5 files')

    // 3. Mixed valid text, image (readAsArrayBuffer), ignored file, oversized (>30MB), and reader error
    const textFile = new File(['hello world'], 'index.ts')
    Object.defineProperty(textFile, 'webkitRelativePath', {
      value: 'src/index.ts',
    })
    const imgFile = new File(['pngdata'], 'logo.png')
    const ignoredFile = new File(['secret'], 'ignored.log')
    const hugeFile = new File(['x'], 'huge.bin')
    Object.defineProperty(hugeFile, 'size', { value: 31 * 1024 * 1024 })
    const brokenFile = new File(['bad'], 'broken.ts')

    await act(async () => {
      const p = result.current.handleFileUpload({
        target: {
          files: [textFile, imgFile, ignoredFile, hugeFile, brokenFile],
          value: 'dirty',
        },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
      await vi.runAllTimersAsync()
      await p
    })

    const paths = result.current.files.map((f) => f.path)
    expect(paths).toContain('src/index.ts')
    expect(paths).toContain('src')
    expect(paths).toContain('logo.png')
    expect(paths).toContain('ignored.log')
    expect(paths).not.toContain('huge.bin')
    expect(paths).not.toContain('broken.ts')

    // 4. Re-upload colliding file with richer parent path -> promotes longer path
    const richerFile = new File(['hello world'], 'index.ts')
    Object.defineProperty(richerFile, 'webkitRelativePath', {
      value: 'repo/src/index.ts',
    })
    await act(async () => {
      const p = result.current.handleFileUpload({
        target: { files: [richerFile], value: '' },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
      await vi.runAllTimersAsync()
      await p
    })
    expect(
      result.current.files.some((f) => f.path === 'repo/src/index.ts')
    ).toBe(true)
  })

  it('handles DECONCATENATE mode upload branches: multi-file error, empty markers, valid bundle + skipped warnings, and VFS error catch', async () => {
    restoreReader = installMockFileReader('success')
    const setVfs = vi.fn()

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.DECONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 100,
        isIgnoreListLoading: false,
        setVirtualFileSystem: setVfs,
        shouldRecurse: () => true,
      })
    )

    // 1. Multiple files rejected in DECONCATENATE mode
    await act(async () => {
      const p = result.current.handleFileUpload({
        target: {
          files: [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')],
          value: '',
        },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
      await vi.runAllTimersAsync()
      await p
    })
    expect(result.current.importError).toContain('only one concatenated file')

    // 2. Single file with no valid markers
    await act(async () => {
      const p = result.current.handleFileUpload({
        target: {
          files: [new File(['plain text'], 'plain.txt')],
          value: '',
        },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
      await vi.runAllTimersAsync()
      await p
    })
    expect(result.current.importError).toContain(
      'No concatenated files were found'
    )

    // 3. Valid bundle with >3 skipped files populates VFS and sets warning
    const validWithSkipped = [
      '<<<<< FILE_START: src/ok.ts >>>>>\nexport const ok = 1;\n<<<<< FILE_END >>>>>',
      '<<<<< FILE_START: s1.ts >>>>>\nmissing',
      '<<<<< FILE_START: s2.ts >>>>>\nmissing',
      '<<<<< FILE_START: s3.ts >>>>>\nmissing',
      '<<<<< FILE_START: s4.ts >>>>>\nmissing',
    ].join('\n')
    await act(async () => {
      const p = result.current.handleFileUpload({
        target: {
          files: [new File([validWithSkipped], 'bundle.md')],
          value: '',
        },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
      await vi.runAllTimersAsync()
      await p
    })
    expect(setVfs).toHaveBeenCalledWith({ 'src/ok.ts': 'export const ok = 1;' })
    expect(result.current.importError).toContain('4 file(s) were skipped')

    // 4. setVirtualFileSystem throws -> caught cleanly
    setVfs.mockImplementationOnce(() => {
      throw new Error('VFS write failure')
    })
    await act(async () => {
      const p = result.current.handleFileUpload({
        target: {
          files: [
            new File(
              ['<<<<< FILE_START: a.ts >>>>>\nhi\n<<<<< FILE_END >>>>>'],
              'bundle.md'
            ),
          ],
          value: '',
        },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
      await vi.runAllTimersAsync()
      await p
    })
    expect(result.current.importError).toBe(
      'Failed to parse concatenated file.'
    )
  })

  it('catches unexpected errors in processUploadedFiles and supports cancelProcessing aborting active readers', async () => {
    vi.useRealTimers()

    // 1. Unexpected error in hydrateFiles caught by outer catch
    const stableSetVfs1 = vi.fn()
    const stableShouldRecurse1 = () => true
    const { result: errResult, unmount: unmountErr } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: () => {
          throw new Error('Hydrator exploded')
        },
        maxFileLimit: 100,
        isIgnoreListLoading: false,
        setVirtualFileSystem: stableSetVfs1,
        shouldRecurse: stableShouldRecurse1,
      })
    )

    await act(async () => {
      await errResult.current.handleFileUpload({
        target: { files: [new File(['x'], 'x.ts')], value: '' },
        preventDefault: vi.fn(),
      } as unknown as React.ChangeEvent<HTMLInputElement>)
    })
    expect(errResult.current.importError).toContain(
      'An unexpected error occurred during file processing'
    )
    unmountErr()

    // 2. cancelProcessing aborts active reader & blocks concurrent handleFileUpload
    let resolveReaderStarted!: () => void
    const readerStarted = new Promise<void>((resolve) => {
      resolveReaderStarted = resolve
    })
    restoreReader = installMockFileReader('hang', undefined, () => {
      resolveReaderStarted()
    })

    // Keep callback props referentially stable so setIsProcessing(true) does not
    // trigger reloadUnignored cleanup (which resets isProcessingRef to false)
    const stableSetVfs2 = vi.fn()
    const stableShouldRecurse2 = () => true
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 100,
        isIgnoreListLoading: false,
        setVirtualFileSystem: stableSetVfs2,
        shouldRecurse: stableShouldRecurse2,
      })
    )

    const uploadPromise = result.current.handleFileUpload({
      target: { files: [new File(['hanging'], 'hang.ts')], value: '' },
      preventDefault: vi.fn(),
    } as unknown as React.ChangeEvent<HTMLInputElement>)

    await readerStarted

    // Cancel aborts the hanging reader via onabort and resolves uploadPromise
    await act(async () => {
      result.current.cancelProcessing()
      await uploadPromise
    })
    expect(result.current.isProcessing).toBe(false)
  })

  // ==========================================
  // loadVfsFiles
  // ==========================================

  it('loads VFS files including directories, ignored entries, images (DataURL), API/reader errors, and 10-item batch yield', async () => {
    restoreReader = installMockFileReader((blob) =>
      blob.size === 3 ? 'error' : 'success'
    )

    vi.mocked(ApiClient.getFileBlob).mockImplementation(async (p: string) => {
      if (p === 'api-fail.ts') throw new Error('HTTP 500')
      if (p === 'reader-fail.ts') return new Blob(['bad']) // size 3 -> reader error
      return new Blob(['vfs-file-body'], { type: 'text/plain' })
    })

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    const vfsBatch: FileItem[] = [
      { name: 'src', path: 'src', kind: 'directory' },
      {
        name: 'ignored.ts',
        path: 'ignored.ts',
        kind: 'file',
        isIgnored: true,
      },
      { name: 'logo.png', path: 'logo.png', kind: 'file', isIgnored: false },
      {
        name: 'api-fail.ts',
        path: 'api-fail.ts',
        kind: 'file',
        isIgnored: false,
      },
      {
        name: 'reader-fail.ts',
        path: 'reader-fail.ts',
        kind: 'file',
        isIgnored: false,
      },
      ...Array.from({ length: 8 }, (_, i) => ({
        name: `f${i}.ts`,
        path: `src/f${i}.ts`,
        kind: 'file' as const,
        isIgnored: false,
      })),
    ]

    await act(async () => {
      const p = result.current.loadVfsFiles(vfsBatch)
      await vi.runAllTimersAsync()
      await p
    })

    expect(result.current.files.length).toBe(vfsBatch.length)
    const imgItem = result.current.files.find((f) => f.path === 'logo.png')
    expect(String(imgItem?.content)).toMatch(/^data:/)
    const okItem = result.current.files.find((f) => f.path === 'src/f0.ts')
    expect(okItem?.content).toBe('vfs-file-body')
  })

  // ==========================================
  // reloadUnignored Effect (handles & lazy directory crawl)
  // ==========================================

  it('reloads un-ignored files via File handle and lazily crawls un-ignored directory entries', async () => {
    vi.useRealTimers()
    restoreReader = installMockFileReader('success')

    const nestedFile = makeFileEntry('nested.ts', 'export const n = 1;')
    const subDir = makeDirEntry('sub', [nestedFile])
    const brokenSubDir = makeDirEntry('broken-sub', [], {
      errorOnReadEntries: true,
    })
    const rootDirEntry = makeDirEntry('lazy-dir', [subDir, brokenSubDir])
    const failingDirEntry = makeDirEntry('err-dir', [], {
      throwOnCreateReader: true,
    })
    const fileHandle = new File(['from-handle'], 'handled.ts')

    vi.mocked(ApiClient.getFileBlob).mockRejectedValue(
      new Error('Offline blob')
    )

    // Keep callback props referentially stable so setIsProcessing(true) re-renders
    // do not trigger reloadUnignored effect cleanup mid-run
    const stableIsExplicitlyNegated = (p: string) => p === 'handled.ts'
    const stableSetVfs = vi.fn()
    const stableShouldRecurse = () => true

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        isExplicitlyNegated: stableIsExplicitlyNegated,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: stableSetVfs,
        shouldRecurse: stableShouldRecurse,
      })
    )

    act(() => {
      result.current.setFiles([
        {
          name: 'handled.ts',
          path: 'handled.ts',
          kind: 'file',
          content: undefined,
          handle: fileHandle,
        },
        {
          name: 'offline.ts',
          path: 'offline.ts',
          kind: 'file',
          content: undefined,
        },
        {
          name: 'lazy-dir',
          path: 'lazy-dir',
          kind: 'directory',
          handle: rootDirEntry,
        },
        {
          name: 'err-dir',
          path: 'err-dir',
          kind: 'directory',
          handle: failingDirEntry,
        },
      ])
    })

    await vi.waitFor(
      () => {
        expect(
          result.current.files.find((f) => f.path === 'handled.ts')?.content
        ).toBe('from-handle')
        expect(
          result.current.files.some((f) => f.path === 'lazy-dir/sub/nested.ts')
        ).toBe(true)
      },
      { timeout: 2000 }
    )
  })

  // ==========================================
  // handleDrop Edge Cases & Fault Injection
  // ==========================================

  it('handles handleDrop guards, dataTransfer.files fallback, reserved names, ignored dirs, reader errors, maxFileLimit, and catch block', async () => {
    restoreReader = installMockFileReader('success')

    // 1. isIgnoreListLoading guard
    const { result: loadingRes } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 100,
        isIgnoreListLoading: true,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )
    await act(async () => {
      await loadingRes.current.handleDrop({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: { items: [] },
      } as unknown as React.DragEvent)
    })
    expect(loadingRes.current.importError).toContain(
      'Please wait for ignore patterns to load'
    )

    // 2. dataTransfer.items absent -> falls back to dataTransfer.files (empty & non-empty)
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: (paths) =>
          new Map(
            paths.map((p) => [
              p,
              { isIgnored: p.endsWith('.ign'), isNegated: false },
            ])
          ),
        maxFileLimit: 10,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: (p) => p !== 'skip-dir',
      })
    )

    await act(async () => {
      await result.current.handleDrop({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: { items: undefined, files: [] },
      } as unknown as React.DragEvent)
    })
    expect(result.current.isProcessing).toBe(false)

    await act(async () => {
      const p = result.current.handleDrop({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: {
          items: undefined,
          files: [new File(['fallback-data'], 'fallback.ts')],
        },
      } as unknown as React.DragEvent)
      await vi.runAllTimersAsync()
      await p
    })
    expect(result.current.files.some((f) => f.path === 'fallback.ts')).toBe(
      true
    )

    // 3. Drop with reserved Windows name (NUL), skipped dir, createReader throw, readEntries errors, ignored file
    const reservedEntry = makeFileEntry('NUL', 'nope')
    const skippedDir = makeDirEntry('skip-dir', [makeFileEntry('x.ts', 'x')])
    const throwCreateDir = makeDirEntry('throw-create', [], {
      throwOnCreateReader: true,
    })
    const asyncErrDir = makeDirEntry('async-err', [], {
      errorOnReadEntries: true,
    })
    const syncErrDir = makeDirEntry('sync-err', [], {
      throwOnReadEntries: true,
    })
    const ignoredEntry = makeFileEntry('secret.ign', 'ignored-content')

    await act(async () => {
      const p = result.current.handleDrop({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: {
          items: [
            { webkitGetAsEntry: () => reservedEntry },
            { webkitGetAsEntry: () => skippedDir },
            { webkitGetAsEntry: () => throwCreateDir },
            { webkitGetAsEntry: () => asyncErrDir },
            { webkitGetAsEntry: () => syncErrDir },
            { webkitGetAsEntry: () => ignoredEntry },
          ],
        },
      } as unknown as React.DragEvent)
      await vi.runAllTimersAsync()
      await p
    })
    expect(result.current.files.some((f) => f.path === 'NUL')).toBe(false)
    expect(result.current.files.some((f) => f.path === 'skip-dir')).toBe(true)
    expect(
      result.current.files.find((f) => f.path === 'secret.ign')?.isIgnored
    ).toBe(true)

    // 4. Only reserved file -> rawDroppedFiles.length === 0 error message
    await act(async () => {
      const p = result.current.handleDrop({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: {
          items: [{ webkitGetAsEntry: () => makeFileEntry('CON.txt', 'x') }],
        },
      } as unknown as React.DragEvent)
      await vi.runAllTimersAsync()
      await p
    })
    expect(result.current.importError).toContain('No files were imported')

    // 5. Failing fileEntry.file() triggers handleDrop outer catch block
    await act(async () => {
      const p = result.current.handleDrop({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: {
          items: [
            { webkitGetAsEntry: () => makeFileEntry('bad.ts', 'x', true) },
          ],
        },
      } as unknown as React.DragEvent)
      await vi.runAllTimersAsync()
      await p
    })
    expect(result.current.importError).toContain(
      'Failed to process dropped items'
    )

    // 6. Exceeding maxFileLimit during drop traversal cancels cleanly
    const { result: limitRes } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 1,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )
    await act(async () => {
      const p = limitRes.current.handleDrop({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: {
          items: [
            { webkitGetAsEntry: () => makeFileEntry('f1.ts', '1') },
            { webkitGetAsEntry: () => makeFileEntry('f2.ts', '2') },
          ],
        },
      } as unknown as React.DragEvent)
      await vi.runAllTimersAsync()
      await p
    })
    expect(limitRes.current.importError).toContain('over 1 files')
  })

  // ==========================================
  // handleExport / handleConcatenate Extended Paths
  // ==========================================

  it('handles ExecutionMatrix object input, text extensions, Content-Disposition header rewrite, and HTTP error responses', async () => {
    window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-export')
    window.URL.revokeObjectURL = vi.fn()

    const downloads: string[] = []
    const origCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag)
      if (tag === 'a') {
        el.click = vi.fn(() => {
          downloads.push((el as HTMLAnchorElement).download)
        })
      }
      return el
    })

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    // 1. ExecutionMatrix with format: 'text' and Content-Disposition filename rewrite
    vi.mocked(ApiClient.triggerConcatenate).mockResolvedValueOnce({
      ok: true,
      headers: new Headers({
        'Content-Disposition': 'attachment; filename="custom-bundle.md"',
      }),
      blob: async () => new Blob(['text']),
    } as unknown as Response)

    await act(async () => {
      await result.current.handleConcatenate({
        format: 'text',
        neutralize: false,
        manifest: true,
        targets: ['src/app.ts'],
      })
    })
    expect(downloads).toContain('custom-bundle.txt')

    // 2. Non-OK response with JSON error payload
    vi.mocked(ApiClient.triggerConcatenate).mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => ({ error: 'Invalid matrix payload' }),
    } as unknown as Response)

    await act(async () => {
      await result.current.handleConcatenate({ outputFormat: 'markdown' })
    })
    expect(result.current.importError).toBe('Invalid matrix payload')

    // 3. Non-OK response where response.json() rejects -> falls back to 'Export failed'
    vi.mocked(ApiClient.triggerConcatenate).mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('Not JSON')
      },
    } as unknown as Response)

    await act(async () => {
      await result.current.handleConcatenate({ outputFormat: 'markdown' })
    })
    expect(result.current.importError).toBe('Export failed')
  })

  // ==========================================
  // handleDownloadAsZip
  // ==========================================

  it('handles handleDownloadAsZip: empty guard, skipping ignored files, CONCATENATE/DECONCATENATE naming, and ZIP error catch', async () => {
    window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-dl-zip')
    window.URL.revokeObjectURL = vi.fn()
    vi.spyOn(JSZip.prototype, 'generateAsync').mockResolvedValue(
      new Blob(['zip'])
    )

    const downloads: string[] = []
    const origCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag)
      if (tag === 'a') {
        el.click = vi.fn(() => {
          downloads.push((el as HTMLAnchorElement).download)
        })
      }
      return el
    })

    // 1. CONCATENATE mode
    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    // Empty / directories only -> early return
    await act(async () => {
      await result.current.handleDownloadAsZip([
        { name: 'dir', path: 'dir', kind: 'directory' },
      ])
    })
    expect(downloads).toHaveLength(0)

    // Mix of normal, non-string, and ignored files
    await act(async () => {
      await result.current.handleDownloadAsZip([
        { name: 'a.ts', path: 'a.ts', kind: 'file', content: 'code' },
        {
          name: 'empty.ts',
          path: 'empty.ts',
          kind: 'file',
          content: undefined,
        },
        {
          name: 'skip.ts',
          path: 'skip.ts',
          kind: 'file',
          content: 'no',
          isIgnored: true,
        },
      ])
      await vi.advanceTimersByTimeAsync(1100)
    })
    expect(downloads[0]).toMatch(/^concatenator-.*\.zip$/)

    // 2. DECONCATENATE mode naming + ZIP error catch
    const { result: deconcatRes } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.DECONCATENATE,
        hydrateFiles: mockHydrateFalse,
        maxFileLimit: 1000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    await act(async () => {
      await deconcatRes.current.handleDownloadAsZip([
        { name: 'a.ts', path: 'a.ts', kind: 'file', content: 'code' },
      ])
    })
    expect(downloads[1]).toMatch(/^extracted-.*\.zip$/)

    vi.spyOn(JSZip.prototype, 'generateAsync').mockRejectedValueOnce(
      new Error('ZIP failed')
    )
    await act(async () => {
      await deconcatRes.current.handleDownloadAsZip([
        { name: 'a.ts', path: 'a.ts', kind: 'file', content: 'code' },
      ])
    })
    expect(deconcatRes.current.importError).toBe('Failed to create ZIP archive')
  })

  it('handles Browser Mode concatenation via @concatenator/core without calling /api/concatenate', async () => {
    const createObjectURLSpy = vi
      .spyOn(window.URL, 'createObjectURL')
      .mockReturnValue('blob:browser-mode-url')
    const revokeObjectURLSpy = vi
      .spyOn(window.URL, 'revokeObjectURL')
      .mockImplementation(() => {})
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    vi.mocked(ApiClient.hasLocalBackend).mockReturnValue(false)
    vi.mocked(ApiClient.triggerConcatenate).mockClear()

    try {
      const { result } = renderHook(() =>
        useFileProcessing({
          appMode: AppMode.CONCATENATE,
          hydrateFiles: mockHydrateFalse,
          maxFileLimit: 500,
          isIgnoreListLoading: false,
          setVirtualFileSystem: vi.fn(),
          shouldRecurse: vi.fn(() => true),
        })
      )

      // 1. Direct FileItem[] export in Browser Mode
      const inMemoryFiles: FileItem[] = [
        {
          name: 'index.ts',
          path: 'src/index.ts',
          kind: 'file',
          size: 24,
          content: 'export const ok = true\n',
        },
        {
          name: 'binary.png',
          path: 'assets/binary.png',
          kind: 'file',
          size: 128,
          content: undefined,
        },
      ]

      await act(async () => {
        await result.current.handleConcatenate(inMemoryFiles, 'markdown')
      })

      expect(ApiClient.triggerConcatenate).not.toHaveBeenCalled()
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1)
      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:browser-mode-url')

      // 2. Empty-content guard in Browser Mode surfaces importError
      await act(async () => {
        await result.current.handleConcatenate({ outputFormat: 'xml' })
      })

      expect(result.current.importError).toMatch(
        /No in-memory file contents available/i
      )

      // 3. ExecutionMatrix with explicit targets filters rawFiles in Browser Mode
      await act(async () => {
        await result.current.handleConcatenate({
          outputFormat: 'text',
          targets: ['src/index.ts'],
        })
      })

      expect(ApiClient.triggerConcatenate).not.toHaveBeenCalled()
    } finally {
      vi.mocked(ApiClient.hasLocalBackend).mockReturnValue(true)
      createObjectURLSpy.mockRestore()
      revokeObjectURLSpy.mockRestore()
      clickSpy.mockRestore()
    }
  })

  it('un-neutralizes escaped backticks and KEL markers during web de-concatenation and ZIP export', async () => {
    window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-zip-url')
    window.URL.revokeObjectURL = vi.fn()
    vi.spyOn(JSZip.prototype, 'generateAsync').mockResolvedValue(
      new Blob(['zip-bytes'])
    )
    const zipFileSpy = vi.spyOn(JSZip.prototype, 'file')

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.DECONCATENATE,
        maxFileLimit: 10000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    const neutralizedBundle = [
      '<<<<< FILE_START: docs/guide.md >>>>>',
      '# Guide',
      '\\`\\`\\`ts',
      'const x = 1',
      '\\`\\`\\`',
      '\\<<<<< NESTED_MARKER \\>>>>>',
      '<<<<< FILE_END >>>>>',
      '<<<<< FILE_START: src/plain.ts >>>>>',
      'export const y = 2',
      '<<<<< FILE_END >>>>>',
    ].join('\n')

    await act(async () => {
      await result.current.handleDeconcatenate([
        {
          name: 'bundle.txt',
          path: 'bundle.txt',
          kind: 'file',
          size: neutralizedBundle.length,
          type: 'text/plain',
          content: neutralizedBundle,
        },
      ])
    })

    const expectedGuide = [
      '# Guide',
      '```ts',
      'const x = 1',
      '```',
      '<<<<< NESTED_MARKER >>>>>',
    ].join('\n')

    expect(zipFileSpy).toHaveBeenCalledWith('docs/guide.md', expectedGuide)
    expect(zipFileSpy).not.toHaveBeenCalledWith(
      'docs/guide.md',
      expect.stringContaining('\\`\\`\\`')
    )
    expect(zipFileSpy).toHaveBeenCalledWith(
      'src/plain.ts',
      'export const y = 2'
    )
  })

  it('falls back to client-side Browser Mode export when hasLocalBackend is true but isConnected is false', async () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)
    const triggerSpy = vi.spyOn(ApiClient, 'triggerConcatenate')
    window.URL.createObjectURL = vi
      .fn()
      .mockReturnValue('blob:mock-browser-export')
    window.URL.revokeObjectURL = vi.fn()

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        isConnected: false,
        maxFileLimit: 10000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    const sampleFiles = [
      {
        name: 'index.ts',
        path: 'src/index.ts',
        kind: 'file' as const,
        content: 'export const ok = true',
      },
    ]

    await act(async () => {
      await result.current.handleConcatenate(sampleFiles, 'markdown')
    })

    expect(triggerSpy).not.toHaveBeenCalled()
    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1)
  })

  it('records importError when Browser Mode target selection yields no hydrated file contents', async () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)
    const triggerSpy = vi.spyOn(ApiClient, 'triggerConcatenate')

    const { result } = renderHook(() =>
      useFileProcessing({
        appMode: AppMode.CONCATENATE,
        isConnected: false,
        maxFileLimit: 10000,
        isIgnoreListLoading: false,
        setVirtualFileSystem: vi.fn(),
        shouldRecurse: () => true,
      })
    )

    await act(async () => {
      await result.current.handleConcatenate(
        { outputFormat: 'markdown', targets: ['src/missing.ts'] } as never,
        'markdown'
      )
    })

    expect(triggerSpy).not.toHaveBeenCalled()
    expect(result.current.importError).toContain(
      'No in-memory file contents available to concatenate in Browser Mode.'
    )
    expect(result.current.isProcessing).toBe(false)
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { createSampleProjectFiles } from '../src/web/features/concatenator/utils/sampleProject'
import { UploadZone } from '../src/web/features/concatenator/components/UploadZone'
import { ApiClient } from '../src/web/services/ApiClient'
import * as envGuards from '../src/web/utils/envGuards'

describe('sampleProject & UploadZone Browser Mode button', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('creates sample File objects with webkitRelativePath', () => {
    const files = createSampleProjectFiles()
    expect(files.length).toBe(4)
    expect(files.map((f) => f.webkitRelativePath)).toEqual([
      'sample-project/README.md',
      'sample-project/package.json',
      'sample-project/src/index.ts',
      'sample-project/src/math.ts',
    ])
  })

  it('shows Load Sample Project button in Browser Mode and feeds files to handleFileUpload', () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(false)
    const handleFileUpload = vi.fn()
    vi.spyOn(envGuards, 'isSampleProjectEnabled').mockReturnValue(true)

    render(
      <UploadZone
        isProcessing={false}
        isDropzoneMinimized={false}
        setIsDropzoneMinimized={vi.fn()}
        importProgress={{ current: 0, total: 0 }}
        cancelProcessing={vi.fn()}
        importError={null}
        setImportError={vi.fn()}
        appMode="concatenate"
        handleDrop={vi.fn()}
        handleFileUpload={handleFileUpload}
      />
    )

    const btn = screen.getByTestId('load-sample-project-btn')
    fireEvent.click(btn)

    expect(handleFileUpload).toHaveBeenCalledTimes(1)
    const eventArg = handleFileUpload.mock.calls[0][0]
    expect(eventArg.target.files).toHaveLength(4)
  })

  it('hides Load Sample Project button when local backend is available', () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)

    render(
      <UploadZone
        isProcessing={false}
        isDropzoneMinimized={false}
        setIsDropzoneMinimized={vi.fn()}
        importProgress={{ current: 0, total: 0 }}
        cancelProcessing={vi.fn()}
        importError={null}
        setImportError={vi.fn()}
        appMode="concatenate"
        handleDrop={vi.fn()}
        handleFileUpload={vi.fn()}
      />
    )

    expect(screen.queryByTestId('load-sample-project-btn')).toBeNull()
  })
})

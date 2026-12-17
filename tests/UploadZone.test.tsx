/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import React from 'react'
import { UploadZone } from '../src/web/features/concatenator/components/UploadZone'
import { useTouchDevice } from '../src/web/hooks/useTouchDevice'
import { ApiClient } from '../src/web/services/ApiClient'
import { AppMode } from '../src/web/types/workbench'
import * as envGuards from '../src/web/utils/envGuards'

vi.mock('../src/web/hooks/useTouchDevice', () => ({
  useTouchDevice: vi.fn(),
}))

describe('UploadZone Component', () => {
  const defaultProps = {
    isProcessing: false,
    isDropzoneMinimized: false,
    setIsDropzoneMinimized: vi.fn(),
    importProgress: { current: 0, total: 0 },
    cancelProcessing: vi.fn(),
    importError: null,
    setImportError: vi.fn(),
    appMode: 'concatenate' as const,
    handleDrop: vi.fn(),
    handleFileUpload: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders desktop labels when isTouchDevice is false', () => {
    vi.mocked(useTouchDevice).mockReturnValue(false)
    render(<UploadZone {...defaultProps} />)
    expect(screen.getByText(/Drop folder or files here/i)).toBeInTheDocument()
    expect(screen.getByText(/or click to browse/i)).toBeInTheDocument()
  })

  it('renders touch labels when isTouchDevice is true', () => {
    vi.mocked(useTouchDevice).mockReturnValue(true)
    render(<UploadZone {...defaultProps} />)
    expect(
      screen.getByText(/Tap to select folder or files/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Browse local or cloud storage/i)
    ).toBeInTheDocument()
  })

  it('triggers input click when container is clicked on touch device', () => {
    vi.mocked(useTouchDevice).mockReturnValue(true)
    render(<UploadZone {...defaultProps} />)

    const input = screen.getByTitle('') as HTMLInputElement // The hidden input has title=""
    const clickSpy = vi.spyOn(input, 'click')

    const dropZone = screen.getByTestId('upload-zone-container')
    fireEvent.click(dropZone)

    expect(clickSpy).toHaveBeenCalled()
  })

  it('does NOT trigger input click when container is clicked on desktop (input handles it via absolute overlay)', () => {
    vi.mocked(useTouchDevice).mockReturnValue(false)
    const { container } = render(<UploadZone {...defaultProps} />)

    const input = container.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement
    const clickSpy = vi.spyOn(input, 'click')

    const dropZone = container.firstChild as HTMLElement
    fireEvent.click(dropZone)

    // On desktop, the input is absolute inset-0, so clicking the zone usually clicks the input directly.
    // However, our onClick handler is only on the container and it only calls .click() if isTouchDevice is true.
    // So the explicit spy on .click() should NOT be called by our container handler.
    expect(clickSpy).not.toHaveBeenCalled()
  })

  it('renders correctly when minimized', () => {
    vi.mocked(useTouchDevice).mockReturnValue(false)
    render(<UploadZone {...defaultProps} isDropzoneMinimized={true} />)
    expect(screen.getByText('Drop here')).toBeInTheDocument()
  })

  it('renders correctly when minimized on touch device', () => {
    vi.mocked(useTouchDevice).mockReturnValue(true)
    render(<UploadZone {...defaultProps} isDropzoneMinimized={true} />)
    expect(screen.getByText('Tap to select')).toBeInTheDocument()
  })

  it('shows processing state with progress bar', () => {
    render(
      <UploadZone
        {...defaultProps}
        isProcessing={true}
        importProgress={{ current: 5, total: 10 }}
      />
    )
    expect(screen.getByText('Reading Files...')).toBeInTheDocument()
    expect(screen.getByText('5 / 10')).toBeInTheDocument()
    expect(screen.getByText('Cancel Import')).toBeInTheDocument()
  })

  it('shows scanning folder status in processing state', () => {
    render(
      <UploadZone
        {...defaultProps}
        isProcessing={true}
        importProgress={{ current: 0, total: 0 }}
      />
    )
    expect(screen.getByText('Scanning Folder...')).toBeInTheDocument()
  })

  it('shows parsing status in deconcatenate mode', () => {
    render(
      <UploadZone
        {...defaultProps}
        isProcessing={true}
        appMode="deconcatenate"
      />
    )
    expect(screen.getByText('Parsing...')).toBeInTheDocument()
  })

  it('calls cancelProcessing when cancel button is clicked', () => {
    render(<UploadZone {...defaultProps} isProcessing={true} />)
    fireEvent.click(screen.getByText('Cancel Import'))
    expect(defaultProps.cancelProcessing).toHaveBeenCalled()
  })

  it('shows error state and allows dismissal', () => {
    render(<UploadZone {...defaultProps} importError="Test Error" />)
    expect(screen.getByText('Test Error')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Dismiss'))
    expect(defaultProps.setImportError).toHaveBeenCalledWith(null)
  })

  it('toggles minimized state when minimize button is clicked', () => {
    render(<UploadZone {...defaultProps} />)
    const minimizeBtn = screen.getByTitle('Minimize dropzone')
    fireEvent.click(minimizeBtn)
    expect(defaultProps.setIsDropzoneMinimized).toHaveBeenCalledWith(
      expect.any(Function)
    )
  })

  it('handles dragOver event', () => {
    vi.mocked(useTouchDevice).mockReturnValue(false)
    render(<UploadZone {...defaultProps} />)

    const dropZone = screen.getByTestId('upload-zone-container')

    // Use a real DragEvent to be more authentic
    const dragOverEvent = new CustomEvent('dragover', { bubbles: true }) as any
    dragOverEvent.preventDefault = vi.fn()
    dragOverEvent.stopPropagation = vi.fn()

    fireEvent(dropZone, dragOverEvent)

    expect(dragOverEvent.preventDefault).toHaveBeenCalled()
    expect(dragOverEvent.stopPropagation).toHaveBeenCalled()
  })

  it('handles dragOver event even when isTouchDevice is true (Regression Test)', () => {
    vi.mocked(useTouchDevice).mockReturnValue(true)
    render(<UploadZone {...defaultProps} />)

    const dropZone = screen.getByTestId('upload-zone-container')

    const dragOverEvent = new CustomEvent('dragover', { bubbles: true }) as any
    dragOverEvent.preventDefault = vi.fn()
    dragOverEvent.stopPropagation = vi.fn()

    fireEvent(dropZone, dragOverEvent)

    expect(dragOverEvent.preventDefault).toHaveBeenCalled()
    expect(dragOverEvent.stopPropagation).toHaveBeenCalled()
  })

  it('handles drop event even when isTouchDevice is true (Regression Test)', () => {
    vi.mocked(useTouchDevice).mockReturnValue(true)
    render(<UploadZone {...defaultProps} />)

    const dropZone = screen.getByTestId('upload-zone-container')

    const dropEvent = new CustomEvent('drop', { bubbles: true }) as any
    dropEvent.preventDefault = vi.fn()
    dropEvent.stopPropagation = vi.fn()

    fireEvent(dropZone, dropEvent)

    // handleDrop from props should be called
    expect(defaultProps.handleDrop).toHaveBeenCalled()
  })
})

describe('UploadZone Browser Mode detection (isConnected)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const baseProps = {
    isProcessing: false,
    isDropzoneMinimized: false,
    setIsDropzoneMinimized: vi.fn(),
    importProgress: { current: 0, total: 0 },
    appMode: AppMode.CONCATENATE,
    handleDrop: vi.fn(),
    handleFileUpload: vi.fn(),
  }

  it('renders "Load Sample Project" on localhost when isConnected is false (vite preview)', () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)
    vi.spyOn(envGuards, 'isSampleProjectEnabled').mockReturnValue(true)

    render(<UploadZone {...baseProps} isConnected={false} />)

    expect(screen.getByTestId('load-sample-project-btn')).toBeInTheDocument()
  })

  it('hides "Load Sample Project" on localhost when isConnected is true (CLI daemon active)', () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)

    render(<UploadZone {...baseProps} isConnected={true} />)

    expect(
      screen.queryByTestId('load-sample-project-btn')
    ).not.toBeInTheDocument()
  })

  it('hides "Load Sample Project" on localhost while heartbeat is pending (isConnected is null)', () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)

    render(<UploadZone {...baseProps} isConnected={null} />)

    expect(
      screen.queryByTestId('load-sample-project-btn')
    ).not.toBeInTheDocument()
  })

  it('invokes handleFileUpload with sample project files and stops propagation when clicking Load Sample Project', () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)
    vi.spyOn(envGuards, 'isSampleProjectEnabled').mockReturnValue(true)
    const handleFileUpload = vi.fn()
    const onContainerClick = vi.fn()

    render(
      <div onClick={onContainerClick}>
        <UploadZone
          {...baseProps}
          isConnected={false}
          handleFileUpload={handleFileUpload}
        />
      </div>
    )

    fireEvent.click(screen.getByTestId('load-sample-project-btn'))

    expect(handleFileUpload).toHaveBeenCalledTimes(1)
    expect(onContainerClick).not.toHaveBeenCalled()
    const syntheticEvent = handleFileUpload.mock.calls[0][0]
    expect(Array.isArray(syntheticEvent.target.files)).toBe(true)
    expect(syntheticEvent.target.files.length).toBeGreaterThan(0)
  })

  it('handles dragOver, drop, and keyboard activation on the dropzone container', () => {
    const handleDrop = vi.fn()
    const { container } = render(
      <UploadZone {...baseProps} handleDrop={handleDrop} />
    )

    const dropzone = screen.getByTestId('upload-zone-container')
    fireEvent.dragOver(dropzone)
    fireEvent.drop(dropzone)
    fireEvent.keyDown(dropzone, { key: 'Enter' })
    fireEvent.keyDown(dropzone, { key: ' ' })
    fireEvent.keyDown(dropzone, { key: 'Escape' })

    expect(handleDrop).toHaveBeenCalledTimes(1)
    expect(container.querySelector('input[type="file"]')).toBeInTheDocument()
  })

  it('renders processing progress and allows cancelling when minimized', () => {
    const cancelProcessing = vi.fn()

    render(
      <UploadZone
        {...baseProps}
        isProcessing={true}
        isDropzoneMinimized={true}
        importProgress={{ current: 2, total: 4 }}
        cancelProcessing={cancelProcessing}
      />
    )

    expect(screen.getByTestId('processing-status')).toHaveTextContent(
      'Reading Files...'
    )
    fireEvent.click(screen.getByTitle('Cancel Import'))
    expect(cancelProcessing).toHaveBeenCalledTimes(1)
  })

  it('renders "Load Sample Project" when isSampleProjectEnabled returns true (Vercel preview)', () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(true)
    vi.spyOn(envGuards, 'isSampleProjectEnabled').mockReturnValue(true)

    render(<UploadZone {...baseProps} isConnected={false} />)

    expect(screen.getByTestId('load-sample-project-btn')).toBeInTheDocument()
  })

  it('hides "Load Sample Project" when isSampleProjectEnabled returns false (Vercel production)', () => {
    vi.spyOn(ApiClient, 'hasLocalBackend').mockReturnValue(false)
    vi.spyOn(envGuards, 'isSampleProjectEnabled').mockReturnValue(false)

    render(<UploadZone {...baseProps} isConnected={false} />)

    expect(
      screen.queryByTestId('load-sample-project-btn')
    ).not.toBeInTheDocument()
  })
})

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OUTPUT_FORMATS } from './constants'

export type OutputFormat = (typeof OUTPUT_FORMATS)[number]

export type IgnoreSource = 'default' | 'file' | 'session' | 'manual override'

export type FileStatus = 'included' | 'ignored' | 'rejected'

export interface FileItem {
  name: string
  path: string
  kind: 'file' | 'directory'
  content?: string | ArrayBuffer
  size?: number
  tokens?: number
  isPrecise?: boolean
  isIgnored?: boolean
  isNegated?: boolean
  status?: FileStatus
  reason?: string
  ignoreSource?: IgnoreSource
  handle?: unknown
}

export interface TreeItem {
  name: string
  path: string
  kind: 'file' | 'directory'
  children?: TreeItem[]
  isIgnored?: boolean
  isNegated?: boolean
  reason?: string
  ignoreSource?: IgnoreSource
  file?: FileItem
  tokens?: number
  tokenWeight?: number
  isPrecise?: boolean
}

export type AppMode = 'concatenate' | 'deconcatenate'

/**
 * Result of validating a concatenated content string
 */
export interface ValidationResult {
  isValid: boolean
  sessionId: string | null
  /**
   * @deprecated Use targetFileCount instead
   */
  fileCount: number
  detectedFiles: string[]
  errors: string[]
  warnings: string[]
  // Segmented validation counts
  targetFileCount: number
  foreignFileCount: number
  totalMarkersFound: number
  targetFiles: string[]
  foreignFiles: string[]
  overwrites?: string[]
}

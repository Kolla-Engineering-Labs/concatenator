/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as fs from 'node:fs'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path'
import { IgnoreEngine } from './ignore/IgnoreEngine.js'
import { SecurityViolation } from './errors.js'
import { BINARY_EXTENSIONS, MAX_FILE_SIZE } from './constants.js'
import { FileStatus } from './types.js'

export interface CrawlerOptions {
  rootPath: string
  ignoreEngine: IgnoreEngine
  followSymlinks?: boolean
}

export interface CrawlerEntry {
  name: string
  path: string // relative to rootPath
  fullPath: string
  kind: 'file' | 'directory'
  size: number
  status: FileStatus
  reason?: string
}

/**
 * UnifiedCrawler provides a shared, secure mechanism for traversing the filesystem.
 * It enforces path-traversal boundaries and handles symbolic links consistently
 * across CLI and UI.
 */
export class UnifiedCrawler {
  private logicalRoot: string
  private resolvedRoot: string
  private isRootDirectory: boolean
  private followSymlinks: boolean
  private ignoreEngine: IgnoreEngine

  constructor(options: CrawlerOptions) {
    this.logicalRoot = resolve(options.rootPath)
    this.resolvedRoot = fs.realpathSync(this.logicalRoot)
    this.isRootDirectory = fs.statSync(this.resolvedRoot).isDirectory()
    this.followSymlinks = options.followSymlinks ?? false
    this.ignoreEngine = options.ignoreEngine
  }

  /**
   * Asserts that a given path is physically located within the root directory.
   * Prevents directory traversal attacks via ".." or malicious symlinks.
   */
  private assertPathWithinRoot(targetPath: string): string {
    const resolvedTarget = fs.realpathSync(resolve(targetPath))
    const rel = relative(this.resolvedRoot, resolvedTarget)
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new SecurityViolation(
        `Security Violation: Attempted to access path outside root: ${resolvedTarget}`
      )
    }
    return resolvedTarget
  }

  private buildEntry(
    fullPath: string,
    name: string,
    kind: 'file' | 'directory',
    stats: fs.Stats
  ): CrawlerEntry {
    // Use logicalRoot with path.relative for robust relative path calculation.
    // This avoids issues where the system might have symlinked parent paths (like macOS /var -> /private/var).
    const relativePath =
      relative(this.logicalRoot, fullPath).replace(/\\/g, '/') || name

    let status: FileStatus = 'included'
    let reason: string | undefined = undefined

    const ignoreResult = this.ignoreEngine.getIgnoreResult(relativePath)
    if (ignoreResult.ignored) {
      status = 'ignored'
      reason = `Matches ${ignoreResult.reason}`
    }

    if (kind === 'file' && status === 'included') {
      const ext = name.toLowerCase().substring(name.lastIndexOf('.'))
      if (BINARY_EXTENSIONS.includes(ext)) {
        status = 'rejected'
        reason = 'Binary File Detected'
      } else if (stats.size > MAX_FILE_SIZE) {
        status = 'rejected'
        reason = `Size Exceeds ${MAX_FILE_SIZE / (1024 * 1024)}MB Limit`
      }
    }

    return {
      name,
      path: relativePath,
      fullPath,
      kind,
      size: stats.size,
      status,
      reason,
    }
  }

  /**
   * Recursively collect entries from the filesystem.
   */
  public collect(
    targetPath: string = this.logicalRoot,
    onEntry?: (entry: CrawlerEntry) => void
  ): CrawlerEntry[] {
    const resolvedTarget = resolve(targetPath)
    const results: CrawlerEntry[] = []

    const emit = (entry: CrawlerEntry) => {
      if (onEntry) {
        onEntry(entry)
      }
      results.push(entry)
    }

    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true })

      for (const entry of entries) {
        const fullPath = join(dir, entry.name)
        try {
          // Use lstat to check for symlink without resolving
          const lstats = fs.lstatSync(fullPath)
          let stats: fs.Stats

          if (lstats.isSymbolicLink()) {
            if (!this.followSymlinks) {
              continue
            }
            // Resolve symlink, security-check it, then stat the real target
            const resolvedPath = this.assertPathWithinRoot(fullPath)
            stats = fs.statSync(resolvedPath)
          } else {
            stats = lstats
          }

          let kind: 'file' | 'directory'
          if (stats.isDirectory()) {
            kind = 'directory'
          } else if (stats.isFile()) {
            kind = 'file'
          } else {
            // Skip other types (sockets, pipes, etc.)
            continue
          }

          const crawlerEntry = this.buildEntry(
            fullPath,
            entry.name,
            kind,
            stats
          )
          emit(crawlerEntry)

          if (
            kind === 'directory' &&
            this.ignoreEngine.shouldRecurse(crawlerEntry.path)
          ) {
            walk(fullPath)
          }
        } catch (error: unknown) {
          if (
            error instanceof SecurityViolation ||
            (error instanceof Error && error.name === 'SecurityViolation')
          ) {
            throw error
          }
          // Skip entries that can't be read
          continue
        }
      }
    }

    if (resolvedTarget === this.logicalRoot) {
      if (this.isRootDirectory) {
        walk(this.logicalRoot)
      } else {
        const rootStats = fs.statSync(this.resolvedRoot)
        if (rootStats.isFile()) {
          emit(
            this.buildEntry(
              resolvedTarget,
              basename(resolvedTarget),
              'file',
              rootStats
            )
          )
        }
      }
      return results
    }

    // Jail the parent before lstatSync so callers cannot probe paths outside root
    this.assertPathWithinRoot(dirname(resolvedTarget))
    const lstats = fs.lstatSync(resolvedTarget)
    let stats: fs.Stats

    if (lstats.isSymbolicLink()) {
      if (!this.followSymlinks) {
        return results
      }
      const realTarget = this.assertPathWithinRoot(resolvedTarget)
      stats = fs.statSync(realTarget)
    } else {
      this.assertPathWithinRoot(resolvedTarget)
      stats = lstats
    }

    if (stats.isDirectory()) {
      walk(resolvedTarget)
    } else if (stats.isFile()) {
      emit(
        this.buildEntry(resolvedTarget, basename(resolvedTarget), 'file', stats)
      )
    }

    return results
  }
}

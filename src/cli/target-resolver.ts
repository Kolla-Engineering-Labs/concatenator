/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lstatSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { findMinimumCommonRoot } from '../core/reconciler.js'

export interface ResolvedTarget {
  inputPath: string
  baseDir: string
}

export interface TargetResolutionResult {
  targets: ResolvedTarget[]
  missingPaths: string[]
}

export interface TargetFs {
  lstatSync: (p: string) => {
    isDirectory: () => boolean
    isSymbolicLink: () => boolean
  }
  statSync: (p: string) => {
    isDirectory: () => boolean
  }
}

export interface TargetPath {
  resolve: (p: string) => string
  dirname: (p: string) => string
}

const defaultFs: TargetFs = { lstatSync, statSync }
const defaultPath: TargetPath = { resolve, dirname }

function computeSharedRoot(
  inputPaths: string[],
  resolvePath: (p: string) => string
): string {
  if (inputPaths.length <= 1) {
    return ''
  }

  const normalized = inputPaths.map((p) => p.replace(/\\/g, '/'))
  const rawCommon = findMinimumCommonRoot(normalized)
  if (rawCommon) {
    return resolvePath(
      /^[a-zA-Z]:$/.test(rawCommon) ? `${rawCommon}/` : rawCommon
    )
  }
  if (normalized.every((p) => p.startsWith('/'))) {
    return '/'
  }
  return ''
}

/**
 * Inspects pruned concat input paths with lstatSync (resolving symlinks only when
 * followSymlinks is true) and computes each target's baseDir using a shared root
 * across multi-target runs to preserve relative prefixes and prevent VFS collisions.
 */
export function resolveConcatTargets(
  paths: string[],
  followSymlinks: boolean,
  fsOps: TargetFs = defaultFs,
  pathOps: TargetPath = defaultPath
): TargetResolutionResult {
  const validTargets: Array<{ inputPath: string; isDir: boolean }> = []
  const missingPaths: string[] = []

  for (const inputPath of paths) {
    let lstats: ReturnType<TargetFs['lstatSync']>
    try {
      lstats = fsOps.lstatSync(inputPath)
    } catch {
      missingPaths.push(inputPath)
      continue
    }

    let isDir = lstats.isDirectory()
    if (lstats.isSymbolicLink() && followSymlinks) {
      try {
        isDir = fsOps.statSync(inputPath).isDirectory()
      } catch {
        missingPaths.push(inputPath)
        continue
      }
    }

    validTargets.push({ inputPath, isDir })
  }

  const sharedRoot = computeSharedRoot(
    validTargets.map((t) => t.inputPath),
    pathOps.resolve
  )

  const targets = validTargets.map(({ inputPath, isDir }) => ({
    inputPath,
    baseDir: sharedRoot || (isDir ? inputPath : pathOps.dirname(inputPath)),
  }))

  return { targets, missingPaths }
}

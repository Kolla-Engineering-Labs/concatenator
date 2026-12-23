/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  resolveConcatTargets,
  type TargetFs,
  type TargetPath,
} from '../../src/cli/target-resolver'

const identityResolve = (p: string) => p
const winPathOps: TargetPath = {
  resolve: identityResolve,
  dirname: path.win32.dirname,
}
const posixPathOps: TargetPath = {
  resolve: identityResolve,
  dirname: path.posix.dirname,
}

const fileStat = () => ({
  isDirectory: () => false,
  isSymbolicLink: () => false,
})
const dirStat = () => ({ isDirectory: () => true, isSymbolicLink: () => false })
const linkStat = () => ({
  isDirectory: () => false,
  isSymbolicLink: () => true,
})

describe('resolveConcatTargets', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'target-resolver-'))
    )
  })

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('resolves real filesystem files, directories, and missing paths with default adapters', () => {
    const subDir = path.join(tempDir, 'docs')
    const fileA = path.join(subDir, 'a.mdx')
    const missing = path.join(tempDir, 'does-not-exist.mdx')
    fs.mkdirSync(subDir)
    fs.writeFileSync(fileA, 'hello')

    const result = resolveConcatTargets([subDir, fileA, missing], false)

    expect(result.missingPaths).toEqual([missing])
    expect(result.targets).toEqual([
      { inputPath: subDir, baseDir: subDir },
      { inputPath: fileA, baseDir: subDir },
    ])
  })

  it('uses inputPath for a single directory and dirname for a single file', () => {
    const dir = path.join(tempDir, 'pkg')
    const file = path.join(dir, 'index.ts')
    fs.mkdirSync(dir)
    fs.writeFileSync(file, 'export {}')

    expect(resolveConcatTargets([dir], false).targets).toEqual([
      { inputPath: dir, baseDir: dir },
    ])
    expect(resolveConcatTargets([file], false).targets).toEqual([
      { inputPath: file, baseDir: dir },
    ])
  })

  it('returns empty results when given no paths', () => {
    expect(resolveConcatTargets([], false)).toEqual({
      targets: [],
      missingPaths: [],
    })
  })

  it('does not call statSync on symlinks when followSymlinks is false', () => {
    const statSpy = vi.fn()
    const fsOps: TargetFs = {
      lstatSync: () => linkStat(),
      statSync: statSpy,
    }

    const result = resolveConcatTargets(
      ['/repo/alias'],
      false,
      fsOps,
      posixPathOps
    )

    expect(statSpy).not.toHaveBeenCalled()
    expect(result.targets).toEqual([
      { inputPath: '/repo/alias', baseDir: '/repo' },
    ])
    expect(result.missingPaths).toEqual([])
  })

  it('resolves symlink targets (dir, file, and dangling) when followSymlinks is true', () => {
    const fsOps: TargetFs = {
      lstatSync: () => linkStat(),
      statSync: (p) => {
        if (p.endsWith('dir-link')) return { isDirectory: () => true }
        if (p.endsWith('file-link')) return { isDirectory: () => false }
        throw new Error('ENOENT')
      },
    }

    expect(
      resolveConcatTargets(['/repo/dir-link'], true, fsOps, posixPathOps)
    ).toEqual({
      targets: [{ inputPath: '/repo/dir-link', baseDir: '/repo/dir-link' }],
      missingPaths: [],
    })

    expect(
      resolveConcatTargets(['/repo/file-link'], true, fsOps, posixPathOps)
    ).toEqual({
      targets: [{ inputPath: '/repo/file-link', baseDir: '/repo' }],
      missingPaths: [],
    })

    expect(
      resolveConcatTargets(['/repo/broken-link'], true, fsOps, posixPathOps)
    ).toEqual({
      targets: [],
      missingPaths: ['/repo/broken-link'],
    })
  })

  it('normalizes Windows backslashes and preserves bare drive roots', () => {
    const fsOps: TargetFs = {
      lstatSync: () => fileStat(),
      statSync: () => fileStat(),
    }

    const nested = resolveConcatTargets(
      ['C:\\repo\\docs\\a.mdx', 'C:\\repo\\docs\\b.mdx'],
      false,
      fsOps,
      winPathOps
    )
    expect(nested.targets.map((t) => t.baseDir)).toEqual([
      'C:/repo/docs',
      'C:/repo/docs',
    ])

    const driveRoot = resolveConcatTargets(
      ['C:\\a\\x.ts', 'C:\\b\\y.ts'],
      false,
      fsOps,
      winPathOps
    )
    expect(driveRoot.targets.map((t) => t.baseDir)).toEqual(['C:/', 'C:/'])
  })

  it('falls back to per-target baseDir for cross-drive Windows paths and disjoint relative paths', () => {
    const fsOps: TargetFs = {
      lstatSync: (p) => (p.endsWith('dir-a') ? dirStat() : fileStat()),
      statSync: () => fileStat(),
    }

    const crossDrive = resolveConcatTargets(
      ['C:\\dir-a', 'D:\\b\\y.ts'],
      false,
      fsOps,
      winPathOps
    )
    expect(crossDrive.targets).toEqual([
      { inputPath: 'C:\\dir-a', baseDir: 'C:\\dir-a' },
      { inputPath: 'D:\\b\\y.ts', baseDir: 'D:\\b' },
    ])

    const disjointRelative = resolveConcatTargets(
      ['a/x.ts', 'b/y.ts'],
      false,
      fsOps,
      posixPathOps
    )
    expect(disjointRelative.targets).toEqual([
      { inputPath: 'a/x.ts', baseDir: 'a' },
      { inputPath: 'b/y.ts', baseDir: 'b' },
    ])
  })

  it('anchors disjoint POSIX absolute paths at /', () => {
    const fsOps: TargetFs = {
      lstatSync: () => fileStat(),
      statSync: () => fileStat(),
    }

    const result = resolveConcatTargets(
      ['/a/x.ts', '/b/y.ts'],
      false,
      fsOps,
      posixPathOps
    )
    expect(result.targets.map((t) => t.baseDir)).toEqual(['/', '/'])
  })
})

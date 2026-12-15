/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

interface SampleFileSpec {
  path: string
  content: string
  type: string
}

const SAMPLE_FILES: SampleFileSpec[] = [
  {
    path: 'sample-project/README.md',
    type: 'text/markdown',
    content: `# Sample Project\n\nA lightweight in-memory project loaded in Browser Mode (zero uploads).\nUse this to test token counting, ignore patterns, and KEL bundling.\n`,
  },
  {
    path: 'sample-project/package.json',
    type: 'application/json',
    content: JSON.stringify(
      {
        name: 'sample-project',
        version: '1.0.0',
        type: 'module',
        scripts: { dev: 'tsx src/index.ts' },
      },
      null,
      2
    ),
  },
  {
    path: 'sample-project/src/index.ts',
    type: 'text/typescript',
    content: `import { sum } from './math.js'\n\nexport function main(): number {\n  return sum([10, 20, 30])\n}\n`,
  },
  {
    path: 'sample-project/src/math.ts',
    type: 'text/typescript',
    content: `export function sum(values: number[]): number {\n  return values.reduce((acc, n) => acc + n, 0)\n}\n`,
  },
]

export function createSampleProjectFiles(): File[] {
  return SAMPLE_FILES.map(({ path, content, type }) => {
    const name = path.split('/').pop() || path
    const file = new File([content], name, { type })
    Object.defineProperty(file, 'webkitRelativePath', {
      value: path,
      configurable: true,
    })
    return file
  })
}

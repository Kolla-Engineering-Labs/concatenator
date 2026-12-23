#!/usr/bin/env node
/**
 * Build script for Node.js Single Executable Application (SEA)
 * Requires Node.js 22+
 */

import { execFileSync } from 'child_process'
import {
  writeFileSync,
  existsSync,
  mkdirSync,
  copyFileSync,
  readFileSync,
  renameSync,
  readdirSync,
  statSync,
} from 'fs'
import { join, dirname, relative } from 'path'
import { fileURLToPath } from 'url'
import { buildSync } from 'esbuild'
import {
  signBinary,
  verifyBinary,
  removeSignature,
  isSigningEnabled,
} from './sign-utils.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const rootDir = dirname(__dirname)
const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf-8'))
const distDir = join(rootDir, 'dist')
const seaDir = join(distDir, 'sea')
const platform = process.platform

console.log('🔨 Building Concatenator SEA...\n')

// Resolve and validate Node.js binary
/**
 * Resolves the Node.js binary path and validates its version.
 * Priority:
 * 1. CONCATENATOR_NODE_EXE environment variable
 * 2. process.execPath
 *
 * @returns {string} The validated path to the Node.js binary.
 */
function resolveNodePath() {
  const pathOverride = process.env.CONCATENATOR_NODE_EXE
  const nodePath = pathOverride || process.execPath

  try {
    // Validate path exists and is executable by checking version
    const versionOutput = execFileSync(nodePath, ['--version'], {
      encoding: 'utf8',
    }).trim()

    // Parse major version (v22.0.0 -> 22)
    const majorVersion = Number.parseInt(
      versionOutput.replace(/^v/, '').split('.')[0]
    )

    if (Number.isNaN(majorVersion) || majorVersion < 22 || majorVersion > 24) {
      throw new Error(`Node.js 22-24 required, found ${versionOutput}`)
    }

    return nodePath
  } catch (error) {
    const isVersionError = error.message.includes('Node.js 22-24 required')
    const baseError = isVersionError
      ? error.message
      : `Unreachable or invalid Node.js binary at "${nodePath}"`

    throw new Error(
      `❌ ${baseError}\n\n` +
        `💡 To resolve this:\n` +
        `   - Ensure Node.js 22 to 24 is installed.\n` +
        `   - You can override the path by setting the CONCATENATOR_NODE_EXE environment variable.\n` +
        `   - Current resolution: ${nodePath}`
    )
  }
}

let nodePath
try {
  nodePath = resolveNodePath()
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

// Create directories
if (!existsSync(distDir)) mkdirSync(distDir)
if (!existsSync(seaDir)) mkdirSync(seaDir)

// Step 0.5: Bundle Web Assets
console.log('📦 Bundling Web Assets...')
try {
  execFileSync(
    process.execPath,
    [
      join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      'scripts/build-web-assets.ts',
    ],
    {
      cwd: rootDir,
      stdio: 'inherit',
    }
  )
} catch (error) {
  console.error('❌ Failed to bundle web assets:', error.message)
  process.exit(1)
}

// Step 1: Bundle the CLI with esbuild
console.log('\n📦 Bundling CLI...')
const isUnsigned = platform === 'darwin' && !isSigningEnabled(platform)

try {
  buildSync({
    entryPoints: [join(rootDir, 'src/cli/index.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: join(seaDir, 'concatenator.js'),
    external: ['fs', 'path', 'url', 'os'],
    banner: {
      js: 'const __import_meta_url = require("node:url").pathToFileURL(typeof __filename !== "undefined" ? __filename : process.execPath).href;',
    },
    define: {
      PROCESS_IS_UNSIGNED: String(isUnsigned),
      __KEL_VERSION__: JSON.stringify(pkg.version),
      'import.meta.url': '__import_meta_url',
    },
  })
} catch (error) {
  console.error('❌ Failed to bundle CLI with esbuild:', error.message)
  process.exit(1)
}

// Step 2: Generate SEA configuration
console.log('\n⚙️  Generating SEA config (Deterministic VFS)...')

/**
 * Normalizes an object by sorting its keys alphabetically.
 * Ensures deterministic JSON stringification for reproducible builds.
 */
function sortObjectKeys(obj) {
  return Object.keys(obj)
    .sort((a, b) => a.localeCompare(b))
    .reduce((acc, key) => {
      acc[key] = obj[key]
      return acc
    }, {})
}

// Check for SOURCE_DATE_EPOCH for reproducible timestamps
const sourceDateEpoch = process.env.SOURCE_DATE_EPOCH
if (sourceDateEpoch) {
  console.log(
    `📅 Normalizing build time to SOURCE_DATE_EPOCH: ${sourceDateEpoch}`
  )
}

// In v0.6.0+, we move towards native SEA VFS for web assets
// Here we ensure any assets mapped into the blob are sorted alphabetically
const assets = {}
const distAssetsDir = join(rootDir, 'dist')
const EXCLUDED_DIST_DIRS = new Set(['sea', 'cli', '.well-known'])
const EXCLUDED_DIST_FILES = new Set([
  'concatenator-bundle-stats.html',
  'SHA256SUMS',
  'SHA256SUMS.asc',
  'public.key',
  'concatenator',
  'concatenator.exe',
])

if (existsSync(distAssetsDir)) {
  const walk = (dir) => {
    const isRootDist = dir === distAssetsDir
    const files = readdirSync(dir).sort((a, b) => a.localeCompare(b))
    for (const file of files) {
      const fullPath = join(dir, file)
      const stats = statSync(fullPath)
      if (stats.isDirectory()) {
        // Skip SEA, CLI, well-known, and versioned output dirs to avoid recursion/bloat
        if (isRootDist && (EXCLUDED_DIST_DIRS.has(file) || /^v\d/.test(file))) {
          continue
        }
        walk(fullPath)
      } else {
        // Skip non-deterministic or unnecessary artifacts
        if (file.endsWith('.map') || EXCLUDED_DIST_FILES.has(file)) continue

        const relPath = relative(distAssetsDir, fullPath).replace(/\\/g, '/')
        // Use relative path from rootDir for the source file to ensure determinism
        assets[relPath] = relative(rootDir, fullPath).replace(/\\/g, '/')
      }
    }
  }
  walk(distAssetsDir)
}

const publicWasmDir = join(rootDir, 'public', 'wasm')
if (existsSync(publicWasmDir)) {
  const walkWasm = (dir) => {
    const files = readdirSync(dir).sort((a, b) => a.localeCompare(b))
    for (const file of files) {
      const fullPath = join(dir, file)
      const stats = statSync(fullPath)
      if (!stats.isDirectory() && file.endsWith('.wasm')) {
        const relPath =
          'wasm/' + relative(publicWasmDir, fullPath).replace(/\\/g, '/')
        assets[relPath] = relative(rootDir, fullPath).replace(/\\/g, '/')
      }
    }
  }
  walkWasm(publicWasmDir)
}

const seaConfig = {
  main: 'dist/sea/concatenator.js',
  output: 'dist/sea/concatenator.blob',
  disableExperimentalSEAWarning: true,
  // useSnapshot: false - disabled because V8 startup snapshots embed heap state that varies per build environment
  useSnapshot: false,
  // useCodeCache: false - disabled to guarantee bit-for-bit deterministic builds across platforms
  useCodeCache: false,
  assets: sortObjectKeys(assets), // Deterministic VFS sorting
}

// Sort the top-level config keys as well
const sortedSeaConfig = sortObjectKeys(seaConfig)

writeFileSync(
  join(rootDir, 'sea-config.json'),
  JSON.stringify(sortedSeaConfig, null, 2) + '\n'
)

// Step 3: Generate the blob
console.log('\n🗜️  Generating SEA blob...')
try {
  const env = { ...process.env }
  if (sourceDateEpoch) env.SOURCE_DATE_EPOCH = sourceDateEpoch

  execFileSync(nodePath, ['--experimental-sea-config', 'sea-config.json'], {
    cwd: rootDir,
    stdio: 'inherit',
    env,
  })
} catch (error) {
  console.error('❌ Failed to generate SEA blob:', error.message)
  process.exit(1)
}

// Step 4: Copy node binary and inject blob
console.log('\n💉 Creating executable...')
const exeName = platform === 'win32' ? 'concatenator.exe' : 'concatenator'
const exePath = join(distDir, exeName)

try {
  copyFileSync(nodePath, exePath)

  if (platform === 'darwin') {
    removeSignature(exePath)
  }

  // PATCH: Cross-platform, shell-less execution bypassing npx and cmd.exe
  // We resolve the postject CLI entry point directly to satisfy CodeQL SAST
  const postjectCli = join(
    rootDir,
    'node_modules',
    'postject',
    'dist',
    'cli.js'
  )

  const postjectArgs = [
    postjectCli,
    exePath,
    'NODE_SEA_BLOB',
    'dist/sea/concatenator.blob',
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  ]

  if (platform === 'darwin') {
    postjectArgs.push('--macho-segment-name', 'NODE_SEA')
  }

  // Execute directly via the Node binary, bypassing all OS shells
  execFileSync(nodePath, postjectArgs, {
    cwd: rootDir,
    stdio: 'inherit',
  })

  console.log(`\n✅ SEA executable created: ${exePath}`)

  // Step 5: Sign and Verify
  try {
    const signed = signBinary(exePath, platform)
    if (signed) {
      verifyBinary(exePath, platform)
    } else {
      console.log('⚠️  Skipping verification for unsigned/development binary.')
    }
  } catch (error) {
    console.error('❌ Signing or verification failed:', error.message)
    process.exit(1)
  }

  // Step 6: Move to versioned dist folder
  const version = pkg.version
  const finalDistDir = join(distDir, `v${version}`, platform)

  if (!existsSync(dirname(finalDistDir)))
    mkdirSync(dirname(finalDistDir), { recursive: true })
  if (!existsSync(finalDistDir)) mkdirSync(finalDistDir, { recursive: true })

  const finalExePath = join(finalDistDir, exeName)
  renameSync(exePath, finalExePath)
  copyFileSync(finalExePath, join(seaDir, exeName))

  console.log(`\n🚀 Artifact moved to: ${finalExePath}`)
  console.log(`\nUsage: ${finalExePath} --help`)
} catch (error) {
  console.error('❌ Failed to create executable:', error.message)
  console.log('\n💡 Manual steps:')
  console.log(`   1. Copy node binary: cp ${nodePath} ${exePath}`)
  console.log('   2. Inject blob with postject')
  process.exit(1)
}

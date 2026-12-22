import { spawnSync } from 'child_process'
import { readFileSync, existsSync } from 'fs'
import { join, dirname, resolve, relative, isAbsolute } from 'path'
import { createHash } from 'crypto'
import { fileURLToPath } from 'url'
import { ARCHITECT_PGP_FINGERPRINT } from '../src/core/constants.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const rootDir = join(__dirname, '..')
const distDir = join(rootDir, 'dist')

const PASS = '\x1b[32m✔\x1b[0m'
const FAIL = '\x1b[31m✘\x1b[0m'
const WARN = '\x1b[33m⚠\x1b[0m'
const EXPIRY_WARNING_DAYS = 60

export interface ValidSigEntry {
  signingFingerprint: string
  primaryFingerprint: string
}

export type GpgEvaluationResult =
  | { ok: true; signingFingerprint: string; primaryFingerprint: string }
  | { ok: false; reason: string }

export interface ManifestEntry {
  hash: string
  path: string
}

export interface SpawnResult {
  status: number | null
  stdout?: string | null
  stderr?: string | null
  error?: Error
}

export interface VerifyReleaseOptions {
  distDir?: string
  manifestPath?: string
  nodeVersion?: string
  expectedPrimaryFpr?: string
  nowMs?: number
  spawn?: (cmd: string, args: string[]) => SpawnResult
  log?: Pick<Console, 'log' | 'warn' | 'error'>
}

export function parseValidSigLines(statusStdout: string): ValidSigEntry[] {
  const results: ValidSigEntry[] = []
  for (const rawLine of statusStdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line.startsWith('[GNUPG:] VALIDSIG ')) continue
    const parts = line.slice('[GNUPG:] VALIDSIG '.length).trim().split(/\s+/)
    if (parts.length < 9 || !/^[0-9A-Fa-f]{40}$/.test(parts[0])) continue
    const signingFingerprint = parts[0].toUpperCase()
    const candidatePrimary =
      parts[9] && /^[0-9A-Fa-f]{40}$/.test(parts[9])
        ? parts[9].toUpperCase()
        : signingFingerprint
    results.push({ signingFingerprint, primaryFingerprint: candidatePrimary })
  }
  return results
}

export function evaluateGpgStatus(
  statusStdout: string,
  exitCode: number | null,
  expectedPrimaryFpr: string
): GpgEvaluationResult {
  const tags = new Set<string>()
  for (const rawLine of statusStdout.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^\[GNUPG:\]\s+([A-Z0-9_]+)/)
    if (match) tags.add(match[1])
  }

  if (tags.has('REVKEYSIG') || tags.has('KEYREVOKED')) {
    return { ok: false, reason: 'Signing key has been REVOKED.' }
  }
  if (tags.has('EXPKEYSIG') || tags.has('EXPSIG')) {
    return { ok: false, reason: 'Signature or signing key is EXPIRED.' }
  }
  if (tags.has('BADSIG') || tags.has('ERRSIG') || tags.has('NODATA')) {
    return { ok: false, reason: 'Invalid or missing PGP signature.' }
  }

  const validSigs = parseValidSigLines(statusStdout)
  if (exitCode !== 0 || validSigs.length !== 1) {
    return {
      ok: false,
      reason: `Expected exactly one valid signature (exit=${exitCode}, count=${validSigs.length}).`,
    }
  }

  const expected = expectedPrimaryFpr.replace(/\s/g, '').toUpperCase()
  const sig = validSigs[0]
  if (sig.primaryFingerprint !== expected) {
    return {
      ok: false,
      reason: `Primary fingerprint mismatch. Expected ${expected}, got ${sig.primaryFingerprint}.`,
    }
  }

  if (!tags.has('TRUST_ULTIMATE') && !tags.has('TRUST_FULLY')) {
    return { ok: false, reason: 'Audit failed: Untrusted signature.' }
  }

  return {
    ok: true,
    signingFingerprint: sig.signingFingerprint,
    primaryFingerprint: sig.primaryFingerprint,
  }
}

export function findKeyExpiryEpoch(
  colonsOutput: string,
  targetFpr: string
): number | null {
  const normalizedTarget = targetFpr.replace(/\s/g, '').toUpperCase()
  let inKeyRecord = false
  let currentExpiry: number | null = null

  for (const rawLine of colonsOutput.split(/\r?\n/)) {
    const cols = rawLine.split(':')
    if (cols[0] === 'pub' || cols[0] === 'sub') {
      inKeyRecord = true
      const rawExpiry = cols[6]?.trim()
      currentExpiry =
        rawExpiry && /^\d+$/.test(rawExpiry) ? Number(rawExpiry) : null
    } else if (cols[0] === 'fpr' && inKeyRecord) {
      inKeyRecord = false
      if ((cols[9] || '').toUpperCase() === normalizedTarget) {
        return currentExpiry
      }
    }
  }
  return null
}

export function parseClearsignedManifest(manifestRaw: string): ManifestEntry[] {
  const entries: ManifestEntry[] = []
  let inMessage = false

  for (const rawLine of manifestRaw.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('-----BEGIN PGP SIGNED MESSAGE-----')) {
      inMessage = true
      continue
    }
    if (line.startsWith('-----BEGIN PGP SIGNATURE-----')) {
      break
    }
    if (inMessage && line && !line.startsWith('Hash:')) {
      const match = line.match(/^([a-f0-9]{64})\s+\*?(.+)$/i)
      if (match) {
        entries.push({ hash: match[1].toLowerCase(), path: match[2].trim() })
      }
    }
  }
  return entries
}

export function isPathWithinDir(
  baseDir: string,
  candidatePath: string
): boolean {
  const rel = relative(resolve(baseDir), resolve(candidatePath))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export function calculateHash(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

export async function verifyRelease(
  options: VerifyReleaseOptions = {}
): Promise<number> {
  const targetDistDir = options.distDir ?? distDir
  const targetManifestPath =
    options.manifestPath ?? join(targetDistDir, 'SHA256SUMS.asc')
  const nodeVersion = options.nodeVersion ?? process.versions.node
  const expectedPrimaryFpr =
    options.expectedPrimaryFpr ?? ARCHITECT_PGP_FINGERPRINT
  const nowMs = options.nowMs ?? Date.now()
  const spawn =
    options.spawn ??
    ((cmd, args) => spawnSync(cmd, args, { encoding: 'utf-8' }))
  const log = options.log ?? console

  log.log('\n🔍 Starting Release Candidate Audit...')
  log.log('====================================')

  const majorVersion = parseInt(nodeVersion.split('.')[0], 10)
  if (majorVersion < 22) {
    log.error(
      `${FAIL} Audit failed: Node.js 22+ required, current is v${nodeVersion}`
    )
    return 1
  }

  if (!existsSync(targetManifestPath)) {
    log.error(`${FAIL} Manifest not found: ${targetManifestPath}`)
    log.log('   Run "npm run build:manifest" and sign it first.')
    return 1
  }

  // 1. Verify GPG Signature (status-fd 1, locale-independent)
  log.log('\n[1/2] Verifying GPG Signature...')
  const result = spawn('gpg', [
    '--status-fd',
    '1',
    '--verify',
    targetManifestPath,
  ])

  if (result.error) {
    log.error(`${FAIL} Failed to execute gpg: ${result.error.message}`)
    return 1
  }

  const evaluation = evaluateGpgStatus(
    result.stdout ?? '',
    result.status,
    expectedPrimaryFpr
  )

  if (evaluation.ok === false) {
    log.error(`${FAIL} ${evaluation.reason}`)
    if (result.stderr) log.error(result.stderr)
    return 1
  }

  log.log(
    `${PASS} Signature verified (signer=${evaluation.signingFingerprint}, primary=${evaluation.primaryFingerprint}).`
  )

  // 60-day signing subkey expiry warning
  const keyInfo = spawn('gpg', [
    '--with-colons',
    '--list-keys',
    evaluation.primaryFingerprint,
  ])
  const expiryEpoch = findKeyExpiryEpoch(
    keyInfo.stdout ?? '',
    evaluation.signingFingerprint
  )
  if (expiryEpoch !== null) {
    const daysLeft = Math.floor(
      (expiryEpoch - Math.floor(nowMs / 1000)) / 86400
    )
    if (daysLeft <= EXPIRY_WARNING_DAYS) {
      log.warn(
        `${WARN} Signing key ${evaluation.signingFingerprint} expires in ${daysLeft} day(s). Plan rotation.`
      )
    }
  }

  // 2. Verify SHA256 Hashes
  log.log('\n[2/2] Verifying Artifact Integrity...')
  const filesToVerify = parseClearsignedManifest(
    readFileSync(targetManifestPath, 'utf-8')
  )

  if (filesToVerify.length === 0) {
    log.error(`${FAIL} No files found in manifest to verify.`)
    return 1
  }

  let allPassed = true
  for (const item of filesToVerify) {
    const fullPath = join(targetDistDir, item.path)
    if (!isPathWithinDir(targetDistDir, fullPath)) {
      log.error(`${FAIL} Unsafe manifest path rejected: ${item.path}`)
      allPassed = false
      continue
    }
    if (!existsSync(fullPath)) {
      log.error(`${FAIL} Missing artifact: ${item.path}`)
      allPassed = false
      continue
    }

    const actualHash = calculateHash(fullPath)
    if (actualHash === item.hash) {
      log.log(`${PASS} ${item.path}: Integrity OK`)
    } else {
      log.error(`${FAIL} ${item.path}: HASH MISMATCH!`)
      log.log(`   Expected: ${item.hash}`)
      log.log(`   Actual:   ${actualHash}`)
      allPassed = false
    }
  }

  if (!allPassed) {
    log.error(`\n${FAIL} Release Candidate Audit FAILED.`)
    return 1
  }

  log.log('\n✨ Release Candidate Audit PASSED.')
  log.log('🚀 Ready for distribution.')
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  verifyRelease()
    .then((code) => {
      if (code !== 0) process.exit(code)
    })
    .catch((err) => {
      console.error(`\n${FAIL} Unexpected error during audit:`, err)
      process.exit(1)
    })
}

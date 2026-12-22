import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createHash } from 'crypto'
import {
  parseValidSigLines,
  evaluateGpgStatus,
  findKeyExpiryEpoch,
  parseClearsignedManifest,
  isPathWithinDir,
  calculateHash,
  verifyRelease,
} from '../scripts/verify-release-candidate.js'

const PRIMARY_FPR = '2D080B104329E7874DDB7E190970CC48540AFF31'
const SUBKEY_FPR = '931D0FAC8A57C968FE18BCAD8BCF52D77C8F293E'
const OTHER_FPR = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

const buildValidSig = (signer = SUBKEY_FPR, primary?: string) =>
  `[GNUPG:] VALIDSIG ${signer} 2026-12-21 1797816300 0 4 0 22 8 01${primary ? ` ${primary}` : ''}`

describe('verify-release-candidate helpers', () => {
  describe('parseValidSigLines', () => {
    it('extracts signing subkey and primary key fingerprints', () => {
      const stdout = `${buildValidSig(SUBKEY_FPR, PRIMARY_FPR)}\r\n`
      expect(parseValidSigLines(stdout)).toEqual([
        { signingFingerprint: SUBKEY_FPR, primaryFingerprint: PRIMARY_FPR },
      ])
    })

    it('falls back to signing fingerprint when field 10 is absent (direct primary sig)', () => {
      const stdout = buildValidSig(PRIMARY_FPR)
      expect(parseValidSigLines(stdout)).toEqual([
        { signingFingerprint: PRIMARY_FPR, primaryFingerprint: PRIMARY_FPR },
      ])
    })

    it('ignores non-VALIDSIG and malformed VALIDSIG lines', () => {
      const stdout = [
        '[GNUPG:] GOODSIG 8BCF52D77C8F293E Christopher',
        '[GNUPG:] VALIDSIG SHORT 2026-12-21',
        '[GNUPG:] VALIDSIG NOTHEXNOTHEXNOTHEXNOTHEXNOTHEXNOTHEXNOTH 2026-12-21 1 0 4 0 22 8 01',
      ].join('\n')
      expect(parseValidSigLines(stdout)).toEqual([])
    })
  })

  describe('evaluateGpgStatus', () => {
    it('accepts a trusted subkey signature anchored to the expected primary fingerprint', () => {
      const stdout = [
        buildValidSig(SUBKEY_FPR, PRIMARY_FPR),
        '[GNUPG:] TRUST_ULTIMATE 0 pgp',
      ].join('\n')
      expect(
        evaluateGpgStatus(
          stdout,
          0,
          '2D08 0B10 4329 E787 4DDB  7E19 0970 CC48 540A FF31'
        )
      ).toEqual({
        ok: true,
        signingFingerprint: SUBKEY_FPR,
        primaryFingerprint: PRIMARY_FPR,
      })
    })

    it('accepts TRUST_FULLY and does not false-positive on unrelated "expired" text in comments', () => {
      const stdout = [
        '[GNUPG:] GOODSIG 8BCF52D77C8F293E expired-subkey-note-ignored',
        buildValidSig(SUBKEY_FPR, PRIMARY_FPR),
        '[GNUPG:] TRUST_FULLY 0 pgp',
      ].join('\n')
      expect(evaluateGpgStatus(stdout, 0, PRIMARY_FPR).ok).toBe(true)
    })

    it('rejects revoked keys and revoked signatures', () => {
      expect(
        evaluateGpgStatus('[GNUPG:] REVKEYSIG ABC user', 0, PRIMARY_FPR)
      ).toEqual({ ok: false, reason: 'Signing key has been REVOKED.' })
      expect(evaluateGpgStatus('[GNUPG:] KEYREVOKED', 1, PRIMARY_FPR)).toEqual({
        ok: false,
        reason: 'Signing key has been REVOKED.',
      })
    })

    it('rejects expired keys and expired signatures', () => {
      expect(
        evaluateGpgStatus('[GNUPG:] EXPKEYSIG ABC user', 0, PRIMARY_FPR)
      ).toEqual({ ok: false, reason: 'Signature or signing key is EXPIRED.' })
      expect(
        evaluateGpgStatus('[GNUPG:] EXPSIG ABC user', 1, PRIMARY_FPR)
      ).toEqual({ ok: false, reason: 'Signature or signing key is EXPIRED.' })
    })

    it('rejects BADSIG, ERRSIG, and NODATA', () => {
      for (const flag of ['BADSIG', 'ERRSIG', 'NODATA']) {
        expect(evaluateGpgStatus(`[GNUPG:] ${flag} 0`, 2, PRIMARY_FPR)).toEqual(
          {
            ok: false,
            reason: 'Invalid or missing PGP signature.',
          }
        )
      }
    })

    it('rejects non-zero exit codes or missing/multiple VALIDSIG lines', () => {
      const single = [
        buildValidSig(SUBKEY_FPR, PRIMARY_FPR),
        '[GNUPG:] TRUST_ULTIMATE',
      ].join('\n')
      expect(evaluateGpgStatus(single, 1, PRIMARY_FPR).ok).toBe(false)
      expect(
        evaluateGpgStatus('[GNUPG:] TRUST_ULTIMATE', 0, PRIMARY_FPR).ok
      ).toBe(false)
      const double = [
        buildValidSig(SUBKEY_FPR, PRIMARY_FPR),
        buildValidSig(PRIMARY_FPR, PRIMARY_FPR),
        '[GNUPG:] TRUST_ULTIMATE',
      ].join('\n')
      expect(evaluateGpgStatus(double, 0, PRIMARY_FPR).ok).toBe(false)
    })

    it('rejects mismatched primary fingerprints even if trailing characters look similar', () => {
      const stdout = [
        buildValidSig(OTHER_FPR, OTHER_FPR),
        '[GNUPG:] TRUST_ULTIMATE 0 pgp',
      ].join('\n')
      const res = evaluateGpgStatus(stdout, 0, PRIMARY_FPR)
      expect(res).toEqual({
        ok: false,
        reason: expect.stringContaining('Primary fingerprint mismatch'),
      })
    })

    it('rejects untrusted signatures', () => {
      const stdout = [
        buildValidSig(SUBKEY_FPR, PRIMARY_FPR),
        '[GNUPG:] TRUST_UNDEFINED 0 pgp',
      ].join('\n')
      expect(evaluateGpgStatus(stdout, 0, PRIMARY_FPR)).toEqual({
        ok: false,
        reason: 'Audit failed: Untrusted signature.',
      })
    })
  })

  describe('findKeyExpiryEpoch', () => {
    const colons = [
      'pub:u:255:22:0970CC48540AFF31:1777766400:1892419200::u:::scSC::::::23::0:',
      `fpr:::::::::${PRIMARY_FPR}:`,
      'sub:u:255:22:8BCF52D77C8F293E:1797811200:1829347200:::::s::::::23:',
      `fpr:::::::::${SUBKEY_FPR}:`,
      'sub:u:255:18:1111222233334444:1797811200::::::e::::::23:',
      `fpr:::::::::${OTHER_FPR}:`,
    ].join('\n')

    it('returns the exact expiration epoch for the matching subkey or primary fingerprint', () => {
      expect(findKeyExpiryEpoch(colons, SUBKEY_FPR)).toBe(1829347200)
      expect(findKeyExpiryEpoch(colons, PRIMARY_FPR)).toBe(1892419200)
    })

    it('returns null when expiry is empty or fingerprint is not present', () => {
      expect(findKeyExpiryEpoch(colons, OTHER_FPR)).toBeNull()
      expect(
        findKeyExpiryEpoch(colons, 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB')
      ).toBeNull()
    })
  })

  describe('parseClearsignedManifest', () => {
    const hashA = 'a'.repeat(64)
    const hashB = 'b'.repeat(64)

    it('parses text and binary-mode entries and ignores headers and signature blocks', () => {
      const raw = [
        '-----BEGIN PGP SIGNED MESSAGE-----',
        'Hash: SHA256',
        '',
        `${hashA}  concatenator-linux-x64`,
        `${hashB} *concatenator-windows-x64.exe`,
        '-----BEGIN PGP SIGNATURE-----',
        `${'c'.repeat(64)}  ignored-after-sig`,
        '-----END PGP SIGNATURE-----',
      ].join('\r\n')
      expect(parseClearsignedManifest(raw)).toEqual([
        { hash: hashA, path: 'concatenator-linux-x64' },
        { hash: hashB, path: 'concatenator-windows-x64.exe' },
      ])
    })

    it('returns empty array for unsigned or detached signature payloads', () => {
      const detached =
        '-----BEGIN PGP SIGNATURE-----\nabc\n-----END PGP SIGNATURE-----'
      expect(parseClearsignedManifest(detached)).toEqual([])
    })
  })

  describe('isPathWithinDir', () => {
    it('allows direct child files and blocks traversal or identical directory', () => {
      const base = join('/tmp', 'dist')
      expect(isPathWithinDir(base, join(base, 'concatenator-linux-x64'))).toBe(
        true
      )
      expect(isPathWithinDir(base, join(base, '..', 'secret.txt'))).toBe(false)
      expect(isPathWithinDir(base, base)).toBe(false)
    })
  })
})

describe('verifyRelease', () => {
  let tempDir = ''
  const makeLogger = () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() })
  const validStatus = [
    buildValidSig(SUBKEY_FPR, PRIMARY_FPR),
    '[GNUPG:] TRUST_ULTIMATE 0 pgp',
  ].join('\n')
  const makeColons = (expiryEpoch: string) =>
    [
      `sub:u:255:22:8BCF52D77C8F293E:1797811200:${expiryEpoch}:::::s::::::23:`,
      `fpr:::::::::${SUBKEY_FPR}:`,
    ].join('\n')
  const writeManifest = (entries: string[]) => {
    const body = [
      '-----BEGIN PGP SIGNED MESSAGE-----',
      'Hash: SHA256',
      '',
      ...entries,
      '-----BEGIN PGP SIGNATURE-----',
      'sig',
      '-----END PGP SIGNATURE-----',
    ].join('\n')
    writeFileSync(join(tempDir, 'SHA256SUMS.asc'), body, 'utf-8')
  }

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'kel-verify-rc-'))
  })

  afterEach(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true })
      tempDir = ''
    }
  })

  it('rejects Node versions below 22', async () => {
    const log = makeLogger()
    const code = await verifyRelease({
      distDir: tempDir,
      nodeVersion: '20.11.0',
      log,
    })
    expect(code).toBe(1)
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('Node.js 22+ required')
    )
  })

  it('rejects when SHA256SUMS.asc is missing', async () => {
    const log = makeLogger()
    const code = await verifyRelease({
      distDir: tempDir,
      nodeVersion: '22.0.0',
      log,
    })
    expect(code).toBe(1)
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('Manifest not found')
    )
  })

  it('rejects when spawning gpg returns an error', async () => {
    writeManifest([])
    const log = makeLogger()
    const code = await verifyRelease({
      distDir: tempDir,
      nodeVersion: '22.0.0',
      log,
      spawn: () => ({ status: null, error: new Error('ENOENT') }),
    })
    expect(code).toBe(1)
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('ENOENT'))
  })

  it('rejects invalid GPG status with and without stderr output', async () => {
    writeManifest([])
    const logWithErr = makeLogger()
    expect(
      await verifyRelease({
        distDir: tempDir,
        nodeVersion: '22.0.0',
        expectedPrimaryFpr: PRIMARY_FPR,
        log: logWithErr,
        spawn: () => ({
          status: 2,
          stdout: undefined,
          stderr: 'gpg: BAD signature',
        }),
      })
    ).toBe(1)
    expect(logWithErr.error).toHaveBeenCalledWith('gpg: BAD signature')

    const logNoErr = makeLogger()
    expect(
      await verifyRelease({
        distDir: tempDir,
        nodeVersion: '22.0.0',
        expectedPrimaryFpr: PRIMARY_FPR,
        log: logNoErr,
        spawn: () => ({ status: 2, stdout: '[GNUPG:] BADSIG 0', stderr: '' }),
      })
    ).toBe(1)
    expect(logNoErr.error).toHaveBeenCalledTimes(1)
  })

  it('rejects when verified manifest contains zero file entries', async () => {
    writeManifest([])
    const log = makeLogger()
    const spawn = vi
      .fn()
      .mockReturnValueOnce({ status: 0, stdout: validStatus })
      .mockReturnValueOnce({ status: 0, stdout: undefined })
    const code = await verifyRelease({
      distDir: tempDir,
      nodeVersion: '22.0.0',
      expectedPrimaryFpr: PRIMARY_FPR,
      spawn,
      log,
    })
    expect(code).toBe(1)
    expect(log.warn).not.toHaveBeenCalled()
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('No files found')
    )
  })

  it('warns when signing subkey expires within 60 days and passes when hashes match', async () => {
    const binPath = join(tempDir, 'concatenator-linux-x64')
    writeFileSync(binPath, 'binary-bytes')
    const hash = createHash('sha256').update('binary-bytes').digest('hex')
    expect(calculateHash(binPath)).toBe(hash)
    writeManifest([`${hash}  concatenator-linux-x64`])

    const nowMs = 1_800_000_000_000
    const expiringSoonEpoch = String(Math.floor(nowMs / 1000) + 10 * 86400)
    const log = makeLogger()
    const spawn = vi
      .fn()
      .mockReturnValueOnce({ status: 0, stdout: validStatus })
      .mockReturnValueOnce({ status: 0, stdout: makeColons(expiringSoonEpoch) })

    const code = await verifyRelease({
      distDir: tempDir,
      nodeVersion: '22.0.0',
      expectedPrimaryFpr: PRIMARY_FPR,
      nowMs,
      spawn,
      log,
    })
    expect(code).toBe(0)
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('expires in 10 day(s)')
    )
    expect(log.log).toHaveBeenCalledWith(
      expect.stringContaining('Integrity OK')
    )
  })

  it('does not warn when expiry is beyond 60 days and rejects traversal, missing, and mismatched files', async () => {
    writeFileSync(join(tempDir, 'concatenator-linux-x64'), 'actual')
    const wrongHash = '0'.repeat(64)
    writeManifest([
      `${wrongHash}  ../escape.txt`,
      `${wrongHash}  missing-bin`,
      `${wrongHash}  concatenator-linux-x64`,
    ])

    const nowMs = 1_800_000_000_000
    const farFutureEpoch = String(Math.floor(nowMs / 1000) + 200 * 86400)
    const log = makeLogger()
    const spawn = vi
      .fn()
      .mockReturnValueOnce({ status: 0, stdout: validStatus })
      .mockReturnValueOnce({ status: 0, stdout: makeColons(farFutureEpoch) })

    const code = await verifyRelease({
      distDir: tempDir,
      nodeVersion: '22.0.0',
      expectedPrimaryFpr: PRIMARY_FPR,
      nowMs,
      spawn,
      log,
    })
    expect(code).toBe(1)
    expect(log.warn).not.toHaveBeenCalled()
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('Unsafe manifest path')
    )
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('Missing artifact: missing-bin')
    )
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('HASH MISMATCH')
    )
  })
})

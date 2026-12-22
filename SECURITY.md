# 🛡️ Security Policy

## Table of Contents

- [Reporting a Vulnerability](#reporting-a-vulnerability)
- [Security Best Practices for Users](#security-best-practices-for-users)
- [Security-Related Configuration](#security-related-configuration)
- [Known Security Considerations](#known-security-considerations)
- [Security Updates](#security-updates)
- [Acknowledgments](#acknowledgments)

## 🛡️ Reporting a Vulnerability

We take the security of Concatenator seriously. If you believe you have found a security vulnerability, please report it to us as described below.

### GitHub Private Vulnerability Reporting (Required)

We use GitHub's native **Private Vulnerability Reporting** feature to ensure secure, confidential disclosure:

1. Navigate to the repository's **Security** tab
2. Click **"Report a vulnerability"** to open the submission form
3. Alternatively, [Submit Here](https://github.com/Kolla-Engineering-Labs/concatenator/security/advisories/new)

> [!IMPORTANT]
> We do not accept security vulnerability reports via public GitHub Issues or email. All security reports must go through GitHub's Private Vulnerability Reporting to ensure proper handling and coordination.

## Security Best Practices for Users

### 📂 File System Security

- **No silent file access**: All file operations require explicit user interaction (drag-and-drop or file picker)
- **No persistent permissions**: The browser does not retain file system permissions between sessions
- **Path Traversal & Symlink Protection**: All paths are sanitized and verified to stay within the user-granted scope using both `fs.lstatSync` symlink rejection (default: symlinks not followed) and canonical resolution (`fs.realpathSync`) inside `UnifiedCrawler` / `PathValidator` to block `..` or malicious symlink escapes.

### 🛡️ Network & API Security

Concatenator implements a multi-layered defense to protect your local machine from unauthorized access when running the API server:

- **Localhost Binding**: The API server binds strictly to `127.0.0.1`. This ensures that external machines on your local network (LAN) cannot probe or access the server.
- **Session Lifecycle & Locking**: When launched via `--ui` or `start`, Concatenator scopes the local session with `.concatenator.lock`, monitors active tabs via a heartbeat watchdog ("dead man's switch"), and exposes a token-protected `POST /api/shutdown` endpoint for graceful teardown so background servers do not linger.
- **Readiness Probe (`/api/health` or `/health`)**: A lightweight endpoint providing server status, version, and uptime. It is explicitly excluded from the API Token Guard to allow the CLI to verify server readiness before launching the browser. No sensitive data or file access is exposed via this probe.
- **API Token Guard**: All sensitive API endpoints (VFS, file read, config, shutdown) are protected by a mandatory `X-Concatenator-Token` header.
  - **How it works**: The server reads a token from the `CONCATENATOR_API_TOKEN` environment variable (or `KEL_TEST_TOKEN` when `NODE_ENV=test` to guarantee deterministic E2E token isolation).
  - **Protection**: This prevents malicious websites or local bots from triggering filesystem operations on your machine via CSRF or simple automated probing. See the [API Security guide](./CONTRIBUTING.md#api-security) for instructions on generating and setting this token.
- **Worker Sandboxing (`X-Worker-Id`)**: Each Playwright test worker (and each browser session) injects a numeric `X-Worker-Id` header. The server routes this header to a worker-specific `.concatenate-ignore` file, ensuring parallel sessions never corrupt shared server state.
- **Payload & Manifest Circuit Breakers**:
  - `POST /api/concatenate` enforces a 50 MB JSON body ceiling (`MAX_PAYLOAD_BYTES`, responding `413 Payload Too Large`), and `POST /api/ignore-list` enforces a 1 MB ceiling (`400 Bad Request`). Oversized requests immediately trigger `req.destroy()` (TCP connection termination) to prevent memory exhaustion and slow-loris style payload attacks.
  - Pre-Matter parsing enforces a default 5 MB cumulative header ceiling (`DEFAULT_MAX_MANIFEST_BYTES`, configurable via `options.maxManifestBytes`) in `ManifestInterceptorStream`, aborting oversized or malformed preambles with `ManifestSizeExceededError`.
- **Static Deployment & Browser Mode Guard (`ApiClient.hasLocalBackend()`)**: When served from non-loopback static hosts (e.g., Vercel), client-side API calls (`/api/config`, `/api/ignore-list`, `/api/vfs`, `/api/pulse`, `/api/security-info`) are short-circuited so the browser never issues unauthenticated or 404-generating backend probes. Both `UploadZone` and `useFileProcessing` evaluate Browser Mode as `!ApiClient.hasLocalBackend() || isConnected === false`, routing exports 100% client-side via `@concatenator/core` on static hosts and disconnected local previews (`npx vite preview`, which disables API proxying via `preview.proxy: {}` in `vite.config.ts`).
- **PATH-Independent Subprocess Execution**: Build and CLI utilities avoid PATH-dependent executable lookups to prevent PATH-hijacking vectors (`scripts/build-sea.js` invokes `tsx` through `process.execPath`, `src/cli/cli-utils.ts` uses `/bin/ls`, and `scripts/sign-utils.ts` pins macOS signing tools to SIP-protected absolute paths: `/usr/bin/codesign`, `/usr/bin/xcrun`, and `/usr/sbin/spctl`). Windows `signtool.exe` remains `PATH`-resolved until `v2.0.0` (dormant in `v1.x`) because it resides under versioned Windows Kits SDK directories on CI runners.

### 🖋️ Binary Integrity (Code Signing)

OS-level code signing rolls out in three stages. Prior to full cross-platform signing, unsigned Windows prompts (SmartScreen) and macOS warnings (Gatekeeper) are expected—use the GPG-signed `SHA256SUMS.asc` manifest in [Binary Verification](#binary-verification) as the primary integrity check across all official releases.

| Release Stage              | Windows Executables                                | macOS Executables                                      | Primary Integrity Check                     |
| :------------------------- | :------------------------------------------------- | :----------------------------------------------------- | :------------------------------------------ |
| **`v0.9.9` – `v1.0.0`**    | Unsigned standalone SEA binaries                   | **Ad-hoc signed**; not Apple-notarized                 | Ed25519 `SHA256SUMS.asc` (`verify` / `gpg`) |
| **Post-`v1.0.0` (`v1.x`)** | Open-source signing via **SignPath.io** (planned)  | **Ad-hoc signed** (notarization targeted for `v2.0.0`) | SignPath.io (Windows) + `SHA256SUMS.asc`    |
| **`v2.0.0` (Target)**      | Commercial Authenticode signing via `signtool.exe` | Apple Developer ID (`codesign`) + notarization         | OS signing + `SHA256SUMS.asc`               |

Community and development macOS builds also use **ad-hoc signing**; see [macOS Security & Non-Certified Builds](./docs/MACOS_SECURITY.md) for handling Gatekeeper prompts prior to `v2.0.0` notarization. Check the checksum manifest—and verify the publisher in your OS security prompts once code signing is active for your platform and release—before running the executable.

### Binary Verification

For every official release, we provide a **GPG-signed manifest** so you can establish cryptographic chain-of-custody before running a standalone binary—serving as the primary check prior to OS signing, and remaining an independent check even once OS certificates are active (including in air-gapped environments or when OS certificate chains are unavailable).

- **Manifest File**: `SHA256SUMS.asc` (Standard SHA-256 hashes inside a PGP Clearsigned Message).
- **Key Algorithm**: Ed25519 (Curve 25519).
- **Architect PGP Fingerprint**: `2D08 0B10 4329 E787 4DDB  7E19 0970 CC48 540A FF31`
- **Key Identity**: `Christopher Vrooman (Kolla Engineering Labs) (Lead Architect / Release Signer) <christopher@kolla-engineering-labs.dev>`
- **Public Key (Discovery URL)**: `https://kolla-engineering-labs.dev/.well-known/gpg-key.asc`

#### Verification via NPM (Recommended)

You can run our verification command directly from the npm/source layer. This allows you to establish trust in the standalone binary using the distributed npm package before executing it:

```bash
npx @kolla-labs/concatenator verify ./concatenator-windows-x64.exe
```

For deeper cryptographic debugging, append the `--verbose` flag:

```bash
npx @kolla-labs/concatenator verify ./concatenator-windows-x64.exe --verbose
```

#### Verification via Standard OS Tools

Alternatively, you can verify the binaries using standard OS tools and GitHub attestation features to maintain your organization's chain-of-custody protocols:

```bash
# 1. Fetch the sovereign public key and inspect the fingerprint before importing
curl -fsSL https://kolla-engineering-labs.dev/.well-known/gpg-key.asc -o gpg-key.asc
gpg --show-keys --with-subkey-fingerprints gpg-key.asc
gpg --import gpg-key.asc

# 2. Verify the PGP signature of the manifest
gpg --verify SHA256SUMS.asc

# 3. Verify the SHA-256 hash of the binary matches the manifest
shasum -a 256 --ignore-missing -c SHA256SUMS.asc

# 4. (Optional) Verify via GitHub Attestations if artifacts were downloaded from GitHub Releases
gh attestation verify ./concatenator-windows-x64.exe -o Kolla-Engineering-Labs
```

- **Pre-Release Audit**: Our build pipeline includes a `npm run test:release` audit that orchestrates GPG signature verification and SHA256 integrity checks on release candidates before they are finalized.

## Security-Related Configuration

### Rate Limiting

The production server implements rate limiting to prevent abuse:

| Endpoint           | Limit        | Window     |
| ------------------ | ------------ | ---------- |
| `/api/vfs`         | 120 requests | 1 minute   |
| `/api/concatenate` | 100 requests | 1 minute   |
| `/api/ignore-list` | 100 requests | 15 minutes |

These limits are disabled in development mode for testing purposes (and can be overridden deterministically in test environments via `RATE_LIMIT_MAX_OVERRIDE`).

### Path Traversal Protection

All file path operations include strict validation to prevent path traversal attacks:

- Worker IDs are sanitized to allow only numeric characters
- **Unified Crawler**: Standardized filesystem traversal via the `UnifiedCrawler` class enforces strict boundary checks at the engine level.
- **Symlink Policy**: By default, symbolic links are **not followed** to prevent infinite loops or unauthorized access to sensitive files outside the target directory. Use the `--follow-symlinks` flag in the CLI only when necessary.
- Path traversal attempts are rejected with 403 Forbidden or 400 Bad Request errors.

## Known Security Considerations

### File Content Security

> [!CAUTION]
> Concatenator processes file contents in the browser. Be aware:

- **No automatic scanning**: Files are not scanned for malware or malicious content
- **SecretScanner Masking**: Before bundle generation, `SecretScanner` redacts high-entropy strings matching credential patterns (AWS keys, OpenAI tokens, private key PEM blocks). This happens server-side in the CLI and in-memory in the Web UI during concatenation — not at import time.
- **Binary files**: While primarily designed for text files, binary files can be processed
- **Large files**: The Max File Limit setting (default 10,000 files) helps prevent memory exhaustion

### Browser Compatibility

The File System Access API requires a modern Chromium-based browser:

- **Chrome/Edge**: Full support
- **Firefox**: Limited support (fallback to traditional file inputs)
- **Safari**: Limited support (fallback to traditional file inputs)

## Security Updates

Security updates will be released as patch versions (e.g., `1.0.1`). We recommend:

1. Watching this repository for releases
2. Keeping your local installation up to date
3. Reviewing the [CHANGELOG](./CHANGELOG.md) for security-related fixes

## Acknowledgments

We thank the security researchers and community members who responsibly disclosed vulnerabilities. Your efforts help keep Concatenator safe for all users.

---

Last updated: 2026-12-22

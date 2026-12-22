# macOS Security & Non-Certified Builds

## Overview

Concatenator is a local-first tool designed to keep builds, source code, and verification transparent and user-controlled. Through the `v1.x` open-source release line, standalone macOS Apple Silicon SEA binaries (`concatenator-macos-arm64`) are **ad-hoc signed** rather than notarized by Apple.

## Staged Signing Roadmap

OS-level code signing rolls out in three stages (see [Security Policy](../SECURITY.md) for the full cross-platform breakdown):

| Release Stage              | macOS Executables                                             | Windows Note                                                               | Primary Integrity Check       |
| :------------------------- | :------------------------------------------------------------ | :------------------------------------------------------------------------- | :---------------------------- |
| **`v0.9.9` – `v1.0.0`**    | **Ad-hoc signed**; not Apple-notarized                        | Unsigned standalone SEA binaries                                           | Ed25519 `SHA256SUMS.asc`      |
| **Post-`v1.0.0` (`v1.x`)** | **Ad-hoc signed** (notarization targeted for `v2.0.0`)        | SignPath.io (planned, **Windows only** — does not affect macOS Gatekeeper) | Ed25519 `SHA256SUMS.asc`      |
| **`v2.0.0` (Target)**      | Apple Developer ID (`codesign`) + notarization (`notarytool`) | Commercial Authenticode signing (`signtool.exe`)                           | OS signing + `SHA256SUMS.asc` |

## Why `v0.9.9`–`v1.x` macOS Builds Are Ad-Hoc Signed

1. **Build Privacy & Minimal Dependencies:** Notarization requires uploading release binaries to Apple's servers. Keeping `v1.x` builds ad-hoc signed avoids coupling the open-source release pipeline to an external notarization service during early releases.
2. **Independent Proof of Integrity:** Every official release publishes an **Ed25519-clearsigned SHA-256 manifest (`SHA256SUMS.asc`)** signed under our sovereign release key, allowing verification without Apple certificate chains or in air-gapped environments.
3. **Cost & Operational Fit Before Commercialization:** Apple notarization requires a paid Apple Developer Program membership ($99 USD/year) plus CI credential management, which aligns with the `v2.0.0` commercial release milestone.

Community and local development macOS builds also use **ad-hoc signing**.

## Release Signing Identity

- **Manifest File:** `SHA256SUMS.asc` (SHA-256 hashes inside a PGP Clearsigned Message)
- **Key Algorithm:** Ed25519 (Curve 25519)
- **Architect PGP Fingerprint:** `2D08 0B10 4329 E787 4DDB  7E19 0970 CC48 540A FF31`
- **Key Identity:** `Christopher Vrooman (Kolla Engineering Labs) (Lead Architect / Release Signer) <christopher@kolla-engineering-labs.dev>`
- **Public Key (Discovery URL):** `https://kolla-engineering-labs.dev/.well-known/gpg-key.asc`

## Verifying & Running on macOS

Because `v0.9.9`–`v1.x` macOS binaries are not notarized, macOS typically attaches the `com.apple.quarantine` extended attribute on download and displays a Gatekeeper warning. Verify cryptographic integrity **before** clearing the quarantine flag.

### 1. Verify Binary Integrity

Prefer independent verification tools rather than relying solely on the downloaded binary to verify itself:

```bash
# Option A (Recommended independent check): GPG + SHA-256
# 1. Fetch the sovereign public key and confirm the fingerprint matches above
curl -fsSL [https://kolla-engineering-labs.dev/.well-known/gpg-key.asc](https://kolla-engineering-labs.dev/.well-known/gpg-key.asc) -o gpg-key.asc
gpg --show-keys --with-subkey-fingerprints gpg-key.asc
gpg --import gpg-key.asc

# 2. Verify the PGP clearsignature on the manifest
gpg --verify SHA256SUMS.asc

# 3. Verify the downloaded binary hash matches SHA256SUMS.asc
# (Keep the original release filename so it matches the manifest entry)
shasum -a 256 -c --ignore-missing SHA256SUMS.asc

# Option B: Verify from the npm package layer before executing the SEA binary
npx @kolla-labs/concatenator verify ./concatenator-macos-arm64

# Option C (Optional): Verify GitHub Releases build provenance
gh attestation verify ./concatenator-macos-arm64 -o Kolla-Engineering-Labs

# Optional local structural check of the ad-hoc macOS seal
codesign -v ./concatenator-macos-arm64
```

_(Note: `shasum -a 256 -c` may print warnings for the surrounding PGP header and signature lines—confirm your target executable line reports `OK`. For convenience after initial verification, `./concatenator-macos-arm64 verify self` also checks the running binary against `SHA256SUMS.asc`.)_

A matching hash and valid PGP signature confirm the artifact matches the signed release manifest. If `gpg --verify` fails or the SHA-256 hash does not match, **do not run the binary** and do not remove `com.apple.quarantine`. Re-download from [GitHub Releases](https://github.com/Kolla-Engineering-Labs/concatenator/releases) and report suspected tampering via [GitHub Private Vulnerability Reporting](https://github.com/Kolla-Engineering-Labs/concatenator/security/advisories/new).

### 2. Remove the Quarantine Flag & Launch

Once the signature and SHA-256 hash both verify cleanly, mark the binary executable, clear `com.apple.quarantine` if present, and launch the CLI:

```bash
chmod +x ./concatenator-macos-arm64
# Only needed if downloaded via a web browser (curl downloads are not quarantined)
xattr -d com.apple.quarantine ./concatenator-macos-arm64
./concatenator-macos-arm64 start
```

_(Gatekeeper may label unnotarized, quarantined binaries as "Developer Cannot be Verified" or "Damaged" even after re-downloading. Only clear `com.apple.quarantine` after cryptographic verification passes.)_

## Security Brief

When running an ad-hoc signed build for the first time, the CLI checks the macOS quarantine state and prints a "Security Brief" with Gatekeeper and verification guidance on how to proceed. This keeps you in control of your local security posture without giving up the convenience of a self-contained binary.

See our [Security Policy](../SECURITY.md) for details on the local `127.0.0.1` API perimeter, token authentication, VFS sandboxing, and vulnerability reporting workflow.

---

Last updated: 2026-12-22

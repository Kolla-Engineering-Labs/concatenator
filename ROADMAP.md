# Concatenator Roadmap

This document outlines the strategic trajectory for Concatenator, mapping the progression from core hardening through v2.0.0 and beyond. Our objective is to build a fast, reliable, local-first standard for LLM context management—engineered for solo developers, tiny 2–5 person teams, and SMBs who want **Zero-Cloud privacy by design** without bloated SaaS overhead.

## v0.9.0: The Security & Decoupling Sprint (Phase C)

_Target: Structural Integrity and VFS Hardening_

The primary objective of v0.9.0 is to dismantle existing technical debt—specifically the identified "God Classes"—and lock down the Virtual File System (VFS) against malicious inputs.

### Architectural Refactoring (The God Class Dismantling)

- **`engine.ts` Restructuring:** Transition from a monolithic module to a Strategy Pattern implementation. Extract `SessionParser`, `LegacyParser`, and `HeaderParser` into isolated pure functions within a new `parsers/` namespace under `@concatenator/core`.
- **CLI Router Decentralization:** Refactor `cli/index.ts` and `cli-utils.ts` into a command-pattern driven architecture. Establish a `commands/` directory containing isolated execution logic for `pack`, `unpack`, etc.
- **Web VFS Strangler Fig:** Begin the systemic decoupling of `useFileProcessing.ts` (currently 1.5k lines). Extract pure ZIP stream orchestration and token math into framework-agnostic utility classes, transitioning the React hook into a lightweight state machine delegating to a decoupled `VFSOperations` class.

### VFS Sandboxing & Threat Mitigation

- **Directory Traversal Guardrails:** Hardening the De-concatenate VFS to strictly prevent relative path escaping (`../`) and unauthorized "Franken-project" overwrites.
- **Injection Neutralization Audits:** Mathematical verification of our backtick and marker escaping protocols to ensure prompt injection resilience against complex LLM payloads.

## v0.9.5: Operations, Governance & Pipeline Maturity

_Target: Production Readiness and Quality Gating_

This release focuses on solidifying our CI/CD pipeline and ensuring the codebase is ready for widespread adoption and community contribution.

- **CI/CD Lockdown:** Strict enforcement of Husky pre-commit hooks, SonarCloud static analysis for code smells, and Snyk vulnerability scanning in all automated workflows.
- **Semantic Release Governance:** Finalizing Changesets integration for automated, deterministic semantic versioning and changelog generation.
- **Test Coverage Baselines:** Establishing and enforcing minimum coverage thresholds across the newly decoupled core engine, CLI, and workbench namespaces.

## v1.0.0: Protocol Stability Release (General Availability)

_Target: Architectural Freeze, Security Auditing, and Zero-Dependency Portability_

v1.0.0 marks the transition to a stable, production-ready open-source standard. The core architecture will be frozen to guarantee backward compatibility, and the core CLI, VFS sandboxing, and local Workbench remain **free and open-source forever**.

- **API & Schema Guarantee:** Committing to strict backward compatibility for the `@concatenator/core` engine API, CLI execution flags, and local-first UI state schemas (`localStorage` VFS structures).
- **The Pre-Matter Header Resolution:** Complete migration from Post-Matter EOF manifests to Pre-Matter Headers. This structural shift guarantees $O(1)$ stream memory processing, allowing `fflate` to intercept payload manifests and execute `fs.lstatSync` zero-trust boundary checks before any file content is buffered to disk.
- **Zero-Trust Local Perimeter Auditing:** Hardening the local `127.0.0.1` API perimeter, enforcing strict CORS boundaries, and validating ephemeral local handshakes. All releases must pass Snyk vulnerability scans and SonarCloud quality gates.
- **Core Engine Scaling:** Stress-testing the $O(n)$ extraction engine against large monorepo payloads to guarantee V8 memory stability under heavy stream loads.
- **Node 22 SEA Validation:** Final validation of the standalone Node 22 Single Executable Application payload, ensuring zero-dependency operation in offline local environments.
- **Open-Source Distribution Baseline:** Formalizing automated NPM (`@kolla/concatenator` via OIDC Trusted Publishing), Homebrew, and GitHub Release distribution channels for the community edition. Standalone Node 22 SEA binaries ship unsigned with SHA-256 checksums and GPG-signed release manifests (with optional SignPath Foundation open-source signing for Windows).

## v2.0.0: Semantic Context & Team Velocity (Open-Core Pro)

_Target: Token Efficiency, Deterministic Patching, and Local-First Commercialization for Solo Devs, Tiny Teams & SMBs_

v2.0.0 evolves Concatenator from a static text-bundler into an intelligent, semantic context engine—focused on slashing LLM API token burn, preventing mangled round-trip edits, and keeping 2–5 person dev shops aligned without introducing cloud servers or forced subscriptions.

- **AST-Aware Chunking (Tree-sitter Pruning):** Integrating Tree-sitter for mainstream web and backend languages (TypeScript/JavaScript, Python, PHP, Go, etc.) to perform semantic AST thinning and dependency-graph slicing—extracting structural signatures (imports, types, class/function definitions) while omitting irrelevant implementation bodies to drastically cut token burn.
- **Deterministic Patching Schema:** Extending the Pre-Matter protocol with a strict, formalized patch schema (JSON/YAML) prior to `fflate` Web-Stream reconstruction, eliminating the fragility of fuzzy raw-text diff matching and retiring legacy EOF manifests.
- **Pre-Context Middleware Compression:** Compressing internal type definitions and manifest boilerplate before payloads reach the model's context window so the LLM spends its attention budget on actual source code.
- **Shareable Git-Tracked Team Presets:** Allowing 2–5 person teams and agencies to commit project context profiles (ignore rules, target slices, token budgets) directly to Git so every developer packages consistent context with zero manual setup.
- **Open-Core Pro Licensing (Zero-Cloud, No Forced Subscriptions):** Keeping the entire v1.x utility free and open-source while funding ongoing development through offline-verifiable Ed25519 license keys (zero license-server polling, zero source-code telemetry):
  - **Sprint Passes (14–30 days, non-renewing):** Low-friction burst access for legacy migrations, client audits, or real-world trials.
  - **Solo Pro & Tiny Team Packs (up to 5 seats):** Annual updates with **Perpetual Fallback**—buy once, receive 12 months of updates, and keep permanent ownership of your last eligible version even if you never renew.
- **OS Binary Signing & Notarization:** Enrolling in the Apple Developer Program (macOS `codesign` + `notarytool`) and commercial Windows Authenticode signing (e.g., Azure Trusted Signing) in CI so commercial Pro binaries pass Gatekeeper and SmartScreen with zero OS security warnings.

## v3.0.0: Regulated & Enterprise Extensions (Demand-Driven / Funded NRE)

_Target: Air-Gapped Enclaves, Compliance Tooling, and Multi-Agent Governance_

Concatenator's self-funded roadmap strictly prioritizes solo developers, tiny teams, and SMBs. The capabilities below are **not** on the active development schedule and will only be engineered if funded through milestone-based Non-Recurring Engineering (NRE) contracts or enterprise sponsorship:

- **Data Loss Prevention (DLP) & Policy Gates:** Configurable secret-redaction pipelines and organizational export policies.
- **Multi-Agent Local Governance:** Cryptographic ephemeral tokens and policy-enforced sandboxes for autonomous multi-agent tool handshakes.
- **Compliance & Audit Packages:** Tamper-evident Ed25519 audit logs, SARIF compliance exports, and formal SOC 2 Type II / ISO 27001 documentation.
- **Regulated & Legacy Enclave Support:** Extended legacy AST grammars (e.g., COBOL, SystemVerilog/VHDL), hardware TPM node-locking, SSO/Active Directory integration, and priority SLAs.

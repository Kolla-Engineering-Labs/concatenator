# 📥 Quickstart Guide

Get up and running with Concatenator in **under 3 minutes**.

## 🛠️ Prerequisites

- [Node.js](https://nodejs.org) (v22 or later) — _not required for the Browser Workbench or standalone binary_
- A modern browser (**Chrome/Edge recommended** for full File System Access API support)

> [!NOTE]
> **Chromium Required**: For the best experience with the **File System Access API**, use a Chromium-based browser (Chrome, Edge, Brave). Firefox and Safari users will use a standard file picker fallback. 🌐

## 🚀 Choose Your Setup

### Option A: Browser Workbench (Zero Install — Fastest)

Open the hosted client-side [Browser Workbench](https://concatenator.kolla-engineering-labs.dev) in any modern browser. File reading, bundling, validation, and extraction run locally inside your tab with **no backend source uploads**.

### Option B: CLI via `npx` or Global npm (Recommended for Automation)

```bash
# Run directly with npx
npx @kolla-labs/concatenator --help

# Or install globally
npm install -g @kolla-labs/concatenator

# (Contributors) Link from a local clone
npm link

# Verify installation
concatenator --help
```

### Option C: Standalone Binary (No Node.js Required)

Download the pre-built SEA binary for your platform from the [Releases](https://github.com/Kolla-Engineering-Labs/concatenator/releases) page (or build locally with `npm run build:sea`).

```bash
# Windows
.\concatenator.exe ui

# macOS / Linux (Recommended for macOS security checks)
./concatenator start

# Verify binary integrity
./concatenator verify self

# Or specify a path
./concatenator ui ./src
```

> [!IMPORTANT]
> **macOS Security**: If you are using an ad-hoc signed binary, you may see a "Developer Cannot be Verified" warning. Use `./concatenator start` to automatically trigger security guidance, or see our [macOS Security Guide](./docs/MACOS_SECURITY.md). 🛡️

### Option D: Local Source Setup (Contributors)

```bash
# 1. Clone the repository
git clone https://github.com/Kolla-Engineering-Labs/concatenator.git
cd concatenator

# 2. Install dependencies
npm install

# 3. Start the development server
npm run dev
```

The app will open at `http://localhost:5173`.

> [!TIP]
> **Setup**: Copy `.env.example` to `.env` and add a `CONCATENATOR_API_TOKEN`. This token secures your local file operations. See [API Security](./CONTRIBUTING.md#api-security) for help generating the token. 🔑

---

## 🔄 Quick Round-Trip Workflow

### Web Interface

#### 1. Concatenate Files

- **Drag & Drop**: Drop your project folder onto the upload zone.
- **Load Sample Project (Browser Mode)**: When running on a static deployment or in a disconnected local preview (`npx vite preview` without a running CLI daemon), click **Load Sample Project** in the dropzone to populate a sample workspace and test client-side bundling immediately.
- **Analyze**: Review file sizes and **Precise Token Counts** in real-time. Toggle between **Tree** and **List** views to inspect your project structure. The Tree View automatically prunes redundant levels to start at the **Minimum Common Root**. (Note: Large files over 500KB and binary files like images, PDFs, or zip archives bypass CPU-heavy Tiktoken Web Worker BPE encoding, falling back to a fast, non-blocking `character count / 4` heuristic to protect UI thread responsiveness).
- **Quick Look**: Click the preview icon next to any file to instantly inspect its content (Code, PDF, or SVG) without leaving the app.
- **Filter & Custom Context Menu**: Use the **Ignore List** to filter out unwanted noise (e.g., `node_modules`, `.git`). The UI provides **Ignored**, **Negated**, and **Inherited** badges to help visualize why a file is excluded or included. Each ignored file row renders an inline **reason badge** (e.g., `node_modules (default)` or `(manual override)` when manually toggled using the inline eye icon). **Right-Click Context Menu**: Right-clicking an ignored file row opens a context menu allowing you to **"Include this specific file"** (via explicit path negation `!path`) or **"Disable rule: [matchedRule]"** to suspend default/glob rules locally. **Rule Suspension Pill**: Suspended rules appear in the **Ignore Files** pill section with a restore control (`RotateCcw`) for easy rule reactivation. **Negations are recursive**: a negated pattern like `!core` will force the app to find matching files even inside ignored directories like `tests/`. _Performance Hardening_: To prevent massive traversal slowdowns, unanchored negations (like `!core`) are NOT processed inside heavy system directories like `node_modules`, `venv`, `.git`, etc. To override rules within these folders, use an anchored negated pattern (e.g., `!node_modules/core`).
- **Export**: Choose your format and click **"Concatenate & Download."**
  - **Select `.txt`**: Plain-text bundle (default), ideal for general LLM ingestion and de-concatenation.
  - **Select `.md`**: Markdown-formatted context bundle.
  - **Select `.xml`**: Structured XML context bundle for XML-aware LLM prompts.

#### 2. Prompt Your LLM (Round-Trip Template)

Attach or paste your generated `.txt` bundle into your LLM chat and append instructions asking it to preserve the Pre-Matter headers and file delimiters:

```text
Review the attached Concatenator bundle and implement <your change>.
Return ONLY the modified files (or full updated bundle) using the exact
same Pre-Matter headers, delimiters, and marker escaping so the output
can be extracted back with `concatenator extract`.
```

Save the LLM's output locally as `edited-bundle.txt`.

#### 3. De-concatenate Files (TXT Only)

- **Switch Mode**: Toggle the application to **"De-concatenate"** mode.
- **Upload**: Drop a previously generated **Concatenator .txt file**.
- **Recover**: Neutralized delimiters/backticks are automatically un-neutralized and the reconstructed ZIP archive is generated for download.

### Quick CLI Examples

```bash
# Concatenate with token budget (warns if > 100k tokens)
concatenator concat -o context.txt --max-tokens 100000 ./src

# Concatenate with verbose token reporting (-vv for per-file breakdown)
concatenator concat -o context.txt -vv ./src

# Pre-flight Audit: See token weight of a directory without bundling
concatenator validate ./src --tokens

# Multi-path concatenation (automatically prunes redundant sub-paths)
concatenator concat -o bundle.txt ./src ./lib ./src/components

# Validate file integrity before extracting
concatenator validate --verbose edited-bundle.txt

# Extract into a clean staging directory first (safer than overwriting live files)
concatenator extract -o ./restored edited-bundle.txt

# Review changes before applying them (watch for "// ... rest of code unchanged" truncations)
diff -ru ./src ./restored

# Or extract as a ZIP archive
concatenator extract --zip -o restored.zip edited-bundle.txt
```

> [!TIP]
> Use `npm run dev:cli -- [command]` from the project directory during development instead of `npm link`.

## Next Steps

- **Read the full [README](./README.md)** for advanced features (multi-format export, ignore patterns, reason badges, open-core licensing)
- **Set up your [development environment](./CONTRIBUTING.md)** to contribute — E2E tests must use `FileUploadHelper.setFilesOnInput`; never use synthetic `DataTransfer` or `readEntries()` mocks (WebKit sandbox incompatible)
- **Review [security practices](./SECURITY.md)** for environment variable handling, binary verification, and the staged code-signing roadmap
- **Check the [CHANGELOG](./CHANGELOG.md)** for recent updates and release notes

---

That's it! You're ready to streamline your code context workflow. 🚀

# OmniDesk AI — Windows Release Report

This report documents the exact build artifacts, file sizes, SHA256 checksums, and verification steps for the official Windows release of **OmniDesk AI**.

---

## 1. Release Artifacts & Checksums

The release has been packaged using `electron-builder` (`npm run package:win`) and compiled source archives. All files are located in the `/release/` directory.

| Filename | Size | SHA256 Checksum | Description |
| :--- | :--- | :--- | :--- |
| **`OmniDesk AI Setup 0.0.0.exe`** | 186 KB | `5b822fa90120d290be24d9e1e5dc6aa9889a1c2157a99269bf570150001e8b86` | Standard Windows NSIS installer stub / installer runner. |
| **`react-example-0.0.0-x64.nsis.7z`** | 134 MB | `10648b4589c8e48f5472a1a2c43d33c0fff4e0b78a3fdb70a8e5c92f5bddd884` | Compressed NSIS archive containing application resources, Electron runtime, and local services. |
| **`omnidesk-ai-source.tar.gz`** | 33 MB | `9d4cf1cda36d1fb9c0253e193dacd673c70b53b866fbbb4b31e59d4bafc62dfd` | Complete source-code archive (excluding build/release artifacts and dev dependencies). |
| **`win-unpacked/`** | Directory | — | Unpacked Windows x64 executable and dependency tree ready for standalone local execution. |

---

## 2. Build & Packaging Verification Log

- **Build Tool**: `electron-builder v26.18.0` targeting Windows x64 (`nsis`).
- **Node.js Runtime**: Node v22.x with native built-in `node:sqlite` (`DatabaseSync`).
- **Python Companion**: FastAPI local agent bundled in `local-agent/` with automated virtualenv bootstrap (`start.bat`).
- **Inference Engine**: `llama.cpp` (`llama-server`) configured for local GGUF execution on port `8089`.

---

## 3. Offline-First Compliance & Security Guarantee

- **Zero Cloud Runtime**: No Google AI Studio, Cloud Run, Gemini API keys, or remote database dependencies at runtime.
- **Loopback Binding**: All local services communicate exclusively over `127.0.0.1`.
- **Outbound Network Control**: Air-gapped by default (`local_only`), requiring explicit user action in the Network & Privacy Dashboard for Deep Search or GGUF model downloads.

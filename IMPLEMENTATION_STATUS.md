# OmniDesk AI — Implementation Status & Verification Matrix

**Updated:** November 16, 2026  
**Runtime Architecture:** Local-First Electron + Node.js (`127.0.0.1:3000`) + SQLite + Python Desktop Companion (`127.0.0.1:8765`) + `llama-server` (`127.0.0.1:8089`)  
**Zero Cloud / Zero Gemini Policy:** Verified — zero `@google/genai` or external cloud AI dependencies; outbound internet blocked by default (`local_only`) unless Deep Search is explicitly enabled.

---

## Classification Legend (Honest Engineering Accounting)

- **COMPLETE AND TESTED ON WINDOWS**: Physically launched, executed, and verified on Windows 10/11 hardware.
- **IMPLEMENTED, NOT PHYSICALLY TESTED**: Implemented completely in source code and verified with automated tests/API checks on Linux, awaiting physical Windows 10/11 execution.
- **PARTIALLY IMPLEMENTED**: Core path implemented with known platform or binary constraints.
- **BLOCKED BY ENVIRONMENT**: Requires physical Windows desktop session, Wine, Win32 APIs (`ctypes.windll`), or an on-disk >50 MB GGUF + `llama-server` executable absent in the container.
- **NOT IMPLEMENTED**: Missing or unbuilt.

---

## Subsystem Status Matrix

| Subsystem | Classification | Exact Implementation & Verification Notes |
| :--- | :--- | :--- |
| **Chat & Agent SSE Routing** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | Unified `/api/chat` + `/api/chat/stream` SSE routing with LLM-backed `classifyIntentWithLocalModel()`, capability-aware tool loop, and live progress steps. Tested via `npm test` (62/62) and Chromium UI verification. |
| **Persistent Approval Pause / Resume** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | `pending_actions` SQLite table + `/api/pending-actions` + `/api/pending-actions/:id/resolve` (`approve_once`, `approve_session`, `deny`, `cancel`) preserving exact validated tool arguments without regenerating args; recovers across page reloads. |
| **SQLite Local Persistence** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | `OmniDeskDatabase` (`omnidesk.db` under `OMNIDESK_DATA_DIR` / `%APPDATA%\omnidesk-ai`), WAL mode, atomic JSON config/backup recovery, tested in `npm test` and `npm run test:windows`. |
| **GGUF Capability & Role Switching** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | `detectModelToolCapability()` (`native_openai_tools` / `json_fallback` / `too_small`), KV metadata parser, `--mmproj` projector support, single-slot Role Assignment (`chat`/`coding`/`vision` via `/api/models/roles`), and 8 GB RAM guard. Live 8 GB GGUF weight inference requires runnable GGUF weights on workstation. |
| **OS-Aware `llama-server` Supervisor** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | Single authoritative supervisor owned by Node backend on `127.0.0.1:8089`; `isCompatibleBinaryForPlatform()` checks PE `MZ` on Windows vs ELF on Linux so Linux binaries are never misclassified on Windows. |
| **Developer Workspace & Path Guard** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | `DeveloperService.resolveWithinRoot()` + `fs.realpathSync()` parent containment check blocking traversal/symlinks (`HTTP 403 PATH_OUTSIDE_WORKSPACE`), pre-write `/api/developer/diff-preview` + timestamped `.omnidesk_backups/` modal in `ProjectsView.tsx`. |
| **Vision & Screen Permission Gate** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | `/api/vision/analyze-screen` enforces explicit `userApproved` / `allow_session` / `sessionGrants.screen` (`HTTP 403 PERMISSION_REQUIRED` by default). Multi-backend OCR (`pytesseract`, `winocr`, WinRT) & UIA implemented in `local-agent/main.py`. |
| **14-Check Diagnostics Center UI & API** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | `/api/diagnostics/checks`, `/api/diagnostics/run/:checkId`, `/api/diagnostics/run-all`, and `DiagnosticsCenterView.tsx` verified live in headless Chromium (3 `PASSED`, 11 honest `BLOCKED`, 0 `FAILED`). |
| **Win32 Desktop Control & App Launch** | `BLOCKED BY ENVIRONMENT` (Linux Sandbox) / `IMPLEMENTED, NOT PHYSICALLY TESTED` (Windows) | `/windows/focus` (`GetForegroundWindow()` HTTP 409 check), `switch` vs `restore`, `/applications/discover`, virtual-desktop mouse bounds, and unicode clipboard paste fallback implemented in `local-agent/main.py` & `agentOrchestrator.ts`. Physical execution requires Windows 10/11 desktop. |
| **Electron Desktop & Companion Auto-Bootstrap** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | `electron/main.ts` surfaces `dialog.showErrorBox` with stderr tail on startup error, detects existing port 8765 companion, honors `OMNIDESK_EXTERNAL_COMPANION=1`, auto-creates isolated `companion-venv` on Windows, and restarts crashed child process (max 2). Linux container lacks `libgtk-3.so.0`/X11. |
| **Windows Portable Package (ZIP / Unpacked Exe)** | `IMPLEMENTED, NOT PHYSICALLY TESTED` | `release/OmniDesk AI-0.0.0-win.zip` (172 MB, SHA-256 `76a7cf23c3a8b13e65580c3ea1596f4fccb35acc612dddabeecf4799affc213f`) and `release/win-unpacked/OmniDesk AI.exe` (239 MB, SHA-256 `25f8ec930fe3539fb99ea38fecb8f9b3f0a25f3f135586a9a76921f13b50cc07`) built on `2026-11-16`. |
| **Windows NSIS `.exe` Setup Installer** | `BLOCKED BY ENVIRONMENT` | `electron-builder --win` failed at `makensis` / `wine ENOENT` in Linux sandbox (no `wine` installed). Run `npm run package:win` directly on Windows x64 to compile `OmniDesk AI Setup 0.0.0.exe`. |

---

## Automated Verification Summary (Executed November 16, 2026)

1. **`npm run lint` (`tsc --noEmit`)**: **PASSED** (0 TypeScript errors).
2. **`npm run build` / `npm run build:server` / `npm run build:electron`**: **PASSED** (`dist/`, `server.js`, `dist-electron/main.cjs`, `dist-electron/preload.cjs`).
3. **`npm test` (`tsx --test src/*.test.ts src/**/*.test.ts`)**: **62 / 62 PASSED** (0 failed, 0 skipped).
4. **`npm run test:windows` (`tsx scripts/windows_acceptance_suite.ts`)**: **7 PASSED, 1 `BLOCKED_BY_ENVIRONMENT`, 0 FAILED**.
5. **Playwright Headless Chromium Verification (`1440x900`)**: Verified Chat Studio, GGUF Models & Role Assignments + `llama-server Setup`, Diagnostics Center (`Run All Checks`), Project Workspaces, and Network & Privacy (`Local Only`) with **0 console errors** and fixed the collapsed `ModelManager.tsx` tab bar (`shrink-0 flex-wrap`) + Diagnostics Center badge wrapping.

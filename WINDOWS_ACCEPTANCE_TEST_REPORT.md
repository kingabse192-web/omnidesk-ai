# OmniDesk AI — Windows Acceptance Test & Release Packaging Report

**Execution Date:** November 16, 2026  
**Host Environment:** Linux x64 Cloud Container (`npm test`, `npm run test:windows`, Chromium Playwright, `electron-builder`)

---

## 1. Automated Windows Acceptance Suite (`npm run test:windows`)

Command executed: `npx tsx scripts/windows_acceptance_suite.ts` against a live booted OmniDesk Node backend on an isolated temp `OMNIDESK_DATA_DIR`.

| Check ID | Scope | Recorded Result | Duration | Exact Evidence |
| :--- | :--- | :--- | :--- | :--- |
| `env_capabilities` | Backend startup, SQLite mode, `local_only` default | **PASSED** | 17ms | `storageMode=sqlite, networkPolicy=local_only` |
| `sqlite_persistence` | Conversation creation & SQLite persistence | **PASSED** | 41ms | Persisted `conv_...` across list readback |
| `developer_security_diff` | Workspace activation, `../` escape block, diff preview & backup | **PASSED** | 40ms | Escape blocked (`HTTP 403 PATH_OUTSIDE_WORKSPACE`), diff `+3`, backup file verified on disk |
| `vision_permission_gate` | Default denial of `/api/vision/analyze-screen` without consent | **PASSED** | 8ms | Unapproved request rejected with `HTTP 403` |
| `gguf_stub_guard` | Blocking <50 MB header-only GGUF stubs from execution | **PASSED** | 13ms | `HTTP 400 TEST_FIXTURE_NOT_RUNNABLE` |
| `diagnostics_14_checks` | All 14 diagnostics endpoints & honest blocked reporting | **PASSED** | 32ms | `3 passed` (`backend`, `file_access`, `agent_tool_calling`), `11 blocked` (companion/OS/GGUF absent), `0 failed` |
| `pending_actions_api` | Persistent pending actions queue query | **PASSED** | 5ms | `HTTP 200` with persistent queue list |
| `companion_win32_physical` | Live Win32 screen capture, OCR, UIA, app launch, mouse, keyboard | **BLOCKED BY ENVIRONMENT** | 5ms | Host platform is `linux` (`companion.online=false`); Win32 desktop automation cannot run in headless Linux |

**Acceptance Totals:** **7 PASSED**, **1 BLOCKED BY ENVIRONMENT**, **0 FAILED**

---

## 2. Automated Unit & Integration Suite (`npm test`)

Command executed: `npx tsx --test src/*.test.ts src/**/*.test.ts`  
**Result:** **62 / 62 PASSED** (0 failed, 0 cancelled, 0 skipped, ~2.97s), including `src/services/phaseRepair.test.ts` (7 new unit tests covering GGUF tool capability classification, schema validation, intent classification, SQLite `pending_actions`, path escape + `diffPreview`, PE/ELF magic bytes, and Vision permission gate).

---

## 3. Windows Packaging Artifacts (`release/`)

### Rebuilt Artifacts Verified on Disk

| Artifact | Status | Size | SHA-256 Checksum |
| :--- | :--- | :--- | :--- |
| `release/OmniDesk AI-0.0.0-win.zip` | Built cleanly (`electron-builder --win zip --x64`) | 172 MB | `76a7cf23c3a8b13e65580c3ea1596f4fccb35acc612dddabeecf4799affc213f` |
| `release/win-unpacked/OmniDesk AI.exe` | Built cleanly (Electron 45.2.1 win32 x64) | 239 MB | `25f8ec930fe3539fb99ea38fecb8f9b3f0a25f3f135586a9a76921f13b50cc07` |
| `release/win-unpacked/resources/app.asar` | Updated bundle (`dist/`, `server.js`, `dist-electron/`, excludes `bin/`) | 74 MB | `696ba4417d6b318d46c61bd6cba3946d8424bfb28b5850c30758fb562800f043` |
| `release/win-unpacked/resources/app.asar.unpacked/local-agent` | Unpacked Python companion & `start.bat` | — | Verified directory present |
| `OmniDesk AI Setup 0.0.0.exe` (NSIS) | **BLOCKED BY ENVIRONMENT** on Linux (`spawn wine ENOENT`) | — | Incomplete 186 KB stub deleted; run `npm run package:win` on Windows x64 to generate final NSIS installer |

---

## 4. Physical Windows Verification Checklist (For Workstation Run)

Execute on a physical Windows 10/11 x64 PC:
1. Extract `release/OmniDesk AI-0.0.0-win.zip` and launch `OmniDesk AI.exe` (or run `start_windows.bat` -> Option 5 / `npm run package:win` on Windows for NSIS installer).
2. Open **Diagnostics Center** -> click **Run All Checks** and confirm `companion`, `auth`, `screenshot`, `ocr`, `uia`, `app_launch`, `mouse`, `keyboard` report `PASSED`.
3. Select a local `llama-server.exe` + full >50 MB GGUF model in **GGUF Models & llama.cpp**, verify `model_inference` diagnostic passes, and execute `npm run test:windows` against the running Windows instance.

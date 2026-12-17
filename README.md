<p align="center">
  <img src="assets/logo.jpg" alt="OmniDesk AI Logo" width="220" />
</p>

<h1 align="center">OmniDesk AI</h1>

<p align="center">
  <b>Local-first AI desktop agent for Windows</b><br/>
  Chat with local GGUF models • Control desktop tools with permission • Build and automate workflows locally
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows-0078D6?style=for-the-badge" />
  <img alt="Electron" src="https://img.shields.io/badge/Electron-Desktop-47848F?style=for-the-badge" />
  <img alt="Local AI" src="https://img.shields.io/badge/AI-Local%20GGUF-10B981?style=for-the-badge" />
  <img alt="Privacy" src="https://img.shields.io/badge/privacy-local--first-111827?style=for-the-badge" />
</p>

---

## ✨ Overview

**OmniDesk AI** is a local-first desktop AI agent built for Windows. It combines a modern desktop UI with a local backend, a Python desktop companion, and `llama.cpp` GGUF inference so you can run AI workflows on your own machine.

It’s designed for:
- local GGUF chat
- desktop-aware agent workflows
- permission-controlled computer actions
- project/developer assistance
- privacy-first operation (local-only by default)

---

## 🚀 Main Features

- **Local GGUF Chat** — Run local models through `llama-server` (`127.0.0.1:8089`)
- **Agent Studio** — Chat UI with conversation history (SQLite)
- **Model Manager** — Import/scan/select/load GGUF models, roles, runtime status
- **Desktop Companion** — Windows bridge (`127.0.0.1:8765`) for screen/context/actions
- **Computer Control (Permissioned)** — Screen, mouse, keyboard, window/app, terminal actions
- **Tool Registry + Planner** — Agent tools, planning, approvals, execution traces
- **Project Tools** — Workspace access, file workflows, diff/backup safety
- **Memory + Audit Logs** — Persistent memory and auditable actions
- **Network & Privacy Controls** — Local-only by default, explicit Deep Search mode
- **Diagnostics Center** — Real checks with honest PASS/FAIL/BLOCKED status

---

## 🧠 How It Works (Architecture)

```text
┌──────────────────────────────┐
│   Electron Desktop App       │  Windows app shell (secure preload)
└──────────────┬───────────────┘
               │
┌──────────────▼───────────────┐
│   React UI (Vite)            │  Chat, Models, Permissions, Diagnostics...
└──────────────┬───────────────┘
               │ /api/*
┌──────────────▼───────────────┐
│   Node/Express Backend       │  server.ts (API, SQLite, policies, tool loop)
└───────┬───────────────┬──────┘
        │               │
        │               │ local HTTP
        │               ▼
        │     ┌──────────────────────────┐
        │     │ Python Desktop Companion │  FastAPI 127.0.0.1:8765
        │     └──────────────────────────┘
        │
        ▼
┌──────────────────────────────┐
│ llama.cpp / llama-server     │  GGUF inference 127.0.0.1:8089
└──────────────────────────────┘
```

### Runtime flow (simple)
1. You open the Electron app.
2. The UI talks to the local Node backend (`/api/*`).
3. The backend stores data in local SQLite and enforces permissions/policies.
4. For local AI chat, backend calls `llama-server` (`/v1/chat/completions`).
5. For desktop actions, backend/agent uses the Python companion (when online/paired).
6. Tool calls are validated and logged before/after execution.

---

## 📦 Windows Quick Start

### Prerequisites
- **Node.js 20+** (required)
- **Python 3.10+** (optional, for desktop companion features)
- **A GGUF model file** (for local chat)
- **`llama-server.exe`** (llama.cpp Windows binary, for GGUF inference)

### Run (easiest)
Double-click:
```text
RUN-ON-WINDOWS.bat
```

### Update + Run (source/git folder)
Double-click:
```text
UPDATE-AND-RUN-WINDOWS.bat
```
This checks for git updates (if repo is connected), installs deps, then starts the app.

### Build Windows Installer (.exe)
Double-click:
```text
BUILD-WINDOWS-INSTALLER.bat
```
The installer will be created in:
```text
release/
```

### Start Desktop Companion (screen/control features)
Double-click:
```text
local-agent\start.bat
```

---

## 🛠️ Manual Setup (PowerShell)

```powershell
npm install
npm run electron:dev
```

Build manually:
```powershell
npm run build
npm run build:server
npm run build:electron
npm run package:win
```

---

## 🤖 GGUF Setup (Important)

To make chat/tools work with your GGUF model:

1. Download a Windows `llama-server.exe` build from llama.cpp releases
2. Open **GGUF Models → llama-server Setup** and set the binary path
3. Add/select your `.gguf` model
4. Click **Load** and wait until ready
5. Open **Diagnostics Center** and confirm:
   - `llama-server OS Binary & Runnable GGUF` = PASS
   - `Live Local GGUF Completion Probe` = PASS

> If the model is not loaded or `llama-server.exe` is missing, chat/tools will not work.

---

## 🔒 Privacy & Safety

- **Local-only mode by default**
- **Permission-gated actions** (screen, keyboard, mouse, files, terminal, browser, etc.)
- **Audit logs** for actions/tool execution
- **Emergency stop** support
- **Explicit policy controls** for network/deep-search behavior

---

## 🧪 Testing / Diagnostics (Real)

> No fake passes. Windows-only GUI/companion checks are reported as **BLOCKED** when not run on a real Windows desktop.

### Latest automated verification

| Check | Result | Details |
|---|---:|---|
| TypeScript lint (`npm run lint`) | ✅ PASS | No type errors |
| Unit tests (`npm test`) | ✅ PASS | **61 passed / 0 failed / 1 skipped** (1 skipped = env-blocked external search, not fake pass) |
| Server build (`npm run build:server`) | ✅ PASS | Built successfully |
| Windows acceptance suite (`npm run test:windows`) | ✅ PASS / ⚠️ BLOCKED | **7 PASSED / 1 BLOCKED_BY_ENVIRONMENT / 0 FAILED** |
| Live API smoke tests (one-by-one) | ✅ PASS | **37 PASS / 0 FAIL** |

<details>
<summary><b>📋 One-by-one live API test report (click to expand)</b></summary>

| # | Feature | Result |
|---|---|---:|
| 01 | Environment/capabilities | ✅ PASS |
| 02 | Network status | ✅ PASS |
| 03 | Settings GET | ✅ PASS |
| 04 | Providers GET | ✅ PASS |
| 05 | Permissions GET | ✅ PASS |
| 06 | Audit GET | ✅ PASS |
| 07 | Conversations GET | ✅ PASS |
| 08 | Projects GET | ✅ PASS |
| 09 | Memory GET | ✅ PASS |
| 10 | Models GET | ✅ PASS |
| 11 | Model roles | ✅ PASS |
| 12 | Downloads | ✅ PASS |
| 13 | Supervisor status | ✅ PASS |
| 14 | Companion status | ✅ PASS |
| 15 | Active context (honest offline) | ✅ PASS |
| 16 | Agent tools registry | ✅ PASS |
| 17 | Emergency stop status | ✅ PASS |
| 18 | Diagnostics checks list | ✅ PASS |
| 19 | Pending actions | ✅ PASS |
| 20 | Models scan | ✅ PASS |
| 21 | Create conversation | ✅ PASS |
| 22 | Create memory | ✅ PASS |
| 23 | Create project | ✅ PASS |
| 24 | Network policy set (local_only) | ✅ PASS |
| 25 | Permission update | ✅ PASS |
| 26 | Permission grant session | ✅ PASS |
| 27 | Permission revoke all | ✅ PASS |
| 28 | Emergency stop | ✅ PASS |
| 29 | Emergency stop reset | ✅ PASS |
| 30 | Backup | ✅ PASS |
| 31 | Agent plan | ✅ PASS |
| 32 | Vision blocked without permission | ✅ PASS (expected 403) |
| 33 | Companion script download | ✅ PASS |
| 34 | Companion bat download | ✅ PASS |
| 35 | Companion sh download | ✅ PASS |
| 36 | Companion proxy (offline) | ✅ PASS (expected 502) |
| 37 | Provider test (llamacpp offline) | ✅ PASS (honest not-running) |

</details>

<details>
<summary><b>🖥️ Windows acceptance suite details (click to expand)</b></summary>

- ✅ PASS: env/capabilities (SQLite, local_only)
- ✅ PASS: SQLite persistence
- ✅ PASS: developer security diff (path escape blocked + diff + backup)
- ✅ PASS: vision permission gate (403 without permission)
- ✅ PASS: GGUF stub guard (blocked from load)
- ✅ PASS: diagnostics 14 checks (`failed=[]`)
- ✅ PASS: pending actions API
- ⚠️ BLOCKED_BY_ENVIRONMENT: companion Win32 physical checks (requires real Windows desktop + companion)

</details>

### Run tests yourself
```powershell
npm run lint
npm test
npm run test:windows
```

The app also includes a **Diagnostics Center** with real status labels:
- ✅ **PASS**
- ❌ **FAIL**
- ⚠️ **BLOCKED** (with reason)

---

## 🗂️ Project Structure (high level)

```text
electron/          Electron main/preload
src/               React UI + agent/model/security logic
server.ts          Node/Express backend
local-agent/       Python desktop companion (FastAPI)
scripts/           Test/diagnostic scripts
assets/            App assets (logo etc.)
```

---

## 🧯 Troubleshooting

### App opens then errors
- Rebuild using `BUILD-WINDOWS-INSTALLER.bat` and reinstall the new `release/` installer.

### `npm install` fails on Windows
- The project includes a compatibility fix and launcher fallback (`--legacy-peer-deps`).

### GGUF not chatting
- Confirm model is selected + loaded
- Confirm `llama-server.exe` path is configured
- Check Diagnostics Center logs/results

---

## 📌 Notes

- This repo is Windows-first.
- Auto-update for installed `.exe` is **not enabled yet** (source update script is included).
- You can add GitHub Releases auto-update later with `electron-updater`.

---

## 📄 License

Add a license before publishing publicly (recommended: **MIT**).

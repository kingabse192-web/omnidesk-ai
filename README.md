<p align="center">
  <img src="assets/logo.jpg" alt="OmniDesk AI Logo" width="180" />
</p>

# OmniDesk AI

Local-first AI desktop agent for Windows (with Electron + React + Node/Express + Python companion + local GGUF via `llama.cpp`).

OmniDesk AI is designed to run AI workflows locally on your PC: chat with local GGUF models, manage models, plan/execute agent tasks, and (with permission) use desktop tools like screen capture, app/window control, keyboard/mouse actions, and project file operations.

> **Privacy model:** Local-only mode is the default. Deep Search/network features are explicit opt-in and policy-controlled.

---

## What the app does

### Core features
- **Local GGUF chat (llama.cpp)**: runs local models through `llama-server` (default `127.0.0.1:8089`).
- **Agent Studio chat UI**: conversation history (SQLite), model selection, tool/agent responses.
- **Model Manager**: scan/import/register GGUF models, validate paths, role assignment, load/unload, supervisor status.
- **Desktop Companion (Windows)**: local FastAPI bridge (`127.0.0.1:8765`) for screen/context and desktop automation actions.
- **Computer Control (permissioned)**: screen observation, window/app actions, mouse/keyboard/terminal actions (via companion).
- **Tool Registry + Agent Planner**: 48 registered tools, planning/execution flow, pending approvals.
- **Projects / Developer tools**: workspace selection, file inspect/read/write with diff + backup, project test/git helpers.
- **Memory / Audit / Permissions**: persistent memory, immutable-style audit logs, permission policies + session grants, emergency stop.
- **Network & Privacy controls**: local-only default, explicit deep-search/network mode.
- **Diagnostics Center**: real environment checks (no fake pass; blocked checks reported honestly).

---

## Architecture (how it works)

```text
[ Electron Desktop Shell ]  (Windows app window, secure preload bridge)
            |
            v
[ React Frontend UI ]       (Chat, Models, Computer Control, Permissions, etc.)
            |  /api/*
            v
[ Node.js/Express Backend ] (server.ts, local API, SQLite store, policy/permissions)
            |  token-auth HTTP
            v
[ Python Desktop Companion ] (local-agent/main.py, FastAPI 127.0.0.1:8765)
            |
            v
[ llama-server / llama.cpp ] (local GGUF inference 127.0.0.1:8089)
```

### Data/storage
- App data is stored locally (Windows: `%APPDATA%\OmniDesk AI`).
- SQLite is used for persistent local storage (conversations/settings/logs etc.).
- Companion token is stored locally (e.g. `companion.secret`).

---

## Windows quick start (recommended)

### 1) Prerequisites
- **Node.js 20+** (required)
- **Python 3.10+** (optional, needed for desktop companion / screen & control features)
- **GGUF model file** (optional for UI, required for local model chat)

### 2) Run the app (dev/electron)
Double-click:
- `RUN-ON-WINDOWS.bat`

This will install dependencies (first run) and start the Electron desktop app.

### 3) Update + run (if using git updates)
Double-click:
- `UPDATE-AND-RUN-WINDOWS.bat`

What it does:
- if this folder is a git repo: runs `git pull --ff-only`
- runs `npm install` (with fallback to `--legacy-peer-deps` if needed)
- starts the app (`npm run electron:dev`)

### 4) Build a clickable Windows installer (.exe)
Double-click:
- `BUILD-WINDOWS-INSTALLER.bat`

Output:
- installer in `release/` (NSIS setup, e.g. `OmniDesk AI Setup ...exe`)

### 5) Start Desktop Companion (for screen/control features)
Double-click:
- `local-agent\start.bat`

It starts the local companion on `http://127.0.0.1:8765`.

---

## Manual setup (commands)

```bat
npm install
npm run electron:dev
```

Build installer:
```bat
npm run build
npm run build:server
npm run build:electron
npm run package:win
```

---

## Important ports (local)
- `3000` - local backend/dev server (internal app/backend use)
- `8765` - desktop companion (FastAPI)
- `8089` - `llama-server` (GGUF inference)

---

## Troubleshooting

### BAT file opens and closes
- Use `DIAGNOSE-WINDOWS.bat` to see Node/npm/Python status.
- The launcher scripts now pause on errors so logs stay visible.

### `npm install` fails with peer dependency conflict (vite/esbuild)
- Fixed in this project by using a compatible `esbuild` version.
- Launcher also retries with `--legacy-peer-deps` if needed.

### Electron app error: `spawn ... OmniDesk AI.exe ENOENT`
- This can happen when packaged backend spawn uses a `.asar` path as cwd.
- Fixed in `electron/main.ts` (uses a real cwd when server is inside `.asar`).

### GGUF model not chatting/responding
Check:
- a real runnable GGUF model is selected (not a stub)
- `llama-server` is running on port `8089`
- model is loaded in the Models tab
- Diagnostics Center shows backend/model checks passing (Windows companion checks may be blocked if companion is offline)

---

## Development notes
- Frontend: React + Vite
- Desktop: Electron
- Backend: Node/Express (`server.ts`)
- Local agent: Python FastAPI (`local-agent/main.py`)
- Tests: `npm test`, `npm run test:windows`

---

## Security / safety
- Permission-gated actions (screen/mouse/keyboard/files/terminal/browser/etc.)
- Session grants and audit logs
- Emergency stop support
- Local-only mode by default

---

## License
Add your preferred license (MIT/Apache-2.0/etc.) before publishing publicly.

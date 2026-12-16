# OmniDesk AI — Source Code Manifest

This document outlines the file structure and key modules comprising the OmniDesk AI source code.

---

## Directory Structure & Core Modules

```text
/
├── electron/
│   ├── main.ts             # Electron desktop shell, single-instance lock, window & lifecycle management
│   └── preload.ts          # Secure IPC preload bridge
├── local-agent/
│   ├── companion.py        # Python FastAPI desktop companion (Win32 automation, pyautogui, screen)
│   └── start.bat           # Windows startup script (venv bootstrap & companion runner)
├── src/
│   ├── App.tsx             # Main React application entry point & view router
│   ├── agent/
│   │   ├── agentOrchestrator.ts # Tool dispatch & execution engine
│   │   └── planner.ts      # Agent plan generation & decomposition
│   ├── components/
│   │   ├── ChatStudio.tsx  # Local GGUF chat interface & quick prompts
│   │   ├── NetworkPrivacyView.tsx # Network Policy dashboard & SQLite backup
│   │   ├── ModelManager.tsx    # GGUF model library & RAM budgeting
│   │   ├── ModelDiscoveryHub.tsx # HuggingFace discovery & download manager
│   │   ├── Sidebar.tsx     # Navigation & persistent conversation list
│   │   ├── TopBar.tsx      # Status bar & Network Policy mode badge
│   │   └── ...             # BrowserView, PermissionsCenter, CompanionView, etc.
│   ├── models/
│   │   ├── downloadManager.ts # Secure streaming GGUF downloader with policy checks
│   │   └── gguf.ts         # GGUF binary header parser & memory footprint estimator
│   ├── security/
│   │   └── networkPolicy.ts # Outbound network policy enforcement & audit logging
│   ├── storage/
│   │   ├── appDataStore.ts # Legacy JSON storage & migration bridge
│   │   └── sqliteStore.ts  # SQLite transactional store (omnidesk.db)
│   └── *.test.ts           # Unit and acceptance test suite (55 tests)
├── server.ts               # Express local backend server (127.0.0.1)
├── package.json            # Project dependencies & build scripts
├── electron-builder.json   # Windows NSIS packaging configuration
├── WINDOWS_LOCAL_SETUP.md  # Detailed local setup instructions
├── WINDOWS_RELEASE_REPORT.md # Release artifact report & checksums
├── WINDOWS_INSTALLATION.md # End-user installation guide
├── WINDOWS_ACCEPTANCE_TEST_REPORT.md # Acceptance test matrix
└── SOURCE_CODE_MANIFEST.md # This manifest
```

---

## Key Dependency Versions

- **Electron**: `^45.2.1`
- **React**: `^19.0.1`
- **Express**: `^42.1.2`
- **Node.js**: `^22.14.0` (Native `node:sqlite`)
- **Electron Builder**: `^26.18.0`
- **TypeScript**: `^7.0.2`

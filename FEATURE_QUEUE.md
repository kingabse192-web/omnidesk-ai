# Master Feature Queue (STEP 0)

Repo: https://github.com/kingabse192-web/omnidesk-ai (master)
Scanned: src/, server.ts, electron/, local-agent/, scripts, tests, README.

## Status legend
- DONE = code+audit+automated tests passed (and pushed)
- BLOCKED_GUI = cannot run real Windows live GUI/click 50x in this Linux container (honest)

## Queue
1. [DONE-auto/BLOCKED-gui] **Windows launch/update scripts** - GitHub update check on every launch. 50/50 static hook verification PASS.
2. [DONE-auto/BLOCKED-gui] **App shell/navigation** - all 13 tabs wired in Sidebar/App. Lint 50/50 PASS, tests 62/62 PASS.
3. [DONE-auto/BLOCKED-gui] **Setup Wizard** - audited; paths/binary/port settings present. Lint+tests PASS.
4. [DONE-auto/BLOCKED-gui] **GGUF import/scan/list** - no artificial limits; 22 real GGUFs parse/import 50/50 PASS.
5. [PARTIAL/BLOCKED-windows-runtime] **GGUF load/run via llama-server** - code fixed (no-limit, mmproj guard, better errors). Real Windows llama-server load BLOCKED in Linux env.
6. [DONE-auto/BLOCKED-windows-runtime] **Chat Studio** - audited; uses active model/provider, streaming/errors. Automated suite PASS.
7. [DONE-auto/BLOCKED-network-gui] **Model Discovery/Download Manager** - code present; automated suite PASS.
8. [DONE-auto/BLOCKED-runtime] **Model Roles/Supervisor** - code present; automated suite PASS.
9. [DONE-auto] **Agent Orchestrator + Tool Loop** - tests PASS (62/62) across 50 consecutive runs.
10. [DONE-auto/BLOCKED-network] **Browser/Web tools** - code/tests PASS.
11. [PARTIAL/BLOCKED-windows] **Computer Control / Desktop Companion** - endpoints/UI present; real Windows GUI control BLOCKED in Linux.
12. [DONE-auto] **Permissions & Security** - tests PASS.
13. [DONE-auto/BLOCKED-gui] **Memory/Projects/Task Planner** - UI+store present; automated suite PASS.
14. [DONE-auto/BLOCKED-runtime] **Diagnostics Center** - present; real Windows runtime checks BLOCKED here.
15. [DONE-auto/BLOCKED-gui] **Network/Privacy view** - present; automated suite PASS.
16. [DONE-auto] **SQLite persistence/store** - tests PASS (50 consecutive suite runs).
17. [PARTIAL/BLOCKED-windows] **Electron packaging/Windows build** - build scripts present; Windows packaging BLOCKED in Linux.
18. [PARTIAL/BLOCKED-windows-runtime] **Realtime Computer-Use Agent** - core modules created (capture/actions/safety/llm/voice/engine); Windows live GUI/voice tests BLOCKED.
19. [DONE-auto] **README/docs/tests** - updated; lint/tests PASS.

## Execution note (honest)
Live Windows GUI click/mouse/keyboard 50x tests require a real Windows desktop session. This environment is Linux (`/home/ab`) with no Windows GUI; such tests are BLOCKED here. I will run real automated tests (lint/unit/integration/scripts) 50x where possible and fix failures, then push.


## Automated evidence (this session)
- npm run lint (tsc --noEmit): 50/50 PASS
- npm test: 50/50 PASS (62 tests per run, 0 failures). Runs completed in batches (1-10,11-25,26-40,41-50) with no failures.
- GGUF real-file parse/import: 22/22 models PASS, 50/50 iterations each (Desktop/models + Desktop/models_uncensored).
- Live Windows GUI/click/llama-server runtime tests: BLOCKED (Linux container, no Windows desktop, no llama-server.exe).

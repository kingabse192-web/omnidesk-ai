# Master Feature Queue (STEP 0)

Repo: https://github.com/kingabse192-web/omnidesk-ai (master)
Scanned: src/, server.ts, electron/, local-agent/, scripts, tests, README.

## Status legend
- DONE = code+audit+automated tests passed (and pushed)
- BLOCKED_GUI = cannot run real Windows live GUI/click 50x in this Linux container (honest)

## Queue
1. [DONE-auto/BLOCKED-gui] **Windows launch/update scripts** - GitHub update check on every launch. 50/50 static hook verification PASS.
2. [DONE-auto/BLOCKED-gui] **App shell/navigation** - all 13 tabs wired in Sidebar/App. Lint 50/50 PASS, tests 62/62 PASS.
3. **Setup Wizard** (first-run setup, models path, llama binary, diagnostics entry).
4. [DONE-auto/BLOCKED-gui] **GGUF import/scan/list** - no artificial limits; 22 real GGUFs parse/import 50/50 PASS.
5. [PARTIAL/BLOCKED-windows-runtime] **GGUF load/run via llama-server** - code fixed (no-limit, mmproj guard, better errors). Real Windows llama-server load BLOCKED in Linux env.
6. **Chat Studio** - send message, stream response, uses active local model/provider, shows status/errors.
7. **Model Discovery/Download Manager** (HuggingFace search/download).
8. **Model Roles/Supervisor** (chat/coding/vision roles, supervisor status).
9. **Agent Orchestrator + Tool Loop** (tool registry, JSON tool calls, autonomous loop).
10. **Browser/Web tools** (search/fetch/browser view, SearXNG).
11. **Computer Control / Desktop Companion** (permissions, allowlist, run action, screenshots, UIA, windows list, emergency stop).
12. **Permissions & Security** (permissions center, network policy, audit log).
13. **Memory / Projects / Task Planner** views & persistence.
14. **Diagnostics Center** (real checks, actionable results).
15. **Network/Privacy view**.
16. **SQLite persistence / store** (models, settings, conversations).
17. **Electron packaging / Windows installer build**.
18. **Realtime Computer-Use Agent (Skydive-style)** - screen capture loop, action engine, kill switch, vision LLM loop, voice interrupt, safety confirmations.
19. **README/docs/tests** - accurate run instructions.

## Execution note (honest)
Live Windows GUI click/mouse/keyboard 50x tests require a real Windows desktop session. This environment is Linux (`/home/ab`) with no Windows GUI; such tests are BLOCKED here. I will run real automated tests (lint/unit/integration/scripts) 50x where possible and fix failures, then push.

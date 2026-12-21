# Master Feature Queue (STEP 0)

Repo: https://github.com/kingabse192-web/omnidesk-ai (master)
Scanned: src/, server.ts, electron/, local-agent/, scripts, tests, README.

## Status legend
- DONE = code+audit+automated tests passed (and pushed)
- BLOCKED_GUI = cannot run real Windows live GUI/click 50x in this Linux container (honest)

## Queue
1. **Windows launch/update scripts** (`RUN-ON-WINDOWS.bat`, `UPDATE-AND-RUN-WINDOWS.bat`, `start_windows.bat`, update checker) - checks GitHub on every launch, installs/deps, starts app.
2. **App shell/navigation** (Sidebar, TopBar, routing/views, EnvironmentBanner) - all screens reachable.
3. **Setup Wizard** (first-run setup, models path, llama binary, diagnostics entry).
4. **Local GGUF model import/scan/list** - accept all .gguf from Desktop/models/models_uncensored/Downloads/custom dir; no artificial limits.
5. **GGUF model load/run via llama-server** - detect binary, start server, load selected model, health/logs, clear errors (mmproj detection).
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

# OmniDesk AI — Local GGUF Model Runtime, Capability & Supervisor Report

**Updated:** November 16, 2026  
**Classification:** Tool-Capability Detection, Role Auto-Swap & Binary Platform Validation `IMPLEMENTED, NOT PHYSICALLY TESTED` | Live 8 GB GGUF Inference on Windows GPU/CPU `BLOCKED BY ENVIRONMENT` (no full weights / `llama-server.exe` in Linux sandbox)

---

## 1. Real GGUF Binary Metadata & Tool Capability Classification

- **Binary KV Parser (`src/models/gguf.ts`):**
  - `extractGGUFKvMetadata()` parses GGUF v2/v3 headers (`general.architecture`, `general.name`, `*.context_length`, `*.block_count`, `tokenizer.chat_template`, `clip.has_vision_encoder`).
  - Header-only stubs under **50 MB** (`MINIMUM_RUNNABLE_GGUF_BYTES`) are flagged `isTestFixture: true, isRunnable: false`, surfaced with a `TEST STUB` badge in UI, and blocked from `llama-server` launch (`HTTP 400 TEST_FIXTURE_NOT_RUNNABLE`).
- **Tool Calling Mode Detection (`detectModelToolCapability`):**
  - `native_openai_tools`: Models with tool tags in `tokenizer.chat_template` or known tool-calling instruct architectures (e.g., Qwen 2.5/3, Llama 3.1/3.2/3.3, Hermes, Mistral Instruct).
  - `json_fallback`: Models lacking native tool templates (e.g., legacy WizardLM/Alpaca) — routed automatically via constrained `<tool_call>` JSON prompting in `src/agent/toolLoop.ts`.
  - `too_small`: Sub-1B models (e.g., SmolLM2 360M/135M) — cleanly refuses multi-step desktop tool orchestration with a concrete model upgrade recommendation rather than corrupting desktop actions.
- All three badges (`Native Tools`, `JSON Fallback`, `Too Small`) and `Vision` / `Vision + mmproj` badges render live on cards in `src/components/ModelManager.tsx`.

---

## 2. Single Authoritative `llama-server` Supervisor (`127.0.0.1:8089`)

- Eliminated dual-spawning races by making Node (`server.ts`) the single authoritative `llama-server` supervisor on port `8089` (default from `normalizeLlamaPort`).
- **Platform Binary Safety (`src/storage/appDataStore.ts`):**
  - `isCompatibleBinaryForPlatform()` checks magic bytes (`0x4D 0x5A` PE `MZ` on `win32`; `0x7F 'E' 'L' 'F'` on `linux`).
  - On Windows builds, Linux ELF binaries (`bin/llama-b12125/llama-server`) are excluded both by magic-byte verification at runtime and `!bin/**/*` in `electron-builder.json`.
  - `llama-server Setup` in `ModelManager.tsx` provides both direct path entry and a native Electron `Browse...` dialog button.

---

## 3. Single-Slot Role Assignment & 8 GB RAM Budget Protection

- **Role Auto-Swap (`GET/POST /api/models/roles`):**
  - Assign separate registered GGUF models to `chat`, `coding`, and `vision` roles in SQLite (`store.modelRoles`).
  - Activating a role unloads/replaces the previous active slot and boots the target GGUF (`--mmproj` attached if present) inside the single `127.0.0.1:8089` slot so an 8 GB RAM workstation never double-loads two multi-gigabyte models simultaneously.
- **8 GB RAM Guard (`assessModelMemoryBudget`):**
  - Computes weights + GQA KV cache + compute buffer + Windows OS reserve (`2.2 GB` on `<=10 GB` systems) and blocks over-budget loads unless explicitly overridden (`force: true`).

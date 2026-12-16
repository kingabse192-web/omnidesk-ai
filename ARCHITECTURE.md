# OmniDesk AI — Architecture & Security Specification

This document details the architectural design, security boundaries, inter-process communication (IPC), and execution pipeline of **OmniDesk AI**.

---

## 1. System Topology Overview

OmniDesk AI employs a 5-tier local-first architecture designed for zero cloud dependency, high performance, and strict security isolation:

```
+-------------------------------------------------------------------------+
|                        TIER 1: ELECTRON DESKTOP SHELL                   |
|  - Main Process (electron/main.ts): Window management, native dialogs  |
|  - Security: Context Isolation, nodeIntegration: false, sandbox: true   |
|  - Preload Bridge (electron/preload.ts): window.omnideskDesktop         |
+------------------------------------+------------------------------------+
                                     |
                                     v
+-------------------------------------------------------------------------+
|                        TIER 2: REACT 19 FRONTEND                        |
|  - ChatStudio, Model Hub, Computer Operator, Tasks, Permissions         |
|  - Operating Modes: Copilot | Assistant | Autonomous                   |
|  - Work-Mode Detector: Real-time active window & context profiling      |
|  - Setup & Diagnostics Wizard: 5-step hardware & companion verification|
+------------------------------------+------------------------------------+
                                     | (REST API via /api/*)
                                     v
+-------------------------------------------------------------------------+
|                  TIER 3: NODE.JS / EXPRESS ORCHESTRATOR                 |
|  - Server runtime (server.ts): Local port 3000                         |
|  - Deep Search Provider: DuckDuckGo organic retrieval & page extraction |
|  - Hardware Profiler: si/systeminformation for VRAM/GPU discovery      |
|  - Permission Engine: policy evaluations & immutable audit ledger      |
+------------------------------------+------------------------------------+
                                     | (Localhost HTTP with Token Header)
                                     v
+-------------------------------------------------------------------------+
|                 TIER 4: PYTHON LOCAL DESKTOP COMPANION                  |
|  - FastAPI Service (local-agent/main.py): Local port 8765               |
|  - Desktop Awareness: Win32 foreground window & process inspection      |
|  - Screen Observation: High-speed MSS / Pillow screen capture           |
|  - Input Automation: PyAutoGUI fail-safe mouse and keyboard control     |
+------------------------------------+------------------------------------+
                                     | (CLI execution / Loopback HTTP)
                                     v
+-------------------------------------------------------------------------+
|                  TIER 5: LOCAL INFERENCE ENGINE (GGUF)                  |
|  - llama.cpp / llama-server: Port 8089                                  |
|  - Open-weights GGUF models stored on local filesystem                  |
|  - Hardware Acceleration: NVIDIA CUDA, AMD ROCm/Vulkan, AVX2            |
+-------------------------------------------------------------------------+
```

---

## 2. Security Boundaries & Principle of Least Privilege

### A. Electron Process Isolation
The Electron configuration strictly enforces modern security practices, ensuring the frontend renderer cannot call Node.js APIs directly. Communication happens through a secure context-isolated bridge.

### B. Permission Engine & Session Grants
OmniDesk AI categorizes operations into security domains (screen, input, filesystem, terminal, browser, app). Policies range from `always_ask` to `blocked`.

### C. Deep Search Privacy
Deep Search is an optional retrieval pipeline. When ON, only the search query is sent externally. When OFF, the application operates in 100% air-gapped mode. No private files or screenshots are ever transmitted to search providers.

---

## 3. Local GGUF Model Management

### Process Lifecycle
1. When a user activates a model, OmniDesk AI checks whether `llama-server` is already running on port **8089**.
2. If running with a different model, the existing process is terminated gracefully.
3. The new process is spawned with optimized arguments:
   ```cmd
   llama-server.exe -m <model_path> -c <context_size> -ngl <gpu_layers> -t <threads> --port 8089
   ```
4. Standard OpenAI-compatible API routes (`http://127.0.0.1:8089/v1/chat/completions`) are used for low-latency streaming inference.

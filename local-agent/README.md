# OmniDesk AI — Local Desktop Companion

The **OmniDesk Desktop Companion** is a local Python/FastAPI service that bridges the OmniDesk AI application directly with your physical workstation.

## Why a Local Companion?
Web browsers and hosted cloud services operate inside isolated sandboxes:
- They **cannot** access your local GPU or execute `llama-server` directly on your disk.
- They **cannot** read arbitrary files or move your physical operating system cursor.
- They **cannot** execute OS commands on your shell without an authorized local bridge.

The companion runs entirely on your machine, bound to `127.0.0.1:8765`, protected with a shared pairing token (`X-OmniDesk-Token`) and granular permission approvals.

---

## Capabilities
1. **Local GGUF Models & llama.cpp**:
   - Detects and parses `.gguf` headers (architecture, quantization like `Q4_K_M`, `Q8_0`, tensor counts, file size).
   - Starts and stops `llama-server` on your configured port (unified default `8089`) with GPU offloading (`-ngl`) and thread tuning (`-t`).
2. **Screen Observation**:
   - Captures primary display on demand with zero background telemetry or hidden recording.
3. **Computer Interaction**:
   - Authorized mouse movement, single/double/right clicking, scrolling, and dragging.
   - Authorized keyboard typing, shortcuts (e.g. `Ctrl+C`, `Cmd+V`, `Enter`).
   - PyAutoGUI fail-safe is enabled by default (slam mouse into screen corner to abort).
4. **Guarded File Operations**:
   - Scoped file reading, directory listing, creation, and writing inside configured workspace directories with path traversal safeguards.
5. **Terminal Execution**:
   - Executes specifically approved commands with captured exit codes, stdout, stderr, and strict execution timeouts.

---

## Quick Start

### 1. Requirements
- Python 3.10+
- (Optional but recommended) `llama.cpp` pre-built binary (`llama-server`) from:
  `https://github.com/ggerganov/llama.cpp/releases`
  Ensure `llama-server` is in your system `PATH` or specify its path in `config.json`.

### 2. Launching

#### Linux / macOS:
```bash
chmod +x start.sh
./start.sh
```

#### Windows:
Double-click `start.bat` or run in Command Prompt:
```cmd
start.bat
```

### 3. Pairing with OmniDesk AI
1. Open OmniDesk AI in your browser.
2. The companion status indicator in the top bar will turn **Connected (127.0.0.1:8765)**.
3. On first startup, the companion generates a unique cryptographic token in `%APPDATA%\OmniDesk AI\companion.secret` (or `OMNIDESK_COMPANION_TOKEN`). Paste it in **Desktop Companion -> Security Pairing Token** if running standalone outside Electron.
4. Click **Scan Local Models** to detect all `.gguf` models in `~/models`.

---

## Security Model
- **Loopback Only**: Bound strictly to `127.0.0.1`.
- **Token Protected**: All endpoints require `X-OmniDesk-Token`.
- **No Autonomous Execution**: Sensitive file/terminal/computer actions prompt an interactive confirmation in the OmniDesk AI UI.
- **Fail-safe**: Emergency kill switch stops all running actions instantly.

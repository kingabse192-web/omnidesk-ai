# OMNIDESK AI — COMPLETE WINDOWS INSTALLATION & LOCAL SETUP GUIDE

This guide provides complete, step-by-step instructions to run **OmniDesk AI** on a physical Windows 10/11 workstation, enabling native desktop control, screen observation, private local GGUF model execution, and full coding assistance.

---

## 1. System Requirements & Prerequisites

| Requirement | Minimum | Recommended |
| :--- | :--- | :--- |
| **Operating System** | Windows 10 (64-bit, build 19041+) or Windows 11 | Windows 11 (64-bit) |
| **Processor (CPU)** | 4 Cores (Intel Core i5 / AMD Ryzen 5) | 8+ Cores (Intel Core i7/i9 or Ryzen 7/9) |
| **System Memory (RAM)** | 8 GB RAM (for 1B–3B parameter models) | 16 GB – 32 GB RAM (for 7B–14B models) |
| **Graphics (GPU)** | Integrated Graphics (CPU inference mode) | NVIDIA RTX (4GB+ VRAM, CUDA 12+) or AMD Radeon |
| **Node.js** | Node.js v18.x or v20.x LTS | Node.js v20 LTS (`node -v`, `npm -v`) |
| **Python** | Python 3.10.x to 3.12.x | Python 3.11 (`python --version`) |
| **Git** | Git for Windows 2.40+ | Latest Git for Windows |

> **IMPORTANT Windows Python Installation Note:**  
> When installing Python from [python.org](https://www.python.org/downloads/), check the box:  
> **☑ "Add python.exe to PATH"** before clicking Install Now.

---

## 2. Step 1: Export Project from Google AI Studio

1. In Google AI Studio, locate the project file tree or top header.
2. Click **Download / Export ZIP** (or clone the repository if connected via Git).
3. Extract the downloaded `.zip` file into a dedicated directory on your Windows computer (e.g., `C:\OmniDeskAI` or `%USERPROFILE%\Projects\OmniDeskAI`).
4. Open **Command Prompt** (`cmd.exe`) or **PowerShell** as your standard user and navigate to the directory:
   ```cmd
   cd /d "C:\OmniDeskAI"
   ```

---

## 3. Step 2: Run Automated System Diagnostics

Before starting any services, run the included Windows diagnostic tool to verify your environment:

```cmd
python diagnose_windows.py
```

This diagnostic script verifies:
- Python 3.10+ installation.
- System RAM and available memory.
- NVIDIA CUDA / DirectX display adapter availability.
- Local ports (3000 for web app, 8765 for companion, 8089 for llama.cpp).
- Screen capture (`mss`) and input automation hooks (`pyautogui`).
- Presence of `llama-server.exe` and local `.gguf` model files.

---

## 4. Step 3: Desktop Companion Setup (`local-agent`)

The desktop companion is a lightweight local service that grants OmniDesk AI permission-controlled access to your physical Windows desktop (screens, mouse, keyboard, and installed Windows apps).

### 4.1 Automated Startup via `start.bat`
From Command Prompt:
```cmd
cd local-agent
start.bat
```

What `start.bat` executes automatically:
1. Validates Python in your PATH.
2. Creates an isolated virtual environment (`local-agent\venv`).
3. Installs all required packages from `requirements.txt` (`fastapi`, `uvicorn`, `mss`, `pyautogui`, `psutil`, `Pillow`, `pygetwindow`, `pywin32`).
4. Binds strictly to `127.0.0.1:8765` (local loopback only; inaccessible from external networks).
5. Secures endpoints with token authentication loaded from `config.json`.

### 4.2 Companion Configuration (`local-agent\config.json` & `companion.secret`)
On first startup, `local-agent` stores its runtime settings in `local-agent\config.json` and synchronizes a randomly generated secret token automatically:
- **Packaged Electron App on Windows:** `%APPDATA%\OmniDesk AI\companion.secret` and SQLite database `%APPDATA%\OmniDesk AI\omnidesk.db`
- **Dev Mode / Companion Standalone:** `%APPDATA%\omnidesk-ai\companion.secret` (or `OMNIDESK_DATA_DIR`)
```json
{
  "llama_server_binary": "llama-server.exe",
  "default_models_dir": "C:\\Users\\<YourUsername>\\models",
  "allowed_workspace_dirs": [
    "C:\\Users\\<YourUsername>"
  ],
  "default_ctx_size": 4096,
  "default_gpu_layers": 33,
  "port": 8765
}
```

- **Zero Cloud Dependencies:** No remote API keys, cloud databases, or external inference servers are used at runtime.
- **SQLite Persistent Storage:** Conversations, models, settings, workspaces, memory items, and outbound audit logs persist locally in `omnidesk.db` with one-click backup in the **Network & Privacy** tab.
- **`allowed_workspace_dirs`**: Whitelisted folder roots where OmniDesk AI can inspect and edit coding projects.

---

## 5. Step 4: Web Application & Local Backend Setup

Open a **second** Command Prompt window in the project root (`C:\OmniDeskAI`):

```cmd
cd /d "C:\OmniDeskAI"
npm install
```

### 5.1 Environment Configuration (`.env`)
Create or verify `.env` in the root folder:
```env
PORT=3000
LLAMA_SERVER_PORT=8089
COMPANION_HOST=127.0.0.1
COMPANION_PORT=8765
```
*(Leave `OMNIDESK_COMPANION_TOKEN` unset to auto-sync via `%APPDATA%\omnidesk-ai\companion.secret`, or set a strong shared random secret for both processes. No cloud API keys are required.)*

### 5.2 Start the Application Server
```cmd
npm run dev
```
Open your browser and navigate to:
**`http://localhost:3000`**

---

## 6. Step 5: Native Windows Electron Application (Optional)

If you prefer a standalone native desktop window instead of a browser tab:

### 6.1 Build the Electron App
```cmd
npm run build:electron
```
This bundles `electron/main.ts` and `electron/preload.ts` into `dist-electron/main.cjs`.

### 6.2 Launch Electron
```cmd
npx electron dist-electron/main.cjs
```

### 6.3 Build an Independent Windows Installer / Portable `.exe`
```cmd
npm run package:win
```
This generates the standalone installer in the `release/` directory.

---

## 7. Step 6: llama.cpp Local Model Acceleration Setup

To run local offline models (like SmolLM2, Qwen2.5-Coder, or Llama-3.1):

1. Go to the official [llama.cpp Releases page](https://github.com/ggerganov/llama.cpp/releases).
2. Download the Windows binary package matching your hardware:
   - For NVIDIA GPUs: `llama-bXXXX-bin-win-cuda-cu12.x-x64.zip`
   - For CPUs only (AVX2): `llama-bXXXX-bin-win-avx2-x64.zip`
   - For Vulkan (Intel/AMD/NVIDIA): `llama-bXXXX-bin-win-vulkan-x64.zip`
3. Extract the `.zip` archive. Locate `llama-server.exe`.
4. Copy `llama-server.exe` into:
   - Your system `PATH`, OR
   - The `C:\OmniDeskAI` root directory, OR
   - A `bin\` folder (`C:\OmniDeskAI\bin\llama-server.exe`).
5. Place your `.gguf` model files in `C:\OmniDeskAI\models` or `%USERPROFILE%\models`.
6. OmniDesk AI will automatically detect and load your GGUF models.

---

## 8. Complete Windows Master Launcher (`start_windows.bat`)

For daily use, launch everything with one double-click on `start_windows.bat` in the project root:

```
[1] Start Full System (Desktop Companion + Web Application)  [RECOMMENDED]
[2] Start Desktop Companion Only (Port 8765)
[3] Start Web Application Only (Port 3000)
[4] Run System & Hardware Diagnostics (diagnose_windows.py)
[5] Build and Launch Native Electron Desktop Window
[6] Exit
```

Selecting **Option 1**:
- Opens the companion in a dedicated console window.
- Verifies companion startup on `127.0.0.1:8765`.
- Starts the application server on `http://localhost:3000`.
- Automatically opens your default web browser to the OmniDesk AI interface.

---

## 9. Troubleshooting & Common Issues

### Issue 1: "Python is not recognized as an internal or external command"
- **Solution**: Re-run the Python Windows installer, select **Modify**, and check **"Add Python to environment variables"**. Restart your command prompt.

### Issue 2: Companion Status Shows "Companion Offline" in OmniDesk AI
- **Check 1**: Is `start.bat` running in its console window? Look for `Uvicorn running on http://127.0.0.1:8765`.
- **Check 2**: Verify token match. Check that `COMPANION_TOKEN` in `.env` matches `"token"` in `local-agent\config.json`.
- **Check 3**: Test connection in PowerShell:
  ```powershell
  Invoke-RestMethod -Uri "http://127.0.0.1:8765/health"
  ```
  Expected output: `@{status=online; platform=windows; has_desktop_control=$true; has_screen_capture=$true}`.

### Issue 3: PyAutoGUI Fails with "FailSafeException"
- **Cause**: PyAutoGUI triggers a fail-safe abort if the mouse cursor is moved into the very corner of your screen (coordinates `0,0`).
- **Solution**: Move the mouse away from the top-left monitor corner, or trigger the OmniDesk Emergency Stop button in the top bar to safely reset input focus.

### Issue 4: Port 8765 or 3000 is Already in Use
- Check which process is holding the port:
  ```cmd
  netstat -ano | findstr :8765
  ```
- Kill the stale process using its PID:
  ```cmd
  taskkill /PID <PID_NUMBER> /F
  ```

---

## 10. Security, Network Policy & Privacy Architecture

- **Loopback Enforcement:** Both the local Node/Express backend (`127.0.0.1:3000` or free loopback port in Electron) and the Python companion (`127.0.0.1:8765`) bind strictly to loopback addresses. They do not accept connections from external networks.
- **Network Policy Controls (`Network & Privacy` tab):**
  - **Local Only (Default):** Permits loopback communication (`127.0.0.1:8089`, `127.0.0.1:8765`) while blocking optional Deep Search, Browser navigation, and HuggingFace Hub downloads.
  - **Deep Search Enabled:** Permits outbound web searches, browser page reads, or GGUF model downloads *only when explicitly invoked by the user*. Normal GGUF chat stays 100% offline.
  - **Strict Offline ("Disable All Optional Network Access"):** Hard-blocks all non-loopback HTTP/S requests across the entire app.
  - Every external request attempt (allowed or blocked) is recorded locally in the SQLite **Outbound Network Audit Log**.
- **Header Token Authentication:** Every destructive or privileged operation (mouse movement, keystroke, window focus, file modification) requires the `X-OmniDesk-Token` header.
- **Zero-Trust Permission Modes:**
  - **Copilot Mode:** Every action requires manual click confirmation in the UI.
  - **Assistant Mode (Default):** Routine reads proceed automatically; file edits, app launches, and terminal commands ask for confirmation unless granted for the session.
  - **Autonomous Mode:** Runs within authorized workspace boundaries, with immediate **STOP** button safety in the top bar.

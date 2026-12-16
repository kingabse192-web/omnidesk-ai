# OmniDesk AI — Windows Installation Guide

This guide explains how to install and run **OmniDesk AI** on a physical Windows 10 or Windows 11 PC.

---

## 1. System Requirements

- **Operating System**: Windows 10 (64-bit) or Windows 11.
- **RAM**: 8 GB minimum (16 GB recommended for 7B+ GGUF models).
- **Storage**: 5 GB free disk space (for application binaries and GGUF models).
- **Python**: Python 3.10+ (for the local desktop companion).

---

## 2. Installation Steps

1. **Download the Installer**:
   Obtain `OmniDesk AI Setup 0.0.0.exe` from the release package.
2. **Run the Installer**:
   Double-click `OmniDesk AI Setup 0.0.0.exe`. Follow the installation wizard. By default, the application is installed to your user directory (`%LOCALAPPDATA%\Programs\OmniDesk AI`).
3. **Persistent Data Location**:
   All local storage (`omnidesk.db`, chat history, settings, and model paths) is safely stored in `%APPDATA%\OmniDesk AI`, ensuring your data is never lost during updates or uninstallation.

---

## 3. Starting the Python Desktop Companion & llama.cpp

For physical screen observation, mouse/keyboard control, and local GGUF inference:

1. Open the `local-agent/` folder in your installation directory.
2. Double-click `start.bat`.
3. The script will:
   - Create a Python virtual environment (`venv`).
   - Install required dependencies (`fastapi`, `uvicorn`, `pyautogui`, `psutil`, etc.).
   - Start the FastAPI companion on `127.0.0.1:8765`.
4. Download or place your selected GGUF model (e.g. `Qwen2.5-3B-Instruct-Q4_K_M.gguf`) into your models directory and start `llama-server` on `127.0.0.1:8089`.

---

## 4. Verification

- Open OmniDesk AI from your desktop shortcut.
- Verify in the **Network & Privacy Dashboard** that the status shows **Local Only** mode, with the local backend, companion, and `llama-server` operating entirely offline on loopback (`127.0.0.1`).

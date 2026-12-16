#!/usr/bin/env bash
set -e

echo "=================================================="
echo "    OmniDesk AI — Desktop Companion Launcher     "
echo "=================================================="

# Check Python 3
if ! command -v python3 &>/dev/null; then
    echo "[!] Error: python3 is not installed or not in PATH."
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Virtual environment setup
if [ ! -d "venv" ]; then
    echo "[*] Creating virtual environment in ./venv..."
    python3 -m venv venv
fi

echo "[*] Activating virtual environment..."
source venv/bin/activate

echo "[*] Installing / upgrading dependencies..."
pip install --quiet --upgrade pip
pip install --quiet -r requirements.txt

echo "[*] Checking for llama.cpp binary..."
if command -v llama-server &>/dev/null; then
    echo "[+] Found llama-server on PATH: $(which llama-server)"
else
    echo "[i] Note: llama-server not found on PATH. To run local GGUF models,"
    echo "    download prebuilt binaries from https://github.com/ggerganov/llama.cpp/releases"
    echo "    and place llama-server in your PATH or update local-agent/config.json"
fi

echo "[*] Starting OmniDesk Companion on http://127.0.0.1:8765..."
exec uvicorn main:app --host 127.0.0.1 --port 8765 --reload

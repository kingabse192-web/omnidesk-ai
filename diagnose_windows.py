#!/usr/bin/env python3
"""
OmniDesk AI — Windows System & Hardware Diagnostic Tool
Validates local prerequisites, hardware capabilities, port availability,
Python libraries, llama.cpp binary paths, and desktop automation hooks.
"""

import sys
import os
import json
import socket
import shutil
import platform
import subprocess
from pathlib import Path
from typing import Dict, Any, List, Tuple

RESET = "\033[0m"
BOLD = "\033[1m"
GREEN = "\033[92m"
YELLOW = "\033[93m"
RED = "\033[91m"
CYAN = "\033[96m"

# Enable VT100 colors on Windows console if supported
if platform.system() == "Windows":
    try:
        import ctypes
        kernel32 = ctypes.windll.kernel32
        kernel32.SetConsoleMode(kernel32.GetStdHandle(-11), 7)
    except Exception:
        pass

def print_header(title: str):
    print(f"\n{CYAN}{BOLD}{'=' * 70}{RESET}")
    print(f"{CYAN}{BOLD}  {title}{RESET}")
    print(f"{CYAN}{BOLD}{'=' * 70}{RESET}\n")

def check_python() -> Tuple[bool, str]:
    ver = sys.version_info
    ver_str = f"{ver.major}.{ver.minor}.{ver.micro}"
    if ver >= (3, 10):
        return True, f"Python {ver_str} ({sys.executable})"
    return False, f"Python {ver_str} is installed, but OmniDesk requires 3.10+."

def check_ram() -> Tuple[bool, str]:
    try:
        import psutil
        mem = psutil.virtual_memory()
        total_gb = mem.total / (1024 ** 3)
        avail_gb = mem.available / (1024 ** 3)
        msg = f"Total: {total_gb:.1f} GB | Available: {avail_gb:.1f} GB"
        if total_gb >= 16:
            return True, f"{msg} (Excellent for 8B-14B GGUF models)"
        elif total_gb >= 8:
            return True, f"{msg} (Sufficient for 1B-3B GGUF models like SmolLM2/Llama-3.2-3B)"
        else:
            return False, f"{msg} (Warning: <8GB RAM may cause swap thrashing under inference)"
    except ImportError:
        return False, "psutil not installed; cannot read RAM statistics."

def check_gpu() -> Tuple[bool, str]:
    # Check NVIDIA via nvidia-smi
    nvsmi = shutil.which("nvidia-smi")
    if nvsmi:
        try:
            res = subprocess.run([nvsmi, "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader"], capture_output=True, text=True, timeout=3)
            if res.returncode == 0 and res.stdout.strip():
                gpus = [line.strip() for line in res.stdout.strip().splitlines()]
                return True, f"NVIDIA GPU Detected: {', '.join(gpus)}"
        except Exception:
            pass

    # Check Windows WMIC / PowerShell GPU query
    if platform.system() == "Windows":
        try:
            cmd = ["powershell", "-NoProfile", "-Command", "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name"]
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=4)
            if res.returncode == 0 and res.stdout.strip():
                adapters = [l.strip() for l in res.stdout.strip().splitlines() if l.strip()]
                return True, f"Display Adapters: {', '.join(adapters)}"
        except Exception:
            pass

    return False, "No dedicated GPU detected via nvidia-smi; CPU inference fallback will be used."

def check_port(port: int, service_name: str) -> Tuple[bool, str]:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        res = s.connect_ex(("127.0.0.1", port))
        if res == 0:
            return False, f"Port {port} ({service_name}) is currently IN USE by another process."
        return True, f"Port {port} ({service_name}) is FREE and available."

def check_port_listening(port: int, service_name: str) -> Tuple[bool, str]:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        res = s.connect_ex(("127.0.0.1", port))
        if res == 0:
            return True, f"Port {port} ({service_name}) is ONLINE and listening."
        return False, f"Port {port} ({service_name}) is OFFLINE."

def check_python_packages() -> Dict[str, Tuple[bool, str]]:
    packages = [
        ("fastapi", "FastAPI HTTP Framework"),
        ("uvicorn", "ASGI Server"),
        ("pydantic", "Schema Validation"),
        ("psutil", "Process and Resource Monitoring"),
        ("PIL", "Pillow Image Processing"),
        ("mss", "Fast Desktop Screen Capture"),
        ("pyautogui", "Physical Mouse & Keyboard Automation"),
        ("requests", "HTTP Client"),
    ]
    if platform.system() == "Windows":
        packages.extend([
            ("pygetwindow", "Windows Active Window Controller"),
            ("win32gui", "Win32 GUI Automation (pywin32)"),
        ])

    results = {}
    for pkg_name, desc in packages:
        try:
            __import__(pkg_name)
            results[pkg_name] = (True, f"{desc} (Installed)")
        except ImportError:
            results[pkg_name] = (False, f"{desc} (Missing - pip install {pkg_name})")
    return results

def check_display_and_screen() -> Tuple[bool, str]:
    try:
        import mss
        with mss.mss() as sct:
            monitors = sct.monitors
            if len(monitors) > 1:
                details = [f"Monitor {i}: {m['width']}x{m['height']} at ({m['left']},{m['top']})" for i, m in enumerate(monitors[1:], start=1)]
                return True, f"Detected {len(monitors)-1} active display(s):\n    " + "\n    ".join(details)
            elif len(monitors) == 1:
                m = monitors[0]
                return True, f"Single Virtual Display: {m['width']}x{m['height']}"
            else:
                return False, "mss reported 0 monitors."
    except Exception as e:
        return False, f"Display check error: {e}"

def check_mouse_keyboard() -> Tuple[bool, str]:
    try:
        import pyautogui
        size = pyautogui.size()
        pos = pyautogui.position()
        return True, f"Automation Hooks Active: Resolution {size.width}x{size.height}, Current Cursor: ({pos.x}, {pos.y})"
    except Exception as e:
        return False, f"Desktop automation unavailable: {e}"

def check_llama_cpp() -> Tuple[bool, str]:
    search_paths = [
        shutil.which("llama-server"),
        shutil.which("llama-server.exe"),
        shutil.which("server"),
        shutil.which("server.exe"),
        str(Path.cwd() / "llama-server.exe"),
        str(Path.cwd() / "bin" / "llama-server.exe"),
        str(Path.cwd().parent / "llama-server.exe"),
        str(Path.home() / "llama.cpp" / "llama-server.exe"),
        str(Path.home() / "llama.cpp" / "build" / "bin" / "Release" / "llama-server.exe"),
    ]
    found = [p for p in search_paths if p and Path(p).exists()]
    if found:
        return True, f"Found executable: {found[0]}"
    return False, "llama-server.exe not found in PATH or standard directories. Download from https://github.com/ggerganov/llama.cpp/releases"

def check_gguf_models() -> Tuple[bool, str]:
    candidate_dirs = [
        Path.cwd() / "models",
        Path.home() / "models",
        Path.home() / ".cache" / "huggingface" / "hub",
        Path.cwd() / "local-agent" / "models",
    ]
    found_models: List[Path] = []
    for d in candidate_dirs:
        if d.exists() and d.isDirectory() if hasattr(d, "isDirectory") else d.is_dir():
            for f in d.rglob("*.gguf"):
                found_models.append(f)

    if found_models:
        summary = [f"{m.name} ({(m.stat().st_size / (1024**3)):.2f} GB in {m.parent})" for m in found_models[:5]]
        return True, f"Found {len(found_models)} GGUF model(s):\n    " + "\n    ".join(summary)
    return False, "No .gguf files found in ./models, ~/models, or ~/.cache/huggingface."

def check_auth_config() -> Tuple[bool, str]:
    cfg_file = Path.cwd() / "local-agent" / "config.json"
    if not cfg_file.exists():
        cfg_file = Path.cwd() / "config.json"
    if cfg_file.exists():
        try:
            with open(cfg_file, "r", encoding="utf-8") as f:
                data = json.load(f)
                token = data.get("token")
                if token:
                    masked = token[:4] + "*" * (len(token) - 8) + token[-4:] if len(token) > 8 else "***"
                    return True, f"Token configured in {cfg_file.name}: {masked}"
                return False, f"Config exists at {cfg_file} but 'token' key is empty."
        except Exception as e:
            return False, f"Failed to parse {cfg_file}: {e}"
    return False, f"Config file not found at {cfg_file}. Run local-agent/start.bat to bootstrap."

def main():
    print_header("OmniDesk AI — Windows System & Hardware Diagnostic Tool")

    checks: List[Tuple[str, bool, str]] = []

    # 1. Python Environment
    ok, msg = check_python()
    checks.append(("Python 3.10+", ok, msg))

    # 2. System RAM
    ok, msg = check_ram()
    checks.append(("System Memory (RAM)", ok, msg))

    # 3. GPU Detection
    ok, msg = check_gpu()
    checks.append(("GPU / Acceleration", ok, msg))

    # 4. Desktop Automation & Screen
    ok, msg = check_display_and_screen()
    checks.append(("Workstation Display / Screen", ok, msg))

    ok, msg = check_mouse_keyboard()
    checks.append(("Mouse & Keyboard Control", ok, msg))

    # 5. Local Port Checks
    companion_online, _ = check_port_listening(8765, "Desktop Companion")
    if companion_online:
        checks.append(("Desktop Companion Service", True, "ONLINE on http://127.0.0.1:8765"))
    else:
        free, msg = check_port(8765, "Desktop Companion")
        checks.append(("Desktop Companion Port 8765", free, msg))

    app_online, _ = check_port_listening(3000, "Web / Express App")
    if app_online:
        checks.append(("OmniDesk Web Backend", True, "ONLINE on http://localhost:3000"))
    else:
        free, msg = check_port(3000, "OmniDesk Web Backend")
        checks.append(("OmniDesk Web Port 3000", free, msg))

    # 6. llama.cpp Binary
    ok, msg = check_llama_cpp()
    checks.append(("llama-server Executable", ok, msg))

    # 7. GGUF Models
    ok, msg = check_gguf_models()
    checks.append(("Local GGUF Models", ok, msg))

    # 8. Token Authentication
    ok, msg = check_auth_config()
    checks.append(("Local Companion Security Token", ok, msg))

    # 9. Required Python Packages
    pkg_results = check_python_packages()
    all_pkgs_ok = all(v[0] for v in pkg_results.values())
    pkg_summary = "\n    ".join([f"{k}: {v[1]}" for k, v in pkg_results.items()])
    checks.append(("Python Companion Packages", all_pkgs_ok, pkg_summary))

    # Display Results
    pass_count = 0
    warn_count = 0
    fail_count = 0

    print(f"{BOLD}{'Component':<35} | {'Status':<10} | {'Details'}{RESET}")
    print("-" * 75)

    for name, success, details in checks:
        if success:
            tag = f"{GREEN}[PASS]{RESET}"
            pass_count += 1
        elif "optional" in details.lower() or "not detected" in details.lower() or "free" in details.lower():
            tag = f"{YELLOW}[WARN]{RESET}"
            warn_count += 1
        else:
            tag = f"{RED}[FAIL]{RESET}"
            fail_count += 1

        first_line = details.splitlines()[0] if details else ""
        print(f"{name:<35} | {tag:<19} | {first_line}")
        if len(details.splitlines()) > 1:
            for extra in details.splitlines()[1:]:
                print(f"{'':<35} | {'':<10} | {extra}")

    print("\n" + "=" * 75)
    print(f"{BOLD}Summary: {GREEN}{pass_count} Passed{RESET}, {YELLOW}{warn_count} Warnings / Info{RESET}, {RED}{fail_count} Failed{RESET}")
    print("=" * 75 + "\n")

    if fail_count > 0:
        print(f"{YELLOW}[!] Action items to complete on Windows:{RESET}")
        print("  1. If Python packages failed: run `cd local-agent && start.bat` or `pip install -r requirements.txt`")
        print("  2. If llama-server.exe is missing: download the Windows release from https://github.com/ggerganov/llama.cpp/releases and place it in your PATH or project folder.")
        print("  3. If no GGUF models were found: download a model (e.g. Qwen2.5-Coder-7B or SmolLM2) into a `models/` directory.")
    else:
        print(f"{GREEN}[+] Your Windows system meets the operational requirements for OmniDesk AI!{RESET}")
        print("  You can start the companion via `local-agent/start.bat` and run the app via `npm run dev`.")

if __name__ == "__main__":
    main()

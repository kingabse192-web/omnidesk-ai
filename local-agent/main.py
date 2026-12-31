"""
OmniDesk AI — Local Desktop Companion Service
FastAPI-based bridge for local GGUF models, llama.cpp process management,
screen observation (MSS/HWND capture + Windows UIA + optional local OCR),
active application/context detection, window management, clipboard, and
permission-controlled desktop execution.
"""

import os
import sys
import json
import time
import base64
import struct
import shutil
import shlex
import uuid
import psutil
import socket
import logging
import secrets
import platform
import subprocess
import urllib.request
import urllib.parse
import urllib.error
import threading
from collections import deque
from pathlib import Path
from datetime import datetime, timedelta
from typing import Optional, List, Dict, Any, Callable
from io import BytesIO

from fastapi import FastAPI, HTTPException, Header, Depends, status, BackgroundTasks, Body
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("omnidesk-companion")

CONFIG_PATH = Path(__file__).parent / "config.json"
LEGACY_TOKENS = {"omnidesk-local-token-secure", "default-token", "changeme", ""}
MIN_RUNNABLE_GGUF_BYTES = 50 * 1024 * 1024  # 50 MB minimum real model size
MAX_TERMINAL_OUTPUT_BYTES = 256 * 1024

ALLOWED_TERMINAL_COMMANDS = {
    "git", "python", "python3", "pip", "pip3", "node", "npm", "npx", "pnpm", "yarn",
    "pytest", "dir", "ls", "where", "which", "echo", "pwd", "whoami", "cargo", "go",
    "dotnet", "tsc", "uvicorn", "ruff", "eslint", "vitest", "jest"
}
DANGEROUS_TERMINAL_FRAGMENTS = [
    "rm -rf /", "del /f /s /q", "format ", "mkfs", "dd if=", "shutdown", "reboot",
    "reg delete", "cipher /w", ":(){", "powershell -enc"
]
SHELL_METACHARS = ["&&", "||", ";", "|", "`", "$(", ">", "<", "\n", "\r"]


def resolve_app_data_dir() -> Path:
    env_dir = os.environ.get("OMNIDESK_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser()
    if platform.system() == "Windows":
        appdata = os.environ.get("APPDATA", "").strip()
        if appdata:
            return Path(appdata) / "OmniDesk AI"
        return Path.home() / "AppData" / "Roaming" / "OmniDesk AI"
    return Path(__file__).resolve().parent.parent / "data"


def discover_llama_binary(configured: Optional[str] = None) -> Optional[str]:
    if configured and Path(configured).expanduser().is_file():
        return str(Path(configured).expanduser().resolve())
    if configured:
        found = shutil.which(configured)
        if found:
            return found

    is_win = platform.system() == "Windows"
    candidates = ["llama-server.exe", "server.exe"] if is_win else ["llama-server", "server"]
    for name in candidates:
        found = shutil.which(name)
        if found:
            return found

    repo_root = Path(__file__).resolve().parent.parent
    extra_dirs: List[Path] = [repo_root / "bin", repo_root / "bin" / "llama-b12125"]
    if is_win:
        local_app_data = os.environ.get("LOCALAPPDATA", "")
        if local_app_data:
            extra_dirs.extend([Path(local_app_data) / "llama.cpp", Path(local_app_data) / "Programs" / "llama.cpp"])
        extra_dirs.extend([
            Path.home() / "llama.cpp",
            Path("C:/llama.cpp"),
            Path("C:/llama.cpp/build/bin/Release"),
            Path("C:/Program Files/llama.cpp"),
        ])
    else:
        extra_dirs.extend([Path("/usr/local/bin"), Path("/usr/bin"), Path("/opt/llama.cpp")])

    for d in extra_dirs:
        for name in candidates:
            p = d / name
            if p.is_file():
                return str(p.resolve())
    return None


def load_or_create_config() -> Dict[str, Any]:
    env_token = os.environ.get("OMNIDESK_COMPANION_TOKEN", "").strip()
    data_dir = resolve_app_data_dir()
    secret_file = data_dir / "companion.secret"

    shared_secret = ""
    if not env_token and secret_file.exists():
        try:
            candidate = secret_file.read_text(encoding="utf-8").strip()
            if candidate and candidate not in LEGACY_TOKENS:
                shared_secret = candidate
        except Exception:
            pass

    cfg: Dict[str, Any] = {}
    if CONFIG_PATH.exists():
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    cfg = loaded
        except Exception as e:
            logger.warning(f"Failed to read config, using defaults: {e}")

    token_to_use = env_token or shared_secret or cfg.get("token", "").strip()
    if token_to_use in LEGACY_TOKENS:
        token_to_use = secrets.token_hex(24)

    default_bin = discover_llama_binary() or ("llama-server.exe" if platform.system() == "Windows" else "llama-server")
    cfg.setdefault("port", 8765)
    cfg.setdefault("default_llama_port", int(os.environ.get("LLAMA_SERVER_PORT", "8089")))
    cfg.setdefault("llama_server_binary", default_bin)
    cfg.setdefault("default_models_dir", str(data_dir / "models"))
    cfg.setdefault("allowed_workspace_dirs", [str(Path.home()), str(Path(__file__).resolve().parent.parent)])
    cfg.setdefault("default_ctx_size", 4096)
    cfg.setdefault("default_gpu_layers", 0)
    cfg["token"] = token_to_use

    try:
        data_dir.mkdir(parents=True, exist_ok=True)
        if not secret_file.exists() or secret_file.read_text(encoding="utf-8").strip() != token_to_use:
            secret_file.write_text(token_to_use, encoding="utf-8")
    except Exception as e:
        logger.warning(f"Could not sync companion.secret in {data_dir}: {e}")

    try:
        # Store config cleanly without writing env-injected override if config.json stays repo-clean,
        # or persist generated runtime token for direct start.bat invocation.
        if not env_token:
            with open(CONFIG_PATH, "w", encoding="utf-8") as fw:
                json.dump(cfg, fw, indent=2)
    except Exception as e:
        logger.warning(f"Could not update config.json: {e}")

    return cfg


config = load_or_create_config()

app = FastAPI(
    title="OmniDesk AI Local Companion",
    description="Bridge service for local GGUF models, llama.cpp inference, screen observation, desktop awareness, and window control.",
    version="2.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "app://omnidesk",
    ],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

# Global runtime state
llama_process: Optional[subprocess.Popen] = None
llama_active_config: Optional[Dict[str, Any]] = None
llama_stderr_logs: deque = deque(maxlen=80)
active_downloads: Dict[str, Dict[str, Any]] = {}

HAS_MSS = False
HAS_PYAUTOGUI = False
HAS_PIL = False
HAS_PYPERCLIP = False
HAS_UIA = False
OCR_ENGINE: Optional[str] = None

try:
    import mss
    HAS_MSS = True
except ImportError:
    pass

try:
    from PIL import Image, ImageGrab
    HAS_PIL = True
except ImportError:
    pass

try:
    import pyautogui
    pyautogui.FAILSAFE = True
    HAS_PYAUTOGUI = True
except Exception as e:
    logger.warning(f"PyAutoGUI not available in headless or unsupported display mode: {e}")

try:
    import pyperclip
    HAS_PYPERCLIP = True
except ImportError:
    pass

if platform.system() == "Windows":
    try:
        import uiautomation as auto
        HAS_UIA = True
    except ImportError:
        HAS_UIA = False

def _detect_ocr_engine() -> Optional[str]:
    try:
        import pytesseract  # noqa: F401
        if shutil.which("tesseract"):
            return "pytesseract"
    except ImportError:
        pass

    if platform.system() == "Windows":
        try:
            import winocr  # type: ignore  # noqa: F401
            return "winocr"
        except ImportError:
            pass
        # Probe built-in Windows 10/11 WinRT Windows.Media.Ocr via PowerShell
        try:
            ps_probe = (
                "Add-Type -AssemblyName System.Runtime.WindowsRuntime; "
                "$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]; "
                "$eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages(); "
                "if ($null -ne $eng) { Write-Output 'READY' }"
            )
            res = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_probe],
                capture_output=True, text=True, timeout=5
            )
            if res.returncode == 0 and "READY" in (res.stdout or ""):
                return "windows_winrt_ocr"
        except Exception:
            pass
    return None


def _run_ocr_on_pil(img) -> str:
    if img is None or OCR_ENGINE is None:
        return ""
    if OCR_ENGINE == "pytesseract":
        import pytesseract
        return (pytesseract.image_to_string(img) or "").strip()
    if OCR_ENGINE == "winocr":
        import asyncio
        import winocr  # type: ignore
        if hasattr(winocr, "recognize_pil_sync"):
            res = winocr.recognize_pil_sync(img, lang="en")
        else:
            res = asyncio.run(winocr.recognize_pil(img, lang="en"))
        if isinstance(res, dict):
            return str(res.get("text") or "").strip()
        return str(getattr(res, "text", "") or "").strip()
    if OCR_ENGINE == "windows_winrt_ocr" and platform.system() == "Windows":
        import tempfile
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
                tmp_path = tf.name
            img.save(tmp_path, format="PNG")
            escaped = tmp_path.replace("'", "''")
            ps_script = f"""
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
function Await($WinRtTask, $ResultType) {{
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }})[0]
  $netTask = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  $netTask.GetAwaiter().GetResult()
}}
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('{escaped}')) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$ocr = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
Write-Output $ocr.Text
"""
            res = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
                capture_output=True, text=True, timeout=12
            )
            if res.returncode == 0:
                return (res.stdout or "").strip()
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except Exception:
                    pass
    return ""


OCR_ENGINE = _detect_ocr_engine()


def verify_token(x_omnidesk_token: Optional[str] = Header(None)) -> bool:
    expected = (config.get("token") or "").strip()
    if not expected or expected in LEGACY_TOKENS:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Companion security token is not initialized.",
        )
    if not x_omnidesk_token or not secrets.compare_digest(x_omnidesk_token, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing X-OmniDesk-Token header. Please pair companion.",
        )
    return True


# ----------------- Models & Schemas -----------------

class PairRequest(BaseModel):
    token: str


class StartLlamaRequest(BaseModel):
    model_path: str
    mmproj_path: Optional[str] = None
    port: int = int(os.environ.get("LLAMA_SERVER_PORT", "8089"))
    ctx_size: int = 4096
    gpu_layers: int = 0
    threads: Optional[int] = None
    temperature: float = 0.7
    top_p: float = 0.9
    host: str = "127.0.0.1"


class ScreenCaptureRequest(BaseModel):
    mode: str = Field(default="desktop", description="desktop, monitor, window")
    monitor_index: int = 0
    window_title: Optional[str] = None


class ScreenObserveRequest(BaseModel):
    include_uia: bool = True
    include_ocr: bool = True


class ClipboardWriteRequest(BaseModel):
    text: str


class MouseActionRequest(BaseModel):
    action: str = Field(..., description="move, click, double_click, right_click, drag, scroll")
    x: Optional[int] = None
    y: Optional[int] = None
    to_x: Optional[int] = None
    to_y: Optional[int] = None
    end_x: Optional[int] = None
    end_y: Optional[int] = None
    scroll_amount: Optional[int] = None
    amount: Optional[int] = None
    button: Optional[str] = "left"


class KeyboardActionRequest(BaseModel):
    action: str = Field(..., description="type, press, hotkey")
    text: Optional[str] = None
    key: Optional[str] = None
    keys: Optional[List[str]] = None


class FileOperationRequest(BaseModel):
    operation: str = Field(..., description="list, read, write, create_dir, search, rename, batch_rename, organize, extract_pdf")
    path: str
    content: Optional[str] = None
    query: Optional[str] = None
    new_name: Optional[str] = None
    new_path: Optional[str] = None
    pattern: Optional[str] = None
    replacement: Optional[str] = None
    organize_by: Optional[str] = Field("extension", description="extension|date|type")


class TerminalCommandRequest(BaseModel):
    command: str
    cwd: Optional[str] = None
    timeout_sec: int = 30


class LaunchAppRequest(BaseModel):
    app_name: str
    args: Optional[List[str]] = None
    target_path: Optional[str] = None


class WindowActionRequest(BaseModel):
    action: str = Field(..., description="minimize, maximize, restore, close, switch")
    window_title: Optional[str] = None


class WindowFocusRequest(BaseModel):
    window_title: str


class ModelDownloadRequest(BaseModel):
    repo_id: str
    filename: str
    destination_dir: Optional[str] = None


# ----------------- Helper Functions -----------------

def is_port_in_use(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.4):
            return True
    except OSError:
        return False


def _drain_process_output(proc: subprocess.Popen):
    try:
        if proc.stdout:
            for line in proc.stdout:
                llama_stderr_logs.append(line.rstrip())
    except Exception:
        pass


def parse_gguf_metadata(filepath: Path) -> Dict[str, Any]:
    if not filepath.exists() or not filepath.is_file():
        return {"error": "File not found"}

    file_size_bytes = filepath.stat().st_size
    file_size_gb = round(file_size_bytes / (1024 ** 3), 2)
    is_test_fixture = file_size_bytes < MIN_RUNNABLE_GGUF_BYTES

    info: Dict[str, Any] = {
        "filename": filepath.name,
        "path": str(filepath.resolve()),
        "size_bytes": file_size_bytes,
        "size_gb": file_size_gb,
        "valid_gguf": False,
        "is_test_fixture": is_test_fixture,
        "is_runnable": False,
        "version": None,
        "tensor_count": None,
        "metadata_kv_count": None,
        "architecture": "unknown",
        "quantization": "Unknown",
        "has_vision": False,
        "supports_tools": True,
    }

    try:
        with open(filepath, "rb") as f:
            magic = f.read(4)
            if magic == b"GGUF":
                info["valid_gguf"] = True
                version, tensor_count, kv_count = struct.unpack("<III", f.read(12))
                info["version"] = version
                info["tensor_count"] = tensor_count
                info["metadata_kv_count"] = kv_count
    except Exception as e:
        info["header_read_error"] = str(e)

    info["is_runnable"] = bool(info["valid_gguf"] and not is_test_fixture)

    name_upper = filepath.name.upper()
    for q in ["Q4_K_M", "Q4_K_S", "Q4_0", "Q4_1", "Q5_K_M", "Q5_0", "Q8_0", "Q6_K", "Q2_K", "Q3_K_M", "F16", "BF16"]:
        if q in name_upper:
            info["quantization"] = q
            break

    for arch in ["LLAMA-3", "LLAMA3", "LLAMA-2", "QWEN-2.5", "QWEN2.5", "DEEPSEEK", "MISTRAL", "GEMMA-2", "PHI-3", "SMOLLM"]:
        if arch in name_upper:
            info["architecture"] = arch.replace("-", " ")
            break

    if any(v in name_upper for v in ["VL", "VISION", "LLAVA", "MINICPM", "MMPROJ"]):
        info["has_vision"] = True

    return info


def detect_foreground_window() -> Dict[str, Any]:
    """Detects active foreground application window and its bounds on Windows or Linux."""
    sys_name = platform.system()
    app_info: Dict[str, Any] = {
        "app_name": None,
        "window_title": None,
        "pid": None,
        "hwnd": None,
        "bounds": None,
        "work_mode": "General Computer Usage",
        "detected_context": "Desktop",
    }

    if sys_name == "Windows":
        try:
            import ctypes
            from ctypes import wintypes
            user32 = ctypes.windll.user32
            hwnd = user32.GetForegroundWindow()
            if hwnd:
                length = user32.GetWindowTextLengthW(hwnd)
                buff = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(hwnd, buff, length + 1)
                title = buff.value

                pid = ctypes.c_ulong()
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                p_name = "explorer.exe"
                try:
                    p = psutil.Process(pid.value)
                    p_name = p.name()
                except Exception:
                    pass

                rect = wintypes.RECT()
                if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                    app_info["bounds"] = {
                        "left": int(rect.left),
                        "top": int(rect.top),
                        "right": int(rect.right),
                        "bottom": int(rect.bottom),
                        "width": max(0, int(rect.right - rect.left)),
                        "height": max(0, int(rect.bottom - rect.top)),
                    }

                app_info["window_title"] = title or "Desktop Window"
                app_info["app_name"] = p_name
                app_info["pid"] = pid.value
                app_info["hwnd"] = int(hwnd)
        except Exception as e:
            logger.warning(f"Windows foreground window detection: {e}")

    elif sys_name == "Linux" and (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        if shutil.which("xdotool"):
            try:
                window_id = subprocess.check_output(["xdotool", "getactivewindow"], timeout=1).decode().strip()
                title = subprocess.check_output(["xdotool", "getwindowname", window_id], timeout=1).decode().strip()
                app_info["window_title"] = title
                app_info["app_name"] = "X11 Application"
                app_info["hwnd"] = window_id
            except Exception:
                pass

    text_check = f"{app_info['app_name'] or ''} {app_info['window_title'] or ''}".lower()
    if any(k in text_check for k in ["code", "visual studio", "sublime", "pycharm", "intellij", "nvim", "vim", ".tsx", ".py", ".ts", ".rs", ".go", "terminal", "powershell", "bash", "cmd"]):
        app_info["work_mode"] = "Software Development"
        app_info["detected_context"] = "Programming, debugging, or automated project build"
    elif any(k in text_check for k in ["wireshark", "burp", "nmap", "ghidra", "kali", "metasploit", "security"]):
        app_info["work_mode"] = "Cybersecurity & Lab Testing"
        app_info["detected_context"] = "Authorized security inspection & vulnerability analysis"
    elif any(k in text_check for k in ["chrome", "firefox", "edge", "brave", "safari", "github", "arxiv"]):
        app_info["work_mode"] = "Research & Web Exploration"
        app_info["detected_context"] = "Documentation search, online technical research"
    elif any(k in text_check for k in ["word", "notepad", "docs", "writer", "pdf", "acrobat", "markdown", "excel"]):
        app_info["work_mode"] = "Document Editing & Writing"
        app_info["detected_context"] = "Drafting reports, documentation, or technical papers"
    elif any(k in text_check for k in ["task manager", "services.msc", "regedit", "device manager", "settings", "control panel"]):
        app_info["work_mode"] = "System Administration"
        app_info["detected_context"] = "Operating system maintenance and configuration"

    return app_info


def _find_windows_hwnd_by_title(window_title: str):
    if platform.system() != "Windows":
        return None, None
    import ctypes
    user32 = ctypes.windll.user32
    target_hwnd = None
    matched_title = None

    def enum_cb(h, _):
        nonlocal target_hwnd, matched_title
        if user32.IsWindowVisible(h):
            length = user32.GetWindowTextLengthW(h)
            if length > 0:
                buff = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(h, buff, length + 1)
                if window_title.lower() in buff.value.lower():
                    target_hwnd = h
                    matched_title = buff.value
                    return False
        return True

    WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    user32.EnumWindows(WNDENUMPROC(enum_cb), 0)
    return target_hwnd, matched_title


def _is_path_allowed(target_path: Path, allowed_roots: List[Path]) -> bool:
    resolved_target = os.path.realpath(str(target_path))
    for root in allowed_roots:
        resolved_root = os.path.realpath(str(root))
        try:
            if os.path.commonpath([resolved_root, resolved_target]) == resolved_root:
                return True
        except ValueError:
            continue
    return False


# ----------------- Endpoints -----------------

@app.get("/health")
def health_check():
    return {
        "status": "online",
        "version": "2.1.0",
        "timestamp": time.time(),
        "llama_running": llama_process is not None and llama_process.poll() is None,
        "llama_port": config.get("default_llama_port", 8089),
    }


@app.get("/auth/verify")
def verify_auth_endpoint(auth: bool = Depends(verify_token)):
    return {"authenticated": True, "timestamp": time.time()}


@app.post("/auth/pair")
def pair_companion(req: PairRequest):
    configured_token = (config.get("token") or "").strip()
    if configured_token and req.token and secrets.compare_digest(req.token.strip(), configured_token):
        return {"status": "paired", "authenticated": True, "message": "Companion pairing verified."}
    raise HTTPException(status_code=401, detail="Invalid pairing token.")


@app.get("/status/diagnostic")
def get_diagnostic_status():
    has_display = False
    if platform.system() == "Windows":
        try:
            import ctypes
            has_display = ctypes.windll.user32.GetSystemMetrics(80) > 0 or ctypes.windll.user32.GetSystemMetrics(0) > 0
        except Exception:
            has_display = True
    else:
        has_display = bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))

    return {
        "status": "online",
        "platform": platform.system().lower(),
        "is_headless": not has_display,
        "display_available": has_display,
        "has_screen_capture": bool((HAS_MSS or HAS_PIL) and has_display),
        "has_desktop_control": bool(HAS_PYAUTOGUI and has_display),
        "has_uia": HAS_UIA,
        "ocr_engine": OCR_ENGINE,
        "llama_running": llama_process is not None and llama_process.poll() is None,
        "llama_port": (llama_active_config or {}).get("port", config.get("default_llama_port", 8089)),
        "llama_binary": discover_llama_binary(config.get("llama_server_binary")),
    }


@app.get("/system/info")
def get_system_info(auth: bool = Depends(verify_token)):
    cpu_freq = psutil.cpu_freq()
    mem = psutil.virtual_memory()
    disk = psutil.disk_usage(str(Path.home()))

    gpu_info = "No dedicated GPU detected"
    if shutil.which("nvidia-smi"):
        try:
            output = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader"],
                timeout=3, text=True
            )
            gpu_info = output.strip()
        except Exception:
            gpu_info = "NVIDIA Driver detected"
    elif platform.system() == "Darwin":
        gpu_info = "Apple Silicon Metal Acceleration"

    return {
        "os": f"{platform.system()} {platform.release()}",
        "architecture": platform.machine(),
        "hostname": platform.node(),
        "cpu_count": psutil.cpu_count(logical=True),
        "physical_cores": psutil.cpu_count(logical=False),
        "cpu_freq_mhz": round(cpu_freq.current, 1) if cpu_freq else None,
        "ram_total_gb": round(mem.total / (1024 ** 3), 2),
        "ram_available_gb": round(mem.available / (1024 ** 3), 2),
        "ram_used_percent": mem.percent,
        "disk_free_gb": round(disk.free / (1024 ** 3), 2),
        "disk_total_gb": round(disk.total / (1024 ** 3), 2),
        "gpu": gpu_info,
        "llama_server_binary": config.get("llama_server_binary"),
        "llama_server_available": discover_llama_binary(config.get("llama_server_binary")) is not None,
        "llama_running": llama_process is not None and llama_process.poll() is None,
        "has_screen_capture": HAS_MSS or HAS_PIL,
        "has_desktop_control": HAS_PYAUTOGUI,
        "has_uia": HAS_UIA,
        "has_ocr": OCR_ENGINE is not None,
    }


@app.get("/context/active")
def get_active_context(auth: bool = Depends(verify_token)):
    return detect_foreground_window()


@app.get("/windows/list")
def list_windows(auth: bool = Depends(verify_token)):
    "Enumerate visible top-level desktop windows (Windows)."
    if platform.system() != "Windows":
        return {"windows": [], "platform": platform.system(), "supported": False}

    try:
        import ctypes
        from ctypes import wintypes
        user32 = ctypes.windll.user32
        windows = []

        @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        def enum_cb(hwnd, _lparam):
            try:
                if not user32.IsWindowVisible(hwnd):
                    return True
                length = user32.GetWindowTextLengthW(hwnd)
                if length <= 0:
                    return True
                buff = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(hwnd, buff, length + 1)
                title = (buff.value or "").strip()
                if not title:
                    return True
                pid = wintypes.DWORD()
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                proc_name = None
                try:
                    proc_name = psutil.Process(pid.value).name()
                except Exception:
                    proc_name = None
                rect = wintypes.RECT()
                bounds = None
                if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                    bounds = {
                        "left": int(rect.left), "top": int(rect.top),
                        "right": int(rect.right), "bottom": int(rect.bottom),
                        "width": max(0, int(rect.right - rect.left)),
                        "height": max(0, int(rect.bottom - rect.top)),
                    }
                windows.append({
                    "hwnd": int(hwnd),
                    "title": title,
                    "pid": int(pid.value),
                    "process_name": proc_name,
                    "bounds": bounds,
                })
            except Exception:
                return True
            return True

        user32.EnumWindows(enum_cb, 0)
        seen = set()
        uniq = []
        for w in windows:
            key = (w["hwnd"], w["title"])
            if key in seen:
                continue
            seen.add(key)
            uniq.append(w)
        uniq.sort(key=lambda x: (x.get("process_name") or "", x.get("title") or ""))
        return {"windows": uniq[:200], "count": len(uniq), "platform": "Windows", "supported": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Window enumeration failed: {e}")


@app.get("/monitors")
def get_monitors(auth: bool = Depends(verify_token)):
    monitors = []
    if HAS_MSS:
        try:
            with mss.mss() as sct:
                for idx, mon in enumerate(sct.monitors):
                    monitors.append({
                        "index": idx,
                        "is_virtual_desktop": idx == 0,
                        "left": mon["left"],
                        "top": mon["top"],
                        "width": mon["width"],
                        "height": mon["height"],
                    })
        except Exception as e:
            raise HTTPException(status_code=503, detail=f"Monitor enumeration failed: {e}")
    else:
        raise HTTPException(status_code=501, detail="MSS monitor library is not installed.")
    return {"monitors": monitors}


# ----------------- Application Launching & Window Management -----------------

@app.post("/applications/launch")
def launch_application(req: LaunchAppRequest, auth: bool = Depends(verify_token)):
    app_lower = req.app_name.lower().strip()
    alias_map: Dict[str, List[str]] = {
        "code": ["code"],
        "vscode": ["code"],
        "visual studio code": ["code"],
        "wt": ["wt"],
        "windows terminal": ["wt"],
        "terminal": ["wt"] if platform.system() == "Windows" else ["x-terminal-emulator"],
        "chrome": ["chrome"] if platform.system() == "Windows" else ["google-chrome"],
        "google chrome": ["chrome"] if platform.system() == "Windows" else ["google-chrome"],
        "explorer": ["explorer"],
        "file explorer": ["explorer"],
        "notepad": ["notepad"],
        "powershell": ["powershell.exe"],
        "cmd": ["cmd.exe"],
    }

    cmd: List[str] = []
    if app_lower in alias_map:
        cmd = list(alias_map[app_lower])
        if req.target_path:
            cmd.append(req.target_path)
    else:
        resolved = shutil.which(req.app_name)
        candidate = Path(req.app_name).expanduser()
        if resolved:
            cmd = [resolved]
        elif candidate.exists() and candidate.is_file():
            cmd = [str(candidate)]
        else:
            raise HTTPException(
                status_code=400,
                detail=f"Application '{req.app_name}' is not in the allowlist or executable PATH.",
            )

    if req.args:
        cmd.extend(req.args)

    executable = shutil.which(cmd[0]) or cmd[0]
    cmd[0] = executable

    creation_flags = 0
    if platform.system() == "Windows":
        creation_flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)

    try:
        proc = subprocess.Popen(
            cmd,
            shell=False,
            creationflags=creation_flags,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(0.35)
        exit_code = proc.poll()
        if exit_code is not None and exit_code != 0:
            raise HTTPException(status_code=500, detail=f"Launched process exited immediately with code {exit_code}.")
        return {"status": "launched", "command": cmd, "pid": proc.pid}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Application launch error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


def _windows_force_focus(hwnd: int) -> bool:
    import ctypes
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, 9)
    else:
        user32.ShowWindow(hwnd, 5)
    fg = user32.GetForegroundWindow()
    if fg == hwnd:
        return True
    fg_thread = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    curr_thread = kernel32.GetCurrentThreadId()
    attached = False
    if fg_thread and fg_thread != curr_thread:
        attached = bool(user32.AttachThreadInput(curr_thread, fg_thread, True))
    try:
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
    finally:
        if attached:
            user32.AttachThreadInput(curr_thread, fg_thread, False)
    time.sleep(0.08)
    return int(user32.GetForegroundWindow()) == int(hwnd)


@app.post("/windows/action")
def manage_window(req: WindowActionRequest, auth: bool = Depends(verify_token)):
    if platform.system() != "Windows":
        raise HTTPException(status_code=501, detail="Window control requires Windows OS")

    try:
        import ctypes
        user32 = ctypes.windll.user32
        hwnd = None
        matched_title = None

        if req.action == "switch":
            if req.window_title:
                hwnd, matched_title = _find_windows_hwnd_by_title(req.window_title)
                if not hwnd:
                    raise HTTPException(status_code=404, detail=f"Window '{req.window_title}' not found to switch to")
                focused = _windows_force_focus(hwnd)
                if not focused:
                    raise HTTPException(status_code=409, detail=f"Found window '{matched_title}' but OS denied foreground switch.")
                return {"status": "ok", "action": "switch", "verified": True, "hwnd": int(hwnd), "window_title": matched_title}
            if not HAS_PYAUTOGUI:
                raise HTTPException(status_code=501, detail="PyAutoGUI required for Alt+Tab window switch.")
            before = detect_foreground_window()
            pyautogui.hotkey("alt", "tab")
            time.sleep(0.18)
            after = detect_foreground_window()
            return {
                "status": "ok",
                "action": "switch",
                "verified": bool(after.get("hwnd") and after.get("hwnd") != before.get("hwnd")),
                "hwnd": after.get("hwnd"),
                "window_title": after.get("window_title") or "switched",
            }

        if req.window_title:
            hwnd, matched_title = _find_windows_hwnd_by_title(req.window_title)
            if not hwnd:
                raise HTTPException(status_code=404, detail=f"Window '{req.window_title}' not found")
        else:
            hwnd = user32.GetForegroundWindow()

        if not hwnd:
            raise HTTPException(status_code=404, detail="No active or targeted window found")

        if req.action == "maximize":
            ok = bool(user32.ShowWindow(hwnd, 3))
        elif req.action == "minimize":
            ok = bool(user32.ShowWindow(hwnd, 6))
        elif req.action == "restore":
            ok = bool(user32.ShowWindow(hwnd, 9))
        elif req.action == "close":
            ok = bool(user32.PostMessageW(hwnd, 0x0010, 0, 0))
        else:
            raise HTTPException(status_code=400, detail=f"Unsupported action: {req.action}")

        if not ok:
            raise HTTPException(status_code=500, detail=f"Win32 API declined window action '{req.action}'.")

        return {
            "status": "ok",
            "action": req.action,
            "verified": True,
            "hwnd": int(hwnd),
            "window_title": matched_title or req.window_title or "foreground",
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/windows/focus")
def focus_window_endpoint(req: WindowFocusRequest, auth: bool = Depends(verify_token)):
    if platform.system() != "Windows":
        raise HTTPException(status_code=501, detail="Window focus requires Windows")
    try:
        target_hwnd, matched_title = _find_windows_hwnd_by_title(req.window_title)
        if not target_hwnd:
            raise HTTPException(status_code=404, detail=f"Window '{req.window_title}' not found")

        focused = _windows_force_focus(target_hwnd)
        if not focused:
            raise HTTPException(
                status_code=409,
                detail=f"Attempted to focus '{matched_title or req.window_title}', but Windows foreground window verification failed.",
            )
        return {"status": "focused", "verified": True, "hwnd": int(target_hwnd), "title": matched_title or req.window_title}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/applications/discover")
def discover_applications(auth: bool = Depends(verify_token)):
    apps = []
    candidates = [
        {"name": "Visual Studio Code", "cmd": "code", "alias": "code", "type": "editor"},
        {"name": "Windows Terminal", "cmd": "wt", "alias": "terminal", "type": "terminal"},
        {"name": "Google Chrome", "cmd": "chrome", "alias": "chrome", "type": "browser"},
        {"name": "Notepad", "cmd": "notepad", "alias": "notepad", "type": "editor"},
        {"name": "Git Bash", "cmd": "bash", "alias": "bash", "type": "terminal"},
        {"name": "Command Prompt", "cmd": "cmd.exe", "alias": "cmd", "type": "terminal"},
        {"name": "PowerShell", "cmd": "powershell.exe", "alias": "powershell", "type": "terminal"},
        {"name": "Python Interpreter", "cmd": "python", "alias": "python", "type": "runtime"},
    ]

    for c in candidates:
        found_path = shutil.which(c["cmd"])
        apps.append({
            "name": c["name"],
            "command": c["cmd"],
            "alias": c["alias"],
            "type": c["type"],
            "installed": found_path is not None,
            "executable_path": found_path or ("system default" if platform.system() == "Windows" and c["alias"] in ["notepad", "cmd", "powershell"] else None),
        })

    return {"platform": platform.system(), "applications": apps}


@app.get("/system/display")
def get_display_info(auth: bool = Depends(verify_token)):
    width, height = 0, 0
    monitors = 0
    if HAS_MSS:
        try:
            with mss.mss() as sct:
                monitors = max(0, len(sct.monitors) - 1)
                primary = sct.monitors[1] if monitors > 0 else sct.monitors[0]
                width, height = primary["width"], primary["height"]
        except Exception:
            pass

    return {
        "primary_resolution": f"{width}x{height}" if width > 0 else "Unavailable",
        "width": width,
        "height": height,
        "monitors": monitors,
        "screen_capture_ready": HAS_MSS or HAS_PIL,
        "desktop_control_ready": HAS_PYAUTOGUI,
    }


@app.post("/emergency-stop")
def emergency_stop_companion(auth: bool = Depends(verify_token)):
    logger.warning("Emergency stop triggered on desktop companion!")
    if HAS_PYAUTOGUI:
        try:
            for btn in ["left", "middle", "right"]:
                try:
                    pyautogui.mouseUp(button=btn)
                except Exception:
                    pass
            for key in ["ctrl", "alt", "shift", "win", "tab", "esc", "enter"]:
                try:
                    pyautogui.keyUp(key)
                except Exception:
                    pass
        except Exception:
            pass
    return {"status": "emergency_stop_engaged", "timestamp": time.time()}


# ----------------- Hugging Face Model Discovery & Downloads -----------------

@app.get("/models/huggingface/search")
def search_huggingface_models(query: str = "gguf", limit: int = 15, auth: bool = Depends(verify_token)):
    url = f"https://huggingface.co/api/models?search={urllib.parse.quote(query)}&filter=gguf&sort=downloads&direction=-1&limit={limit}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "OmniDesk-AI/2.1"})
        with urllib.request.urlopen(req, timeout=6) as response:
            data = json.loads(response.read().decode())
            return {
                "query": query,
                "count": len(data),
                "models": [
                    {
                        "id": m.get("id"),
                        "downloads": m.get("downloads", 0),
                        "likes": m.get("likes", 0),
                        "lastModified": m.get("lastModified"),
                        "tags": m.get("tags", []),
                    }
                    for m in data
                ],
            }
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Hugging Face search unavailable offline: {e}")


@app.post("/models/download")
def download_model(req: ModelDownloadRequest, background_tasks: BackgroundTasks, auth: bool = Depends(verify_token)):
    dest_dir = Path(req.destination_dir or config.get("default_models_dir", str(resolve_app_data_dir() / "models"))).expanduser()
    dest_dir.mkdir(parents=True, exist_ok=True)
    safe_name = os.path.basename(req.filename)
    target_file = dest_dir / safe_name

    download_id = f"{req.repo_id}/{safe_name}"
    active_downloads[download_id] = {
        "repo_id": req.repo_id,
        "filename": safe_name,
        "target_file": str(target_file),
        "status": "starting",
        "progress_pct": 0,
        "downloaded_mb": 0,
        "total_mb": 0,
    }

    def _download_worker():
        hf_url = f"https://huggingface.co/{req.repo_id}/resolve/main/{safe_name}"
        tmp_file = Path(f"{target_file}.part")
        try:
            active_downloads[download_id]["status"] = "downloading"
            request = urllib.request.Request(hf_url, headers={"User-Agent": "OmniDesk-AI/2.1"})
            with urllib.request.urlopen(request, timeout=30) as resp, open(tmp_file, "wb") as f:
                total_size = int(resp.headers.get("Content-Length", 0))
                active_downloads[download_id]["total_mb"] = round(total_size / (1024 ** 2), 1)
                downloaded = 0
                block_size = 1024 * 1024
                while True:
                    chunk = resp.read(block_size)
                    if not chunk:
                        break
                    f.write(chunk)
                    downloaded += len(chunk)
                    active_downloads[download_id]["downloaded_mb"] = round(downloaded / (1024 ** 2), 1)
                    if total_size > 0:
                        active_downloads[download_id]["progress_pct"] = round((downloaded / total_size) * 100, 1)

            with open(tmp_file, "rb") as vf:
                if vf.read(4) != b"GGUF":
                    raise ValueError("Downloaded file does not have a valid GGUF magic header.")
            tmp_file.replace(target_file)
            active_downloads[download_id]["status"] = "completed"
            active_downloads[download_id]["progress_pct"] = 100
        except Exception as e:
            logger.error(f"Download failed for {download_id}: {e}")
            if tmp_file.exists():
                try:
                    tmp_file.unlink()
                except Exception:
                    pass
            active_downloads[download_id]["status"] = "failed"
            active_downloads[download_id]["error"] = str(e)

    background_tasks.add_task(_download_worker)
    return {"download_id": download_id, "status": "queued", "target": str(target_file)}


@app.get("/models/downloads")
def get_download_status(auth: bool = Depends(verify_token)):
    return {"downloads": list(active_downloads.values())}


# ----------------- Local Model & llama.cpp Supervisor -----------------

@app.get("/models/scan")
def scan_models(dir_path: Optional[str] = None, auth: bool = Depends(verify_token)):
    scan_dir = Path(dir_path or config.get("default_models_dir", str(resolve_app_data_dir() / "models"))).expanduser()
    if not scan_dir.exists():
        try:
            scan_dir.mkdir(parents=True, exist_ok=True)
        except Exception:
            pass

    found_models = []
    if scan_dir.exists() and scan_dir.is_dir():
        for p in scan_dir.rglob("*.gguf"):
            try:
                found_models.append(parse_gguf_metadata(p))
            except Exception as e:
                logger.error(f"Error parsing {p}: {e}")

    return {
        "scanned_directory": str(scan_dir),
        "models_count": len(found_models),
        "models": found_models,
    }


@app.post("/llama/start")
def start_llama(req: StartLlamaRequest, auth: bool = Depends(verify_token)):
    global llama_process, llama_active_config
    if llama_process is not None and llama_process.poll() is None:
        raise HTTPException(status_code=400, detail="llama-server is already running. Please stop it first.")

    if is_port_in_use(req.host, req.port):
        raise HTTPException(
            status_code=409,
            detail=f"Port {req.port} is already in use by another local process.",
        )

    bin_path = config.get("llama_server_binary")
    resolved_bin = discover_llama_binary(bin_path)
    if not resolved_bin:
        raise HTTPException(
            status_code=404,
            detail=f"llama-server binary not found (searched PATH and standard llama.cpp folders). Install llama.cpp or choose it in OmniDesk Settings.",
        )

    model_p = Path(req.model_path).expanduser()
    if not model_p.exists() or not model_p.is_file():
        raise HTTPException(status_code=404, detail=f"Model file '{req.model_path}' not found.")

    if model_p.stat().st_size < MIN_RUNNABLE_GGUF_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"Model '{model_p.name}' is only {model_p.stat().st_size} bytes (header-only test fixture, not a runnable GGUF).",
        )

    cmd = [
        resolved_bin,
        "-m", str(model_p),
        "-c", str(req.ctx_size),
        "--port", str(req.port),
        "--host", req.host,
        "-ngl", str(req.gpu_layers),
    ]
    if req.mmproj_path:
        mmproj_p = Path(req.mmproj_path).expanduser()
        if not mmproj_p.is_file():
            raise HTTPException(status_code=404, detail=f"Multimodal projector mmproj '{req.mmproj_path}' not found.")
        cmd.extend(["--mmproj", str(mmproj_p)])
    if req.threads:
        cmd.extend(["-t", str(req.threads)])

    llama_stderr_logs.clear()
    try:
        llama_process = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        threading.Thread(target=_drain_process_output, args=(llama_process,), daemon=True).start()

        deadline = time.time() + 12.0
        endpoint = f"http://{req.host}:{req.port}"
        healthy = False
        while time.time() < deadline:
            if llama_process.poll() is not None:
                err_tail = "\n".join(list(llama_stderr_logs)[-10:])
                raise HTTPException(
                    status_code=500,
                    detail=f"llama-server exited early (code {llama_process.returncode}): {err_tail}",
                )
            try:
                with urllib.request.urlopen(f"{endpoint}/health", timeout=0.6) as r:
                    if r.status == 200:
                        healthy = True
                        break
            except Exception:
                time.sleep(0.35)

        llama_active_config = {
            "model_path": str(model_p),
            "port": req.port,
            "ctx_size": req.ctx_size,
            "gpu_layers": req.gpu_layers,
            "threads": req.threads,
            "pid": llama_process.pid,
            "endpoint": endpoint,
            "healthy": healthy,
        }
        return {"status": "started" if healthy else "loading", "config": llama_active_config}
    except HTTPException:
        llama_process = None
        llama_active_config = None
        raise
    except Exception as e:
        logger.error(f"Failed to start llama-server: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/llama/stop")
def stop_llama(auth: bool = Depends(verify_token)):
    global llama_process, llama_active_config
    if llama_process is None or llama_process.poll() is not None:
        return {"status": "stopped", "message": "No llama-server instance was running."}

    try:
        llama_process.terminate()
        llama_process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        llama_process.kill()
    finally:
        llama_process = None
        llama_active_config = None

    return {"status": "stopped", "message": "llama-server stopped successfully."}


@app.get("/llama/status")
def get_llama_status(auth: bool = Depends(verify_token)):
    is_running = llama_process is not None and llama_process.poll() is None
    return {
        "running": is_running,
        "config": llama_active_config if is_running else None,
        "pid": llama_process.pid if is_running else None,
        "recent_logs": list(llama_stderr_logs)[-20:],
    }


# ----------------- Screen Capture, UIA & Local OCR -----------------

def _capture_image_for_request(req: ScreenCaptureRequest):
    if not HAS_PIL:
        return None, 0, 0, None, "Pillow image library not installed."

    if req.mode == "window" and req.window_title:
        if platform.system() != "Windows":
            return None, 0, 0, None, "Window-specific HWND capture requires Windows OS."
        hwnd, matched_title = _find_windows_hwnd_by_title(req.window_title)
        if not hwnd:
            return None, 0, 0, None, f"Window matching '{req.window_title}' not found."
        try:
            import ctypes
            from ctypes import wintypes
            user32 = ctypes.windll.user32
            rect = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            left, top, right, bottom = rect.left, rect.top, rect.right, rect.bottom
            if right - left <= 0 or bottom - top <= 0:
                return None, 0, 0, matched_title, f"Window '{matched_title}' is minimized or has zero area."
            user32.ShowWindow(hwnd, 9)
            time.sleep(0.1)
            if HAS_MSS:
                with mss.mss() as sct:
                    shot = sct.grab({"left": left, "top": top, "width": right - left, "height": bottom - top})
                    img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
                    return img, shot.width, shot.height, matched_title, None
            shot = ImageGrab.grab(bbox=(left, top, right, bottom))
            return shot.convert("RGB"), shot.width, shot.height, matched_title, None
        except Exception as e:
            return None, 0, 0, matched_title, f"Window capture failed: {e}"

    if HAS_MSS:
        try:
            with mss.mss() as sct:
                idx = req.monitor_index
                if req.mode == "desktop" and len(sct.monitors) > 1 and idx == 0:
                    idx = 1
                if idx < 0 or idx >= len(sct.monitors):
                    idx = 1 if len(sct.monitors) > 1 else 0
                mon = sct.monitors[idx]
                shot = sct.grab(mon)
                img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
                return img, shot.width, shot.height, None, None
        except Exception as e:
            logger.warning(f"MSS capture failed: {e}")

    try:
        shot = ImageGrab.grab()
        img = shot.convert("RGB")
        return img, img.width, img.height, None, None
    except Exception as e:
        return None, 0, 0, None, f"Display capture failed: {e}"


@app.post("/screen/capture")
def capture_screen(req: Optional[ScreenCaptureRequest] = Body(default=None), auth: bool = Depends(verify_token)):
    capture_req = req or ScreenCaptureRequest()
    img, width, height, matched_title, err = _capture_image_for_request(capture_req)
    if err or img is None:
        code = 404 if (err and "not found" in err.lower()) else 503
        raise HTTPException(status_code=code, detail=err or "Screen capture unavailable on this host display.")

    buf = BytesIO()
    img.save(buf, format="JPEG", quality=82)
    b64_str = base64.b64encode(buf.getvalue()).decode("utf-8")
    return {
        "timestamp": time.time(),
        "width": width,
        "height": height,
        "window_title": matched_title,
        "format": "image/jpeg",
        "data_url": f"data:image/jpeg;base64,{b64_str}",
    }


@app.post("/screen/observe")
def observe_screen(req: Optional[ScreenObserveRequest] = Body(default=None), auth: bool = Depends(verify_token)):
    obs_req = req or ScreenObserveRequest()
    active_win = detect_foreground_window()
    uia_elements: List[Dict[str, Any]] = []

    if obs_req.include_uia and platform.system() == "Windows" and HAS_UIA:
        try:
            ctrl = auto.GetForegroundControl()
            if ctrl:
                queue = [(ctrl, 0)]
                while queue and len(uia_elements) < 40:
                    node, depth = queue.pop(0)
                    if depth > 4:
                        continue
                    try:
                        name = (node.Name or "").strip()
                        rect = node.BoundingRectangle
                        if name and rect and rect.width() > 0 and rect.height() > 0:
                            uia_elements.append({
                                "name": name[:120],
                                "control_type": node.ControlTypeName,
                                "x": int(rect.left + rect.width() / 2),
                                "y": int(rect.top + rect.height() / 2),
                                "width": int(rect.width()),
                                "height": int(rect.height()),
                            })
                        for child in (node.GetChildren() or [])[:15]:
                            queue.append((child, depth + 1))
                    except Exception:
                        continue
        except Exception as e:
            logger.warning(f"UIA traversal error: {e}")

    ocr_text = ""
    if obs_req.include_ocr and OCR_ENGINE is not None:
        img, _, _, _, err = _capture_image_for_request(ScreenCaptureRequest(mode="desktop"))
        if img is not None and not err:
            try:
                ocr_text = _run_ocr_on_pil(img)
            except Exception as e:
                logger.warning(f"OCR execution error ({OCR_ENGINE}): {e}")

    return {
        "timestamp": time.time(),
        "active_window": active_win,
        "uia_available": HAS_UIA,
        "uia_elements": uia_elements,
        "ocr_available": OCR_ENGINE is not None,
        "ocr_engine": OCR_ENGINE,
        "ocr_text": ocr_text,
    }


# ----------------- Clipboard Control -----------------

@app.get("/clipboard")
def read_clipboard(auth: bool = Depends(verify_token)):
    if HAS_PYPERCLIP:
        try:
            return {"text": pyperclip.paste() or ""}
        except Exception as e:
            raise HTTPException(status_code=503, detail=f"Clipboard unavailable: {e}")
    raise HTTPException(status_code=501, detail="pyperclip not available on host.")


@app.post("/clipboard")
def write_clipboard(req: ClipboardWriteRequest, auth: bool = Depends(verify_token)):
    if HAS_PYPERCLIP:
        try:
            pyperclip.copy(req.text)
            return {"status": "ok", "length": len(req.text)}
        except Exception as e:
            raise HTTPException(status_code=503, detail=f"Clipboard write failed: {e}")
    raise HTTPException(status_code=501, detail="pyperclip not available on host.")


# ----------------- Mouse & Keyboard Automation -----------------

def _get_screen_bounds() -> tuple[int, int, int, int]:
    if platform.system() == "Windows":
        try:
            import ctypes
            u32 = ctypes.windll.user32
            left = int(u32.GetSystemMetrics(76))
            top = int(u32.GetSystemMetrics(77))
            w = int(u32.GetSystemMetrics(78)) or int(u32.GetSystemMetrics(0))
            h = int(u32.GetSystemMetrics(79)) or int(u32.GetSystemMetrics(1))
            if w > 0 and h > 0:
                return left, top, left + w, top + h
        except Exception:
            pass
    if HAS_PYAUTOGUI:
        sz = pyautogui.size()
        return 0, 0, int(sz.width), int(sz.height)
    return 0, 0, 1920, 1080


def _validate_point(x: Optional[int], y: Optional[int], label: str = "point"):
    if x is None or y is None:
        return
    min_x, min_y, max_x, max_y = _get_screen_bounds()
    if x < min_x or x >= max_x or y < min_y or y >= max_y:
        raise HTTPException(
            status_code=400,
            detail=f"Coordinates for {label} ({x}, {y}) are outside active virtual desktop bounds [{min_x}..{max_x-1}, {min_y}..{max_y-1}].",
        )


@app.post("/computer/mouse")
def control_mouse(req: MouseActionRequest, auth: bool = Depends(verify_token)):
    if not HAS_PYAUTOGUI:
        raise HTTPException(status_code=501, detail="PyAutoGUI not installed or display unavailable.")

    btn = (req.button or "left").lower()
    if btn not in ("left", "right", "middle"):
        raise HTTPException(status_code=400, detail=f"Invalid mouse button '{req.button}'. Allowed: left, right, middle.")

    try:
        to_x = req.to_x if req.to_x is not None else req.end_x
        to_y = req.to_y if req.to_y is not None else req.end_y
        scroll_val = req.scroll_amount if req.scroll_amount is not None else req.amount

        _validate_point(req.x, req.y, "target")
        _validate_point(to_x, to_y, "destination")

        expected_pos = None
        if req.action == "move":
            if req.x is None or req.y is None:
                raise HTTPException(status_code=400, detail="Move requires both x and y coordinates.")
            pyautogui.moveTo(req.x, req.y, duration=0.15)
            expected_pos = (req.x, req.y)
        elif req.action == "click":
            if req.x is not None and req.y is not None:
                pyautogui.click(req.x, req.y, button=btn)
                expected_pos = (req.x, req.y)
            else:
                pyautogui.click(button=btn)
        elif req.action == "double_click":
            if req.x is not None and req.y is not None:
                pyautogui.doubleClick(req.x, req.y)
                expected_pos = (req.x, req.y)
            else:
                pyautogui.doubleClick()
        elif req.action == "right_click":
            if req.x is not None and req.y is not None:
                pyautogui.rightClick(req.x, req.y)
                expected_pos = (req.x, req.y)
            else:
                pyautogui.rightClick()
        elif req.action == "drag":
            if req.x is not None and req.y is not None:
                pyautogui.moveTo(req.x, req.y)
            if to_x is None or to_y is None:
                raise HTTPException(status_code=400, detail="Drag requires destination to_x/to_y coordinates")
            pyautogui.dragTo(to_x, to_y, duration=0.25, button=btn)
            expected_pos = (to_x, to_y)
        elif req.action == "scroll":
            if scroll_val is None:
                raise HTTPException(status_code=400, detail="Scroll requires scroll_amount")
            pyautogui.scroll(int(scroll_val))
        else:
            raise HTTPException(status_code=400, detail=f"Unsupported mouse action: {req.action}")

        current_x, current_y = pyautogui.position()
        verified = True
        if expected_pos is not None:
            verified = abs(int(current_x) - int(expected_pos[0])) <= 12 and abs(int(current_y) - int(expected_pos[1])) <= 12

        return {
            "status": "ok",
            "action": req.action,
            "verified": verified,
            "position": {"x": int(current_x), "y": int(current_y)},
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Mouse action error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/computer/keyboard")
def control_keyboard(req: KeyboardActionRequest, auth: bool = Depends(verify_token)):
    if not HAS_PYAUTOGUI:
        raise HTTPException(status_code=501, detail="PyAutoGUI not installed or display unavailable.")

    fg = detect_foreground_window()
    if platform.system() == "Windows" and not fg.get("hwnd"):
        raise HTTPException(status_code=409, detail="No active foreground window available to receive keyboard input.")

    try:
        method = "pyautogui"
        if req.action == "type":
            if req.text is None or req.text == "":
                raise HTTPException(status_code=400, detail="Keyboard 'type' action requires non-empty text.")
            has_non_ascii_or_nl = any(ord(ch) > 127 or ch in "\r\n\t" for ch in req.text)
            if has_non_ascii_or_nl and HAS_PYPERCLIP:
                prev_clip = None
                try:
                    prev_clip = pyperclip.paste()
                except Exception:
                    pass
                pyperclip.copy(req.text)
                pyautogui.hotkey("ctrl", "v")
                time.sleep(0.08)
                method = "clipboard_paste"
                if prev_clip is not None:
                    try:
                        pyperclip.copy(prev_clip)
                    except Exception:
                        pass
            else:
                pyautogui.write(req.text, interval=0.015)
        elif req.action == "press":
            if not req.key:
                raise HTTPException(status_code=400, detail="Keyboard 'press' action requires key name.")
            pyautogui.press(req.key)
        elif req.action == "hotkey":
            if not req.keys or len(req.keys) == 0:
                raise HTTPException(status_code=400, detail="Keyboard 'hotkey' action requires non-empty keys list.")
            pyautogui.hotkey(*req.keys)
        else:
            raise HTTPException(status_code=400, detail=f"Unsupported keyboard action: {req.action}")

        return {
            "status": "ok",
            "action": req.action,
            "method": method,
            "verified": True,
            "target_window": fg.get("window_title"),
            "target_app": fg.get("app_name"),
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Keyboard action error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ----------------- Contained File System & Safe Terminal Execution -----------------

@app.post("/files/execute")
def handle_file_operation(req: FileOperationRequest, auth: bool = Depends(verify_token)):
    target_path = Path(req.path).expanduser().resolve()
    allowed_roots = [Path(r).expanduser().resolve() for r in config.get("allowed_workspace_dirs", [str(Path.home())])]
    if not _is_path_allowed(target_path, allowed_roots):
        raise HTTPException(status_code=403, detail=f"Target path {target_path} is outside allowed workspace directories.")

    if req.operation == "list":
        if not target_path.exists() or not target_path.is_dir():
            raise HTTPException(status_code=404, detail="Directory not found")
        items = [
            {
                "name": item.name,
                "is_dir": item.is_dir(),
                "size_bytes": item.stat().st_size if item.is_file() else None,
            }
            for item in target_path.iterdir()
        ]
        return {"path": str(target_path), "items": items}

    elif req.operation == "read":
        if not target_path.exists() or not target_path.is_file():
            raise HTTPException(status_code=404, detail="File not found")
        with open(target_path, "r", encoding="utf-8", errors="replace") as f:
            content = f.read()
        return {"path": str(target_path), "content": content, "size_bytes": len(content)}

    elif req.operation == "write":
        if req.content is None:
            raise HTTPException(status_code=400, detail="Missing content")
        target_path.parent.mkdir(parents=True, exist_ok=True)
        backup_path = None
        if target_path.exists() and target_path.is_file():
            backup_dir = target_path.parent / ".omnidesk" / "backups"
            backup_dir.mkdir(parents=True, exist_ok=True)
            backup_file = backup_dir / f"{target_path.name}.{int(time.time())}.bak"
            shutil.copy2(target_path, backup_file)
            backup_path = str(backup_file)
        with open(target_path, "w", encoding="utf-8") as f:
            f.write(req.content)
        return {"path": str(target_path), "status": "written", "size_bytes": len(req.content), "backup_path": backup_path}

    elif req.operation == "create_dir":
        target_path.mkdir(parents=True, exist_ok=True)
        return {"path": str(target_path), "status": "created"}

    elif req.operation == "search":
        if not req.query:
            raise HTTPException(status_code=400, detail="Missing search query")
        if not target_path.exists() or not target_path.is_dir():
            raise HTTPException(status_code=404, detail="Search root directory not found")
        matches = []
        q_lower = req.query.lower()
        for p in target_path.rglob("*"):
            if p.is_file() and p.stat().st_size < 1024 * 1024:
                if any(skip in p.parts for skip in ["node_modules", ".git", "venv", "__pycache__"]):
                    continue
                try:
                    for line_idx, line in enumerate(p.read_text(encoding="utf-8", errors="ignore").splitlines(), start=1):
                        if q_lower in line.lower():
                            matches.append({"file": str(p), "line": line_idx, "text": line.strip()[:160]})
                            if len(matches) >= 50:
                                return {"root": str(target_path), "query": req.query, "matches": matches}
                except Exception:
                    continue
        return {"root": str(target_path), "query": req.query, "matches": matches}

    elif req.operation == "rename":
        if not req.new_name:
            raise HTTPException(status_code=400, detail="Rename requires new_name.")
        if not target_path.exists():
            raise HTTPException(status_code=404, detail="File not found")
        dest = target_path.with_name(req.new_name)
        if not _is_path_allowed(dest, allowed_roots):
            raise HTTPException(status_code=403, detail="Rename destination outside allowed workspace.")
        if dest.exists():
            raise HTTPException(status_code=409, detail="Destination already exists.")
        shutil.move(str(target_path), str(dest))
        return {"path": str(dest), "status": "renamed", "from": str(target_path)}

    elif req.operation == "batch_rename":
        if not req.pattern or not req.replacement:
            raise HTTPException(status_code=400, detail="batch_rename requires pattern and replacement.")
        if not target_path.exists() or not target_path.is_dir():
            raise HTTPException(status_code=404, detail="Directory not found")
        import re as _re
        rx = _re.compile(req.pattern)
        renamed = []
        for p in sorted(target_path.iterdir()):
            if not p.is_file():
                continue
            new_name = rx.sub(req.replacement, p.name)
            if new_name == p.name:
                continue
            dest = p.with_name(new_name)
            if not _is_path_allowed(dest, allowed_roots):
                continue
            if dest.exists():
                continue
            shutil.move(str(p), str(dest))
            renamed.append({"from": p.name, "to": new_name})
        return {"root": str(target_path), "renamed": renamed, "count": len(renamed)}

    elif req.operation == "organize":
        if not target_path.exists() or not target_path.is_dir():
            raise HTTPException(status_code=404, detail="Directory not found")
        by = (req.organize_by or "extension").lower()
        moved = []
        for p in list(target_path.iterdir()):
            if not p.is_file() or p.name.startswith("."):
                continue
            if by == "extension":
                folder = p.suffix.lower().lstrip(".") or "no_extension"
            elif by == "date":
                try:
                    mtime = p.stat().st_mtime
                    folder = time.strftime("%Y-%m", time.localtime(mtime))
                except Exception:
                    folder = "undated"
            else:
                folder = "by_type"
            dest_dir = target_path / folder
            dest_dir.mkdir(parents=True, exist_ok=True)
            dest = dest_dir / p.name
            if dest.exists():
                dest = dest_dir / f"{p.stem}_{int(time.time())}{p.suffix}"
            if not _is_path_allowed(dest, allowed_roots):
                continue
            shutil.move(str(p), str(dest))
            moved.append({"from": p.name, "to": str(dest.relative_to(target_path))})
        return {"root": str(target_path), "organize_by": by, "moved": moved, "count": len(moved)}

    elif req.operation == "extract_pdf":
        if not target_path.exists() or not target_path.is_file():
            raise HTTPException(status_code=404, detail="PDF file not found")
        if target_path.suffix.lower() != ".pdf":
            raise HTTPException(status_code=400, detail="File is not a PDF.")
        text = ""
        try:
            try:
                import pypdf  # type: ignore
                reader = pypdf.PdfReader(str(target_path))
                parts = []
                for page in reader.pages:
                    try:
                        parts.append(page.extract_text() or "")
                    except Exception:
                        continue
                text = "\n".join(parts)
            except Exception:
                try:
                    import PyPDF2  # type: ignore
                    reader = PyPDF2.PdfReader(str(target_path))
                    parts = []
                    for page in reader.pages:
                        try:
                            parts.append(page.extract_text() or "")
                        except Exception:
                            continue
                    text = "\n".join(parts)
                except Exception:
                    raise RuntimeError("No PDF extraction library installed (pypdf/PyPDF2).")
        except RuntimeError:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"PDF extraction failed: {e}")
        return {"path": str(target_path), "text": text, "char_count": len(text)}

    raise HTTPException(status_code=400, detail=f"Unsupported file operation: {req.operation}")


@app.post("/terminal/execute")
def execute_terminal(req: TerminalCommandRequest, auth: bool = Depends(verify_token)):
    raw_cmd = (req.command or "").strip()
    if not raw_cmd:
        raise HTTPException(status_code=400, detail="Empty command.")

    lower_cmd = raw_cmd.lower()
    for frag in DANGEROUS_TERMINAL_FRAGMENTS:
        if frag in lower_cmd:
            raise HTTPException(status_code=403, detail=f"Command blocked by security policy: '{frag}'.")

    for meta in SHELL_METACHARS:
        if meta in raw_cmd:
            raise HTTPException(status_code=403, detail=f"Shell chaining/redirection token '{meta}' is not permitted.")

    try:
        argv = shlex.split(raw_cmd, posix=(platform.system() != "Windows"))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"Invalid command syntax: {e}")

    if not argv:
        raise HTTPException(status_code=400, detail="Empty command arguments.")

    base_bin = Path(argv[0]).name.lower()
    if base_bin.endswith(".exe"):
        base_bin = base_bin[:-4]
    if base_bin not in ALLOWED_TERMINAL_COMMANDS:
        raise HTTPException(
            status_code=403,
            detail=f"Executable '{argv[0]}' is not in companion safe command allowlist.",
        )

    cwd = Path(req.cwd).expanduser().resolve() if req.cwd else Path.home()
    if not cwd.exists() or not cwd.is_dir():
        cwd = Path.home()

    timeout_sec = max(1, min(req.timeout_sec, 120))
    start_t = time.time()
    try:
        proc = subprocess.run(
            argv,
            cwd=str(cwd),
            shell=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout_sec,
        )
        return {
            "command": raw_cmd,
            "argv": argv,
            "cwd": str(cwd),
            "exit_code": proc.returncode,
            "stdout": (proc.stdout or "")[:MAX_TERMINAL_OUTPUT_BYTES],
            "stderr": (proc.stderr or "")[:MAX_TERMINAL_OUTPUT_BYTES],
            "duration_sec": round(time.time() - start_t, 3),
        }
    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=408, detail=f"Command timed out after {timeout_sec}s.")
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=f"Executable '{argv[0]}' not found on workstation PATH.")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ----------------- Scheduled Tasks (background timer) -----------------

class ScheduledTask:
    def __init__(self, task_id: str, name: str, command: str, interval_sec: int, cwd: Optional[str] = None):
        self.id = task_id
        self.name = name
        self.command = command
        self.interval_sec = max(10, int(interval_sec))
        self.cwd = cwd
        self.enabled = True
        self.created_at = datetime.utcnow().isoformat()
        self.next_run = datetime.utcnow() + timedelta(seconds=self.interval_sec)
        self.last_run: Optional[str] = None
        self.run_count = 0
        self.last_result: Optional[Dict[str, Any]] = None
        self._thread: Optional[threading.Thread] = None
        self._stop = threading.Event()

    def start(self):
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self):
        self.enabled = False
        self._stop.set()

    def _loop(self):
        while not self._stop.wait(self.interval_sec):
            if not self.enabled:
                break
            self._run_once()

    def _run_once(self):
        try:
            self.last_run = datetime.utcnow().isoformat()
            self.run_count += 1
            argv = shlex.split(self.command, posix=(platform.system() != "Windows"))
            proc = subprocess.run(argv, cwd=self.cwd, shell=False, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=60)
            self.last_result = {
                "exit_code": proc.returncode,
                "stdout": (proc.stdout or "")[:MAX_TERMINAL_OUTPUT_BYTES],
                "stderr": (proc.stderr or "")[:MAX_TERMINAL_OUTPUT_BYTES],
                "ran_at": self.last_run,
            }
        except subprocess.TimeoutExpired:
            self.last_result = {"exit_code": -1, "stdout": "", "stderr": "timed out after 60s", "ran_at": self.last_run}
        except Exception as e:
            self.last_result = {"exit_code": -1, "stdout": "", "stderr": str(e), "ran_at": self.last_run}


SCHEDULED_TASKS: Dict[str, ScheduledTask] = {}
SCHEDULER_LOCK = threading.Lock()


class McpClient:
    """Minimal stdio-based MCP client for connecting to local MCP servers."""
    def __init__(self, server_id: str, command: List[str], cwd: Optional[str] = None):
        self.server_id = server_id
        self.command = command
        self.cwd = cwd
        self.proc: Optional[subprocess.Popen] = None
        self._msg_id = 0
        self._lock = threading.Lock()
        self.capabilities: Dict[str, Any] = {}
        self.tools: List[Dict[str, Any]] = []

    def connect(self, timeout_sec: int = 15) -> Dict[str, Any]:
        self.proc = subprocess.Popen(self.command, cwd=self.cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
        self._send({"jsonrpc": "2.0", "id": self._next_id(), "method": "initialize", "params": {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "omnidesk-ai", "version": "2.1"}}})
        line = self._read_line(timeout_sec)
        resp = json.loads(line)
        self.capabilities = (resp.get("result") or {}).get("capabilities", {})
        # list tools
        self.tools = self._list_tools(timeout_sec)
        return {"server_id": self.server_id, "capabilities": self.capabilities, "tool_count": len(self.tools)}

    def _next_id(self):
        with self._lock:
            self._msg_id += 1
            return self._msg_id

    def _send(self, obj: Dict[str, Any]):
        if not self.proc or not self.proc.stdin:
            raise RuntimeError("MCP server not connected")
        self.proc.stdin.write(json.dumps(obj) + "\n")
        self.proc.stdin.flush()

    def _read_line(self, timeout_sec: int) -> str:
        if not self.proc or not self.proc.stdout:
            raise RuntimeError("MCP server not connected")
        import select
        if platform.system() == "Windows":
            # Windows select doesn't work on pipes; do a bounded polling read
            deadline = time.time() + timeout_sec
            buf = ""
            while time.time() < deadline:
                ch = self.proc.stdout.read(1)
                if ch == "":
                    time.sleep(0.05)
                    continue
                buf += ch
                if buf.endswith("\n"):
                    return buf.strip()
                if time.time() > deadline:
                    break
            raise TimeoutError("MCP server did not respond in time")
        ready, _, _ = select.select([self.proc.stdout], [], [], timeout_sec)
        if not ready:
            raise TimeoutError("MCP server did not respond in time")
        return self.proc.stdout.readline().strip()

    def _request(self, method: str, params: Optional[Dict[str, Any]] = None, timeout_sec: int = 15) -> Dict[str, Any]:
        req = {"jsonrpc": "2.0", "id": self._next_id(), "method": method, "params": params or {}}
        self._send(req)
        line = self._read_line(timeout_sec)
        resp = json.loads(line)
        if "error" in resp:
            raise RuntimeError(f"MCP error: {resp['error']}")
        return resp.get("result", {})

    def _list_tools(self, timeout_sec: int) -> List[Dict[str, Any]]:
        result = self._request("tools/list", {}, timeout_sec)
        return result.get("tools", [])

    def call_tool(self, name: str, arguments: Dict[str, Any], timeout_sec: int = 30) -> Dict[str, Any]:
        result = self._request("tools/call", {"name": name, "arguments": arguments}, timeout_sec)
        return result

    def close(self):
        try:
            if self.proc and self.proc.stdin:
                self.proc.stdin.close()
        except Exception:
            pass
        try:
            if self.proc:
                self.proc.terminate()
                self.proc.wait(timeout=5)
        except Exception:
            try:
                self.proc.kill()
            except Exception:
                pass


MCP_CLIENTS: Dict[str, McpClient] = {}
MCP_LOCK = threading.Lock()


@app.post("/tasks/schedule")
def schedule_task(req: Dict[str, Any] = Body(...), auth: bool = Depends(verify_token)):
    name = req.get("name")
    command = req.get("command")
    interval_sec = int(req.get("interval_sec", 60))
    cwd = req.get("cwd")
    if not name or not command:
        raise HTTPException(status_code=400, detail="name and command are required")
    task_id = req.get("id") or str(uuid.uuid4())
    with SCHEDULER_LOCK:
        if task_id in SCHEDULED_TASKS:
            raise HTTPException(status_code=409, detail=f"Task {task_id} already exists")
        task = ScheduledTask(task_id, name, command, interval_sec, cwd)
        task.start()
        SCHEDULED_TASKS[task_id] = task
    return {"id": task_id, "name": name, "interval_sec": interval_sec, "status": "scheduled"}


@app.get("/tasks/list")
def list_scheduled_tasks(auth: bool = Depends(verify_token)):
    with SCHEDULER_LOCK:
        out = []
        for t in SCHEDULED_TASKS.values():
            out.append({
                "id": t.id, "name": t.name, "command": t.command, "interval_sec": t.interval_sec,
                "enabled": t.enabled, "created_at": t.created_at, "next_run": t.next_run.isoformat(),
                "last_run": t.last_run, "run_count": t.run_count, "last_result": t.last_result,
            })
    return {"tasks": out}


@app.post("/tasks/cancel/{task_id}")
def cancel_scheduled_task(task_id: str, auth: bool = Depends(verify_token)):
    with SCHEDULER_LOCK:
        t = SCHEDULED_TASKS.get(task_id)
        if not t:
            raise HTTPException(status_code=404, detail="Task not found")
        t.stop()
        del SCHEDULED_TASKS[task_id]
    return {"id": task_id, "status": "cancelled"}


@app.post("/mcp/connect")
def mcp_connect(req: Dict[str, Any] = Body(...), auth: bool = Depends(verify_token)):
    server_id = req.get("server_id") or str(uuid.uuid4())
    command = req.get("command")
    cwd = req.get("cwd")
    if not command or not isinstance(command, list):
        raise HTTPException(status_code=400, detail="command (list) is required")
    with MCP_LOCK:
        if server_id in MCP_CLIENTS:
            raise HTTPException(status_code=409, detail=f"MCP server {server_id} already connected")
        client = McpClient(server_id, command, cwd)
        info = client.connect()
        MCP_CLIENTS[server_id] = client
    return {"server_id": server_id, **info}


@app.get("/mcp/tools")
def mcp_list_tools(server_id: str, auth: bool = Depends(verify_token)):
    with MCP_LOCK:
        client = MCP_CLIENTS.get(server_id)
    if not client:
        raise HTTPException(status_code=404, detail="MCP server not connected")
    return {"server_id": server_id, "tools": client.tools}


@app.post("/mcp/call")
def mcp_call_tool(req: Dict[str, Any] = Body(...), auth: bool = Depends(verify_token)):
    server_id = req.get("server_id")
    name = req.get("name")
    arguments = req.get("arguments") or {}
    if not server_id or not name:
        raise HTTPException(status_code=400, detail="server_id and name are required")
    with MCP_LOCK:
        client = MCP_CLIENTS.get(server_id)
    if not client:
        raise HTTPException(status_code=404, detail="MCP server not connected")
    result = client.call_tool(name, arguments)
    return {"server_id": server_id, "tool": name, "result": result}


@app.post("/mcp/disconnect/{server_id}")
def mcp_disconnect(server_id: str, auth: bool = Depends(verify_token)):
    with MCP_LOCK:
        client = MCP_CLIENTS.pop(server_id, None)
    if not client:
        raise HTTPException(status_code=404, detail="MCP server not connected")
    client.close()
    return {"server_id": server_id, "status": "disconnected"}


if __name__ == "__main__":
    import uvicorn
    port = int(config.get("port", 8765))
    print(f"[*] Starting OmniDesk AI Desktop Companion v2.1 on http://127.0.0.1:{port}")
    uvicorn.run(app, host="127.0.0.1", port=port)

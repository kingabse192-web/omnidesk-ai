"""Configuration for the OmniDesk AI real-time desktop computer-use agent."""

from __future__ import annotations

import json
import os
import platform
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional


def default_data_dir() -> Path:
    env_dir = os.environ.get("OMNIDESK_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser()
    if platform.system() == "Windows":
        appdata = os.environ.get("APPDATA", "").strip()
        if appdata:
            return Path(appdata) / "OmniDesk AI"
        return Path.home() / "AppData" / "Roaming" / "OmniDesk AI"
    return Path(__file__).resolve().parent.parent.parent / "data"


@dataclass
class RealtimeConfig:
    """Supports local vision models (llama.cpp / Ollama) and OpenAI-compatible cloud APIs."""

    # Vision LLM backend: "llamacpp" | "ollama" | "openai_compatible"
    provider: str = "llamacpp"
    endpoint: str = "http://127.0.0.1:8089/v1/chat/completions"
    model: str = "local-vision"
    api_key: str = ""
    request_timeout_sec: float = 45.0
    max_tokens: int = 512
    temperature: float = 0.2

    # Screen capture loop tuning
    capture_fps: float = 1.5
    max_image_width: int = 1280
    jpeg_quality: int = 70
    monitor_index: Optional[int] = None  # None = active monitor (fallback primary)
    skip_unchanged_frames: bool = False
    unchanged_diff_threshold: float = 1.5  # mean pixel diff %

    # Agent loop limits
    max_steps_per_task: int = 40
    action_delay_sec: float = 0.08
    max_history_turns: int = 6

    # Safety & kill-switch settings
    double_esc_window_sec: float = 0.8
    mouse_override_px: int = 25
    mouse_poll_interval_sec: float = 0.08
    mouse_grace_after_ai_sec: float = 0.35
    enable_global_hotkey: bool = True
    enable_mouse_override: bool = True
    auto_confirm_mode: str = "dialog"  # "dialog" | "cli" | "callback" | "deny"
    audit_log_path: Optional[str] = None

    # Voice I/O settings
    enable_stt: bool = False
    enable_tts: bool = True
    stt_backend: str = "auto"  # "auto" | "faster_whisper" | "speech_recognition" | "none"
    tts_backend: str = "auto"  # "auto" | "pyttsx3" | "windows_sapi" | "stdout" | "none"
    whisper_model_size: str = "base.en"
    tts_rate: int = 185

    # Internal flags
    dry_run: bool = False
    extra_headers: dict[str, str] = field(default_factory=dict)

    def resolved_endpoint(self) -> str:
        raw = self.endpoint.strip().rstrip("/")
        if self.provider == "ollama":
            if raw.endswith("/api/chat") or raw.endswith("/v1/chat/completions"):
                return raw
            return f"{raw}/v1/chat/completions"
        if raw.endswith("/v1/chat/completions") or raw.endswith("/chat/completions"):
            return raw
        if raw.endswith("/v1"):
            return f"{raw}/chat/completions"
        return f"{raw}/v1/chat/completions"

    def resolved_audit_path(self) -> Path:
        if self.audit_log_path:
            return Path(self.audit_log_path).expanduser()
        return default_data_dir() / "realtime_audit.jsonl"

    @classmethod
    def from_env(cls, config_path: Optional[Path] = None) -> "RealtimeConfig":
        cfg = cls()
        if config_path and config_path.exists():
            data = json.loads(config_path.read_text(encoding="utf-8"))
            for key, value in data.items():
                if hasattr(cfg, key):
                    setattr(cfg, key, value)

        provider = os.environ.get("OMNIDESK_VISION_PROVIDER", "").strip().lower()
        if provider:
            cfg.provider = provider
            if provider == "ollama" and "OMNIDESK_VISION_ENDPOINT" not in os.environ:
                cfg.endpoint = "http://127.0.0.1:11434/v1/chat/completions"

        endpoint = os.environ.get("OMNIDESK_VISION_ENDPOINT", "").strip()
        if endpoint:
            cfg.endpoint = endpoint
        elif "LLAMA_SERVER_PORT" in os.environ and cfg.provider == "llamacpp":
            port = os.environ["LLAMA_SERVER_PORT"].strip()
            if port.isdigit():
                cfg.endpoint = f"http://127.0.0.1:{port}/v1/chat/completions"

        model = os.environ.get("OMNIDESK_VISION_MODEL", "").strip()
        if model:
            cfg.model = model

        api_key = (
            os.environ.get("OMNIDESK_VISION_API_KEY", "").strip()
            or os.environ.get("OPENAI_API_KEY", "").strip()
        )
        if api_key:
            cfg.api_key = api_key

        if os.environ.get("OMNIDESK_ENABLE_STT", "").strip() in ("1", "true", "yes"):
            cfg.enable_stt = True
        if os.environ.get("OMNIDESK_ENABLE_TTS", "").strip() in ("0", "false", "no"):
            cfg.enable_tts = False
        if os.environ.get("OMNIDESK_REALTIME_DRY_RUN", "").strip() in ("1", "true", "yes"):
            cfg.dry_run = True

        fps = os.environ.get("OMNIDESK_CAPTURE_FPS", "").strip()
        if fps:
            try:
                cfg.capture_fps = max(0.2, min(10.0, float(fps)))
            except ValueError:
                pass

        return cfg

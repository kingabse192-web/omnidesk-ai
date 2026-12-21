"""Safety guardrails: double-Esc kill-switch, manual mouse-move override, high-risk confirmation, and JSONL audit log."""

from __future__ import annotations

import json
import math
import platform
import threading
import time
from pathlib import Path
from typing import Callable, Optional

from .actions import AgentAction, classify_high_risk
from .controller import get_cursor_position

try:
    from pynput import keyboard as pynput_keyboard  # type: ignore
    HAS_PYNPUT = True
except Exception:
    pynput_keyboard = None
    HAS_PYNPUT = False


class DoubleEscTracker:
    """State machine that fires when Esc is pressed twice within `window_sec`."""

    def __init__(self, window_sec: float = 0.8) -> None:
        self.window_sec = max(0.15, float(window_sec))
        self._last_esc_ts: float = 0.0
        self._lock = threading.Lock()

    def register_esc(self, now: Optional[float] = None) -> bool:
        ts = time.monotonic() if now is None else now
        with self._lock:
            if self._last_esc_ts > 0 and (ts - self._last_esc_ts) <= self.window_sec:
                self._last_esc_ts = 0.0
                return True
            self._last_esc_ts = ts
            return False

    def reset(self) -> None:
        with self._lock:
            self._last_esc_ts = 0.0


class MouseOverrideDetector:
    """Detects manual user mouse movement by ignoring recent AI-commanded moves."""

    def __init__(self, threshold_px: int = 25, grace_after_ai_sec: float = 0.35) -> None:
        self.threshold_px = max(5, int(threshold_px))
        self.grace_after_ai_sec = max(0.05, float(grace_after_ai_sec))
        self._expected_pos: Optional[tuple[int, int]] = None
        self._last_ai_move_ts: float = 0.0
        self._last_seen_pos: Optional[tuple[int, int]] = None
        self._lock = threading.Lock()

    def record_ai_move(self, x: int, y: int, now: Optional[float] = None) -> None:
        ts = time.monotonic() if now is None else now
        with self._lock:
            self._expected_pos = (int(x), int(y))
            self._last_seen_pos = (int(x), int(y))
            self._last_ai_move_ts = ts

    def reset(self, current_pos: Optional[tuple[int, int]] = None) -> None:
        with self._lock:
            self._expected_pos = current_pos
            self._last_seen_pos = current_pos
            self._last_ai_move_ts = 0.0

    def check_position(self, x: int, y: int, now: Optional[float] = None) -> bool:
        """Return True if movement indicates a manual human override."""
        ts = time.monotonic() if now is None else now
        pos = (int(x), int(y))
        with self._lock:
            if self._last_seen_pos is None:
                self._last_seen_pos = pos
                return False

            # Within grace window after AI moved cursor, compare against AI's destination
            if self._expected_pos is not None and (ts - self._last_ai_move_ts) <= self.grace_after_ai_sec:
                dist_to_target = math.hypot(pos[0] - self._expected_pos[0], pos[1] - self._expected_pos[1])
                self._last_seen_pos = pos
                return False if dist_to_target <= max(self.threshold_px * 2, 60) else True

            dist = math.hypot(pos[0] - self._last_seen_pos[0], pos[1] - self._last_seen_pos[1])
            if dist >= self.threshold_px:
                self._last_seen_pos = pos
                return True
            return False


class AuditLogger:
    """Append-only JSONL audit trail for every safety event, action, and confirmation."""

    def __init__(self, log_path: Path) -> None:
        self.log_path = Path(log_path)
        self._lock = threading.Lock()

    def write(self, event_type: str, payload: dict) -> None:
        entry = {
            "ts": time.time(),
            "event": event_type,
            **payload,
        }
        with self._lock:
            try:
                self.log_path.parent.mkdir(parents=True, exist_ok=True)
                with self.log_path.open("a", encoding="utf-8") as f:
                    f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            except Exception:
                pass


def native_confirm_dialog(title: str, message: str, mode: str = "dialog") -> bool:
    """Show Windows MessageBoxW, tkinter dialog, or CLI y/N confirmation prompt."""
    if mode == "deny":
        return False

    if mode == "dialog":
        if platform.system() == "Windows":
            try:
                import ctypes
                # MB_YESNO (0x04) | MB_ICONWARNING (0x30) | MB_SYSTEMMODAL (0x1000) | MB_DEFBUTTON2 (0x100)
                flags = 0x04 | 0x30 | 0x1000 | 0x100
                result = ctypes.windll.user32.MessageBoxW(0, message, title, flags)
                return result == 6  # IDYES
            except Exception:
                pass
        try:
            import tkinter as tk
            from tkinter import messagebox
            root = tk.Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            approved = bool(messagebox.askyesno(title, message, default="no", parent=root))
            root.destroy()
            return approved
        except Exception:
            pass

    if mode in ("cli", "dialog"):
        try:
            reply = input(f"\n[CONFIRM REQUIRED] {title}\n{message}\nAllow? [y/N]: ").strip().lower()
            return reply in ("y", "yes")
        except (EOFError, KeyboardInterrupt):
            return False

    return False


class SafetyGuard:
    """Coordinates global double-Esc kill-switch, mouse-override watch, confirmation gate, and audit log."""

    def __init__(
        self,
        audit_logger: AuditLogger,
        double_esc_window_sec: float = 0.8,
        mouse_override_px: int = 25,
        mouse_poll_interval_sec: float = 0.08,
        mouse_grace_after_ai_sec: float = 0.35,
        enable_global_hotkey: bool = True,
        enable_mouse_override: bool = True,
        confirm_mode: str = "dialog",
        confirm_callback: Optional[Callable[[str, str], bool]] = None,
        on_emergency_stop: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.audit = audit_logger
        self.esc_tracker = DoubleEscTracker(window_sec=double_esc_window_sec)
        self.mouse_detector = MouseOverrideDetector(
            threshold_px=mouse_override_px,
            grace_after_ai_sec=mouse_grace_after_ai_sec,
        )
        self.mouse_poll_interval_sec = max(0.03, float(mouse_poll_interval_sec))
        self.enable_global_hotkey = enable_global_hotkey
        self.enable_mouse_override = enable_mouse_override
        self.confirm_mode = confirm_mode
        self.confirm_callback = confirm_callback
        self.on_emergency_stop = on_emergency_stop

        self._halted = threading.Event()
        self._stop_monitors = threading.Event()
        self._halt_reason = ""
        self._lock = threading.Lock()
        self._key_listener = None
        self._mouse_thread: Optional[threading.Thread] = None
        self.hotkey_active = False
        self.mouse_watch_active = False

    @property
    def is_halted(self) -> bool:
        return self._halted.is_set()

    @property
    def halt_reason(self) -> str:
        with self._lock:
            return self._halt_reason

    def trigger_halt(self, reason: str) -> None:
        already = self._halted.is_set()
        with self._lock:
            if not already:
                self._halt_reason = reason
            self._halted.set()
        if not already:
            self.audit.write("emergency_stop", {"reason": reason})
            if self.on_emergency_stop is not None:
                try:
                    self.on_emergency_stop(reason)
                except Exception:
                    pass

    def reset_halt(self) -> None:
        with self._lock:
            self._halt_reason = ""
            self._halted.clear()
        self.esc_tracker.reset()
        self.mouse_detector.reset(get_cursor_position())
        self.audit.write("override_reset", {})

    def record_ai_mouse_move(self, x: int, y: int) -> None:
        self.mouse_detector.record_ai_move(x, y)

    def start_monitors(self) -> dict:
        self._stop_monitors.clear()
        self.mouse_detector.reset(get_cursor_position())

        if self.enable_global_hotkey and HAS_PYNPUT and self._key_listener is None:
            try:
                def on_press(key):
                    if key == pynput_keyboard.Key.esc:
                        if self.esc_tracker.register_esc():
                            self.trigger_halt("Double-Esc kill-switch pressed by user.")

                self._key_listener = pynput_keyboard.Listener(on_press=on_press)
                self._key_listener.daemon = True
                self._key_listener.start()
                self.hotkey_active = True
            except Exception as exc:
                self.hotkey_active = False
                self.audit.write("hotkey_unavailable", {"error": str(exc)})

        if self.enable_mouse_override and get_cursor_position() is not None and self._mouse_thread is None:
            self.mouse_watch_active = True

            def _watch_mouse():
                while not self._stop_monitors.is_set():
                    if not self._halted.is_set():
                        pos = get_cursor_position()
                        if pos is not None and self.mouse_detector.check_position(pos[0], pos[1]):
                            self.trigger_halt(
                                f"Manual mouse override detected at ({pos[0]}, {pos[1]})."
                            )
                    self._stop_monitors.wait(self.mouse_poll_interval_sec)

            self._mouse_thread = threading.Thread(target=_watch_mouse, daemon=True, name="mouse-override")
            self._mouse_thread.start()

        return {
            "hotkey_active": self.hotkey_active,
            "mouse_watch_active": self.mouse_watch_active,
            "pynput_installed": HAS_PYNPUT,
        }

    def stop_monitors(self) -> None:
        self._stop_monitors.set()
        if self._key_listener is not None:
            try:
                self._key_listener.stop()
            except Exception:
                pass
            self._key_listener = None
        self.hotkey_active = False
        if self._mouse_thread is not None:
            self._mouse_thread.join(timeout=1.0)
            self._mouse_thread = None
        self.mouse_watch_active = False

    def check_and_confirm(self, action: AgentAction) -> tuple[bool, str]:
        """Return (allowed, reason). Prompts user before any high-stakes action."""
        if self.is_halted:
            return False, self.halt_reason or "Emergency stop active."

        is_risky, risk_reason = classify_high_risk(action)
        if not is_risky:
            return True, ""

        title = "OmniDesk AI — Confirmation Required"
        message = (
            f"The assistant wants to execute a high-stakes action:\n\n"
            f"Action: {action.type}\n"
            f"Reason: {risk_reason}\n"
            f"Details: {json.dumps(action.to_dict(), ensure_ascii=False)}\n\n"
            f"Allow this action?"
        )
        self.audit.write("confirmation_requested", {"action": action.to_dict(), "reason": risk_reason})

        if self.confirm_callback is not None:
            approved = bool(self.confirm_callback(title, message))
        else:
            approved = native_confirm_dialog(title, message, mode=self.confirm_mode)

        self.audit.write(
            "confirmation_decision",
            {"action": action.type, "approved": approved, "reason": risk_reason},
        )
        return approved, ("" if approved else f"Denied by user: {risk_reason}")

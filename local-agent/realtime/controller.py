"""Mouse and keyboard execution module with coordinate clamping and AI-move tracking."""

from __future__ import annotations

import time
from typing import Callable, Optional

from .actions import AgentAction
from .capture import CapturedFrame

try:
    import pyautogui  # type: ignore
    pyautogui.FAILSAFE = True
    pyautogui.PAUSE = 0.02
    HAS_PYAUTOGUI = True
except Exception:
    pyautogui = None
    HAS_PYAUTOGUI = False


KEY_ALIASES = {
    "control": "ctrl",
    "return": "enter",
    "escape": "esc",
    "del": "delete",
    "bs": "backspace",
    "windows": "win",
    "super": "win",
    "cmd": "win",
    "pgup": "pageup",
    "pgdn": "pagedown",
}


def normalize_key(key: str) -> str:
    k = key.strip().lower()
    return KEY_ALIASES.get(k, k)


def get_cursor_position() -> Optional[tuple[int, int]]:
    if not HAS_PYAUTOGUI:
        return None
    try:
        pos = pyautogui.position()
        return int(pos.x), int(pos.y)
    except Exception:
        return None


def _clamp_to_frame(x: int, y: int, frame: Optional[CapturedFrame]) -> tuple[int, int]:
    if frame is None:
        return x, y
    mx, my = frame.scale_to_monitor(x, y)
    clamped_x = max(frame.monitor_left, min(frame.monitor_left + max(1, frame.monitor_width) - 1, mx))
    clamped_y = max(frame.monitor_top, min(frame.monitor_top + max(1, frame.monitor_height) - 1, my))
    return clamped_x, clamped_y


class DesktopController:
    """Executes validated AgentAction commands via pyautogui while informing the override detector."""

    def __init__(
        self,
        dry_run: bool = False,
        on_ai_mouse_move: Optional[Callable[[int, int], None]] = None,
    ) -> None:
        self.dry_run = dry_run
        self._on_ai_mouse_move = on_ai_mouse_move

    @staticmethod
    def is_available() -> bool:
        return HAS_PYAUTOGUI

    def _record_ai_move(self, x: int, y: int) -> None:
        if self._on_ai_mouse_move is not None:
            self._on_ai_mouse_move(x, y)

    def execute(
        self,
        action: AgentAction,
        frame: Optional[CapturedFrame] = None,
        should_abort: Optional[Callable[[], bool]] = None,
    ) -> dict:
        if should_abort and should_abort():
            return {"ok": False, "aborted": True, "action": action.type, "detail": "Aborted before execution."}

        if self.dry_run:
            return {"ok": True, "dry_run": True, "action": action.to_dict(), "detail": "Dry-run executed."}

        if action.type == "wait":
            secs = action.seconds if action.seconds is not None else 0.5
            deadline = time.monotonic() + secs
            while time.monotonic() < deadline:
                if should_abort and should_abort():
                    return {"ok": False, "aborted": True, "action": "wait", "detail": "Wait interrupted."}
                time.sleep(min(0.05, max(0.0, deadline - time.monotonic())))
            return {"ok": True, "action": "wait", "seconds": secs}

        if action.type in ("done", "ask_confirm"):
            return {"ok": True, "action": action.type, "reason": action.reason}

        if not HAS_PYAUTOGUI:
            raise RuntimeError("Desktop control unavailable: Python package 'pyautogui' is not installed.")

        if action.type == "move":
            assert action.x is not None and action.y is not None
            tx, ty = _clamp_to_frame(action.x, action.y, frame)
            self._record_ai_move(tx, ty)
            pyautogui.moveTo(tx, ty, duration=0.06)
            self._record_ai_move(tx, ty)
            return {"ok": True, "action": "move", "x": tx, "y": ty}

        if action.type in ("click", "double_click", "right_click"):
            target: Optional[tuple[int, int]] = None
            if action.x is not None and action.y is not None:
                target = _clamp_to_frame(action.x, action.y, frame)
                self._record_ai_move(target[0], target[1])
                pyautogui.moveTo(target[0], target[1], duration=0.04)
                self._record_ai_move(target[0], target[1])

            if action.type == "double_click":
                pyautogui.doubleClick()
            elif action.type == "right_click":
                pyautogui.rightClick()
            else:
                pyautogui.click(button=action.button)
            return {"ok": True, "action": action.type, "button": action.button, "target": target}

        if action.type == "drag":
            assert (
                action.x is not None
                and action.y is not None
                and action.to_x is not None
                and action.to_y is not None
            )
            sx, sy = _clamp_to_frame(action.x, action.y, frame)
            ex, ey = _clamp_to_frame(action.to_x, action.to_y, frame)
            self._record_ai_move(sx, sy)
            pyautogui.moveTo(sx, sy, duration=0.04)
            self._record_ai_move(ex, ey)
            pyautogui.dragTo(ex, ey, duration=0.18, button="left")
            self._record_ai_move(ex, ey)
            return {"ok": True, "action": "drag", "from": (sx, sy), "to": (ex, ey)}

        if action.type == "scroll":
            assert action.amount is not None
            if action.x is not None and action.y is not None:
                tx, ty = _clamp_to_frame(action.x, action.y, frame)
                self._record_ai_move(tx, ty)
                pyautogui.moveTo(tx, ty, duration=0.03)
                self._record_ai_move(tx, ty)
            pyautogui.scroll(action.amount)
            return {"ok": True, "action": "scroll", "amount": action.amount}

        if action.type == "type":
            assert action.text is not None
            # Chunk typing so interrupts stop mid-string immediately
            chunk_size = 16
            for i in range(0, len(action.text), chunk_size):
                if should_abort and should_abort():
                    return {
                        "ok": False,
                        "aborted": True,
                        "action": "type",
                        "detail": f"Interrupted after {i} characters.",
                    }
                pyautogui.write(action.text[i : i + chunk_size], interval=0.008)
            if action.enter:
                if should_abort and should_abort():
                    return {"ok": False, "aborted": True, "action": "type", "detail": "Interrupted before enter."}
                pyautogui.press("enter")
            return {"ok": True, "action": "type", "length": len(action.text), "enter": action.enter}

        if action.type == "press":
            assert action.key is not None
            k = normalize_key(action.key)
            pyautogui.press(k)
            return {"ok": True, "action": "press", "key": k}

        if action.type == "hotkey":
            keys = [normalize_key(k) for k in action.keys]
            pyautogui.hotkey(*keys)
            return {"ok": True, "action": "hotkey", "keys": keys}

        raise ValueError(f"Unhandled action type: {action.type}")

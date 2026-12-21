"""Low-latency active-monitor screen capture with optional frame-diff throttling."""

from __future__ import annotations

import base64
import io
import time
from dataclasses import dataclass
from typing import Optional

try:
    import mss  # type: ignore
    HAS_MSS = True
except Exception:
    mss = None
    HAS_MSS = False

try:
    from PIL import Image, ImageChops, ImageStat  # type: ignore
    HAS_PIL = True
except Exception:
    Image = None
    ImageChops = None
    ImageStat = None
    HAS_PIL = False

try:
    import pyautogui  # type: ignore
    HAS_PYAUTOGUI = True
except Exception:
    pyautogui = None
    HAS_PYAUTOGUI = False


@dataclass
class CapturedFrame:
    jpeg_bytes: bytes
    base64_jpeg: str
    width: int           # resized image width sent to LLM
    height: int          # resized image height sent to LLM
    monitor_left: int
    monitor_top: int
    monitor_width: int   # native monitor pixel width
    monitor_height: int  # native monitor pixel height
    monitor_index: int
    timestamp: float
    diff_pct: float = 100.0

    def to_data_url(self) -> str:
        return f"data:image/jpeg;base64,{self.base64_jpeg}"

    def scale_to_monitor(self, x: int, y: int) -> tuple[int, int]:
        """Map coordinates from the resized image space back to real monitor coordinates."""
        if self.width <= 0 or self.height <= 0:
            return self.monitor_left + x, self.monitor_top + y
        sx = self.monitor_width / float(self.width)
        sy = self.monitor_height / float(self.height)
        return (
            self.monitor_left + int(round(x * sx)),
            self.monitor_top + int(round(y * sy)),
        )


def _get_cursor_xy() -> Optional[tuple[int, int]]:
    if HAS_PYAUTOGUI:
        try:
            pos = pyautogui.position()
            return int(pos.x), int(pos.y)
        except Exception:
            return None
    return None


def _select_monitor(monitors: list[dict], preferred_index: Optional[int]) -> tuple[int, dict]:
    """Select preferred monitor, or monitor containing cursor, or primary monitor."""
    if not monitors:
        raise RuntimeError("No display monitors detected.")
    if preferred_index is not None and 0 <= preferred_index < len(monitors):
        return preferred_index, monitors[preferred_index]

    # Index 0 is the virtual desktop in mss; real monitors start at index 1
    real_monitors = [(idx, mon) for idx, mon in enumerate(monitors) if idx >= 1]
    if not real_monitors:
        return 0, monitors[0]

    cursor = _get_cursor_xy()
    if cursor is not None:
        cx, cy = cursor
        for idx, mon in real_monitors:
            if (
                mon["left"] <= cx < mon["left"] + mon["width"]
                and mon["top"] <= cy < mon["top"] + mon["height"]
            ):
                return idx, mon

    return real_monitors[0]


def compute_mean_diff_pct(prev_thumb: "Image.Image", curr_thumb: "Image.Image") -> float:
    """Compute mean absolute difference percentage (0..100) between two small grayscale thumbnails."""
    diff = ImageChops.difference(prev_thumb, curr_thumb)
    stat = ImageStat.Stat(diff)
    return (stat.mean[0] / 255.0) * 100.0


class ScreenCapturer:
    """Thread-safe MSS + Pillow screen capturer for the active Windows monitor."""

    def __init__(
        self,
        max_image_width: int = 1280,
        jpeg_quality: int = 70,
        monitor_index: Optional[int] = None,
    ) -> None:
        self.max_image_width = max(320, int(max_image_width))
        self.jpeg_quality = max(30, min(95, int(jpeg_quality)))
        self.monitor_index = monitor_index
        self._last_thumb = None

    @staticmethod
    def is_available() -> bool:
        return HAS_MSS and HAS_PIL

    def capture(self) -> CapturedFrame:
        if not HAS_MSS or not HAS_PIL:
            missing = []
            if not HAS_MSS:
                missing.append("mss")
            if not HAS_PIL:
                missing.append("Pillow")
            raise RuntimeError(
                f"Screen capture unavailable: missing Python package(s): {', '.join(missing)}."
            )

        with mss.mss() as sct:
            idx, mon = _select_monitor(list(sct.monitors), self.monitor_index)
            raw = sct.grab(mon)
            img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")

        mon_w, mon_h = int(mon["width"]), int(mon["height"])
        mon_l, mon_t = int(mon["left"]), int(mon["top"])

        diff_pct = 100.0
        thumb = img.convert("L").resize((96, 54))
        if self._last_thumb is not None:
            diff_pct = compute_mean_diff_pct(self._last_thumb, thumb)
        self._last_thumb = thumb

        if img.width > self.max_image_width:
            ratio = self.max_image_width / float(img.width)
            target_h = max(1, int(round(img.height * ratio)))
            img = img.resize((self.max_image_width, target_h), Image.Resampling.LANCZOS)

        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=self.jpeg_quality, optimize=True)
        jpeg_bytes = buf.getvalue()
        b64 = base64.b64encode(jpeg_bytes).decode("ascii")

        return CapturedFrame(
            jpeg_bytes=jpeg_bytes,
            base64_jpeg=b64,
            width=img.width,
            height=img.height,
            monitor_left=mon_l,
            monitor_top=mon_t,
            monitor_width=mon_w,
            monitor_height=mon_h,
            monitor_index=idx,
            timestamp=time.time(),
            diff_pct=round(diff_pct, 2),
        )

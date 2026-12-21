from __future__ import annotations

import base64
import io
import time
from dataclasses import dataclass
from typing import Optional

import numpy as np
from PIL import Image


@dataclass
class CaptureFrame:
    image: Image.Image
    jpeg_bytes: bytes
    base64_jpeg: str
    width: int
    height: int
    monitor: dict
    captured_at: float
    capture_ms: float
    encode_ms: float
    backend: str
    frame_index: int

    @property
    def data_url(self) -> str:
        return f"data:image/jpeg;base64,{self.base64_jpeg}"


class ScreenCapture:
    """Low-latency screen capture for Windows (mss primary, optional dxcam)."""

    def __init__(
        self,
        monitor_index: int = 1,
        max_width: int = 1280,
        jpeg_quality: int = 70,
        backend: str = "auto",
    ) -> None:
        self.monitor_index = monitor_index
        self.max_width = max_width
        self.jpeg_quality = jpeg_quality
        self.backend_name = backend
        self._sct = None
        self._dxcam = None
        self._frame_index = 0
        self._init_backend()

    def _init_backend(self) -> None:
        if self.backend_name in ("auto", "dxcam"):
            try:
                import dxcam  # type: ignore

                self._dxcam = dxcam.create(output_color="RGB")
                self.backend_name = "dxcam"
                return
            except Exception:
                if self.backend_name == "dxcam":
                    raise
        import mss  # type: ignore

        self._sct = mss.mss()
        self.backend_name = "mss"

    def monitors(self) -> list[dict]:
        if self._sct is not None:
            return list(self._sct.monitors)
        # dxcam: synthesize from primary output
        return [{"left": 0, "top": 0, "width": 1920, "height": 1080}]

    def _grab_raw(self) -> tuple[Image.Image, dict]:
        if self._dxcam is not None:
            frame = self._dxcam.grab()
            if frame is None:
                # dxcam can return None when no new frame; retry briefly
                time.sleep(0.05)
                frame = self._dxcam.grab()
            if frame is None:
                raise RuntimeError("dxcam returned no frame")
            img = Image.fromarray(frame)
            mon = {"left": 0, "top": 0, "width": img.width, "height": img.height}
            return img, mon

        assert self._sct is not None
        monitors = self._sct.monitors
        idx = self.monitor_index if self.monitor_index < len(monitors) else 1
        mon = monitors[idx]
        raw = self._sct.grab(mon)
        img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        return img, dict(mon)

    def _resize(self, img: Image.Image) -> Image.Image:
        if self.max_width and img.width > self.max_width:
            ratio = self.max_width / float(img.width)
            new_size = (self.max_width, max(1, int(img.height * ratio)))
            img = img.resize(new_size, Image.LANCZOS)
        return img

    def _encode_jpeg(self, img: Image.Image) -> bytes:
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=self.jpeg_quality, optimize=True)
        return buf.getvalue()

    def grab(self) -> CaptureFrame:
        t0 = time.perf_counter()
        img, mon = self._grab_raw()
        capture_ms = (time.perf_counter() - t0) * 1000

        img = self._resize(img)
        t1 = time.perf_counter()
        jpeg_bytes = self._encode_jpeg(img)
        encode_ms = (time.perf_counter() - t1) * 1000

        self._frame_index += 1
        return CaptureFrame(
            image=img,
            jpeg_bytes=jpeg_bytes,
            base64_jpeg=base64.b64encode(jpeg_bytes).decode("ascii"),
            width=img.width,
            height=img.height,
            monitor=mon,
            captured_at=time.time(),
            capture_ms=capture_ms,
            encode_ms=encode_ms,
            backend=self.backend_name,
            frame_index=self._frame_index,
        )

    def grab_frame_bytes(self) -> tuple[bytes, dict]:
        frame = self.grab()
        meta = {
            "width": frame.width,
            "height": frame.height,
            "monitor": frame.monitor,
            "captured_at": frame.captured_at,
            "capture_ms": frame.capture_ms,
            "encode_ms": frame.encode_ms,
            "backend": frame.backend,
            "frame_index": frame.frame_index,
        }
        return frame.jpeg_bytes, meta

    def close(self) -> None:
        if self._sct is not None:
            try:
                self._sct.close()
            except Exception:
                pass
            self._sct = None
        self._dxcam = None


def frame_is_non_blank(img: Image.Image, std_threshold: float = 2.0) -> bool:
    """Returns True if frame has visual content (not solid black/white)."""
    arr = np.asarray(img.convert("L"), dtype=np.float32)
    return float(arr.std()) >= std_threshold

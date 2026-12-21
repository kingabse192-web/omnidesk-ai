from __future__ import annotations

import argparse
import time

from .screen_capture import ScreenCapture, frame_is_non_blank


def run_capture_loop(
    duration_seconds: float = 5.0,
    max_fps: float = 5.0,
    max_width: int = 1280,
    jpeg_quality: int = 70,
    backend: str = "auto",
    print_every: int = 10,
) -> dict:
    cap = ScreenCapture(max_width=max_width, jpeg_quality=jpeg_quality, backend=backend)
    frames = 0
    non_blank = 0
    t0 = time.perf_counter()
    min_interval = 1.0 / max_fps if max_fps > 0 else 0.0
    last = 0.0
    try:
        while (time.perf_counter() - t0) < duration_seconds:
            now = time.perf_counter()
            if min_interval and (now - last) < min_interval:
                time.sleep(min_interval - (now - last))
            frame = cap.grab()
            frames += 1
            if frame_is_non_blank(frame.image):
                non_blank += 1
            last = time.perf_counter()
            if print_every and frames % print_every == 0:
                fps = frames / max(0.001, (time.perf_counter() - t0))
                print(f"[capture] frames={frames} fps={fps:.2f} last={frame.width}x{frame.height} capture_ms={frame.capture_ms:.1f} encode_ms={frame.encode_ms:.1f}")
    finally:
        cap.close()
    elapsed = time.perf_counter() - t0
    return {
        "frames": frames,
        "non_blank": non_blank,
        "elapsed_s": elapsed,
        "fps": frames / elapsed if elapsed > 0 else 0.0,
        "backend": cap.backend_name,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Real-time screen capture loop (Phase 1)")
    ap.add_argument("--duration", type=float, default=5.0)
    ap.add_argument("--fps", type=float, default=5.0)
    ap.add_argument("--max-width", type=int, default=1280)
    ap.add_argument("--jpeg-quality", type=int, default=70)
    ap.add_argument("--backend", default="auto", choices=["auto", "mss", "dxcam"])
    args = ap.parse_args()
    stats = run_capture_loop(
        duration_seconds=args.duration,
        max_fps=args.fps,
        max_width=args.max_width,
        jpeg_quality=args.jpeg_quality,
        backend=args.backend,
    )
    print(stats)


if __name__ == "__main__":
    main()

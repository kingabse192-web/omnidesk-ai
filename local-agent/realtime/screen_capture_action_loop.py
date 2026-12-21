#!/usr/bin/env python3
"""
OmniDesk AI — Working core real-time desktop loop:
  screen capture -> vision LLM (JSON actions) -> mouse/keyboard execution
with global double-Esc kill-switch + manual mouse-move override + high-risk confirmation.

Examples (Windows PowerShell):
  python realtime/screen_capture_action_loop.py --goal "Open Notepad and type hello" --provider llamacpp --endpoint http://127.0.0.1:8089/v1/chat/completions --model local-vision
  python realtime/screen_capture_action_loop.py --provider ollama --endpoint http://127.0.0.1:11434 --model llava
  python realtime/screen_capture_action_loop.py --dry-run --goal "Test loop safely"

Safety:
  - Press Esc twice quickly to emergency-stop.
  - Move the mouse manually to trigger override halt.
  - High-risk actions require confirmation (Windows dialog by default).
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

# Allow running as: python realtime/screen_capture_action_loop.py
THIS_DIR = Path(__file__).resolve().parent
LOCAL_AGENT_DIR = THIS_DIR.parent
if str(LOCAL_AGENT_DIR) not in sys.path:
    sys.path.insert(0, str(LOCAL_AGENT_DIR))

from realtime.config import RealtimeConfig
from realtime.engine import RealTimeAgentEngine


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="OmniDesk real-time screen-capture-to-action loop")
    p.add_argument("--goal", default="", help="Initial user goal/instruction")
    p.add_argument("--provider", default=os.environ.get("OMNIDESK_VISION_PROVIDER", "llamacpp"),
                   choices=["llamacpp", "ollama", "openai_compatible"], help="Vision LLM backend")
    p.add_argument("--endpoint", default=os.environ.get("OMNIDESK_VISION_ENDPOINT", ""),
                   help="Model endpoint (llama.cpp: http://127.0.0.1:8089/v1/chat/completions, ollama: http://127.0.0.1:11434)")
    p.add_argument("--model", default=os.environ.get("OMNIDESK_VISION_MODEL", "local-vision"),
                   help="Model name/id")
    p.add_argument("--api-key", default=os.environ.get("OMNIDESK_VISION_API_KEY", os.environ.get("OPENAI_API_KEY", "")),
                   help="API key for cloud/OpenAI-compatible endpoints")
    p.add_argument("--fps", type=float, default=float(os.environ.get("OMNIDESK_CAPTURE_FPS", "1.5")),
                   help="Capture loop FPS")
    p.add_argument("--max-steps", type=int, default=40, help="Max action steps per task")
    p.add_argument("--dry-run", action="store_true", help="Do not move mouse/type; log actions only")
    p.add_argument("--no-mouse-override", action="store_true", help="Disable manual mouse-move kill switch")
    p.add_argument("--no-hotkey", action="store_true", help="Disable double-Esc global hotkey")
    p.add_argument("--confirm-mode", default="dialog", choices=["dialog", "cli", "deny"], help="High-risk confirmation mode")
    p.add_argument("--enable-stt", action="store_true", help="Enable microphone speech-to-text interrupts")
    p.add_argument("--disable-tts", action="store_true", help="Disable spoken assistant updates")
    return p


def main() -> int:
    args = build_arg_parser().parse_args()

    cfg = RealtimeConfig.from_env()
    cfg.provider = args.provider
    if args.endpoint:
        cfg.endpoint = args.endpoint
    elif args.provider == "ollama" and not os.environ.get("OMNIDESK_VISION_ENDPOINT"):
        cfg.endpoint = "http://127.0.0.1:11434/v1/chat/completions"
    elif args.provider == "llamacpp" and not os.environ.get("OMNIDESK_VISION_ENDPOINT"):
        cfg.endpoint = "http://127.0.0.1:8089/v1/chat/completions"

    cfg.model = args.model
    cfg.api_key = args.api_key
    cfg.capture_fps = max(0.2, min(10.0, args.fps))
    cfg.max_steps_per_task = max(1, args.max_steps)
    cfg.dry_run = bool(args.dry_run)
    cfg.enable_mouse_override = not args.no_mouse_override
    cfg.enable_global_hotkey = not args.no_hotkey
    cfg.auto_confirm_mode = args.confirm_mode
    cfg.enable_stt = bool(args.enable_stt)
    cfg.enable_tts = not bool(args.disable_tts)

    print("=" * 72)
    print("OmniDesk AI — Real-Time Screen Capture -> Action Loop")
    print("=" * 72)
    print(f"Provider:   {cfg.provider}")
    print(f"Endpoint:   {cfg.resolved_endpoint()}")
    print(f"Model:      {cfg.model}")
    print(f"FPS:        {cfg.capture_fps}")
    print(f"Dry run:    {cfg.dry_run}")
    print(f"Kill switch: double-Esc={'on' if cfg.enable_global_hotkey else 'off'}, mouse-override={'on' if cfg.enable_mouse_override else 'off'}")
    print(f"STT:        {'on' if cfg.enable_stt else 'off'} | TTS: {'on' if cfg.enable_tts else 'off'}")
    print("Type an instruction and press Enter. While running, type a correction to interrupt.")
    print("Commands: 'stop' (interrupt), 'resume' (after halt), 'quit' (exit)")
    print("=" * 72)

    engine = RealTimeAgentEngine(config=cfg)

    # Console input thread feeds instructions/interrupts into the engine queue.
    def console_input_loop():
        try:
            while True:
                line = sys.stdin.readline()
                if not line:
                    break
                text = line.strip()
                if not text:
                    continue
                # If a task is active, treat new input as interrupt/correction.
                if engine._active_task.is_set() and text.lower() not in ("resume", "continue", "start", "quit", "exit"):
                    engine.handle_user_interrupt(text)
                else:
                    engine.submit_instruction(text)
        except Exception:
            pass

    import threading
    t = threading.Thread(target=console_input_loop, daemon=True, name="console-input")
    t.start()

    try:
        engine.run_forever(initial_goal=args.goal)
    except KeyboardInterrupt:
        print("\n[EXIT] KeyboardInterrupt")
    finally:
        engine.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

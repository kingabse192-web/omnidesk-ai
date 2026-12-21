"""Real-time screen-capture -> vision-LLM -> action execution loop with interrupts and safety guards."""

from __future__ import annotations

import json
import queue
import threading
import time
from typing import Callable, Optional

from .actions import AgentAction, AgentResponse, parse_agent_response
from .capture import ScreenCapturer
from .config import RealtimeConfig
from .controller import DesktopController
from .llm_client import VisionLLMClient
from .prompts import REALTIME_SYSTEM_PROMPT
from .safety import AuditLogger, SafetyGuard
from .voice import VoiceIO


class RealTimeAgentEngine:
    """Main orchestrator for continuous screen-aware computer-use control."""

    def __init__(
        self,
        config: Optional[RealtimeConfig] = None,
        on_status: Optional[Callable[[str], None]] = None,
        confirm_callback: Optional[Callable[[str, str], bool]] = None,
    ) -> None:
        self.config = config or RealtimeConfig.from_env()
        self.on_status = on_status
        self._interrupt_event = threading.Event()
        self._instruction_queue: "queue.Queue[str]" = queue.Queue()
        self._current_goal_lock = threading.Lock()
        self._current_goal = ""
        self._active_task = threading.Event()

        self.audit = AuditLogger(self.config.resolved_audit_path())
        self.capturer = ScreenCapturer(
            max_image_width=self.config.max_image_width,
            jpeg_quality=self.config.jpeg_quality,
            monitor_index=self.config.monitor_index,
        )
        self.controller = DesktopController(
            dry_run=self.config.dry_run,
            on_ai_mouse_move=None,  # wired after safety is constructed
        )
        self.llm = VisionLLMClient(self.config)
        self.safety = SafetyGuard(
            audit_logger=self.audit,
            double_esc_window_sec=self.config.double_esc_window_sec,
            mouse_override_px=self.config.mouse_override_px,
            mouse_poll_interval_sec=self.config.mouse_poll_interval_sec,
            mouse_grace_after_ai_sec=self.config.mouse_grace_after_ai_sec,
            enable_global_hotkey=self.config.enable_global_hotkey,
            enable_mouse_override=self.config.enable_mouse_override,
            confirm_mode=self.config.auto_confirm_mode,
            confirm_callback=confirm_callback,
            on_emergency_stop=self._on_emergency_stop,
        )
        self.controller._on_ai_mouse_move = self.safety.record_ai_mouse_move

        self.voice = VoiceIO(
            enable_tts=self.config.enable_tts,
            enable_stt=self.config.enable_stt,
            tts_backend=self.config.tts_backend,
            stt_backend=self.config.stt_backend,
            whisper_model_size=self.config.whisper_model_size,
            tts_rate=self.config.tts_rate,
            on_user_interrupt=self.handle_user_interrupt,
        )

    def _emit(self, message: str) -> None:
        text = (message or "").strip()
        if not text:
            return
        self.audit.write("status", {"message": text})
        if self.on_status:
            self.on_status(text)
        else:
            print(text, flush=True)

    def _on_emergency_stop(self, reason: str) -> None:
        self._interrupt_event.set()
        self.voice.interrupt()
        self._emit(f"[STOPPED] {reason}")

    def get_goal(self) -> str:
        with self._current_goal_lock:
            return self._current_goal

    def set_goal(self, goal: str) -> None:
        with self._current_goal_lock:
            self._current_goal = goal.strip()

    def handle_user_interrupt(self, text: str) -> None:
        """Called by voice STT or external UI when user speaks/types a correction."""
        text = (text or "").strip()
        if not text:
            return
        self.audit.write("user_interrupt", {"text": text})
        self._emit(f"[INTERRUPT] {text}")
        # Interrupt current action queue but keep monitors alive so user can continue.
        self._interrupt_event.set()
        self.voice.interrupt()
        self._instruction_queue.put(text)

    def submit_instruction(self, text: str) -> None:
        text = (text or "").strip()
        if not text:
            return
        self._instruction_queue.put(text)

    def _wait_for_next_instruction(self) -> Optional[str]:
        while not self.safety.is_halted:
            try:
                return self._instruction_queue.get(timeout=0.2)
            except queue.Empty:
                continue
        return None

    def _should_abort_actions(self) -> bool:
        return self._interrupt_event.is_set() or self.safety.is_halted

    def _capture_for_llm(self):
        frame = self.capturer.capture()
        # If frame is essentially unchanged, we still return it (vision grounding is safer),
        # but the diff is logged so callers can tune FPS.
        self.audit.write(
            "frame_captured",
            {
                "width": frame.width,
                "height": frame.height,
                "monitor": frame.monitor_index,
                "diff_pct": frame.diff_pct,
            },
        )
        return frame

    def _execute_actions(self, response: AgentResponse) -> tuple[bool, str]:
        """Execute action list. Returns (done, feedback)."""
        feedback_parts: list[str] = []
        for idx, action in enumerate(response.actions, start=1):
            if self._should_abort_actions():
                reason = self.safety.halt_reason or "Interrupted by user."
                return False, f"Interrupted before action {idx}: {reason}"

            # Safety confirmation gate
            allowed, deny_reason = self.safety.check_and_confirm(action)
            if not allowed:
                self._emit(f"[PAUSED] {deny_reason}")
                return False, f"Stopped for confirmation: {deny_reason}"

            self.audit.write("action_start", {"index": idx, "action": action.to_dict()})
            try:
                result = self.controller.execute(
                    action,
                    frame=None,  # coordinates already in image space mapping happens per-action below
                    should_abort=self._should_abort_actions,
                )
            except Exception as exc:
                err = f"Action {action.type} failed: {exc}"
                self._emit(f"[ERROR] {err}")
                self.audit.write("action_error", {"index": idx, "action": action.type, "error": str(exc)})
                return False, err

            self.audit.write("action_result", {"index": idx, "result": result})

            if result.get("aborted"):
                return False, str(result.get("detail") or "Action aborted.")

            if action.type == "done":
                msg = action.reason or "Task complete."
                self._emit(f"[DONE] {msg}")
                self.voice.say(msg)
                return True, msg

            if action.type == "ask_confirm":
                reason = action.reason or "Confirmation needed."
                self._emit(f"[CONFIRM] {reason}")
                return False, f"Paused for confirmation: {reason}"

            if action.type == "wait":
                continue

            feedback_parts.append(f"{action.type}: ok")

            # Small pacing delay; keep interruptible
            delay_end = time.monotonic() + self.config.action_delay_sec
            while time.monotonic() < delay_end:
                if self._should_abort_actions():
                    return False, "Interrupted during action pacing."
                time.sleep(0.02)

        feedback = "; ".join(feedback_parts[-6:]) if feedback_parts else "No executable actions returned."
        return False, feedback

    def _execute_actions_with_frame(self, response: AgentResponse, frame) -> tuple[bool, str]:
        """Execute with frame-aware coordinate mapping."""
        feedback_parts: list[str] = []
        for idx, action in enumerate(response.actions, start=1):
            if self._should_abort_actions():
                reason = self.safety.halt_reason or "Interrupted by user."
                return False, f"Interrupted before action {idx}: {reason}"

            allowed, deny_reason = self.safety.check_and_confirm(action)
            if not allowed:
                self._emit(f"[PAUSED] {deny_reason}")
                return False, f"Stopped for confirmation: {deny_reason}"

            self.audit.write("action_start", {"index": idx, "action": action.to_dict()})
            try:
                result = self.controller.execute(action, frame=frame, should_abort=self._should_abort_actions)
            except Exception as exc:
                err = f"Action {action.type} failed: {exc}"
                self._emit(f"[ERROR] {err}")
                self.audit.write("action_error", {"index": idx, "action": action.type, "error": str(exc)})
                return False, err

            self.audit.write("action_result", {"index": idx, "result": result})
            if result.get("aborted"):
                return False, str(result.get("detail") or "Action aborted.")
            if action.type == "done":
                msg = action.reason or "Task complete."
                self._emit(f"[DONE] {msg}")
                self.voice.say(msg)
                return True, msg
            if action.type == "ask_confirm":
                reason = action.reason or "Confirmation needed."
                self._emit(f"[CONFIRM] {reason}")
                self.voice.say(reason)
                return False, f"Paused for confirmation: {reason}"
            if action.type != "wait":
                feedback_parts.append(f"{action.type}: ok")

            delay_end = time.monotonic() + self.config.action_delay_sec
            while time.monotonic() < delay_end:
                if self._should_abort_actions():
                    return False, "Interrupted during action pacing."
                time.sleep(0.02)

        feedback = "; ".join(feedback_parts[-6:]) if feedback_parts else "No executable actions returned."
        return False, feedback

    def run_task(self, goal: str) -> str:
        """Run the capture->LLM->action loop for a single goal until done/interrupted/halted."""
        self.set_goal(goal)
        self._interrupt_event.clear()
        self._active_task.set()
        self._emit(f"[TASK] {goal}")
        self.voice.say("Starting now.")

        history: list[dict] = []
        feedback = ""
        last_frame = None

        try:
            for step in range(1, self.config.max_steps_per_task + 1):
                if self.safety.is_halted:
                    return f"Halted: {self.safety.halt_reason}"
                if self._interrupt_event.is_set():
                    # Let caller decide new goal; keep state responsive.
                    return "Interrupted. Waiting for updated instruction."

                frame = self._capture_for_llm()
                last_frame = frame

                try:
                    raw = self.llm.complete_with_vision(
                        system_prompt=REALTIME_SYSTEM_PROMPT,
                        user_goal=self.get_goal(),
                        frame=frame,
                        recent_history=history,
                        feedback=feedback,
                    )
                except Exception as exc:
                    err = f"Vision model error: {exc}"
                    self._emit(f"[ERROR] {err}")
                    return err

                try:
                    response = parse_agent_response(raw)
                except Exception as exc:
                    feedback = f"Invalid model JSON ({exc}). Return ONLY valid JSON schema."
                    self._emit(f"[WARN] {feedback}")
                    continue

                self.audit.write("model_response", {"step": step, "say": response.say, "actions": [a.to_dict() for a in response.actions]})
                if response.say:
                    self._emit(f"[AI] {response.say}")
                    self.voice.say(response.say)

                if not response.actions:
                    feedback = "No actions returned. Provide next action JSON."
                    continue

                # Record assistant turn in short history (text only, no image) for continuity
                history.append({"role": "assistant", "content": json.dumps({"say": response.say, "actions": [a.to_dict() for a in response.actions]})})
                if len(history) > self.config.max_history_turns:
                    history = history[-self.config.max_history_turns :]

                done, feedback = self._execute_actions_with_frame(response, frame)
                if done:
                    return feedback
                if self.safety.is_halted:
                    return f"Halted: {self.safety.halt_reason}"
                if self._interrupt_event.is_set():
                    return "Interrupted. Waiting for updated instruction."

                # Pace capture loop
                loop_sleep = max(0.05, (1.0 / max(0.2, self.config.capture_fps)) - 0.05)
                end = time.monotonic() + loop_sleep
                while time.monotonic() < end:
                    if self._should_abort_actions():
                        break
                    time.sleep(0.03)

            return f"Stopped after max steps ({self.config.max_steps_per_task})."
        finally:
            self._active_task.clear()
            if last_frame is not None:
                self.audit.write("task_end", {"goal": goal, "last_frame_ts": last_frame.timestamp})

    def run_forever(self, initial_goal: str = "") -> None:
        """Start monitors/voice and process instructions forever (interruptible)."""
        monitor_status = self.safety.start_monitors()
        self.voice.start()
        self._emit(
            f"[READY] Real-time agent online. kill-switch={'Esc x2' if monitor_status['hotkey_active'] else 'unavailable'} "
            f"mouse-override={'on' if monitor_status['mouse_watch_active'] else 'off'} "
            f"dry_run={self.config.dry_run}"
        )
        self._emit("[HINT] Press Esc twice to emergency-stop. Move mouse manually to take control back.")
        self.audit.write("engine_start", {"monitor_status": monitor_status, "config": self.config.__dict__})

        if initial_goal.strip():
            self.submit_instruction(initial_goal.strip())

        try:
            while True:
                instruction = self._wait_for_next_instruction()
                if instruction is None:
                    break

                # If halted, only "resume" command clears it.
                if self.safety.is_halted:
                    if instruction.lower().strip() in ("resume", "continue", "start"):
                        self.safety.reset_halt()
                        self._interrupt_event.clear()
                        self._emit("[RESUMED] Control resumed. Give a new instruction.")
                        continue
                    self._emit("[HALTED] Emergency stop active. Type 'resume' to continue.")
                    continue

                lower = instruction.lower().strip()
                if lower in ("quit", "exit", "stop now"):
                    self._emit("[EXIT] Stopping real-time agent.")
                    break
                if lower in ("stop", "cancel"):
                    self._interrupt_event.set()
                    self.voice.interrupt()
                    self._emit("[STOPPED] Current task interrupted. Waiting for new instruction.")
                    continue

                # New instruction starts a new task (interrupt any prior one)
                self._interrupt_event.clear()
                result = self.run_task(instruction)
                self._emit(f"[STATUS] {result}")
        finally:
            self.shutdown()

    def shutdown(self) -> None:
        self._emit("[SHUTDOWN] Releasing controls.")
        try:
            self.voice.stop()
        except Exception:
            pass
        try:
            self.safety.stop_monitors()
        except Exception:
            pass
        self.audit.write("engine_stop", {})

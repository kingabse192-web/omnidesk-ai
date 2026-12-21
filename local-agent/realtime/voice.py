"""Asynchronous voice I/O: non-blocking TTS and STT with interrupt events for live correction."""

from __future__ import annotations

import queue
import subprocess
import threading
import time
from typing import Callable, Optional

try:
    import pyttsx3  # type: ignore
    HAS_PYTTSX3 = True
except Exception:
    pyttsx3 = None
    HAS_PYTTSX3 = False

try:
    import speech_recognition as sr  # type: ignore
    HAS_SR = True
except Exception:
    sr = None
    HAS_SR = False

try:
    from faster_whisper import WhisperModel  # type: ignore
    HAS_FASTER_WHISPER = True
except Exception:
    WhisperModel = None
    HAS_FASTER_WHISPER = False


class SpeechOutput:
    """Thread-safe TTS queue that can be interrupted immediately."""

    def __init__(self, enabled: bool = True, backend: str = "auto", rate: int = 185) -> None:
        self.enabled = enabled
        self.backend = self._resolve_backend(backend)
        self.rate = rate
        self._queue: "queue.Queue[str]" = queue.Queue(maxsize=32)
        self._stop = threading.Event()
        self._interrupt = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._active_proc: Optional[subprocess.Popen] = None
        self._proc_lock = threading.Lock()
        self._engine = None
        self._engine_lock = threading.Lock()

    def _resolve_backend(self, backend: str) -> str:
        if backend != "auto":
            return backend
        if HAS_PYTTSX3:
            return "pyttsx3"
        # Windows SAPI fallback via PowerShell (no extra deps)
        try:
            import platform
            if platform.system() == "Windows":
                return "windows_sapi"
        except Exception:
            pass
        return "stdout"

    def start(self) -> None:
        if not self.enabled or self._thread is not None:
            return
        if self.backend == "pyttsx3" and HAS_PYTTSX3:
            try:
                self._engine = pyttsx3.init()
                self._engine.setProperty("rate", self.rate)
            except Exception:
                self._engine = None
                self.backend = "stdout"
        self._thread = threading.Thread(target=self._run, daemon=True, name="tts-loop")
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                text = self._queue.get(timeout=0.2)
            except queue.Empty:
                continue
            if text is None:
                continue
            if self._interrupt.is_set():
                self._interrupt.clear()
                continue
            try:
                if self.backend == "pyttsx3" and self._engine is not None:
                    with self._engine_lock:
                        if self._interrupt.is_set():
                            self._interrupt.clear()
                            continue
                        self._engine.say(text)
                        self._engine.runAndWait()
                elif self.backend == "windows_sapi":
                    self._speak_windows_sapi(text)
                else:
                    print(f"[ASSISTANT] {text}", flush=True)
            except Exception:
                print(f"[ASSISTANT] {text}", flush=True)
            finally:
                self._interrupt.clear()

    def _speak_windows_sapi(self, text: str) -> None:
        # PowerShell SAPI is async-cancelable by killing the process.
        escaped = text.replace("'", "''")
        cmd = [
            "powershell", "-NoProfile", "-Command",
            f"Add-Type -AssemblyName System.Speech; "
            f"$s=New-Object System.Speech.Synthesis.SpeechSynthesizer; "
            f"$s.Rate=2; $s.Speak('{escaped}')"
        ]
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with self._proc_lock:
            self._active_proc = proc
        while proc.poll() is None:
            if self._interrupt.is_set() or self._stop.is_set():
                try:
                    proc.kill()
                except Exception:
                    pass
                break
            time.sleep(0.05)
        with self._proc_lock:
            self._active_proc = None

    def speak(self, text: str) -> None:
        if not self.enabled:
            return
        text = (text or "").strip()
        if not text:
            return
        try:
            self._queue.put_nowait(text)
        except queue.Full:
            pass

    def interrupt(self) -> None:
        self._interrupt.set()
        with self._proc_lock:
            proc = self._active_proc
        if proc is not None and proc.poll() is None:
            try:
                proc.kill()
            except Exception:
                pass
        if self._engine is not None and HAS_PYTTSX3:
            try:
                self._engine.stop()
            except Exception:
                pass
        # drain pending utterances
        while True:
            try:
                self._queue.get_nowait()
            except queue.Empty:
                break

    def stop(self) -> None:
        self._stop.set()
        self.interrupt()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            self._thread = None


class SpeechInput:
    """Background STT that pushes transcripts to a callback and sets an interrupt event."""

    def __init__(
        self,
        enabled: bool = False,
        backend: str = "auto",
        whisper_model_size: str = "base.en",
        on_transcript: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.enabled = enabled
        self.backend = self._resolve_backend(backend)
        self.whisper_model_size = whisper_model_size
        self.on_transcript = on_transcript
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def _resolve_backend(self, backend: str) -> str:
        if backend != "auto":
            return backend
        if HAS_FASTER_WHISPER:
            return "faster_whisper"
        if HAS_SR:
            return "speech_recognition"
        return "none"

    def start(self) -> None:
        if not self.enabled or self.backend == "none" or self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, daemon=True, name="stt-loop")
        self._thread.start()

    def _emit(self, text: str) -> None:
        text = (text or "").strip()
        if not text or self.on_transcript is None:
            return
        self.on_transcript(text)

    def _run(self) -> None:
        if self.backend == "faster_whisper" and HAS_FASTER_WHISPER:
            self._run_faster_whisper()
        elif self.backend == "speech_recognition" and HAS_SR:
            self._run_speech_recognition()

    def _run_faster_whisper(self) -> None:
        # Uses speech_recognition microphone for capture if available, else no-op.
        if not HAS_SR:
            print("[STT] faster_whisper selected but SpeechRecognition mic capture unavailable; disabling STT.")
            return
        try:
            model = WhisperModel(self.whisper_model_size, device="cpu", compute_type="int8")
        except Exception as exc:
            print(f"[STT] Failed to load faster_whisper model: {exc}")
            return
        recognizer = sr.Recognizer()
        mic = sr.Microphone()
        with mic as source:
            recognizer.adjust_for_ambient_noise(source, duration=0.6)
        while not self._stop.is_set():
            try:
                with mic as source:
                    audio = recognizer.listen(source, timeout=1, phrase_time_limit=8)
                wav = audio.get_wav_data(convert_rate=16000)
                import tempfile, os
                with tempfile.NamedTemporaryFile(delete=False, suffix=".wav") as tmp:
                    tmp.write(wav)
                    tmp_name = tmp.name
                try:
                    segments, _ = model.transcribe(tmp_name, beam_size=1, vad_filter=True)
                    text = " ".join(seg.text.strip() for seg in segments).strip()
                finally:
                    try:
                        os.unlink(tmp_name)
                    except Exception:
                        pass
                if text:
                    self._emit(text)
            except Exception:
                continue

    def _run_speech_recognition(self) -> None:
        recognizer = sr.Recognizer()
        mic = sr.Microphone()
        with mic as source:
            recognizer.adjust_for_ambient_noise(source, duration=0.6)
        while not self._stop.is_set():
            try:
                with mic as source:
                    audio = recognizer.listen(source, timeout=1, phrase_time_limit=8)
                try:
                    text = recognizer.recognize_google(audio)
                except Exception:
                    continue
                if text:
                    self._emit(text)
            except Exception:
                continue

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            self._thread = None


class VoiceIO:
    """Bundled async STT/TTS for the real-time agent with interrupt support."""

    def __init__(
        self,
        enable_tts: bool = True,
        enable_stt: bool = False,
        tts_backend: str = "auto",
        stt_backend: str = "auto",
        whisper_model_size: str = "base.en",
        tts_rate: int = 185,
        on_user_interrupt: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.tts = SpeechOutput(enabled=enable_tts, backend=tts_backend, rate=tts_rate)
        self._on_user_interrupt = on_user_interrupt
        self.stt = SpeechInput(
            enabled=enable_stt,
            backend=stt_backend,
            whisper_model_size=whisper_model_size,
            on_transcript=self._handle_transcript,
        )

    def _handle_transcript(self, text: str) -> None:
        # Any spoken input during execution is treated as an interrupt/correction signal.
        self.tts.interrupt()
        if self._on_user_interrupt is not None:
            self._on_user_interrupt(text)

    def start(self) -> None:
        self.tts.start()
        self.stt.start()

    def say(self, text: str) -> None:
        self.tts.speak(text)

    def interrupt(self) -> None:
        self.tts.interrupt()

    def stop(self) -> None:
        self.stt.stop()
        self.tts.stop()

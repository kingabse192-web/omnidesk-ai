"""Vision-capable LLM HTTP client supporting llama.cpp, Ollama, and OpenAI-compatible cloud APIs."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Optional

from .capture import CapturedFrame
from .config import RealtimeConfig


class VisionLLMClient:
    """Minimal zero-extra-dependency client for OpenAI-compatible vision /chat/completions endpoints."""

    def __init__(self, config: RealtimeConfig) -> None:
        self.config = config

    def complete_with_vision(
        self,
        system_prompt: str,
        user_goal: str,
        frame: CapturedFrame,
        recent_history: Optional[list[dict]] = None,
        feedback: str = "",
    ) -> str:
        endpoint = self.config.resolved_endpoint()
        messages: list[dict] = [{"role": "system", "content": system_prompt}]

        if recent_history:
            for item in recent_history[-self.config.max_history_turns :]:
                messages.append(item)

        context_text = (
            f"Goal: {user_goal}\n"
            f"Active monitor resolution (image space): {frame.width}x{frame.height} px "
            f"(native monitor: {frame.monitor_width}x{frame.monitor_height} at offset {frame.monitor_left},{frame.monitor_top}).\n"
            f"Return ONLY valid JSON matching the schema."
        )
        if feedback:
            context_text += f"\nRecent execution feedback:\n{feedback}"

        messages.append(
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": context_text},
                    {
                        "type": "image_url",
                        "image_url": {"url": frame.to_data_url()},
                    },
                ],
            }
        )

        payload = {
            "model": self.config.model,
            "messages": messages,
            "temperature": self.config.temperature,
            "max_tokens": self.config.max_tokens,
            "stream": False,
        }

        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            **self.config.extra_headers,
        }
        if self.config.api_key:
            headers["Authorization"] = f"Bearer {self.config.api_key}"

        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.config.request_timeout_sec) as resp:
                body = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")[:400]
            raise RuntimeError(f"Vision LLM HTTP {exc.code} from {endpoint}: {err_body}") from exc
        except urllib.error.URLError as exc:
            raise RuntimeError(f"Vision LLM unreachable at {endpoint}: {exc.reason}") from exc

        data = json.loads(body)
        # Support both OpenAI chat completion format and native Ollama /api/chat format
        choices = data.get("choices")
        if isinstance(choices, list) and choices:
            content = choices[0].get("message", {}).get("content", "")
            if isinstance(content, list):
                return "".join(part.get("text", "") for part in content if isinstance(part, dict))
            return str(content)

        msg = data.get("message")
        if isinstance(msg, dict) and "content" in msg:
            return str(msg["content"])

        raise RuntimeError(f"Unexpected Vision LLM response shape from {endpoint}: {body[:300]}")

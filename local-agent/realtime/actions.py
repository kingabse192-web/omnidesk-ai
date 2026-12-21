"""Structured JSON action schema, parser, validator, and high-stakes risk classifier."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Optional

SUPPORTED_ACTION_TYPES = {
    "move",
    "click",
    "double_click",
    "right_click",
    "drag",
    "scroll",
    "type",
    "press",
    "hotkey",
    "wait",
    "ask_confirm",
    "done",
}

SUPPORTED_MOUSE_BUTTONS = {"left", "right", "middle"}

HIGH_RISK_TEXT_PATTERNS = [
    r"\brm\s+-[a-z]*r[a-z]*f\b",
    r"\bdel\s+/[sqf]",
    r"\brmdir\s+/[sq]",
    r"\bremove-item\b.*-recurse",
    r"\bformat\s+[a-z]:",
    r"\bshutdown\b",
    r"\breboot\b",
    r"\breg\s+delete\b",
    r"\bdrop\s+(table|database)\b",
    r"\bmkfs\b",
    r"\bdd\s+if=",
    r"\bgit\s+push\s+.*--force\b",
    r"\bcipher\s+/w\b",
]

HIGH_RISK_LABEL_PATTERNS = [
    r"\bsend(\s+(email|message|mail|now))?\b",
    r"\bsubmit\b",
    r"\bpublish\b",
    r"\bpost\s+now\b",
    r"\b(buy|purchase|checkout|pay|place\s+order|confirm\s+payment)\b",
    r"\b(delete|remove|trash|erase|permanently\s+delete)\b",
    r"\btransfer\b",
]


@dataclass
class AgentAction:
    type: str
    x: Optional[int] = None
    y: Optional[int] = None
    to_x: Optional[int] = None
    to_y: Optional[int] = None
    button: str = "left"
    amount: Optional[int] = None
    text: Optional[str] = None
    enter: bool = False
    key: Optional[str] = None
    keys: list[str] = field(default_factory=list)
    seconds: Optional[float] = None
    label: str = ""
    high_risk: bool = False
    reason: str = ""

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"type": self.type}
        for k in ("x", "y", "to_x", "to_y", "amount", "text", "key", "seconds"):
            val = getattr(self, k)
            if val is not None:
                out[k] = val
        if self.type == "click":
            out["button"] = self.button
        if self.type == "type" and self.enter:
            out["enter"] = True
        if self.keys:
            out["keys"] = self.keys
        if self.label:
            out["label"] = self.label
        if self.high_risk:
            out["high_risk"] = True
        if self.reason:
            out["reason"] = self.reason
        return out


@dataclass
class AgentResponse:
    say: str = ""
    actions: list[AgentAction] = field(default_factory=list)
    raw: str = ""


def _to_int(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Action field '{name}' must be a number, got {type(value).__name__}.")
    return int(round(value))


def _to_float(value: Any, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Action field '{name}' must be a number, got {type(value).__name__}.")
    return float(value)


def validate_action_dict(raw: dict[str, Any]) -> AgentAction:
    if not isinstance(raw, dict):
        raise ValueError("Each action must be a JSON object.")
    action_type = str(raw.get("type") or raw.get("action") or "").strip().lower()
    if action_type == "type_text":
        action_type = "type"
    if action_type == "key":
        action_type = "press"
    if action_type not in SUPPORTED_ACTION_TYPES:
        raise ValueError(f"Unsupported action type: '{action_type}'.")

    action = AgentAction(
        type=action_type,
        label=str(raw.get("label") or "").strip(),
        high_risk=bool(raw.get("high_risk", False)),
        reason=str(raw.get("reason") or "").strip(),
    )

    if action_type in ("move", "click", "double_click", "right_click"):
        if "x" in raw and raw["x"] is not None:
            action.x = _to_int(raw["x"], "x")
        if "y" in raw and raw["y"] is not None:
            action.y = _to_int(raw["y"], "y")
        if action_type == "move" and (action.x is None or action.y is None):
            raise ValueError("Action 'move' requires numeric 'x' and 'y'.")
        if action_type == "click":
            btn = str(raw.get("button") or "left").strip().lower()
            if btn not in SUPPORTED_MOUSE_BUTTONS:
                raise ValueError(f"Unsupported mouse button: '{btn}'.")
            action.button = btn
        elif action_type == "right_click":
            action.button = "right"

    elif action_type == "drag":
        for coord in ("x", "y", "to_x", "to_y"):
            if raw.get(coord) is None:
                raise ValueError(f"Action 'drag' requires '{coord}'.")
        action.x = _to_int(raw["x"], "x")
        action.y = _to_int(raw["y"], "y")
        action.to_x = _to_int(raw["to_x"], "to_x")
        action.to_y = _to_int(raw["to_y"], "to_y")

    elif action_type == "scroll":
        if raw.get("amount") is None:
            raise ValueError("Action 'scroll' requires numeric 'amount'.")
        action.amount = _to_int(raw["amount"], "amount")
        if raw.get("x") is not None:
            action.x = _to_int(raw["x"], "x")
        if raw.get("y") is not None:
            action.y = _to_int(raw["y"], "y")

    elif action_type == "type":
        if "text" not in raw or not isinstance(raw["text"], str):
            raise ValueError("Action 'type' requires string 'text'.")
        action.text = raw["text"]
        action.enter = bool(raw.get("enter", False))

    elif action_type == "press":
        key = str(raw.get("key") or "").strip().lower()
        if not key:
            raise ValueError("Action 'press' requires non-empty string 'key'.")
        action.key = key

    elif action_type == "hotkey":
        keys_raw = raw.get("keys")
        if not isinstance(keys_raw, list) or not keys_raw:
            raise ValueError("Action 'hotkey' requires non-empty list 'keys'.")
        cleaned = [str(k).strip().lower() for k in keys_raw if str(k).strip()]
        if not cleaned:
            raise ValueError("Action 'hotkey' requires valid key names.")
        action.keys = cleaned

    elif action_type == "wait":
        secs = _to_float(raw.get("seconds", 0.5), "seconds")
        action.seconds = max(0.0, min(10.0, secs))

    elif action_type in ("ask_confirm", "done"):
        if not action.reason:
            action.reason = str(raw.get("message") or raw.get("text") or "").strip()

    return action


def _extract_json_blob(text: str) -> str:
    stripped = (text or "").strip()
    if not stripped:
        raise ValueError("Model returned empty response.")

    fence = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", stripped, flags=re.IGNORECASE)
    if fence:
        return fence.group(1).strip()

    start = stripped.find("{")
    end = stripped.rfind("}")
    if start != -1 and end != -1 and end > start:
        return stripped[start : end + 1]

    raise ValueError(f"No JSON object found in model output: {stripped[:200]}")


def parse_agent_response(raw_text: str) -> AgentResponse:
    """Parse strict JSON object from LLM output into AgentResponse."""
    blob = _extract_json_blob(raw_text)
    data = json.loads(blob)
    if not isinstance(data, dict):
        raise ValueError("Model JSON root must be an object.")

    say = str(data.get("say") or "").strip()
    raw_actions = data.get("actions")
    if raw_actions is None:
        # Accept single-action shorthand {"type": "click", ...}
        if "type" in data or "action" in data:
            raw_actions = [data]
        else:
            raw_actions = []

    if not isinstance(raw_actions, list):
        raise ValueError("Field 'actions' must be a JSON array.")

    actions = [validate_action_dict(item) for item in raw_actions]
    return AgentResponse(say=say, actions=actions, raw=raw_text)


def classify_high_risk(action: AgentAction) -> tuple[bool, str]:
    """Detect high-stakes actions that require explicit user confirmation."""
    if action.type == "ask_confirm":
        return True, action.reason or "Confirmation requested by assistant."
    if action.high_risk:
        return True, action.reason or f"Action '{action.type}' flagged high risk by model."

    if action.type == "type" and action.text:
        for pat in HIGH_RISK_TEXT_PATTERNS:
            if re.search(pat, action.text, flags=re.IGNORECASE):
                return True, f"Potentially destructive command detected in typed text: {action.text[:80]}"

    if action.type in ("click", "double_click", "right_click") and action.label:
        for pat in HIGH_RISK_LABEL_PATTERNS:
            if re.search(pat, action.label, flags=re.IGNORECASE):
                return True, f"High-stakes UI target label detected: '{action.label}'."

    if action.type == "hotkey":
        combo = tuple(k.lower() for k in action.keys)
        if combo in (("shift", "delete"), ("ctrl", "shift", "delete")):
            return True, f"Permanent delete shortcut detected: {'+'.join(action.keys)}"
        if combo in (("ctrl", "enter"), ("alt", "s")):
            if action.label and re.search(r"send|submit|post|mail", action.label, flags=re.IGNORECASE):
                return True, f"Send/submit hotkey detected on '{action.label}'."

    if action.type == "press" and action.key in ("delete", "del"):
        if action.label and re.search(r"file|folder|message|email|permanent", action.label, flags=re.IGNORECASE):
            return True, f"Delete key on '{action.label}' requires confirmation."

    return False, ""

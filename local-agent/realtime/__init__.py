"""OmniDesk AI — Real-time Windows desktop computer-use engine."""

from .actions import AgentAction, AgentResponse, parse_agent_response, classify_high_risk
from .config import RealtimeConfig
from .engine import RealTimeAgentEngine
from .prompts import REALTIME_SYSTEM_PROMPT
from .safety import DoubleEscTracker, MouseOverrideDetector, SafetyGuard, AuditLogger

__all__ = [
    "AgentAction",
    "AgentResponse",
    "AuditLogger",
    "DoubleEscTracker",
    "MouseOverrideDetector",
    "REALTIME_SYSTEM_PROMPT",
    "RealTimeAgentEngine",
    "RealtimeConfig",
    "SafetyGuard",
    "classify_high_risk",
    "parse_agent_response",
]

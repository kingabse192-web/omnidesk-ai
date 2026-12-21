# OmniDesk Real-Time Desktop Computer-Use (Skydive-style)

This module adds a real-time **screen capture -> vision LLM -> mouse/keyboard action** loop for Windows.

## Folder structure

```text
local-agent/
  realtime/
    __init__.py
    config.py                 # endpoints, FPS, safety settings, STT/TTS flags
    prompts.py                # system prompt + strict JSON action contract
    actions.py                # action schema/parser/high-risk classifier
    capture.py                # low-latency active-monitor screenshots (MSS + Pillow)
    controller.py             # pyautogui mouse/keyboard executor (JSON commands)
    safety.py                 # double-Esc kill switch, mouse override, confirmations, audit log
    llm_client.py             # llama.cpp / Ollama / OpenAI-compatible vision client
    voice.py                  # async STT interrupt + TTS output
    engine.py                 # main real-time agent loop
    screen_capture_action_loop.py  # WORKING core script (run this)
```

## 1) Continuous Screen Capture
- Captures active monitor frames at low latency (`mss`)
- Resizes/compresses JPEG for fast vision inference
- Sends image + goal + recent feedback to a vision-capable LLM

## 2) Mouse & Keyboard Control (JSON commands)
The model must return strict JSON:

```json
{
  "say": "Short status update.",
  "actions": [
    {"type":"move","x":120,"y":240},
    {"type":"click","x":120,"y":240,"button":"left"},
    {"type":"type","text":"hello"},
    {"type":"hotkey","keys":["ctrl","s"]},
    {"type":"done","reason":"Completed."}
  ]
}
```

Supported actions: `move`, `click`, `double_click`, `right_click`, `drag`, `scroll`, `type`, `press`, `hotkey`, `wait`, `ask_confirm`, `done`.

## 3) Real-Time Voice & Interrupt Loop
- STT runs in background (optional) and pushes transcripts as interrupts
- New typed instruction during execution also interrupts current action queue
- TTS speaks short status updates and can be interrupted

## 4) Safety & Kill-Switch
- **Double-Esc** global kill switch (press Esc twice quickly)
- **Manual mouse-move override** halts AI control
- **High-risk confirmation** before send/submit/publish/buy/delete/destructive commands
- JSONL audit log: `%APPDATA%\OmniDesk AI\realtime_audit.jsonl`

## Run (Windows)

Install deps (inside `local-agent` venv):
```powershell
pip install -r requirements.txt
```

### Local llama.cpp vision model
```powershell
python realtime/screen_capture_action_loop.py --provider llamacpp --endpoint http://127.0.0.1:8089/v1/chat/completions --model local-vision --goal "Open Notepad and type hello"
```

### Ollama vision model
```powershell
python realtime/screen_capture_action_loop.py --provider ollama --endpoint http://127.0.0.1:11434 --model llava --goal "Describe what is on screen"
```

### Safe dry-run (no mouse/keyboard actions)
```powershell
python realtime/screen_capture_action_loop.py --dry-run --goal "Test the loop"
```

## Runtime controls
- Type a new instruction while running = **interrupt + adjust plan**
- `stop` = interrupt current task
- `resume` = resume after kill-switch halt
- `quit` = exit
- **Esc + Esc** = emergency stop
- Move mouse manually = yield control

# OmniDesk AI — True Offline AI Architecture

OmniDesk AI is designed as a local-first, privacy-respecting desktop assistant. Unlike standard AI tools that rely on cloud APIs, OmniDesk AI runs entirely on your local hardware.

## 1. Local Inference Engine

The heart of OmniDesk AI is **llama.cpp**, integrated via a supervised **llama-server** process.

- **OpenAI Compatibility**: llama-server provides a local OpenAI-compatible API at `http://127.0.0.1:8089/v1`.
- **GGUF Format**: Supports any model in the GGUF binary format (Llama 3, Qwen 2.5, DeepSeek, Mistral, etc.).
- **GPU Acceleration**: Supports hardware acceleration via NVIDIA CUDA, AMD Vulkan, and Apple Metal.
- **Dynamic Offloading**: Automatically calculates how many layers to offload to VRAM based on your system profiling.

## 2. Privacy & Data Sovereignty

When Deep Search is disabled, OmniDesk AI maintains a strict zero-data-out policy:

- **No Cloud Inference**: No requests are sent to Gemini, OpenAI, or Anthropic.
- **No Telemetry**: No usage statistics or logs are transmitted to external servers.
- **Local Storage**: All project metadata, chat history, and model registrations are stored in `./data/omnidesk_store.json`.
- **Sandbox Compliance**: Operates within authorized directory boundaries for file operations.

## 3. Hardware Requirements

OmniDesk AI profiles your hardware to ensure smooth performance:

- **Minimal**: 8 GB RAM (Runs 1B-3B parameter models or heavily quantized 8B models).
- **Recommended**: 16 GB+ RAM & 8 GB VRAM (Runs 7B-14B models with high speed).
- **Professional**: 32 GB+ RAM & 12 GB+ VRAM (Runs 30B+ models).

## 4. Disconnected Operations

The application continues to function without an internet connection. You can:
- Chat with your loaded model.
- Operate your computer (Mouse/Keyboard/Apps).
- Edit code and run local tests.
- Inspect project structures.
- Manage local model weights.

## 5. Security Guardrails

Even in offline mode, security is enforced:
- **Loopback Only**: All services bind to `127.0.0.1`.
- **Token Pairing**: The Desktop Companion requires a random hex token for every request.
- **Permission Domains**: Explicit approval required for screen capture, file writes, and terminal commands.

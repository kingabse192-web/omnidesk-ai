# OmniDesk AI — Vision, Screen Observation & Permission Repair Report

**Updated:** November 16, 2026  
**Classification:** Backend Gate & OCR/UIA Pipeline `IMPLEMENTED, NOT PHYSICALLY TESTED` | Live Win32 Capture & OCR Execution `BLOCKED BY ENVIRONMENT` (Linux Sandbox)

---

## 1. Security & Permission Gate Fix (`/api/vision/analyze-screen`)

- **Previous Defect:** Unapproved HTTP requests to `/api/vision/analyze-screen` could bypass explicit screen observation permission depending on caller defaults.
- **Source Fix (`server.ts` & `src/services/visionService.ts`):**
  - Default `userApproved` is strictly `false`.
  - Authorization succeeds **only** when `Boolean(userApproved)` is explicitly passed by an intentional UI action (`ComputerControl.tsx` `Run Vision Diagnostics`), `store.permissions.screen === 'allow_session'`, or `store.sessionGrants.screen === true`.
  - Otherwise returns `HTTP 403 { success: false, code: 'PERMISSION_REQUIRED', permissionDomain: 'screen' }`.
  - Unit & acceptance tests (`phaseRepair.test.ts` + `windows_acceptance_suite.ts`) confirm rejection by default (`HTTP 403`).

---

## 2. Local Multi-Backend Screen OCR & UIA Grounding (`local-agent/main.py`)

- **OCR Auto-Detection (`_detect_ocr_engine` + `_run_ocr_on_pil`):**
  1. `pytesseract` (if installed with Tesseract binary),
  2. `winocr` (Windows Runtime native OCR wrapper),
  3. Built-in Windows WinRT `Windows.Media.Ocr.OcrEngine` invoked locally via PowerShell (zero pip downloads or external network calls required on Windows 10/11).
  - If no OCR engine is available on the host, `/screen/observe` reports `ocr_available: false` honestly instead of synthesizing placeholder text.
- **Window & UIA Metadata:**
  - `/context/active` and `/screen/observe` capture Win32 foreground `GetWindowRect` bounds (`left`, `top`, `right`, `bottom`), `window_title`, `app_name`, `pid`, `hwnd`, and clickable UI Automation controls with screen coordinates.
- **Window Focus & Input Verification:**
  - `/windows/focus` uses `_windows_force_focus()` and verifies `GetForegroundWindow() == target_hwnd`, returning `HTTP 409` instead of false success if OS focus stealing prevention blocks activation.
  - `/windows/action` implements distinct `'switch'` (real foreground activation with verification) vs `'restore'` (`SW_RESTORE`).
  - `/computer/mouse` clamps targets against virtual-desktop multi-monitor bounds and verifies post-move cursor coordinates; `/computer/keyboard` verifies foreground target and falls back to clipboard paste for unicode text.

---

## 3. Multimodal Vision (`--mmproj`) vs Text-Only GGUF Honesty

- `ModelManager.tsx` and `/api/models` (`/PATCH /api/models/:id`) now allow configuring an optional `.mmproj` GGUF multimodal projector path (`mmprojPath`) via text input or Electron native file picker.
- `server.ts` passes `--mmproj <resolvedMmprojPath>` to `llama-server` when launching a vision-capable model.
- `VisionService.inspectScreenContent()` inspects local UIA controls + local OCR text deterministically for **all** models, sends image frames to `llama-server` **only** when `modelSupportsVision` is true (`supportsVision` or `mmprojPath`), and appends an explicit note whenever the active GGUF lacks a multimodal projector so the user knows analysis relied strictly on UIA/OCR without inventing pixel descriptions.

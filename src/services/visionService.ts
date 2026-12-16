export interface ScreenObservationContext {
  active_window?: {
    window_title?: string;
    app_name?: string;
    pid?: number;
    hwnd?: number | string;
    bounds?: { left: number; top: number; right: number; bottom: number };
  };
  uia_elements?: Array<{
    name: string;
    control_type?: string;
    x: number;
    y: number;
    width?: number;
    height?: number;
  }>;
  ocr_text?: string;
  ocr_available?: boolean;
  ocr_engine?: string;
}

export interface ScreenAnalysisResult {
  available: boolean;
  activeApp?: string;
  activeWindowTitle?: string;
  visibleWindows?: string[];
  editorContent?: string;
  terminalOutput?: string;
  ocrText?: string;
  detectedErrors?: string[];
  clickableElements?: Array<{
    label: string;
    type: 'button' | 'menu' | 'input' | 'tab' | 'icon';
    x: number;
    y: number;
    confidence: number;
  }>;
  signalSources?: Array<'uia' | 'ocr' | 'vlm'>;
  summary: string;
  requiresPermissionNotice?: string;
}

export interface InspectScreenOptions {
  observation?: ScreenObservationContext | null;
  llamaEndpoint?: string;
  modelName?: string;
  modelSupportsVision?: boolean;
}

function mapUiaControlType(rawType?: string): 'button' | 'menu' | 'input' | 'tab' | 'icon' {
  const lower = String(rawType || '').toLowerCase();
  if (lower.includes('edit') || lower.includes('text') || lower.includes('combo')) return 'input';
  if (lower.includes('menu')) return 'menu';
  if (lower.includes('tab')) return 'tab';
  if (lower.includes('list') || lower.includes('tree')) return 'icon';
  return 'button';
}

function extractErrorsFromText(text: string): string[] {
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  const errorLines: string[] = [];
  for (const line of lines) {
    if (/(error|exception|traceback|failed|fatal|syntaxerror|typeerror|errno)/i.test(line)) {
      const trimmed = line.trim();
      if (trimmed && !errorLines.includes(trimmed)) {
        errorLines.push(trimmed.slice(0, 220));
      }
    }
    if (errorLines.length >= 10) break;
  }
  return errorLines;
}

export class VisionService {
  /**
   * Inspects captured workstation display using strictly local signals:
   * 1) Desktop Companion UI Automation tree & foreground window metadata
   * 2) Desktop Companion local OCR text (when installed)
   * 3) Loaded local multimodal GGUF model via llama-server (if vision-capable)
   * Never fabricates window titles, coordinates, or OCR text.
   */
  public async inspectScreenContent(
    base64Image: string,
    prompt: string = 'Analyze this workstation screen, identifying open windows, visible text, error messages, and interactive UI controls.',
    userPermissionGranted: boolean = false,
    options?: InspectScreenOptions
  ): Promise<ScreenAnalysisResult> {
    if (!base64Image || base64Image.length < 50) {
      return {
        available: false,
        summary: 'Screen observation is unavailable: no screen capture buffer was provided. Connect the desktop companion or run capture_screen first.',
      };
    }

    if (!userPermissionGranted) {
      return {
        available: false,
        summary: 'Screen transmission paused: explicit user authorization is required before workstation display pixels can be processed.',
        requiresPermissionNotice: 'Screen observation requires explicit user permission. Please allow "screen" access in the Permissions Center or Task approval prompt.',
      };
    }

    const signalSources: Array<'uia' | 'ocr' | 'vlm'> = [];
    const obs = options?.observation;
    const clickableElements: NonNullable<ScreenAnalysisResult['clickableElements']> = [];

    if (obs?.uia_elements && obs.uia_elements.length > 0) {
      signalSources.push('uia');
      for (const el of obs.uia_elements.slice(0, 40)) {
        if (!el.name) continue;
        clickableElements.push({
          label: el.name,
          type: mapUiaControlType(el.control_type),
          x: Number(el.x) || 0,
          y: Number(el.y) || 0,
          confidence: 0.95,
        });
      }
    }

    const ocrText = obs?.ocr_text?.trim() || '';
    if (ocrText) {
      signalSources.push('ocr');
    }

    const detectedErrors = extractErrorsFromText(ocrText);
    const activeApp = obs?.active_window?.app_name || undefined;
    const activeWindowTitle = obs?.active_window?.window_title || undefined;

    let vlmSummary = '';
    if (options?.llamaEndpoint && options?.modelSupportsVision) {
      try {
        const cleanDataUrl = base64Image.startsWith('data:')
          ? base64Image
          : `data:image/png;base64,${base64Image}`;

        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 30_000);
        const res = await fetch(`${options.llamaEndpoint.replace(/\/+$/, '')}/v1/chat/completions`, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: options.modelName || 'local-vision-gguf',
            messages: [
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: `${prompt}\n${activeWindowTitle ? `Foreground Window: "${activeWindowTitle}" (${activeApp || 'unknown app'}).` : ''}\n${ocrText ? `Local OCR text:\n${ocrText.slice(0, 1500)}` : ''}`,
                  },
                  {
                    type: 'image_url',
                    image_url: { url: cleanDataUrl },
                  },
                ],
              },
            ],
            temperature: 0.2,
            max_tokens: 512,
            stream: false,
          }),
        });
        clearTimeout(timer);
        if (res.ok) {
          const data: any = await res.json();
          const content = data?.choices?.[0]?.message?.content?.trim();
          if (content) {
            vlmSummary = content;
            signalSources.push('vlm');
          }
        }
      } catch {
        // Fallback to UIA + OCR facts cleanly without crashing
      }
    }

    const summaryParts: string[] = [];
    if (vlmSummary) {
      summaryParts.push(vlmSummary);
    }
    if (activeWindowTitle || activeApp) {
      summaryParts.push(
        `Foreground window: "${activeWindowTitle || 'Unknown'}"${activeApp ? ` (${activeApp})` : ''}.`
      );
    }
    if (clickableElements.length > 0) {
      summaryParts.push(
        `Detected ${clickableElements.length} UI Automation interactive elements: ${clickableElements
          .slice(0, 8)
          .map(e => `"${e.label}" @(${e.x},${e.y})`)
          .join(', ')}.`
      );
    }
    if (ocrText) {
      summaryParts.push(`Extracted OCR text (${ocrText.length} chars): "${ocrText.slice(0, 400).replace(/\s+/g, ' ')}".`);
    }

    if (summaryParts.length === 0) {
      summaryParts.push(
        'Screen pixels captured locally, but neither UI Automation metadata, local OCR text, nor a loaded multimodal vision GGUF model was available to interpret pixel contents.'
      );
    } else if (!options?.modelSupportsVision) {
      summaryParts.push(
        '[Note: Active GGUF model has no multimodal vision projector (--mmproj); analysis reflects live Windows UIA & local OCR only.]'
      );
    }

    return {
      available: true,
      activeApp,
      activeWindowTitle,
      visibleWindows: activeWindowTitle ? [activeWindowTitle] : [],
      ocrText: ocrText || undefined,
      detectedErrors,
      clickableElements,
      signalSources,
      summary: summaryParts.join(' '),
    };
  }
}

export const visionService = new VisionService();

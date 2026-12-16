/**
 * OmniDesk AI - Environment & Capability Detection
 * Accurately detects runtime environment (Windows native, Linux, macOS, or Cloud Sandbox),
 * display server availability, companion reachability/auth, and llama-server process status.
 */

export interface SystemCapabilities {
  platform: 'win32' | 'linux' | 'darwin' | string;
  isHeadless: boolean;
  displayAvailable: boolean;
  companionStatus: 'offline' | 'unpaired' | 'connected';
  companionReachable?: boolean;
  companionAuthenticated?: boolean;
  companionEndpoint: string;
  companionLatencyMs?: number;
  llamaBinary: string | null;
  llamaPort?: number;
  llamaServerRunning: boolean;
  llamaSupervisorState: 'unloaded' | 'launching' | 'loading_weights' | 'ready' | 'error' | 'binary_missing';
  gpuInfo: string;
  runtimeMode: 'windows_native' | 'local_linux_dev';
  networkPolicy?: 'local_only' | 'deep_search' | 'offline_strict';
  workstationContext?: {
    activeWindow?: string;
    workMode?: string;
  };
}

export const DEFAULT_CAPABILITIES: SystemCapabilities = {
  platform: 'linux',
  isHeadless: true,
  displayAvailable: false,
  companionStatus: 'offline',
  companionReachable: false,
  companionAuthenticated: false,
  companionEndpoint: 'http://127.0.0.1:8765',
  llamaBinary: null,
  llamaPort: 8089,
  llamaServerRunning: false,
  llamaSupervisorState: 'unloaded',
  gpuInfo: 'Local CPU Runtime (Headless Linux Dev)',
  runtimeMode: 'local_linux_dev',
  networkPolicy: 'local_only',
};

/**
 * Parses raw capabilities response from server.
 */
export function evaluateCapabilities(raw: Partial<SystemCapabilities>): SystemCapabilities {
  const platform = raw.platform || (typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows') ? 'win32' : 'linux');
  const isHeadless = raw.isHeadless ?? (platform !== 'win32');
  const displayAvailable = raw.displayAvailable ?? (!isHeadless);
  const companionStatus: SystemCapabilities['companionStatus'] =
    raw.companionStatus === 'connected'
      ? 'connected'
      : raw.companionStatus === 'unpaired'
      ? 'unpaired'
      : 'offline';
  const runtimeMode = platform === 'win32' ? 'windows_native' : 'local_linux_dev';

  return {
    platform,
    isHeadless,
    displayAvailable,
    companionStatus,
    companionReachable: raw.companionReachable ?? (companionStatus !== 'offline'),
    companionAuthenticated: raw.companionAuthenticated ?? (companionStatus === 'connected'),
    companionEndpoint: raw.companionEndpoint || 'http://127.0.0.1:8765',
    companionLatencyMs: raw.companionLatencyMs,
    llamaBinary: raw.llamaBinary || null,
    llamaPort: raw.llamaPort || 8089,
    llamaServerRunning: Boolean(raw.llamaServerRunning),
    llamaSupervisorState: raw.llamaSupervisorState || (raw.llamaServerRunning ? 'ready' : 'unloaded'),
    gpuInfo: raw.gpuInfo || 'Detected via system probe',
    runtimeMode,
    networkPolicy: raw.networkPolicy || 'local_only',
    workstationContext: raw.workstationContext,
  };
}

/**
 * Formats a user-friendly diagnostic description of current environment capabilities.
 */
export function formatCapabilityDiagnostics(caps: SystemCapabilities): string {
  const parts: string[] = [];
  const llamaPort = caps.llamaPort || 8089;

  if (caps.runtimeMode === 'local_linux_dev') {
    parts.push('Running in Local Linux Dev Environment (Headless).');
    parts.push('Desktop mouse/keyboard automation requires pairing with the local Windows companion at 127.0.0.1:8765.');
  } else {
    parts.push('Running in Native Windows Environment.');
    parts.push('Direct Win32 desktop automation available.');
  }

  if (caps.companionStatus === 'unpaired') {
    parts.push('Desktop companion is reachable at 127.0.0.1:8765 but awaiting token pairing.');
  }

  if (caps.llamaServerRunning) {
    parts.push(`llama-server active on port ${llamaPort}.`);
  } else if (caps.llamaBinary) {
    parts.push(`llama-server binary detected at ${caps.llamaBinary} (stopped).`);
  } else {
    parts.push('llama-server binary not found on local PATH. Download from llama.cpp releases.');
  }

  return parts.join(' ');
}

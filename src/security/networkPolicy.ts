/**
 * OmniDesk AI - Local-First Network Policy Enforcement & Outbound Request Audit
 * Ensures strict offline-by-default operation with zero unrequested outbound calls.
 */

export type NetworkPolicyMode = 'local_only' | 'deep_search' | 'offline_strict';

export type OutboundCategory =
  | 'loopback'
  | 'deep_search'
  | 'web_browser'
  | 'model_discovery'
  | 'model_download'
  | 'internet_check'
  | 'other';

export interface OutboundNetworkLogEntry {
  id: string;
  timestamp: number;
  category: OutboundCategory;
  url: string;
  method: string;
  allowed: boolean;
  blockedReason?: string;
  statusCode?: number;
}

export class NetworkPolicyBlockedError extends Error {
  public readonly code = 'NETWORK_BLOCKED_BY_POLICY';
  public readonly statusCode = 403;
  public readonly category: OutboundCategory;
  public readonly policyMode: NetworkPolicyMode;

  constructor(message: string, category: OutboundCategory, policyMode: NetworkPolicyMode) {
    super(message);
    this.name = 'NetworkPolicyBlockedError';
    this.category = category;
    this.policyMode = policyMode;
  }
}

export function normalizeNetworkPolicyMode(raw: unknown): NetworkPolicyMode {
  if (raw === 'deep_search' || raw === 'offline_strict' || raw === 'local_only') {
    return raw;
  }
  return 'local_only';
}

export function isLoopbackTargetUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withScheme);
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

export interface NetworkEvaluationInput {
  mode: NetworkPolicyMode;
  category: OutboundCategory;
  targetUrl: string;
  deepSearchExplicitlyEnabled?: boolean;
}

export interface NetworkEvaluationResult {
  allowed: boolean;
  isLoopback: boolean;
  reason?: string;
}

/**
 * Pure policy evaluation for outbound network requests.
 */
export function evaluateNetworkAccess(input: NetworkEvaluationInput): NetworkEvaluationResult {
  const isLoopback = isLoopbackTargetUrl(input.targetUrl);
  if (isLoopback || input.category === 'loopback') {
    return { allowed: true, isLoopback: true };
  }

  if (input.mode === 'offline_strict') {
    return {
      allowed: false,
      isLoopback: false,
      reason:
        'Strict Offline Mode is enabled: all optional outbound internet connections (Deep Search, Browser, HuggingFace) are blocked.',
    };
  }

  if (input.mode === 'local_only') {
    return {
      allowed: false,
      isLoopback: false,
      reason:
        'Local Only Mode is active (offline by default). Switch network policy to Deep Search Mode in Network & Privacy to allow explicit outbound requests.',
    };
  }

  // Deep Search Mode allows explicit user-initiated internet actions only
  if (input.category === 'deep_search' && !input.deepSearchExplicitlyEnabled) {
    return {
      allowed: false,
      isLoopback: false,
      reason:
        'Deep Search is toggled OFF for this message. Enable Deep Search explicitly before querying external search providers.',
    };
  }

  if (input.category === 'other') {
    return {
      allowed: false,
      isLoopback: false,
      reason: 'Unclassified background outbound requests are blocked by OmniDesk local-first policy.',
    };
  }

  return { allowed: true, isLoopback: false };
}

export class OutboundNetworkController {
  private mode: NetworkPolicyMode = 'local_only';
  private logs: OutboundNetworkLogEntry[] = [];
  private onLogCallback?: (entry: OutboundNetworkLogEntry) => void;

  constructor(initialMode: NetworkPolicyMode = 'local_only') {
    this.mode = normalizeNetworkPolicyMode(initialMode);
  }

  public getMode(): NetworkPolicyMode {
    return this.mode;
  }

  public setMode(next: NetworkPolicyMode): NetworkPolicyMode {
    this.mode = normalizeNetworkPolicyMode(next);
    return this.mode;
  }

  public setOnLog(cb: (entry: OutboundNetworkLogEntry) => void): void {
    this.onLogCallback = cb;
  }

  public seedLogs(entries: OutboundNetworkLogEntry[]): void {
    this.logs = entries.slice(-200);
  }

  public getLogs(limit = 100): OutboundNetworkLogEntry[] {
    return this.logs.slice(-limit).reverse();
  }

  public clearLogs(): void {
    this.logs = [];
  }

  public assertAllowed(params: {
    category: OutboundCategory;
    url: string;
    method?: string;
    deepSearchExplicitlyEnabled?: boolean;
  }): OutboundNetworkLogEntry {
    const decision = evaluateNetworkAccess({
      mode: this.mode,
      category: params.category,
      targetUrl: params.url,
      deepSearchExplicitlyEnabled: params.deepSearchExplicitlyEnabled,
    });

    const entry: OutboundNetworkLogEntry = {
      id: `net_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      category: decision.isLoopback ? 'loopback' : params.category,
      url: params.url,
      method: (params.method || 'GET').toUpperCase(),
      allowed: decision.allowed,
      blockedReason: decision.reason,
    };

    if (!decision.isLoopback) {
      this.logs.push(entry);
      if (this.logs.length > 200) this.logs.shift();
      this.onLogCallback?.(entry);
    }

    if (!decision.allowed) {
      throw new NetworkPolicyBlockedError(
        decision.reason || 'Blocked by local network policy.',
        params.category,
        this.mode
      );
    }

    return entry;
  }
}

export const outboundNetworkController = new OutboundNetworkController('local_only');

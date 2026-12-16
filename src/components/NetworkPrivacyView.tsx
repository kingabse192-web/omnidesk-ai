import React, { useState, useEffect, useCallback } from 'react';
import {
  WifiOff,
  Globe,
  ShieldAlert,
  ShieldCheck,
  Database,
  Server,
  Cpu,
  RefreshCw,
  Trash2,
  Download,
  CheckCircle2,
  XCircle,
  Lock,
  Activity,
} from 'lucide-react';
import { NetworkPolicyMode, NetworkPrivacyStatus } from '../types';

interface NetworkPrivacyViewProps {
  networkPolicy: NetworkPolicyMode;
  onChangeNetworkPolicy: (mode: NetworkPolicyMode) => Promise<void> | void;
  onSyncCapabilities?: () => void;
}

export const NetworkPrivacyView: React.FC<NetworkPrivacyViewProps> = ({
  networkPolicy,
  onChangeNetworkPolicy,
  onSyncCapabilities,
}) => {
  const [status, setStatus] = useState<NetworkPrivacyStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const [isCheckingInternet, setIsCheckingInternet] = useState(false);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [internetCheckResult, setInternetCheckResult] = useState<{
    checkedAt?: number;
    online: boolean;
    blockedByPolicy?: boolean;
    latencyMs?: number;
    error?: string;
  } | null>(null);
  const [backupResult, setBackupResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const fetchStatus = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/network/status');
      if (res.ok) {
        const data = await res.json();
        setStatus(data);
      }
    } catch {
      // ignore offline
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus, networkPolicy]);

  const handleSelectMode = async (mode: NetworkPolicyMode) => {
    setIsSwitching(true);
    setInternetCheckResult(null);
    try {
      await onChangeNetworkPolicy(mode);
      await fetchStatus();
      onSyncCapabilities?.();
    } finally {
      setIsSwitching(false);
    }
  };

  const handleCheckInternet = async () => {
    setIsCheckingInternet(true);
    setInternetCheckResult(null);
    try {
      const res = await fetch('/api/network/check-internet', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      setInternetCheckResult({
        online: Boolean(data.online),
        blockedByPolicy: Boolean(data.blockedByPolicy),
        latencyMs: data.latencyMs,
        error: data.error,
        checkedAt: data.checkedAt || Date.now(),
      });
      await fetchStatus();
    } catch (err: any) {
      setInternetCheckResult({
        online: false,
        error: err?.message || 'Internet check failed',
      });
    } finally {
      setIsCheckingInternet(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      await fetch('/api/network/logs/clear', { method: 'POST' });
      await fetchStatus();
    } catch {
      // ignore
    }
  };

  const handleBackupDatabase = async () => {
    setIsBackingUp(true);
    setBackupResult(null);
    try {
      const res = await fetch('/api/storage/backup', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setBackupResult({
          ok: true,
          text: `SQLite backup created (${(data.sizeBytes / 1024).toFixed(1)} KB): ${data.backupPath}`,
        });
      } else {
        setBackupResult({
          ok: false,
          text: data.error || 'Failed to create SQLite backup.',
        });
      }
    } finally {
      setIsBackingUp(false);
    }
  };

  const policyOptions: Array<{
    mode: NetworkPolicyMode;
    title: string;
    badge: string;
    description: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    {
      mode: 'local_only',
      title: 'Local Only (Default Offline)',
      badge: 'OFFLINE DEFAULT',
      description:
        'Only loopback 127.0.0.1 traffic runs (Backend, llama-server, Python Companion). Deep Search, Browser navigation, and HuggingFace Hub downloads are blocked until switched.',
      icon: <WifiOff className="w-4 h-4 text-emerald-400" />,
      accent: 'border-emerald-600/80 bg-emerald-950/20',
    },
    {
      mode: 'deep_search',
      title: 'Deep Search & Downloads Enabled',
      badge: 'EXPLICIT REQUESTS ONLY',
      description:
        'Permits optional user-triggered Deep Search queries, Web Browser navigation, and GGUF downloads from HuggingFace. Normal local GGUF chat still remains 100% offline.',
      icon: <Globe className="w-4 h-4 text-amber-400" />,
      accent: 'border-amber-600/80 bg-amber-950/20',
    },
    {
      mode: 'offline_strict',
      title: 'Disable All Optional Network Access',
      badge: 'AIR-GAPPED STRICT',
      description:
        'Hard-blocks ALL non-loopback outbound HTTP(S) traffic including Deep Search, Web Browser, connectivity checks, and model downloads.',
      icon: <Lock className="w-4 h-4 text-rose-400" />,
      accent: 'border-rose-600/80 bg-rose-950/20',
    },
  ];

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-zinc-100">
              Network & Privacy Dashboard
            </h1>
            <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 font-mono border border-emerald-800">
              100% LOCAL LOOPBACK RUNTIME
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Zero cloud APIs, zero telemetry, zero remote databases, and zero automatic background network checks. All inference and persistence live locally on your computer.
          </p>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          <button
            onClick={handleCheckInternet}
            disabled={isCheckingInternet}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 text-xs font-medium transition-colors cursor-pointer"
          >
            <Activity className={`w-3.5 h-3.5 text-indigo-400 ${isCheckingInternet ? 'animate-spin' : ''}`} />
            <span>{isCheckingInternet ? 'Checking...' : 'Check Internet Reachability'}</span>
          </button>
          <button
            onClick={fetchStatus}
            disabled={isLoading}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* On-demand Internet Check Feedback */}
      {internetCheckResult && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            internetCheckResult.blockedByPolicy
              ? 'bg-emerald-950/30 border-emerald-800 text-emerald-200'
              : internetCheckResult.online
              ? 'bg-indigo-950/30 border-indigo-800 text-indigo-200'
              : 'bg-amber-950/30 border-amber-800 text-amber-200'
          }`}
        >
          <div className="flex items-center space-x-2.5">
            {internetCheckResult.blockedByPolicy ? (
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : internetCheckResult.online ? (
              <CheckCircle2 className="w-4 h-4 text-indigo-400 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <span>
              {internetCheckResult.blockedByPolicy
                ? `Outbound test blocked by active policy (${networkPolicy}): ${internetCheckResult.error}`
                : internetCheckResult.online
                ? `Host internet reachable (${internetCheckResult.latencyMs}ms). Optional Deep Search can connect when requested.`
                : `Offline or unreachable: ${internetCheckResult.error || 'No internet access'}`}
            </span>
          </div>
          <span className="text-[10px] font-mono opacity-80">Manual Check Only</span>
        </div>
      )}

      {/* Network Policy Mode Selector */}
      <div className="space-y-3">
        <div className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
          Outbound Network Policy
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {policyOptions.map(opt => {
            const active = networkPolicy === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                disabled={isSwitching}
                onClick={() => handleSelectMode(opt.mode)}
                className={`text-left p-4 rounded-xl border transition-all space-y-2.5 cursor-pointer ${
                  active
                    ? `${opt.accent} shadow-md`
                    : 'bg-zinc-900/50 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center space-x-2">
                    <div className="p-1.5 rounded-lg bg-zinc-950 border border-zinc-800">{opt.icon}</div>
                    <span className="font-semibold text-xs text-zinc-100">{opt.title}</span>
                  </div>
                  <span
                    className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${
                      active
                        ? 'bg-zinc-950 text-zinc-100 border border-zinc-700'
                        : 'bg-zinc-950 text-zinc-500 border border-zinc-800'
                    }`}
                  >
                    {active ? 'ACTIVE' : opt.badge}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">{opt.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Local Services & SQLite Storage Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
        <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="font-semibold text-zinc-200 flex items-center space-x-1.5">
              <Cpu className="w-4 h-4 text-indigo-400" />
              <span>Local llama-server</span>
            </span>
            <span
              className={`w-2 h-2 rounded-full ${
                status?.llamaRunning ? 'bg-emerald-400' : 'bg-zinc-600'
              }`}
            />
          </div>
          <div className="font-mono text-[11px] text-zinc-300">
            {status?.llamaEndpoint || 'http://127.0.0.1:8089'}
          </div>
          <div className="text-[11px] text-zinc-500">
            {status?.llamaRunning ? 'Running locally (127.0.0.1)' : 'Idle — loads on model selection'}
          </div>
        </div>

        <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="font-semibold text-zinc-200 flex items-center space-x-1.5">
              <Server className="w-4 h-4 text-indigo-400" />
              <span>Desktop Companion</span>
            </span>
            <span
              className={`w-2 h-2 rounded-full ${
                status?.companionOnline ? 'bg-emerald-400' : 'bg-zinc-600'
              }`}
            />
          </div>
          <div className="font-mono text-[11px] text-zinc-300">
            {status?.companionEndpoint || 'http://127.0.0.1:8765'}
          </div>
          <div className="text-[11px] text-zinc-500">
            {status?.companionOnline
              ? 'Authenticated local Win32/OS bridge'
              : status?.companionReachable
              ? 'Reachable (token pairing needed)'
              : 'Offline on loopback 8765'}
          </div>
        </div>

        <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="font-semibold text-zinc-200 flex items-center space-x-1.5">
              <Globe className="w-4 h-4 text-amber-400" />
              <span>Optional Deep Search</span>
            </span>
            <span
              className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${
                networkPolicy === 'deep_search'
                  ? 'bg-amber-950 text-amber-300 border border-amber-800'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {networkPolicy === 'deep_search' ? 'READY' : 'BLOCKED'}
            </span>
          </div>
          <div className="font-mono text-[11px] text-zinc-300 truncate">
            {status?.searchProviders?.activePrimaryProvider || 'DuckDuckGo HTML (Built-in)'}
          </div>
          <div className="text-[11px] text-zinc-500">
            {networkPolicy === 'deep_search'
              ? 'Runs only when Deep Search button or Browser is used.'
              : 'Disabled by active Local-Only / Strict Offline policy.'}
          </div>
        </div>

        <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="font-semibold text-zinc-200 flex items-center space-x-1.5">
              <Database className="w-4 h-4 text-emerald-400" />
              <span>SQLite Local Store</span>
            </span>
            <button
              type="button"
              onClick={handleBackupDatabase}
              disabled={isBackingUp}
              className="flex items-center space-x-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] font-medium cursor-pointer"
            >
              <Download className="w-3 h-3 text-indigo-400" />
              <span>{isBackingUp ? 'Backing up...' : 'Backup DB'}</span>
            </button>
          </div>
          <div className="font-mono text-[10px] text-zinc-300 truncate" title={status?.dbPath || 'omnidesk.db'}>
            {status?.dbPath || './data/omnidesk.db'}
          </div>
          <div className="text-[11px] text-zinc-500">
            Persists chats, models, settings & logs cleanly offline.
          </div>
        </div>
      </div>

      {backupResult && (
        <div
          className={`p-3 rounded-lg border text-xs font-mono ${
            backupResult.ok
              ? 'bg-emerald-950/30 border-emerald-800 text-emerald-300'
              : 'bg-rose-950/30 border-rose-800 text-rose-300'
          }`}
        >
          {backupResult.text}
        </div>
      )}

      {/* Outbound Network Audit Log */}
      <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between bg-zinc-900/70">
          <div className="flex items-center space-x-3">
            <ShieldAlert className="w-4 h-4 text-indigo-400" />
            <div>
              <h2 className="text-xs font-semibold text-zinc-100">Outbound Network Request Audit Log</h2>
              <p className="text-[11px] text-zinc-400">
                Every non-loopback outbound attempt (allowed or blocked by policy) is recorded locally in SQLite.
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 text-[11px]">
            <span className="px-2 py-0.5 rounded bg-emerald-950/60 text-emerald-300 border border-emerald-800/60 font-mono">
              Allowed: {status?.allowedCount ?? 0}
            </span>
            <span className="px-2 py-0.5 rounded bg-rose-950/60 text-rose-300 border border-rose-800/60 font-mono">
              Blocked: {status?.blockedCount ?? 0}
            </span>
            <button
              onClick={handleClearLogs}
              className="flex items-center space-x-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          {!status?.outboundLogs || status.outboundLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500">
              No external network requests attempted. Your session has operated 100% offline on loopback (127.0.0.1).
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950/60 text-[10px] font-mono uppercase text-zinc-500">
                  <th className="py-2 px-3">Time</th>
                  <th className="py-2 px-3">Decision</th>
                  <th className="py-2 px-3">Category</th>
                  <th className="py-2 px-3">Destination URL</th>
                  <th className="py-2 px-3">Details / Policy Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {status.outboundLogs.map(entry => (
                  <tr key={entry.id} className="hover:bg-zinc-900/40">
                    <td className="py-2 px-3 font-mono text-[11px] text-zinc-400 whitespace-nowrap">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                          entry.allowed
                            ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                            : 'bg-rose-950 text-rose-300 border border-rose-800'
                        }`}
                      >
                        {entry.allowed ? 'ALLOWED' : 'BLOCKED'}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-indigo-300 whitespace-nowrap">
                      {entry.category}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-zinc-200 max-w-xs truncate" title={entry.url}>
                      {entry.method} {entry.url}
                    </td>
                    <td className="py-2 px-3 text-[11px] text-zinc-400">
                      {entry.blockedReason || (entry.allowed ? 'Permitted by user policy' : 'Blocked')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

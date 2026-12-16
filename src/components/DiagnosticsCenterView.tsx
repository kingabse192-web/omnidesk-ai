import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Play,
  RefreshCw,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';

interface DiagnosticCatalogEntry {
  id: string;
  name: string;
  category: string;
  endpoint: string;
}

interface DiagnosticRunResult {
  id: string;
  name: string;
  category: string;
  status: 'passed' | 'failed' | 'blocked';
  endpoint: string;
  durationMs: number;
  summary: string;
  error?: string;
  remediation?: string;
  details?: Record<string, any>;
  timestamp: number;
}

export const DiagnosticsCenterView: React.FC = () => {
  const [checks, setChecks] = useState<DiagnosticCatalogEntry[]>([]);
  const [results, setResults] = useState<Record<string, DiagnosticRunResult>>({});
  const [runningAll, setRunningAll] = useState(false);
  const [runningIds, setRunningIds] = useState<Record<string, boolean>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  const loadCatalog = async () => {
    setLoadError(null);
    try {
      const resp = await fetch('/api/diagnostics/checks');
      if (!resp.ok) {
        setLoadError(`Failed to load diagnostics catalog (HTTP ${resp.status})`);
        return;
      }
      const data = await resp.json();
      setChecks(Array.isArray(data.checks) ? data.checks : []);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to connect to diagnostics API');
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  const handleRunSingle = async (checkId: string) => {
    setRunningIds(prev => ({ ...prev, [checkId]: true }));
    setLoadError(null);
    try {
      const resp = await fetch(`/api/diagnostics/run/${encodeURIComponent(checkId)}`, {
        method: 'POST',
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data) {
        setResults(prev => ({ ...prev, [checkId]: data }));
      } else {
        setLoadError(data?.error || `Check "${checkId}" failed (HTTP ${resp.status})`);
      }
    } catch (err: any) {
      setLoadError(err?.message || `Failed executing check ${checkId}`);
    } finally {
      setRunningIds(prev => ({ ...prev, [checkId]: false }));
    }
  };

  const handleRunAll = async () => {
    setRunningAll(true);
    setLoadError(null);
    try {
      const resp = await fetch('/api/diagnostics/run-all', { method: 'POST' });
      const data = await resp.json().catch(() => null);
      if (resp.ok && Array.isArray(data?.results)) {
        const nextMap: Record<string, DiagnosticRunResult> = {};
        for (const r of data.results) {
          nextMap[r.id] = r;
        }
        setResults(nextMap);
      } else {
        setLoadError(data?.error || `Run-all diagnostics failed (HTTP ${resp.status})`);
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Failed running diagnostics suite');
    } finally {
      setRunningAll(false);
    }
  };

  const handleCopyJson = async () => {
    try {
      const payload = {
        generatedAt: new Date().toISOString(),
        checks: checks.map(c => results[c.id] || { ...c, status: 'not_run' }),
      };
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    } catch {}
  };

  const resultList = checks.map(c => results[c.id]).filter(Boolean) as DiagnosticRunResult[];
  const passedCount = resultList.filter(r => r.status === 'passed').length;
  const blockedCount = resultList.filter(r => r.status === 'blocked').length;
  const failedCount = resultList.filter(r => r.status === 'failed').length;
  const pendingCount = Math.max(0, checks.length - resultList.length);

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex items-center space-x-2.5">
            <h1 className="text-xl font-bold tracking-tight text-zinc-100">Workstation Diagnostics Center</h1>
            <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-950 text-indigo-400 font-mono border border-indigo-800/60">
              {checks.length} Real Subsystem Probes
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Execute live end-to-end checks against SQLite storage, Desktop Companion (127.0.0.1:8765), Win32 OCR/UIA, workspace path guards, llama-server binaries, and GGUF tool-calling readiness. Offline or OS-unavailable probes report BLOCKED honestly.
          </p>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyJson}
            disabled={resultList.length === 0}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5 text-zinc-400" />
            <span>{copiedReport ? 'Copied JSON' : 'Copy Report'}</span>
          </button>

          <button
            type="button"
            onClick={handleRunAll}
            disabled={runningAll || checks.length === 0}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium shadow-sm transition-all cursor-pointer whitespace-nowrap"
          >
            {runningAll ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>{runningAll ? 'Running All Checks...' : 'Run All Checks'}</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/80 text-rose-200 text-xs flex items-center space-x-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Telemetry Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
          <div className="text-[10px] font-mono uppercase text-zinc-500">Passed</div>
          <div className="text-xl font-bold font-mono text-emerald-400 mt-0.5">{passedCount}</div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
          <div className="text-[10px] font-mono uppercase text-zinc-500">Blocked / Offline</div>
          <div className="text-xl font-bold font-mono text-amber-400 mt-0.5">{blockedCount}</div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
          <div className="text-[10px] font-mono uppercase text-zinc-500">Failed</div>
          <div className="text-xl font-bold font-mono text-rose-400 mt-0.5">{failedCount}</div>
        </div>
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-3.5">
          <div className="text-[10px] font-mono uppercase text-zinc-500">Not Yet Run</div>
          <div className="text-xl font-bold font-mono text-zinc-300 mt-0.5">{pendingCount}</div>
        </div>
      </div>

      {/* Diagnostic Checks Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-6">
        {checks.map(check => {
          const res = results[check.id];
          const isRunning = runningIds[check.id] || (runningAll && !res);
          const status = res?.status;

          return (
            <div
              key={check.id}
              data-testid={`diagnostic-check-${check.id}`}
              className={`bg-zinc-900/60 border rounded-xl p-4 space-y-3 transition-colors ${
                status === 'passed'
                  ? 'border-emerald-800/60'
                  : status === 'failed'
                  ? 'border-rose-800/70'
                  : status === 'blocked'
                  ? 'border-amber-800/60'
                  : 'border-zinc-800'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center space-x-2">
                    <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-950 text-zinc-400 border border-zinc-800 whitespace-nowrap shrink-0">
                      {check.category}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500 truncate" title={res?.endpoint || check.endpoint}>
                      {res?.endpoint || check.endpoint}
                    </span>
                  </div>
                  <h2 className="text-xs font-semibold text-zinc-100 flex items-center space-x-1.5">
                    <Activity className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    <span>{check.name}</span>
                  </h2>
                </div>

                <div className="flex items-center space-x-2 shrink-0">
                  {status === 'passed' && (
                    <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-emerald-950 text-emerald-300 border border-emerald-800">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Passed</span>
                    </span>
                  )}
                  {status === 'blocked' && (
                    <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-amber-950 text-amber-300 border border-amber-800">
                      <ShieldAlert className="w-3 h-3" />
                      <span>Blocked</span>
                    </span>
                  )}
                  {status === 'failed' && (
                    <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-rose-950 text-rose-300 border border-rose-800">
                      <XCircle className="w-3 h-3" />
                      <span>Failed</span>
                    </span>
                  )}
                  {!status && (
                    <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-zinc-800 text-zinc-400">
                      <Clock className="w-3 h-3" />
                      <span>Idle</span>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => handleRunSingle(check.id)}
                    disabled={isRunning || runningAll}
                    className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-200 text-[11px] font-medium cursor-pointer"
                  >
                    {isRunning ? 'Running...' : 'Run'}
                  </button>
                </div>
              </div>

              {res ? (
                <div className="space-y-2 text-[11px]">
                  <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-lg p-2.5 text-zinc-200 leading-relaxed">
                    {res.summary}
                  </div>

                  {res.error && (
                    <div className="text-[10px] font-mono text-rose-300 bg-rose-950/30 border border-rose-900/50 rounded px-2.5 py-1.5">
                      Error: {res.error}
                    </div>
                  )}

                  {res.remediation && (
                    <div className="flex items-start space-x-1.5 text-[11px] text-amber-200/90 bg-amber-950/25 border border-amber-900/40 rounded px-2.5 py-1.5">
                      <Wrench className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span>{res.remediation}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500 pt-0.5">
                    <span>Latency: {res.durationMs}ms</span>
                    <span>Checked: {new Date(res.timestamp).toLocaleTimeString()}</span>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-zinc-500 bg-zinc-950/40 border border-zinc-800/60 rounded-lg p-2.5">
                  Click Run or Run All Checks to execute a live probe for <span className="font-mono text-zinc-400">{check.id}</span>.
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

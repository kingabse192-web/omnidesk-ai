import React, { useState } from 'react';
import {
  AlertTriangle,
  Server,
  Monitor,
  Download,
  CheckCircle2,
  XCircle,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Cpu,
  ShieldCheck,
  ExternalLink,
  Terminal,
} from 'lucide-react';
import { SystemCapabilities } from '../services/capabilities';

interface EnvironmentBannerProps {
  capabilities: SystemCapabilities;
  onRefresh: () => void;
  onOpenCompanionModal: () => void;
  onOpenSetupWizard: () => void;
}

export const EnvironmentBanner: React.FC<EnvironmentBannerProps> = ({
  capabilities,
  onRefresh,
  onOpenCompanionModal,
  onOpenSetupWizard,
}) => {
  const [expanded, setExpanded] = useState(false);
  const isLocalLinuxDev = capabilities.runtimeMode !== 'windows_native';
  const companionOnline = capabilities.companionStatus === 'connected';
  const companionUnpaired = capabilities.companionStatus === 'unpaired';
  const llamaRunning = capabilities.llamaServerRunning;
  const llamaPort = (capabilities as any).llamaPort || 8089;
  const networkPolicy = capabilities.networkPolicy || 'local_only';

  return (
    <div className="shrink-0 bg-zinc-900/90 border-b border-zinc-800 text-xs px-4 py-2 transition-all">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Core Status Summary */}
        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-1.5 font-medium">
            <span className="text-zinc-400">Runtime:</span>
            <span
              className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold ${
                isLocalLinuxDev
                  ? 'bg-zinc-800 text-zinc-200 border border-zinc-700'
                  : 'bg-emerald-950/70 text-emerald-300 border border-emerald-800/60'
              }`}
            >
              {isLocalLinuxDev ? 'Local Linux Host (Dev)' : 'Native Windows Host'}
            </span>
          </div>

          <div className="hidden md:flex items-center space-x-1.5 text-zinc-300">
            <span className="text-zinc-500">•</span>
            <span
              className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
                networkPolicy === 'deep_search'
                  ? 'bg-amber-950/60 text-amber-300 border-amber-800/70'
                  : networkPolicy === 'offline_strict'
                  ? 'bg-rose-950/60 text-rose-300 border-rose-800/70'
                  : 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70'
              }`}
            >
              {networkPolicy === 'deep_search'
                ? 'Network: Deep Search'
                : networkPolicy === 'offline_strict'
                ? 'Network: Strict Offline'
                : 'Network: Local Only'}
            </span>
          </div>

          {/* Companion Indicator */}
          <div className="flex items-center space-x-1.5 text-zinc-300">
            <span className="text-zinc-500">•</span>
            <span className="text-zinc-400">Companion Bridge:</span>
            <span
              className={`flex items-center space-x-1 px-1.5 py-0.2 rounded font-mono text-[10px] ${
                companionOnline
                  ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                  : companionUnpaired
                  ? 'bg-amber-950 text-amber-300 border border-amber-800'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  companionOnline ? 'bg-emerald-400 animate-pulse' : companionUnpaired ? 'bg-amber-400' : 'bg-rose-500'
                }`}
              />
              <span>
                {companionOnline ? 'Online (8765)' : companionUnpaired ? 'Unpaired (8765)' : 'Offline'}
              </span>
            </span>
          </div>

          {/* llama-server Indicator */}
          <div className="hidden sm:flex items-center space-x-1.5 text-zinc-300">
            <span className="text-zinc-500">•</span>
            <span className="text-zinc-400">llama-server:</span>
            <span
              className={`flex items-center space-x-1 px-1.5 py-0.2 rounded font-mono text-[10px] ${
                llamaRunning
                  ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  llamaRunning ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>{llamaRunning ? `Ready (${llamaPort})` : 'Offline'}</span>
            </span>
          </div>
        </div>

        {/* Action Controls & Diagnostics Toggle */}
        <div className="flex items-center space-x-2">
          {!companionOnline && (
            <a
              href="/api/download/companion-bat"
              download="start.bat"
              className="flex items-center space-x-1 px-2.5 py-1 rounded bg-indigo-600/90 hover:bg-indigo-500 text-white text-[11px] font-medium shadow-sm transition-colors cursor-pointer"
              title="Download start.bat to run companion on Windows"
            >
              <Download className="w-3 h-3" />
              <span>Download Bridge (.bat)</span>
            </a>
          )}

          <button
            onClick={onOpenCompanionModal}
            className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] font-medium transition-colors cursor-pointer"
          >
            Bridge Setup
          </button>

          <button
            onClick={onRefresh}
            title="Probe host capabilities and refresh status"
            className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setExpanded(!expanded)}
            className="flex items-center space-x-1 px-2 py-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer text-[11px]"
          >
            <span>{expanded ? 'Hide Diagnostics' : 'Capabilities'}</span>
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Expanded Capabilities Matrix */}
      {expanded && (
        <div className="mt-3 pt-3 border-t border-zinc-800/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[11px]">
          <div className="bg-zinc-950/70 p-2.5 rounded-lg border border-zinc-800/80 space-y-1">
            <span className="text-zinc-500 font-semibold block text-[10px] uppercase">Display Server</span>
            <div className="flex items-center space-x-1.5 text-zinc-200">
              <Monitor className="w-3.5 h-3.5 text-indigo-400" />
              <span>{capabilities.displayAvailable ? 'Physical Display Available' : 'Headless (No Display Server)'}</span>
            </div>
            <p className="text-[10px] text-zinc-400">
              {capabilities.displayAvailable
                ? 'Direct Win32 screen capture supported.'
                : 'Use In-Browser Screen Share tab or run companion on Windows PC.'}
            </p>
          </div>

          <div className="bg-zinc-950/70 p-2.5 rounded-lg border border-zinc-800/80 space-y-1">
            <span className="text-zinc-500 font-semibold block text-[10px] uppercase">Desktop Automation</span>
            <div className="flex items-center space-x-1.5 text-zinc-200">
              <Terminal className="w-3.5 h-3.5 text-indigo-400" />
              <span>{companionOnline ? 'Companion Active (Win32)' : 'Requires Companion Bridge'}</span>
            </div>
            <p className="text-[10px] text-zinc-400">
              {companionOnline
                ? 'Mouse, keyboard, and terminal dispatch enabled.'
                : 'Launch local-agent/start.bat to control your desktop.'}
            </p>
          </div>

          <div className="bg-zinc-950/70 p-2.5 rounded-lg border border-zinc-800/80 space-y-1">
            <span className="text-zinc-500 font-semibold block text-[10px] uppercase">Local Model Engine</span>
            <div className="flex items-center space-x-1.5 text-zinc-200">
              <Cpu className="w-3.5 h-3.5 text-indigo-400" />
              <span>{capabilities.llamaBinary ? 'llama-server Detected' : 'llama-server Missing'}</span>
            </div>
            <p className="text-[10px] text-zinc-400 truncate" title={capabilities.llamaBinary || 'Not on PATH'}>
              {capabilities.llamaBinary ? capabilities.llamaBinary : 'Download llama.cpp release for Windows.'}
            </p>
          </div>

          <div className="bg-zinc-950/70 p-2.5 rounded-lg border border-zinc-800/80 space-y-1">
            <span className="text-zinc-500 font-semibold block text-[10px] uppercase">Security Protocol</span>
            <div className="flex items-center space-x-1.5 text-zinc-200">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Zero-Trust Permission Gate</span>
            </div>
            <p className="text-[10px] text-zinc-400">
              3-tier policy (Copilot / Assistant / Autonomous). Loopback 127.0.0.1 token verification.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

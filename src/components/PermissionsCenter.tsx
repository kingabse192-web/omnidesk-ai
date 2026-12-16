import React, { useState, useEffect, useCallback } from 'react';
import {
  AlertTriangle,
  RotateCcw,
  FileCode,
  Terminal,
  MousePointer,
  Keyboard,
  Monitor,
  FolderOpen,
  Globe,
  Clipboard,
  Sparkles,
  Settings2,
  RefreshCw,
  Check,
  KeyRound,
  Cpu,
} from 'lucide-react';
import {
  PermissionSettings,
  PermissionPolicy,
} from '../security/permissions';

interface SearchProvidersInfo {
  searxngConfigured: boolean;
  searxngUrl: string;
  activePrimaryProvider: string;
  fallbackProviders: Array<{ id: string; name: string; requiresKey: boolean; description: string }>;
  offlineNotice: string;
}

interface PermissionsCenterProps {
  permissions: PermissionSettings;
  sessionGrants: Record<string, boolean>;
  onUpdatePolicy: (domain: keyof PermissionSettings, policy: PermissionPolicy) => void;
  onRevokeAllGrants: () => void;
  onSettingsSaved?: () => void;
  onOpenSetupWizard?: () => void;
}

export const PermissionsCenter: React.FC<PermissionsCenterProps> = ({
  permissions,
  sessionGrants,
  onUpdatePolicy,
  onRevokeAllGrants,
  onSettingsSaved,
  onOpenSetupWizard,
}) => {
  const [llamaPort, setLlamaPort] = useState('8089');
  const [customBinaryPath, setCustomBinaryPath] = useState('');
  const [detectedBinary, setDetectedBinary] = useState<string | null>(null);
  const [expectedBinaryName, setExpectedBinaryName] = useState('llama-server');
  const [dataDir, setDataDir] = useState('');
  const [platform, setPlatform] = useState('linux');
  const [customModelsDir, setCustomModelsDir] = useState('');
  const [companionMaskedToken, setCompanionMaskedToken] = useState('');
  const [companionTokenConfigured, setCompanionTokenConfigured] = useState(false);
  const [searxngUrl, setSearxngUrl] = useState('');
  const [searchProviders, setSearchProviders] = useState<SearchProvidersInfo | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const s = await res.json();
        setLlamaPort(String(s.llamaServerPort ?? 8089));
        setCustomBinaryPath(s.customLlamaBinaryPath || '');
        setDetectedBinary(s.detectedLlamaBinary || null);
        setExpectedBinaryName(s.expectedBinaryName || (s.platform === 'win32' ? 'llama-server.exe' : 'llama-server'));
        setDataDir(s.dataDir || '');
        setPlatform(s.platform || 'linux');
        setCustomModelsDir(s.customModelsDir || '');
        setCompanionMaskedToken(s.companionMaskedToken || '');
        setCompanionTokenConfigured(Boolean(s.companionTokenConfigured));
        setSearxngUrl(s.searxngUrl || '');
        setSearchProviders(s.searchProviders || null);
      }
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleBrowseBinary = async () => {
    const desktop = typeof window !== 'undefined' ? (window as any).omnideskDesktop : null;
    if (desktop?.openFileDialog) {
      const isWin = platform === 'win32';
      const selected = await desktop.openFileDialog({
        title: `Locate ${expectedBinaryName}`,
        filters: isWin
          ? [
              { name: 'Windows Executables', extensions: ['exe'] },
              { name: 'All Files', extensions: ['*'] },
            ]
          : [{ name: 'All Files', extensions: ['*'] }],
      });
      if (selected) {
        setCustomBinaryPath(selected);
        setSettingsFeedback(null);
      }
    }
  };

  const handleAutoDetectBinary = async () => {
    setIsDetecting(true);
    setSettingsFeedback(null);
    try {
      const res = await fetch('/api/settings/llama-binary/detect', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      setCustomBinaryPath('');
      setDetectedBinary(data.detectedLlamaBinary || null);
      setSettingsFeedback({
        ok: true,
        text: data.detectedLlamaBinary
          ? `Auto-discovered binary: ${data.detectedLlamaBinary}`
          : `No ${data.expectedBinaryName || expectedBinaryName} found in default OS locations.`,
      });
      onSettingsSaved?.();
    } finally {
      setIsDetecting(false);
    }
  };

  const handleRegenerateSecret = async () => {
    setIsRegenerating(true);
    setSettingsFeedback(null);
    try {
      const res = await fetch('/api/companion/regenerate', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setCompanionTokenConfigured(true);
        setCompanionMaskedToken(data.maskedToken || '••••');
        setSettingsFeedback({ ok: true, text: data.message || 'Generated fresh companion.secret token.' });
        onSettingsSaved?.();
      }
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleSaveRuntimeSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSettingsFeedback(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llamaServerPort: Number(llamaPort),
          customLlamaBinaryPath: customBinaryPath.trim(),
          customModelsDir: customModelsDir.trim(),
          searxngUrl: searxngUrl.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSettingsFeedback({ ok: false, text: data.error || 'Failed to save runtime settings.' });
        return;
      }
      setDetectedBinary(data.detectedLlamaBinary || null);
      setSearchProviders(data.searchProviders || null);
      setSettingsFeedback({
        ok: true,
        text: `Runtime settings saved (llama-server port ${data.llamaServerPort}).`,
      });
      onSettingsSaved?.();
    } finally {
      setIsSaving(false);
    }
  };

  const domains: Array<{
    id: keyof PermissionSettings;
    label: string;
    description: string;
    icon: React.ReactNode;
    isSensitive: boolean;
  }> = [
    {
      id: 'screen',
      label: 'Screen Observation',
      description: 'Allow OmniDesk to view the desktop monitor for visual error diagnostics and context understanding.',
      icon: <Monitor className="w-4 h-4 text-emerald-400" />,
      isSensitive: true,
    },
    {
      id: 'terminal',
      label: 'Terminal Command Execution',
      description: 'Execute approved shell and terminal commands with captured stdout/stderr output.',
      icon: <Terminal className="w-4 h-4 text-amber-400" />,
      isSensitive: true,
    },
    {
      id: 'file_write',
      label: 'File Modification & Writing',
      description: 'Create, modify, rename, or write file contents within authorized project workspaces.',
      icon: <FolderOpen className="w-4 h-4 text-rose-400" />,
      isSensitive: true,
    },
    {
      id: 'mouse',
      label: 'Physical Mouse Control',
      description: 'Perform mouse movements, single/double clicks, scrolling, and dragging via desktop companion.',
      icon: <MousePointer className="w-4 h-4 text-indigo-400" />,
      isSensitive: true,
    },
    {
      id: 'keyboard',
      label: 'Physical Keyboard Input',
      description: 'Simulate text typing and keyboard shortcuts (e.g. Enter, Esc, Ctrl+C) on workstation.',
      icon: <Keyboard className="w-4 h-4 text-indigo-400" />,
      isSensitive: true,
    },
    {
      id: 'file_read',
      label: 'File & Directory Reading',
      description: 'Inspect file trees and read source files inside authorized directories.',
      icon: <FileCode className="w-4 h-4 text-blue-400" />,
      isSensitive: false,
    },
    {
      id: 'browser',
      label: 'Browser Navigation & Web Search',
      description: 'Open public documentation URLs and perform web searches.',
      icon: <Globe className="w-4 h-4 text-teal-400" />,
      isSensitive: false,
    },
    {
      id: 'clipboard',
      label: 'Clipboard Access',
      description: 'Read or write temporary text to system clipboard.',
      icon: <Clipboard className="w-4 h-4 text-purple-400" />,
      isSensitive: true,
    },
    {
      id: 'app_launch',
      label: 'Application Launching',
      description: 'Launch designated workstation software (e.g. VS Code, browser, terminal).',
      icon: <Sparkles className="w-4 h-4 text-cyan-400" />,
      isSensitive: true,
    },
  ];

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-zinc-100">Settings, Permissions & Security Center</h1>
            <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 font-mono border border-emerald-800 whitespace-nowrap">
              Offline-First Zero-Trust
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Manage local llama-server runtime settings, optional Deep Search providers, persistent storage paths, and per-domain execution permissions.
          </p>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          {onOpenSetupWizard && (
            <button
              onClick={onOpenSetupWizard}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span>Run Setup Wizard</span>
            </button>
          )}
          <button
            onClick={onRevokeAllGrants}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>Revoke All Session Grants</span>
          </button>
        </div>
      </div>

      {/* Local Runtime & Deep Search Configuration Panel */}
      <form
        onSubmit={handleSaveRuntimeSettings}
        className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <div className="flex items-center space-x-2">
            <Cpu className="w-4 h-4 text-indigo-400" />
            <h2 className="font-semibold text-sm text-zinc-100">Local Runtime, Storage & Deep Search Settings</h2>
          </div>
          <button
            type="submit"
            disabled={isSaving}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium text-xs cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Saving...' : 'Save Runtime Settings'}</span>
          </button>
        </div>

        {settingsFeedback && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs ${
              settingsFeedback.ok
                ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                : 'bg-rose-950/40 border-rose-800 text-rose-300'
            }`}
          >
            {settingsFeedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="settings-llama-port" className="font-medium text-zinc-300 block">
              llama-server Port
            </label>
            <input
              id="settings-llama-port"
              type="number"
              min={1024}
              max={65535}
              value={llamaPort}
              onChange={e => setLlamaPort(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 font-mono text-zinc-100 focus:outline-none focus:border-indigo-500"
            />
            <span className="text-[10px] text-zinc-500 block">Default: 8089 (no env var needed).</span>
          </div>

          <div className="md:col-span-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="settings-llama-binary" className="font-medium text-zinc-300">
                llama-server Binary Path ({expectedBinaryName})
              </label>
              <button
                type="button"
                onClick={handleAutoDetectBinary}
                disabled={isDetecting}
                className="text-[11px] text-indigo-400 hover:text-indigo-300 flex items-center space-x-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${isDetecting ? 'animate-spin' : ''}`} />
                <span>Auto-Detect</span>
              </button>
            </div>
            <div className="flex items-center space-x-2">
              <input
                id="settings-llama-binary"
                type="text"
                value={customBinaryPath}
                onChange={e => setCustomBinaryPath(e.target.value)}
                placeholder={
                  detectedBinary ||
                  (platform === 'win32' ? 'C:\\llama.cpp\\llama-server.exe' : 'Auto-discovered on host PATH when installed')
                }
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
              />
              {typeof window !== 'undefined' && (window as any).omnideskDesktop?.openFileDialog && (
                <button
                  type="button"
                  onClick={handleBrowseBinary}
                  className="px-3 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg font-medium flex items-center space-x-1 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Browse</span>
                </button>
              )}
            </div>
            <span className="text-[10px] text-zinc-500 block">
              {detectedBinary
                ? `Active binary: ${detectedBinary}`
                : platform !== 'win32'
                ? 'Linux dev host does not require a Windows .exe binary.'
                : 'Leave blank to use automatic discovery for llama-server.exe.'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div className="space-y-1.5">
            <label htmlFor="settings-searxng-url" className="font-medium text-zinc-300 block">
              Optional SearXNG Instance URL (Deep Search)
            </label>
            <input
              id="settings-searxng-url"
              type="url"
              value={searxngUrl}
              onChange={e => setSearxngUrl(e.target.value)}
              placeholder="Optional (e.g. http://127.0.0.1:8888)"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
            />
            <span className="text-[10px] text-zinc-400 block">
              {searchProviders?.offlineNotice ||
                'Optional: Uses built-in keyless DuckDuckGo HTML & Lite fallbacks when left blank.'}
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="font-medium text-zinc-300">Persistent Storage & Auto-Paired Companion Secret</div>
            <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400">Data Dir:</span>
                <span className="font-mono text-zinc-200 truncate max-w-[260px]">{dataDir || './data'}</span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400 flex items-center space-x-1">
                  <KeyRound className="w-3 h-3 text-emerald-400" />
                  <span>Secret:</span>
                </span>
                <div className="flex items-center space-x-2">
                  <span className="font-mono text-emerald-300">
                    {companionTokenConfigured ? companionMaskedToken : 'Revoked'}
                  </span>
                  <button
                    type="button"
                    onClick={handleRegenerateSecret}
                    disabled={isRegenerating}
                    className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] cursor-pointer"
                  >
                    {isRegenerating ? '...' : 'Regenerate'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </form>

      {/* Mandatory Protected Operations Banner */}
      <div className="bg-amber-950/20 border border-amber-800/60 rounded-xl p-4 space-y-2 text-xs">
        <div className="flex items-center space-x-2 text-amber-400 font-semibold">
          <AlertTriangle className="w-4 h-4" />
          <span>Mandatory Explicit User Confirmations</span>
        </div>
        <p className="text-zinc-300 text-[11px] leading-relaxed">
          Regardless of session settings, the following operations <strong>always require explicit confirmation</strong> before execution:
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 pt-1 text-[10px] text-zinc-400 font-mono">
          <div className="bg-black/40 p-2 rounded border border-amber-900/40">✓ Deleting files</div>
          <div className="bg-black/40 p-2 rounded border border-amber-900/40">✓ Overwriting files</div>
          <div className="bg-black/40 p-2 rounded border border-amber-900/40">✓ Root / sudo commands</div>
          <div className="bg-black/40 p-2 rounded border border-amber-900/40">✓ Installing packages</div>
        </div>
      </div>

      {/* Domain Policies Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {domains.map(d => {
          const currentPolicy = permissions[d.id] || 'ask_every_time';
          const isSessionGranted = sessionGrants[d.id] === true;

          return (
            <div
              key={d.id}
              className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 space-y-3 flex flex-col justify-between"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-2">
                    <div className="p-1.5 rounded-lg bg-zinc-950 border border-zinc-800">
                      {d.icon}
                    </div>
                    <div>
                      <h3 className="font-semibold text-xs text-zinc-100">{d.label}</h3>
                      <span className="text-[10px] text-zinc-500 font-mono uppercase">
                        Domain: {d.id}
                      </span>
                    </div>
                  </div>

                  {isSessionGranted && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800 font-mono">
                      ACTIVE GRANT
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-zinc-400 leading-relaxed">{d.description}</p>
              </div>

              {/* Policy Select Radio Group */}
              <div className="pt-2 border-t border-zinc-800/80 space-y-1.5">
                <label className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider block">
                  Policy Mode
                </label>
                <div className="grid grid-cols-3 gap-1 text-[10px]">
                  <button
                    onClick={() => onUpdatePolicy(d.id, 'ask_every_time')}
                    className={`py-1 px-1.5 rounded font-medium text-center transition-colors cursor-pointer ${
                      currentPolicy === 'ask_every_time'
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'bg-zinc-950 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
                    }`}
                  >
                    Ask Every Time
                  </button>
                  <button
                    onClick={() => onUpdatePolicy(d.id, 'allow_session')}
                    className={`py-1 px-1.5 rounded font-medium text-center transition-colors cursor-pointer ${
                      currentPolicy === 'allow_session'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'bg-zinc-950 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
                    }`}
                  >
                    Allow Session
                  </button>
                  <button
                    onClick={() => onUpdatePolicy(d.id, 'deny')}
                    className={`py-1 px-1.5 rounded font-medium text-center transition-colors cursor-pointer ${
                      currentPolicy === 'deny'
                        ? 'bg-rose-600 text-white shadow-sm'
                        : 'bg-zinc-950 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
                    }`}
                  >
                    Deny
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

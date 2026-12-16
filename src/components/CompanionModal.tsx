import React, { useEffect, useState } from 'react';
import {
  Server,
  Radio,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  RefreshCw,
  Terminal,
  ExternalLink,
  Shield,
  Monitor,
  Cpu,
  Download,
} from 'lucide-react';
import { CompanionStatus } from '../types';

interface CompanionModalProps {
  isOpen: boolean;
  onClose: () => void;
  companionStatus: CompanionStatus;
  onCheckStatus: () => void;
  onPairToken: (token: string) => Promise<{ success: boolean; message?: string }>;
  onRevokeToken: () => Promise<void>;
  onRegenerateToken?: () => Promise<{ success: boolean; message?: string; maskedToken?: string }>;
}

export const CompanionModal: React.FC<CompanionModalProps> = ({
  isOpen,
  onClose,
  companionStatus,
  onCheckStatus,
  onPairToken,
  onRevokeToken,
  onRegenerateToken,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [isPinging, setIsPinging] = useState(false);
  const [isPairing, setIsPairing] = useState(false);
  const [pairFeedback, setPairFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const copySnippet = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handlePing = () => {
    setIsPinging(true);
    onCheckStatus();
    setTimeout(() => setIsPinging(false), 800);
  };

  const handleSaveToken = async () => {
    if (!tokenInput.trim()) {
      setPairFeedback({ ok: false, text: 'Enter the pairing token before verifying.' });
      return;
    }
    setIsPairing(true);
    setPairFeedback(null);
    try {
      const result = await onPairToken(tokenInput.trim());
      setPairFeedback({
        ok: result.success,
        text: result.message || (result.success ? 'Paired successfully.' : 'Token saved; awaiting companion connection.'),
      });
      if (result.success) {
        setTokenInput('');
      }
    } finally {
      setIsPairing(false);
    }
  };

  const handleRevoke = async () => {
    setIsPairing(true);
    try {
      await onRevokeToken();
      setTokenInput('');
      setPairFeedback({ ok: true, text: 'Pairing token and session permissions revoked.' });
    } finally {
      setIsPairing(false);
    }
  };

  const handleRegenerate = async () => {
    if (!onRegenerateToken) return;
    setIsPairing(true);
    setPairFeedback(null);
    try {
      const result = await onRegenerateToken();
      setTokenInput('');
      setPairFeedback({
        ok: result.success,
        text: result.message || 'Generated fresh cryptographic token in companion.secret.',
      });
    } finally {
      setIsPairing(false);
    }
  };

  const isUnpaired = Boolean(companionStatus.reachable && !companionStatus.authenticated);

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-2xl w-full p-6 space-y-5 shadow-2xl overflow-y-auto max-h-[90vh] text-xs">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-xl bg-indigo-950 border border-indigo-800 text-indigo-400">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-sm text-zinc-100">Desktop Companion Connection</h2>
              <p className="text-[11px] text-zinc-400">
                Bridge local GGUF models, physical mouse/keyboard control, and guarded file operations.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close companion modal"
            className="p-1 rounded text-zinc-400 hover:text-zinc-200 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Live Status Card */}
        <div
          className={`p-4 rounded-xl border flex items-center justify-between ${
            companionStatus.online
              ? 'bg-emerald-950/20 border-emerald-800/80 text-emerald-300'
              : isUnpaired
              ? 'bg-amber-950/20 border-amber-800/80 text-amber-300'
              : 'bg-zinc-950/60 border-zinc-800 text-zinc-400'
          }`}
        >
          <div className="flex items-center space-x-3">
            <div
              className={`w-3 h-3 rounded-full ${
                companionStatus.online
                  ? 'bg-emerald-400 animate-pulse'
                  : isUnpaired
                  ? 'bg-amber-400'
                  : 'bg-rose-500'
              }`}
            />
            <div>
              <div className="font-semibold text-xs text-zinc-200">
                {companionStatus.online
                  ? 'Companion Connected & Authenticated'
                  : isUnpaired
                  ? 'Companion Reachable — Authentication Token Required'
                  : 'Companion Offline'}
              </div>
              <div className="text-[10px] font-mono text-zinc-400">
                Endpoint: {companionStatus.endpoint}
                {companionStatus.latencyMs && ` (${companionStatus.latencyMs}ms)`}
                {companionStatus.maskedToken && ` • Key: ${companionStatus.maskedToken}`}
              </div>
            </div>
          </div>

          <button
            onClick={handlePing}
            disabled={isPinging}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-xs flex items-center space-x-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isPinging ? 'animate-spin text-indigo-400' : ''}`} />
            <span>Test Connection</span>
          </button>
        </div>

        {/* Pairing Security Token */}
        <div className="bg-zinc-950/60 p-3.5 rounded-xl border border-zinc-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <label htmlFor="companion-token-input" className="block text-[11px] font-semibold text-zinc-300">
              Security Pairing Token (X-OmniDesk-Token)
            </label>
            {companionStatus.tokenConfigured && (
              <span className="text-[10px] font-mono text-zinc-400">
                Configured: {companionStatus.maskedToken || '••••'}
              </span>
            )}
          </div>
          <div className="flex items-center space-x-2">
            <input
              id="companion-token-input"
              type="password"
              value={tokenInput}
              onChange={e => setTokenInput(e.target.value)}
              placeholder="Paste token from %APPDATA%\OmniDesk AI\companion.secret or local-agent/config.json"
              className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2.5 py-1.5 text-xs text-zinc-200 font-mono focus:outline-none focus:border-indigo-500"
            />
            <button
              onClick={handleSaveToken}
              disabled={isPairing}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded font-medium text-xs cursor-pointer"
            >
              {isPairing ? 'Verifying...' : 'Pair & Verify'}
            </button>
            {onRegenerateToken && (
              <button
                onClick={handleRegenerate}
                disabled={isPairing}
                title="Generate a fresh cryptographic secret in companion.secret"
                className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 rounded font-medium text-xs cursor-pointer shrink-0"
              >
                Generate New
              </button>
            )}
            {companionStatus.tokenConfigured && (
              <button
                onClick={handleRevoke}
                disabled={isPairing}
                className="px-2.5 py-1.5 bg-rose-950 hover:bg-rose-900 text-rose-300 border border-rose-800/80 rounded font-medium text-xs cursor-pointer"
              >
                Revoke
              </button>
            )}
          </div>
          {pairFeedback && (
            <div
              className={`text-[11px] px-2.5 py-1.5 rounded border ${
                pairFeedback.ok
                  ? 'bg-emerald-950/50 border-emerald-800 text-emerald-300'
                  : 'bg-amber-950/50 border-amber-800 text-amber-300'
              }`}
            >
              {pairFeedback.text}
            </div>
          )}
          <p className="text-[10px] text-zinc-500">
            Tokens are synchronized atomically via <code>%APPDATA%\OmniDesk AI\companion.secret</code> on Windows and verified with constant-time comparison.
          </p>
        </div>

        {/* Download Companion Scripts Directly */}
        <div className="space-y-2">
          <h3 className="font-semibold text-xs text-zinc-200 flex items-center space-x-1.5">
            <Download className="w-4 h-4 text-indigo-400" />
            <span>Download Companion Bridge to Your Computer</span>
          </h3>
          <p className="text-[11px] text-zinc-400">
            Download the lightweight Python bridge and launcher script to enable physical mouse, keyboard, and display streaming.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <a
              href="/api/download/companion-bat"
              download="start.bat"
              className="p-2.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-center space-y-1 block transition-colors cursor-pointer"
            >
              <span className="font-semibold text-zinc-200 block text-xs">Windows Launcher</span>
              <span className="text-[10px] text-emerald-400 font-mono">start.bat (CMD/PS)</span>
            </a>
            <a
              href="/api/download/companion-script"
              download="desktop_bridge.py"
              className="p-2.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-center space-y-1 block transition-colors cursor-pointer"
            >
              <span className="font-semibold text-zinc-200 block text-xs">Bridge Python Script</span>
              <span className="text-[10px] text-indigo-400 font-mono">desktop_bridge.py</span>
            </a>
            <a
              href="/api/download/companion-sh"
              download="start.sh"
              className="p-2.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-center space-y-1 block transition-colors cursor-pointer"
            >
              <span className="font-semibold text-zinc-200 block text-xs">Linux / macOS Launcher</span>
              <span className="text-[10px] text-zinc-400 font-mono">start.sh (Bash)</span>
            </a>
          </div>
        </div>

        {/* Setup Instructions Tabs */}
        <div className="space-y-3">
          <h3 className="font-semibold text-xs text-zinc-200 flex items-center space-x-1.5">
            <Terminal className="w-4 h-4 text-indigo-400" />
            <span>Command-Line Quick Start</span>
          </h3>

          <div className="space-y-3">
            {/* Windows */}
            <div className="bg-zinc-950 rounded-lg p-3 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center justify-between text-zinc-400 font-sans text-xs">
                <span className="font-semibold text-zinc-300">Windows (Command Prompt / PowerShell):</span>
                <button
                  onClick={() => copySnippet('cd local-agent && start.bat', 'bat')}
                  className="flex items-center space-x-1 text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                  {copiedKey === 'bat' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span className="text-[10px]">{copiedKey === 'bat' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="text-emerald-400 bg-black/60 p-2 rounded overflow-x-auto">
                cd local-agent &amp;&amp; start.bat
              </pre>
            </div>

            {/* Linux / macOS */}
            <div className="bg-zinc-950 rounded-lg p-3 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center justify-between text-zinc-400 font-sans text-xs">
                <span className="font-semibold text-zinc-300">Linux / macOS:</span>
                <button
                  onClick={() => copySnippet('cd local-agent && chmod +x start.sh && ./start.sh', 'sh')}
                  className="flex items-center space-x-1 text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                  {copiedKey === 'sh' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span className="text-[10px]">{copiedKey === 'sh' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="text-emerald-400 bg-black/60 p-2 rounded overflow-x-auto">
                cd local-agent &amp;&amp; chmod +x start.sh &amp;&amp; ./start.sh
              </pre>
            </div>
          </div>
        </div>

        {/* Security Summary */}
        <div className="bg-zinc-950/60 p-3 rounded-lg border border-zinc-800 text-[11px] text-zinc-400 flex items-start space-x-2">
          <Shield className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <p>
            The companion binds strictly to loopback (<code>127.0.0.1</code>), does not expose external ports, and enforces session-level operator confirmation before any sensitive file or desktop action.
          </p>
        </div>

        {/* Footer */}
        <div className="flex justify-end pt-3 border-t border-zinc-800">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-xs cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

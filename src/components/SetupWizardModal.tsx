import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Monitor,
  HardDrive,
  FolderOpen,
  ArrowRight,
  ArrowLeft,
  Check,
  Zap,
  ShieldCheck,
  RefreshCw,
  KeyRound,
  Globe,
  Cpu,
} from 'lucide-react';
import { CompanionStatus } from '../types';

interface SearchProvidersInfo {
  searxngConfigured: boolean;
  searxngUrl: string;
  activePrimaryProvider: string;
  fallbackProviders: Array<{ id: string; name: string; requiresKey: boolean; description: string }>;
  offlineNotice: string;
}

interface SetupWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  companionStatus: CompanionStatus;
  onRefreshCompanion: () => void;
  onSettingsSaved?: () => void;
}

export const SetupWizardModal: React.FC<SetupWizardModalProps> = ({
  isOpen,
  onClose,
  companionStatus,
  onRefreshCompanion,
  onSettingsSaved,
}) => {
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [modelsPath, setModelsPath] = useState<string>('');
  const [llamaPort, setLlamaPort] = useState<string>('8089');
  const [customBinaryPath, setCustomBinaryPath] = useState<string>('');
  const [detectedBinaryPath, setDetectedBinaryPath] = useState<string | null>(null);
  const [expectedBinaryName, setExpectedBinaryName] = useState<string>('llama-server');
  const [dataDir, setDataDir] = useState<string>('');
  const [platform, setPlatform] = useState<string>('linux');
  const [companionTokenConfigured, setCompanionTokenConfigured] = useState<boolean>(false);
  const [companionMaskedToken, setCompanionMaskedToken] = useState<string>('');
  const [searxngUrl, setSearxngUrl] = useState<string>('');
  const [searchProviders, setSearchProviders] = useState<SearchProvidersInfo | null>(null);

  const [specs, setSpecs] = useState<{
    cpu: string;
    ram: string;
    gpu: string;
    vram: string;
    recommendedLayers: number;
    recommendedQuant: string;
  }>({
    cpu: 'Detecting...',
    ram: 'Detecting...',
    gpu: 'Detecting...',
    vram: 'Detecting...',
    recommendedLayers: 0,
    recommendedQuant: 'Q4_K_M',
  });

  const [isDetectingBinary, setIsDetectingBinary] = useState(false);
  const [isRotatingToken, setIsRotatingToken] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [stepFeedback, setStepFeedback] = useState<string | null>(null);
  const [testCaptureSuccess, setTestCaptureSuccess] = useState<boolean | null>(null);
  const [testCaptureMessage, setTestCaptureMessage] = useState<string>('');
  const pathInputRef = React.useRef<HTMLInputElement>(null);
  const binaryInputRef = React.useRef<HTMLInputElement>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const s = await res.json();
        setLlamaPort(String(s.llamaServerPort ?? 8089));
        setCustomBinaryPath(s.customLlamaBinaryPath || '');
        setDetectedBinaryPath(s.detectedLlamaBinary || null);
        setExpectedBinaryName(s.expectedBinaryName || (s.platform === 'win32' ? 'llama-server.exe' : 'llama-server'));
        setDataDir(s.dataDir || '');
        setPlatform(s.platform || 'linux');
        setModelsPath(s.customModelsDir || s.modelsDir || '');
        setCompanionTokenConfigured(Boolean(s.companionTokenConfigured));
        setCompanionMaskedToken(s.companionMaskedToken || '');
        setSearxngUrl(s.searxngUrl || '');
        setSearchProviders(s.searchProviders || null);
      }
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setSaveError(null);
    setStepFeedback(null);
    loadSettings();

    const detectHardware = async () => {
      try {
        const res = await fetch('/api/models/capabilities/recommendations');
        if (res.ok) {
          const data = await res.json();
          const hw = data.hardware;
          const isLowRam = hw.totalRamGb <= 8;

          setSpecs({
            cpu: `${hw.cpuModel || 'Generic CPU'} (${hw.cpuThreads || '?'} threads)`,
            ram: `${hw.totalRamGb} GB`,
            gpu: hw.gpuModel || 'Integrated Graphics',
            vram: `${hw.vramGb} GB VRAM`,
            recommendedLayers: isLowRam ? 0 : 33,
            recommendedQuant: isLowRam ? 'Q2_K or Q3_K_M' : 'Q4_K_M',
          });
        }
      } catch {
        // ignore hardware probe errors
      }
    };
    detectHardware();
  }, [isOpen, loadSettings]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isWindows = platform === 'win32';

  const handleBrowseFolder = async () => {
    const desktop = typeof window !== 'undefined' ? (window as any).omnideskDesktop : null;
    if (desktop?.openDirectoryDialog) {
      const selected = await desktop.openDirectoryDialog({
        title: 'Select Local GGUF Models Directory',
        defaultPath: modelsPath || undefined,
      });
      if (selected) {
        setModelsPath(selected);
      }
    } else {
      pathInputRef.current?.focus();
    }
  };

  const handleBrowseBinary = async () => {
    const desktop = typeof window !== 'undefined' ? (window as any).omnideskDesktop : null;
    if (desktop?.openFileDialog) {
      const selected = await desktop.openFileDialog({
        title: `Locate ${expectedBinaryName}`,
        filters: isWindows
          ? [
              { name: 'Windows Executables', extensions: ['exe'] },
              { name: 'All Files', extensions: ['*'] },
            ]
          : [{ name: 'All Files', extensions: ['*'] }],
      });
      if (selected) {
        setCustomBinaryPath(selected);
        setSaveError(null);
      }
    } else {
      binaryInputRef.current?.focus();
    }
  };

  const handleAutoDetectBinary = async () => {
    setIsDetectingBinary(true);
    setSaveError(null);
    setStepFeedback(null);
    try {
      const res = await fetch('/api/settings/llama-binary/detect', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      setCustomBinaryPath('');
      setDetectedBinaryPath(data.detectedLlamaBinary || null);
      setStepFeedback(
        data.detectedLlamaBinary
          ? `Detected ${data.expectedBinaryName}: ${data.detectedLlamaBinary}`
          : `No ${data.expectedBinaryName || expectedBinaryName} found in standard paths${!isWindows ? ' (optional on Linux dev host)' : ''}.`
      );
      onSettingsSaved?.();
    } finally {
      setIsDetectingBinary(false);
    }
  };

  const handleGenerateToken = async () => {
    setIsRotatingToken(true);
    setSaveError(null);
    try {
      const res = await fetch('/api/companion/regenerate', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setCompanionTokenConfigured(true);
        setCompanionMaskedToken(data.maskedToken || '••••');
        setStepFeedback(data.message || 'Generated fresh cryptographic companion token in companion.secret.');
        onRefreshCompanion();
        onSettingsSaved?.();
      }
    } finally {
      setIsRotatingToken(false);
    }
  };

  const handleTestScreen = async () => {
    setTestCaptureSuccess(null);
    setTestCaptureMessage('');
    try {
      const resp = await fetch('/api/context/active');
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.companion_online) {
        setTestCaptureSuccess(true);
        setTestCaptureMessage(
          data.active_window_title
            ? `Active window detected: "${data.active_window_title}" (${data.active_process_name || 'Process'})`
            : 'Desktop companion is connected and responsive on 127.0.0.1:8765.'
        );
      } else {
        setTestCaptureSuccess(false);
        setTestCaptureMessage(
          data.message || 'Desktop companion is offline on 127.0.0.1:8765. Start local-agent/start.bat on Windows to test desktop context.'
        );
      }
    } catch {
      setTestCaptureSuccess(false);
      setTestCaptureMessage('Failed to reach OmniDesk local API server.');
    }
  };

  const handleSaveAndComplete = async () => {
    setIsSaving(true);
    setSaveError(null);
    try {
      const parsedPort = Number(llamaPort);
      if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
        setSaveError('llama-server port must be a valid port between 1024 and 65535 (default 8089).');
        setCurrentStep(2);
        return;
      }

      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llamaServerPort: parsedPort,
          customLlamaBinaryPath: customBinaryPath.trim(),
          customModelsDir: modelsPath.trim(),
          searxngUrl: searxngUrl.trim(),
          setupCompleted: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(data.error || 'Failed to save configuration.');
        return;
      }
      onSettingsSaved?.();
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-zinc-950 border border-zinc-800 rounded-xl max-w-2xl w-full shadow-2xl flex flex-col overflow-hidden max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between bg-zinc-900/60">
          <div className="flex items-center space-x-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-white">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-100">OmniDesk AI — First-Run Setup & Runtime Config</h2>
              <p className="text-xs text-zinc-400">
                Step {currentStep} of 5: Hardware, llama-server, Storage, Models, and Optional Search
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close setup wizard"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Progress Bar */}
        <div className="w-full bg-zinc-900 h-1 flex">
          {[1, 2, 3, 4, 5].map(step => (
            <div
              key={step}
              className={`flex-1 h-full transition-colors ${
                currentStep >= step ? 'bg-indigo-500' : 'bg-zinc-800'
              }`}
            />
          ))}
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-sm text-zinc-300">
          {saveError && (
            <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800 text-rose-200 text-xs flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          {stepFeedback && (
            <div className="p-2.5 rounded-lg bg-indigo-950/40 border border-indigo-800/60 text-indigo-200 text-xs">
              {stepFeedback}
            </div>
          )}

          {/* STEP 1: Overview */}
          {currentStep === 1 && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-indigo-950/30 border border-indigo-800/50 flex space-x-3">
                <Monitor className="w-6 h-6 text-indigo-400 flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="font-semibold text-zinc-100">Zero-Manual-Secrets Offline Desktop Operator</h3>
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    OmniDesk AI initializes automatically with sensible local defaults: port <code className="text-indigo-300">8089</code> for
                    llama-server, persistent OS storage in your user data directory, an auto-generated cryptographic companion secret, and
                    built-in keyless Deep Search fallbacks. No cloud API keys or environment variables are required.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 text-center space-y-1">
                  <HardDrive className="w-5 h-5 mx-auto text-indigo-400" />
                  <div className="font-medium text-zinc-200 text-xs">GGUF & llama.cpp</div>
                  <div className="text-[11px] text-zinc-400">Auto-detects OS binary & defaults to port 8089.</div>
                </div>
                <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 text-center space-y-1">
                  <KeyRound className="w-5 h-5 mx-auto text-indigo-400" />
                  <div className="font-medium text-zinc-200 text-xs">Auto-Paired Companion</div>
                  <div className="text-[11px] text-zinc-400">Writes private 48-char token to companion.secret automatically.</div>
                </div>
                <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 text-center space-y-1">
                  <ShieldCheck className="w-5 h-5 mx-auto text-indigo-400" />
                  <div className="font-medium text-zinc-200 text-xs">Offline Safe Search</div>
                  <div className="text-[11px] text-zinc-400">SearXNG optional; DuckDuckGo fallbacks require zero keys.</div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: Hardware & llama-server Runtime */}
          {currentStep === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-zinc-100 flex items-center space-x-2">
                  <Cpu className="w-4 h-4 text-indigo-400" />
                  <span>Hardware & llama-server Executable Configuration</span>
                </h3>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                  OS: {isWindows ? 'Windows' : platform}
                </span>
              </div>

              <div className="space-y-2 bg-zinc-900 p-3.5 rounded-lg border border-zinc-800 font-mono text-xs">
                <div className="flex justify-between py-0.5 border-b border-zinc-800/60">
                  <span className="text-zinc-400">CPU / RAM:</span>
                  <span className="text-zinc-200">{specs.cpu} · {specs.ram}</span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-zinc-400">GPU / Target Quant:</span>
                  <span className="text-emerald-400 font-semibold">{specs.gpu} ({specs.recommendedQuant})</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label htmlFor="wizard-llama-port" className="text-xs font-medium text-zinc-300 block">
                    llama-server Port
                  </label>
                  <input
                    id="wizard-llama-port"
                    type="number"
                    min={1024}
                    max={65535}
                    value={llamaPort}
                    onChange={e => setLlamaPort(e.target.value)}
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                  <span className="text-[10px] text-zinc-500 block">Default: 8089</span>
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <div className="flex items-center justify-between">
                    <label htmlFor="wizard-llama-binary" className="text-xs font-medium text-zinc-300">
                      llama-server Binary ({expectedBinaryName})
                    </label>
                    <button
                      type="button"
                      onClick={handleAutoDetectBinary}
                      disabled={isDetectingBinary}
                      className="text-[11px] text-indigo-400 hover:text-indigo-300 flex items-center space-x-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isDetectingBinary ? 'animate-spin' : ''}`} />
                      <span>Auto-Detect</span>
                    </button>
                  </div>
                  <div className="flex items-center space-x-2">
                    <input
                      id="wizard-llama-binary"
                      ref={binaryInputRef}
                      type="text"
                      value={customBinaryPath}
                      onChange={e => setCustomBinaryPath(e.target.value)}
                      placeholder={
                        detectedBinaryPath ||
                        (isWindows ? 'C:\\llama.cpp\\llama-server.exe' : 'Leave blank for auto-discovery (/usr/local/bin/llama-server)')
                      }
                      className="flex-1 bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-xs font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={handleBrowseBinary}
                      className="flex items-center space-x-1 px-3 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-md text-xs font-medium cursor-pointer shrink-0"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Browse...</span>
                    </button>
                  </div>
                  <span className="text-[10px] text-zinc-500 block">
                    {detectedBinaryPath
                      ? `Auto-discovered: ${detectedBinaryPath}`
                      : !isWindows
                      ? 'Linux dev host does not require a Windows llama-server.exe binary.'
                      : 'Windows searches %LOCALAPPDATA%\\llama.cpp, C:\\llama.cpp, and PATH automatically.'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Persistent Storage & Cryptographic Companion Pairing */}
          {currentStep === 3 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-zinc-100">Persistent Storage & Desktop Companion Security</h3>
                <button
                  type="button"
                  onClick={onRefreshCompanion}
                  className="flex items-center space-x-1 text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Check Status</span>
                </button>
              </div>

              <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Persistent Data Directory ({isWindows ? 'userData / %APPDATA%' : 'Dev Storage'}):</span>
                  <span className="text-emerald-400 font-mono text-[10px]">AUTO-INITIALIZED</span>
                </div>
                <div className="font-mono text-[11px] text-zinc-200 bg-zinc-950 px-2.5 py-1.5 rounded border border-zinc-800 truncate">
                  {dataDir || 'Initializing platform storage...'}
                </div>

                <div className="pt-2 flex items-center justify-between border-t border-zinc-800/80">
                  <div>
                    <div className="font-medium text-zinc-200">Companion Secret Token (companion.secret)</div>
                    <div className="text-[11px] text-zinc-400">
                      {companionTokenConfigured
                        ? `Active auto-generated 48-char secret: ${companionMaskedToken}`
                        : 'Click Generate Token to create a new cryptographic pairing secret.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateToken}
                    disabled={isRotatingToken}
                    className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer shrink-0"
                  >
                    {isRotatingToken ? 'Generating...' : companionTokenConfigured ? 'Regenerate Token' : 'Generate Token'}
                  </button>
                </div>
              </div>

              <div
                className={`p-4 rounded-lg border flex items-center justify-between ${
                  companionStatus.online
                    ? 'bg-emerald-950/20 border-emerald-800 text-emerald-300'
                    : 'bg-amber-950/20 border-amber-800 text-amber-300'
                }`}
              >
                <div className="flex items-center space-x-3">
                  {companionStatus.online ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 flex-shrink-0" />
                  ) : (
                    <AlertTriangle className="w-6 h-6 text-amber-400 flex-shrink-0" />
                  )}
                  <div>
                    <div className="font-semibold text-sm">
                      {companionStatus.online ? 'Companion Connected at 127.0.0.1:8765' : 'Companion Not Detected on Port 8765'}
                    </div>
                    <div className="text-xs opacity-80">
                      {companionStatus.online
                        ? `Latency: ${companionStatus.latencyMs || 2}ms. Screen capture and process inspection enabled.`
                        : 'On Windows, run local-agent\\start.bat — it reads the same companion.secret automatically.'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: GGUF Model Directory */}
          {currentStep === 4 && (
            <div className="space-y-4">
              <h3 className="font-semibold text-zinc-100">Model Storage Directory</h3>
              <p className="text-xs text-zinc-400">
                Choose the folder where your <code className="text-zinc-300">.gguf</code> model files are stored. OmniDesk scans this directory and persists it locally.
              </p>

              <div className="flex items-center space-x-2">
                <input
                  ref={pathInputRef}
                  type="text"
                  value={modelsPath}
                  onChange={e => setModelsPath(e.target.value)}
                  placeholder="Enter path to your GGUF folder (e.g. C:\Users\Name\models)"
                  className="flex-1 bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-xs font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={handleBrowseFolder}
                  className="flex items-center space-x-1.5 px-3 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-md text-xs font-medium transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-indigo-400" />
                  <span>Browse...</span>
                </button>
              </div>

              <div className="p-3 bg-zinc-900/60 rounded-lg border border-zinc-800 text-xs space-y-1">
                <div className="font-medium text-zinc-300">Managed & Common Windows Locations:</div>
                <div className="text-zinc-400 font-mono text-[11px]">• Managed Models: {dataDir ? `${dataDir}/models` : '~/models'}</div>
                <div className="text-zinc-400 font-mono text-[11px]">• LM Studio cache: C:\Users\&lt;Username&gt;\.cache\lm-studio\models</div>
              </div>
            </div>
          )}

          {/* STEP 5: Optional Deep Search & Desktop Awareness */}
          {currentStep === 5 && (
            <div className="space-y-4">
              <div className="space-y-2">
                <h3 className="font-semibold text-zinc-100 flex items-center space-x-2">
                  <Globe className="w-4 h-4 text-indigo-400" />
                  <span>Optional Deep Search Provider (SearXNG & Fallbacks)</span>
                </h3>
                <p className="text-xs text-zinc-400">
                  Deep Search only connects to the internet when you explicitly toggle it ON. Offline chat and desktop automation never require a search URL.
                </p>

                <div className="space-y-1.5">
                  <label htmlFor="wizard-searxng-url" className="text-xs font-medium text-zinc-300 block">
                    Optional Self-Hosted SearXNG URL
                  </label>
                  <input
                    id="wizard-searxng-url"
                    type="url"
                    value={searxngUrl}
                    onChange={e => setSearxngUrl(e.target.value)}
                    placeholder="Optional (e.g. http://127.0.0.1:8888) — leave blank to use built-in providers"
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-xs font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs space-y-1">
                  <div className="font-medium text-zinc-200">
                    Active Fallback Providers ({searchProviders?.activePrimaryProvider || 'DuckDuckGo HTML (Built-in)'}):
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {searchProviders?.offlineNotice ||
                      'SearXNG is optional. Offline GGUF chat and local desktop tools work without any search provider configured.'}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-zinc-800 flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium text-zinc-200">Test Desktop Awareness:</div>
                  <div className="text-[11px] text-zinc-400">Verify active window title and process identification</div>
                </div>
                <button
                  type="button"
                  onClick={handleTestScreen}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-md text-xs font-medium transition-colors cursor-pointer"
                >
                  Test Context
                </button>
              </div>

              {testCaptureSuccess === true && (
                <div className="p-2.5 bg-emerald-950/30 border border-emerald-800/60 rounded-md text-emerald-300 text-xs flex items-center space-x-2">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{testCaptureMessage || 'Desktop context successfully identified! Ready for operation.'}</span>
                </div>
              )}
              {testCaptureSuccess === false && (
                <div className="p-2.5 bg-amber-950/30 border border-amber-800/60 rounded-md text-amber-300 text-xs flex items-center space-x-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{testCaptureMessage || 'Desktop companion is offline on port 8765.'}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3 border-t border-zinc-800 bg-zinc-900/60 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setCurrentStep(prev => Math.max(1, prev - 1))}
            disabled={currentStep === 1}
            className="flex items-center space-x-1 px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Previous</span>
          </button>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
            >
              Skip
            </button>
            {currentStep < 5 ? (
              <button
                type="button"
                onClick={() => setCurrentStep(prev => Math.min(5, prev + 1))}
                className="flex items-center space-x-1.5 px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded-md transition-colors cursor-pointer"
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSaveAndComplete}
                disabled={isSaving}
                className="flex items-center space-x-1.5 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium rounded-md transition-colors shadow-md shadow-emerald-900/20 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{isSaving ? 'Saving...' : 'Save & Complete Setup'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

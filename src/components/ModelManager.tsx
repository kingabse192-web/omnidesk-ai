import React, { useState, useEffect } from 'react';
import {
  Cpu,
  Plus,
  Trash2,
  CheckCircle,
  Play,
  Square,
  Settings,
  HardDrive,
  Layers,
  Sparkles,
  ExternalLink,
  RefreshCw,
  FolderOpen,
  Info,
  Server,
  Radio,
  Sliders,
  Download,
  Search,
  Check,
  FileCode,
  AlertCircle,
  Upload,
  Eye,
  Code2,
  MessageSquare,
  Wrench,
} from 'lucide-react';
import {
  GGUFModelInfo,
  KNOWN_QUANTIZATIONS,
  detectModelToolCapability,
  estimateMemoryFootprint,
  parseGGUFHeader,
} from '../models/gguf';
import { ProviderInfo } from '../types';
import { ModelDiscoveryHub } from './ModelDiscoveryHub';
import { DownloadManagerPanel } from './DownloadManagerPanel';

interface ModelManagerProps {
  models: GGUFModelInfo[];
  activeModelId: string | null;
  providers: ProviderInfo[];
  onAddModel: (modelData: Partial<GGUFModelInfo> & { copyToLibrary?: boolean }) => void;
  onUpdateModel?: (id: string, patch: Partial<GGUFModelInfo>) => Promise<void> | void;
  onDeleteModel: (id: string, deleteFile?: boolean) => Promise<void> | void;
  onLoadModel: (id: string, force?: boolean) => Promise<void> | void;
  onUnloadModel: (id: string) => void;
  onSetDefaultModel: (id: string) => void;
  onTestProvider: (id: string) => void;
  onScanLocalModels?: (dirPath?: string) => void;
  isScanning?: boolean;
  loadWarning?: { modelId: string; modelName: string; message: string; memoryBlocked?: boolean } | null;
  onDismissLoadWarning?: () => void;
  onOpenPrivacyTab?: () => void;
  onRolesUpdated?: () => void;
}

export const ModelManager: React.FC<ModelManagerProps> = ({
  models,
  activeModelId,
  providers,
  onAddModel,
  onUpdateModel,
  onDeleteModel,
  onLoadModel,
  onUnloadModel,
  onSetDefaultModel,
  onTestProvider,
  onScanLocalModels,
  isScanning = false,
  loadWarning = null,
  onDismissLoadWarning,
  onOpenPrivacyTab,
  onRolesUpdated,
}) => {
  const [showAddModal, setShowAddModal] = useState(false);
  const [activeTab, setActiveTab] = useState<'gguf' | 'huggingface' | 'capabilities' | 'downloads' | 'settings' | 'providers' | 'benchmarks'>('gguf');
  const [recommendations, setRecommendations] = useState<any>(null);
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [searchFilter, setSearchFilter] = useState('');
  const [customScanDir, setCustomScanDir] = useState('');
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [editCtx, setEditCtx] = useState('4096');
  const [editGpuLayers, setEditGpuLayers] = useState('0');
  const [editThreads, setEditThreads] = useState('4');
  const [editTemp, setEditTemp] = useState('0.7');
  const [editMmprojPath, setEditMmprojPath] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Role assignment state (8GB RAM single-slot auto-swap)
  const [modelRoles, setModelRoles] = useState<{ chatModelId?: string; codingModelId?: string; visionModelId?: string }>({});
  const [roleStatusMsg, setRoleStatusMsg] = useState<string | null>(null);
  const [switchingRole, setSwitchingRole] = useState<'chat' | 'coding' | 'vision' | null>(null);

  // Form state for new model
  const [formName, setFormName] = useState('');
  const [formFilePath, setFormFilePath] = useState('~/models/');
  const [formMmprojPath, setFormMmprojPath] = useState('');
  const [formSizeGb, setFormSizeGb] = useState('4.5');
  const [formArch, setFormArch] = useState('Llama 3.1');
  const [formQuant, setFormQuant] = useState('Q4_K_M');
  const [formCtx, setFormCtx] = useState('8192');
  const [formGpuLayers, setFormGpuLayers] = useState('33');
  const [formThreads, setFormThreads] = useState('8');
  const [formTemp, setFormTemp] = useState('0.7');
  const [formTopP, setFormTopP] = useState('0.9');
  const [formTopK, setFormTopK] = useState('40');
  const [formRepeatPenalty, setFormRepeatPenalty] = useState('1.1');
  const [formTemplate, setFormTemplate] = useState<'llama-3' | 'chatml' | 'mistral' | 'alpaca' | 'raw'>('llama-3');
  const [formCopyToLibrary, setFormCopyToLibrary] = useState(false);

  // Validation state
  const [isValidating, setIsValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<{ valid: boolean; message: string } | null>(null);

  // Llama-server binary configuration state
  const [customBinaryInput, setCustomBinaryInput] = useState('');
  const [supervisorStatus, setSupervisorStatus] = useState<any>(null);
  const [binarySaveMsg, setBinarySaveMsg] = useState<string | null>(null);

  const fetchSupervisorStatus = async () => {
    try {
      const resp = await fetch('/api/models/supervisor/status');
      if (resp.ok) {
        const data = await resp.json();
        setSupervisorStatus(data);
        if (data.binaryPath && !customBinaryInput) {
          setCustomBinaryInput(data.binaryPath);
        }
      }
    } catch {}
  };

  const fetchRecommendations = async () => {
    setLoadingRecs(true);
    try {
      const resp = await fetch('/api/models/capabilities/recommendations');
      if (resp.ok) {
        const data = await resp.json();
        setRecommendations(data);
      }
    } catch (e) {
      console.warn('Failed loading recommendations', e);
    } finally {
      setLoadingRecs(false);
    }
  };

  const fetchModelRoles = async () => {
    try {
      const resp = await fetch('/api/models/roles');
      if (resp.ok) {
        const data = await resp.json();
        setModelRoles(data.modelRoles || {});
      }
    } catch {}
  };

  const handleUpdateModelRoles = async (
    patch: { chatModelId?: string; codingModelId?: string; visionModelId?: string },
    activateRole?: 'chat' | 'coding' | 'vision'
  ) => {
    if (activateRole) setSwitchingRole(activateRole);
    setRoleStatusMsg(null);
    try {
      const resp = await fetch('/api/models/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...patch, activateRole }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        setModelRoles(data.modelRoles || {});
        if (activateRole) {
          setRoleStatusMsg(
            data.switchedToModelId
              ? `${activateRole.toUpperCase()} role active (${data.llamaLoaded ? 'llama-server swapped' : 'selected in catalog'})`
              : `No model assigned to ${activateRole} role yet.`
          );
          fetchSupervisorStatus();
          onRolesUpdated?.();
        } else {
          setRoleStatusMsg('Model role assignment saved.');
        }
      } else {
        setRoleStatusMsg(`Error: ${data.error || `HTTP ${resp.status}`}`);
      }
    } catch (err: any) {
      setRoleStatusMsg(`Failed to update roles: ${err?.message || 'Network error'}`);
    } finally {
      setSwitchingRole(null);
      setTimeout(() => setRoleStatusMsg(null), 4500);
    }
  };

  useEffect(() => {
    fetchSupervisorStatus();
    fetchModelRoles();
    if (activeTab === 'capabilities') {
      fetchRecommendations();
    }
  }, [activeTab]);

  const [downloadError, setDownloadError] = useState<string | null>(null);

  const handleStartDownload = async (repoId: string, filename: string, downloadUrl?: string) => {
    setDownloadError(null);
    try {
      const resp = await fetch('/api/models/downloads/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoId, filename, downloadUrl }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        setActiveTab('downloads');
      } else {
        setDownloadError(data.error || `Download blocked (HTTP ${resp.status})`);
      }
    } catch (err: any) {
      setDownloadError(err?.message || 'Download start failed');
    }
  };

  const handleBrowseGGUF = async () => {
    if (typeof window !== 'undefined' && (window as any).omnideskDesktop?.openFileDialog) {
      const chosen = await (window as any).omnideskDesktop.openFileDialog({
        title: 'Select GGUF Model File',
        filters: [{ name: 'GGUF Models', extensions: ['gguf'] }],
      });
      if (chosen) {
        setFormFilePath(chosen);
        const fileName = chosen.split(/[\\/]/).pop() || '';
        if (fileName && !formName) {
          setFormName(fileName.replace(/\.gguf$/i, ''));
        }
        // Auto validate on disk
        validateDiskPath(chosen);
      }
    } else {
      // Fallback: trigger HTML file input
      document.getElementById('browser-gguf-input')?.click();
    }
  };

  const handleBrowseMmproj = async (target: 'add' | 'edit') => {
    if (typeof window !== 'undefined' && (window as any).omnideskDesktop?.openFileDialog) {
      const chosen = await (window as any).omnideskDesktop.openFileDialog({
        title: 'Select Multimodal Projector (.gguf)',
        filters: [{ name: 'GGUF Projector', extensions: ['gguf', 'bin'] }],
      });
      if (chosen) {
        if (target === 'add') setFormMmprojPath(chosen);
        else setEditMmprojPath(chosen);
      }
    } else {
      setBinarySaveMsg(null);
      setValidationResult({
        valid: false,
        message: 'Native file dialog requires Electron desktop mode. Enter the local .mmproj GGUF disk path directly.',
      });
    }
  };

  const handleBrowseLlamaBinary = async () => {
    if (typeof window !== 'undefined' && (window as any).omnideskDesktop?.openFileDialog) {
      const chosen = await (window as any).omnideskDesktop.openFileDialog({
        title: 'Select llama-server Executable',
        filters: [
          { name: 'Executable', extensions: ['exe', '*'] },
        ],
      });
      if (chosen) {
        setCustomBinaryInput(chosen);
      }
    } else {
      setBinarySaveMsg('Native executable picker requires Electron desktop shell; paste the full OS binary path above.');
    }
  };

  const handleBrowserFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFormFilePath(file.name);
    if (!formName) {
      setFormName(file.name.replace(/\.gguf$/i, ''));
    }

    // Client-side header slice parsing
    try {
      const slice = file.slice(0, 16384);
      const arrayBuf = await slice.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      const parsed = parseGGUFHeader(bytes, file.name, file.name, file.size);

      if (parsed) {
        setFormArch(parsed.architecture);
        setFormQuant(parsed.quantization);
        setFormSizeGb(parsed.sizeGb.toString());
        setFormCtx(parsed.contextLength.toString());
        setFormGpuLayers(parsed.gpuLayers.toString());
        setFormTemplate(parsed.promptTemplate);
        setValidationResult({
          valid: true,
          message: `Header verified client-side: ${parsed.architecture} (${parsed.quantization}), ${parsed.sizeGb} GB. Enter your local disk path to register for llama-server execution.`,
        });
      } else {
        setValidationResult({
          valid: false,
          message: 'Selected file does not have a valid GGUF binary magic header.',
        });
      }
    } catch (err: any) {
      setValidationResult({
        valid: false,
        message: `Failed reading header: ${err.message}`,
      });
    }
  };

  const validateDiskPath = async (overridePath?: string) => {
    const target = overridePath || formFilePath;
    if (!target) return;

    setIsValidating(true);
    setValidationResult(null);

    try {
      const resp = await fetch('/api/models/validate-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: target, copyToLibrary: formCopyToLibrary, customName: formName }),
      });
      const data = await resp.json();
      if (data.valid) {
        setValidationResult({
          valid: true,
          message: `File verified on disk: ${data.modelInfo.architecture} (${data.modelInfo.quantization}), ${data.sizeGb} GB.`,
        });
        setFormSizeGb(data.sizeGb.toString());
        setFormArch(data.modelInfo.architecture);
        setFormQuant(data.modelInfo.quantization);
        setFormCtx(data.modelInfo.contextLength.toString());
        setFormTemplate(data.modelInfo.promptTemplate);
      } else {
        setValidationResult({
          valid: false,
          message: data.error || 'File not found or unreadable on disk.',
        });
      }
    } catch (err: any) {
      setValidationResult({
        valid: false,
        message: `Validation request error: ${err.message}`,
      });
    } finally {
      setIsValidating(false);
    }
  };

  const handleSaveBinary = async () => {
    try {
      const resp = await fetch('/api/models/llama/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ binaryPath: customBinaryInput.trim() }),
      });
      const data = await resp.json();
      if (resp.ok) {
        setBinarySaveMsg('llama-server path saved successfully.');
        fetchSupervisorStatus();
      } else {
        setBinarySaveMsg(`Error: ${data.error}`);
      }
      setTimeout(() => setBinarySaveMsg(null), 4000);
    } catch (err: any) {
      setBinarySaveMsg(`Failed to save: ${err.message}`);
    }
  };

  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formFilePath.trim()) return;

    const toolCap = detectModelToolCapability({
      name: formName.trim(),
      architecture: formArch,
      promptTemplate: formTemplate,
      sizeGb: parseFloat(formSizeGb) || 4.0,
    });

    onAddModel({
      name: formName.trim(),
      filePath: formFilePath.trim(),
      mmprojPath: formMmprojPath.trim() || undefined,
      supportsVision: Boolean(formMmprojPath.trim()),
      sizeGb: parseFloat(formSizeGb) || 4.0,
      architecture: formArch,
      quantization: formQuant,
      contextLength: parseInt(formCtx, 10) || 4096,
      gpuLayers: parseInt(formGpuLayers, 10) || 0,
      cpuThreads: parseInt(formThreads, 10) || 8,
      temperature: parseFloat(formTemp) || 0.7,
      topP: parseFloat(formTopP) || 0.9,
      topK: parseInt(formTopK, 10) || 40,
      repeatPenalty: parseFloat(formRepeatPenalty) || 1.1,
      promptTemplate: formTemplate,
      supportsNativeToolCalls: toolCap.supportsNativeToolCalls,
      isDefault: models.length === 0,
      copyToLibrary: formCopyToLibrary,
    });

    setShowAddModal(false);
    setFormName('');
    setFormMmprojPath('');
    setValidationResult(null);
  };

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Hidden HTML file input for browser file header preview */}
      <input
        type="file"
        id="browser-gguf-input"
        accept=".gguf"
        onChange={handleBrowserFileSelect}
        className="hidden"
      />

      {/* Header and Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex items-center space-x-2.5">
            <h1 className="text-xl font-bold tracking-tight text-zinc-100">GGUF Model Management Center</h1>
            <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-950 text-indigo-400 font-mono border border-indigo-800/60">
              llama.cpp / llama-server
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Register local GGUF models on your disk without cloud uploads. Tune GPU layer offloading, context length, CPU threads, and inference parameters.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          {onScanLocalModels && (
            <button
              onClick={() => onScanLocalModels(customScanDir.trim() || undefined)}
              disabled={isScanning}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin text-indigo-400' : ''}`} />
              <span>{isScanning ? 'Scanning...' : 'Scan Local Models'}</span>
            </button>
          )}

          <button
            onClick={() => {
              setValidationResult(null);
              setShowAddModal(true);
            }}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white text-xs font-medium shadow-sm transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add GGUF Model</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-zinc-800 text-xs shrink-0">
        <button
          onClick={() => setActiveTab('gguf')}
          className={`pb-2.5 px-3 font-medium transition-colors border-b-2 cursor-pointer shrink-0 ${
            activeTab === 'gguf'
              ? 'border-indigo-500 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Registered Models ({models.length})
        </button>
        <button
          onClick={() => setActiveTab('huggingface')}
          className={`pb-2.5 px-3 font-medium transition-colors border-b-2 cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'huggingface'
              ? 'border-indigo-500 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Search className="w-3.5 h-3.5 text-indigo-400" />
          <span>Hugging Face Hub (LM Studio Style)</span>
        </button>
        <button
          onClick={() => setActiveTab('capabilities')}
          className={`pb-2.5 px-3 font-medium transition-colors border-b-2 cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'capabilities'
              ? 'border-indigo-500 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Cpu className="w-3.5 h-3.5 text-indigo-400" />
          <span>Capability Assessment & Hardware</span>
        </button>
        <button
          onClick={() => setActiveTab('downloads')}
          className={`pb-2.5 px-3 font-medium transition-colors border-b-2 cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'downloads'
              ? 'border-indigo-500 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Download className="w-3.5 h-3.5 text-indigo-400" />
          <span>Download Manager</span>
        </button>
        <button
          onClick={() => setActiveTab('settings')}
          className={`pb-2.5 px-3 font-medium transition-colors border-b-2 cursor-pointer flex items-center space-x-1.5 shrink-0 ${
            activeTab === 'settings'
              ? 'border-indigo-500 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Server className="w-3.5 h-3.5 text-indigo-400" />
          <span>llama-server Setup</span>
        </button>
        <button
          onClick={() => setActiveTab('providers')}
          className={`pb-2.5 px-3 font-medium transition-colors border-b-2 cursor-pointer shrink-0 ${
            activeTab === 'providers'
              ? 'border-indigo-500 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Connected Providers ({providers.length})
        </button>
        <button
          onClick={() => setActiveTab('benchmarks')}
          className={`pb-2.5 px-3 font-medium transition-colors border-b-2 cursor-pointer shrink-0 ${
            activeTab === 'benchmarks'
              ? 'border-indigo-500 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Hardware & VRAM Guide
        </button>
      </div>

      {/* Content based on active tab */}
      {activeTab === 'gguf' && (
        <div className="space-y-4">
          {/* 8GB RAM Guard / Load Error Banner */}
          {loadWarning && (
            <div className="p-3.5 rounded-xl bg-amber-950/50 border border-amber-700/70 text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start space-x-2.5">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-amber-100">
                    {loadWarning.memoryBlocked ? `Memory Guard Triggered for ${loadWarning.modelName}` : `Cannot Load ${loadWarning.modelName}`}
                  </div>
                  <p className="text-[11px] text-amber-200/90 mt-0.5">{loadWarning.message}</p>
                </div>
              </div>
              <div className="flex items-center space-x-2 shrink-0">
                {loadWarning.memoryBlocked && (
                  <button
                    onClick={() => onLoadModel(loadWarning.modelId, true)}
                    className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium text-[11px] cursor-pointer"
                  >
                    Force Load Anyway
                  </button>
                )}
                {onDismissLoadWarning && (
                  <button
                    onClick={onDismissLoadWarning}
                    className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] cursor-pointer"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Filter & Custom Folder Scan Toolbar */}
          <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between bg-zinc-900/40 p-2.5 rounded-xl border border-zinc-800/80 text-xs">
            <div className="flex items-center space-x-2 flex-1">
              <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={searchFilter}
                onChange={e => setSearchFilter(e.target.value)}
                placeholder="Filter registered GGUF models by name, architecture, or quant..."
                className="flex-1 bg-transparent text-zinc-200 placeholder-zinc-500 focus:outline-none text-xs"
              />
            </div>
            {onScanLocalModels && (
              <div className="flex items-center space-x-2">
                <input
                  type="text"
                  value={customScanDir}
                  onChange={e => setCustomScanDir(e.target.value)}
                  placeholder="Custom folder (e.g. C:\models)"
                  className="w-64 bg-zinc-950 border border-zinc-800 rounded px-2.5 py-1 text-[11px] font-mono text-zinc-300 focus:outline-none focus:border-indigo-500"
                />
                <button
                  onClick={() => onScanLocalModels(customScanDir.trim() || undefined)}
                  disabled={isScanning}
                  className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-medium cursor-pointer shrink-0"
                >
                  Scan Folder
                </button>
              </div>
            )}
          </div>

          {/* Model Role Assignment & Single-Slot Auto-Swap (8 GB RAM Safe) */}
          {models.length > 0 && (
            <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-zinc-200">Workstation Role Assignments</span>
                  <span className="ml-2 text-[10px] text-zinc-500 font-mono">
                    Single-slot auto-swap keeps 1 GGUF loaded in RAM at a time
                  </span>
                </div>
                {roleStatusMsg && (
                  <span className="text-[11px] font-mono text-indigo-300">{roleStatusMsg}</span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {[
                  { key: 'chat' as const, field: 'chatModelId' as const, label: 'Chat & Agent Role', icon: <MessageSquare className="w-3.5 h-3.5 text-indigo-400" /> },
                  { key: 'coding' as const, field: 'codingModelId' as const, label: 'Coding Role', icon: <Code2 className="w-3.5 h-3.5 text-emerald-400" /> },
                  { key: 'vision' as const, field: 'visionModelId' as const, label: 'Vision Role (mmproj)', icon: <Eye className="w-3.5 h-3.5 text-amber-400" /> },
                ].map(role => {
                  const selectedId = modelRoles[role.field] || '';
                  return (
                    <div key={role.key} className="bg-zinc-950/70 border border-zinc-800/80 rounded-lg p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center space-x-1.5 text-[11px] font-medium text-zinc-300">
                          {role.icon}
                          <span>{role.label}</span>
                        </span>
                        <button
                          type="button"
                          disabled={!selectedId || switchingRole === role.key}
                          onClick={() => handleUpdateModelRoles({}, role.key)}
                          className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-200 text-[10px] font-mono cursor-pointer"
                        >
                          {switchingRole === role.key ? 'Swapping...' : 'Activate'}
                        </button>
                      </div>
                      <select
                        value={selectedId}
                        onChange={e => handleUpdateModelRoles({ [role.field]: e.target.value })}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
                      >
                        <option value="">Unassigned (use active model)</option>
                        {models.map(m => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.quantization}{m.mmprojPath || m.supportsVision ? ' · Vision' : ''})
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {models.length === 0 ? (
            <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl p-8 text-center space-y-3">
              <Cpu className="w-8 h-8 text-zinc-600 mx-auto" />
              <div className="text-sm font-semibold text-zinc-200">No GGUF Models Registered Yet</div>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Click "Scan Local Models", register an existing `.gguf` file on disk, or open the Hugging Face Hub tab to download an 8GB-friendly model such as Qwen 2.5 3B Q4_K_M.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {models
                .filter(m => {
                  const q = searchFilter.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    m.name.toLowerCase().includes(q) ||
                    m.architecture.toLowerCase().includes(q) ||
                    m.quantization.toLowerCase().includes(q)
                  );
                })
                .map(model => {
                  const isLoaded = model.isLoaded;
                  const isActive = activeModelId === model.id;
                  const isMmproj = /mmproj/i.test(model.name || '') || /mmproj/i.test(model.filePath || '');
                  const isStub = false; // no-limit mode: allow all GGUF load attempts
                  const toolCap = detectModelToolCapability(model);
                  const hasVision = Boolean(model.supportsVision || model.mmprojPath);
                  const footprint = estimateMemoryFootprint(
                    model.sizeGb,
                    model.contextLength,
                    model.blockCount || 32,
                    model.gpuLayers
                  );
                  const isEditing = editingModelId === model.id;
                  const isConfirmingDelete = deleteConfirmId === model.id;

                  return (
                    <div
                      key={model.id}
                      className={`bg-zinc-900/60 border rounded-xl p-4 space-y-3.5 transition-all ${
                        isActive ? 'border-indigo-500/80 shadow-lg shadow-indigo-950/20' : 'border-zinc-800 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                            <h3 className="font-semibold text-xs text-zinc-100 truncate" title={model.name}>
                              {model.name}
                            </h3>
                            {model.isDefault && (
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-950 text-indigo-400 font-mono">
                                DEFAULT
                              </span>
                            )}
                            {isMmproj && (
                              <span
                                className="text-[9px] px-1.5 py-0.2 rounded bg-amber-950 text-amber-300 border border-amber-800/80 font-mono"
                                title="MMProj projector file (not a chat model). Load the main GGUF model instead."
                              >
                                MMPROJ
                              </span>
                            )}
                          </div>
                          <div className="flex items-center flex-wrap gap-1 pt-0.5">
                            <span
                              title={toolCap.reason}
                              className={`inline-flex items-center space-x-1 text-[9px] px-1.5 py-0.5 rounded font-mono border ${
                                toolCap.mode === 'native_openai_tools'
                                  ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800/70'
                                  : toolCap.mode === 'too_small'
                                  ? 'bg-rose-950/70 text-rose-300 border-rose-800/70'
                                  : 'bg-sky-950/70 text-sky-300 border-sky-800/70'
                              }`}
                            >
                              <Wrench className="w-2.5 h-2.5" />
                              <span>
                                {toolCap.mode === 'native_openai_tools'
                                  ? 'Native Tools'
                                  : toolCap.mode === 'too_small'
                                  ? 'Too Small'
                                  : 'JSON Fallback'}
                              </span>
                            </span>
                            {hasVision && (
                              <span
                                title={model.mmprojPath ? `Multimodal projector: ${model.mmprojPath}` : 'Multimodal vision metadata detected'}
                                className="inline-flex items-center space-x-1 text-[9px] px-1.5 py-0.5 rounded font-mono bg-violet-950/70 text-violet-300 border border-violet-800/70"
                              >
                                <Eye className="w-2.5 h-2.5" />
                                <span>{model.mmprojPath ? 'Vision + mmproj' : 'Vision'}</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-zinc-400 font-mono truncate" title={model.filePath}>
                            {model.filePath}
                          </p>
                        </div>

                        <div className="flex items-center space-x-1 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                              isLoaded
                                ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {isLoaded ? 'Loaded' : 'In Catalog'}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                        <div className="bg-zinc-950/60 p-2 rounded border border-zinc-800/80">
                          <span className="text-zinc-500 block text-[9px]">QUANT</span>
                          <span className="text-indigo-400 font-bold">{model.quantization}</span>
                        </div>
                        <div className="bg-zinc-950/60 p-2 rounded border border-zinc-800/80">
                          <span className="text-zinc-500 block text-[9px]">DISK SIZE</span>
                          <span className="text-zinc-200">{model.sizeGb} GB</span>
                        </div>
                        <div className="bg-zinc-950/60 p-2 rounded border border-zinc-800/80">
                          <span className="text-zinc-500 block text-[9px]">CONTEXT</span>
                          <span className="text-zinc-200">{model.contextLength}</span>
                        </div>
                      </div>

                      <div className="text-[10px] text-zinc-400 space-y-1 bg-zinc-950/40 p-2.5 rounded border border-zinc-800/60">
                        <div className="flex justify-between">
                          <span>Est. VRAM Needed:</span>
                          <span className="text-indigo-300 font-mono font-medium">{footprint.vramRequiredGb} GB</span>
                        </div>
                        <div className="flex justify-between">
                          <span>System RAM (CPU):</span>
                          <span className="text-zinc-300 font-mono">{footprint.ramRequiredGb} GB</span>
                        </div>
                        <div className="flex justify-between">
                          <span>GPU Offloaded Layers:</span>
                          <span className="text-zinc-300 font-mono">{model.gpuLayers} layers</span>
                        </div>
                      </div>

                      {/* Inline Parameter Editor */}
                      {isEditing && onUpdateModel && (
                        <div className="bg-zinc-950 p-2.5 rounded-lg border border-indigo-800/60 space-y-2 text-[11px]">
                          <div className="grid grid-cols-2 gap-2 font-mono">
                            <label className="text-zinc-400">
                              Context
                              <input
                                type="number"
                                value={editCtx}
                                onChange={e => setEditCtx(e.target.value)}
                                className="mt-0.5 w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200"
                              />
                            </label>
                            <label className="text-zinc-400">
                              GPU Layers
                              <input
                                type="number"
                                value={editGpuLayers}
                                onChange={e => setEditGpuLayers(e.target.value)}
                                className="mt-0.5 w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200"
                              />
                            </label>
                            <label className="text-zinc-400">
                              Threads
                              <input
                                type="number"
                                value={editThreads}
                                onChange={e => setEditThreads(e.target.value)}
                                className="mt-0.5 w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200"
                              />
                            </label>
                            <label className="text-zinc-400">
                              Temp
                              <input
                                type="number"
                                step="0.05"
                                value={editTemp}
                                onChange={e => setEditTemp(e.target.value)}
                                className="mt-0.5 w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200"
                              />
                            </label>
                            <label className="text-zinc-400 col-span-2">
                              Multimodal Projector (.mmproj GGUF, optional)
                              <div className="mt-0.5 flex items-center space-x-1.5">
                                <input
                                  type="text"
                                  value={editMmprojPath}
                                  onChange={e => setEditMmprojPath(e.target.value)}
                                  placeholder="C:\models\mmproj-model-f16.gguf"
                                  className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleBrowseMmproj('edit')}
                                  className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer shrink-0"
                                >
                                  Browse...
                                </button>
                              </div>
                            </label>
                          </div>
                          <div className="flex justify-end space-x-1.5">
                            <button
                              onClick={() => setEditingModelId(null)}
                              className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={async () => {
                                await onUpdateModel(model.id, {
                                  contextLength: parseInt(editCtx, 10) || model.contextLength,
                                  gpuLayers: parseInt(editGpuLayers, 10) || 0,
                                  cpuThreads: parseInt(editThreads, 10) || model.cpuThreads,
                                  temperature: parseFloat(editTemp) || model.temperature,
                                  mmprojPath: editMmprojPath.trim() || undefined,
                                });
                                setEditingModelId(null);
                              }}
                              className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Safe Delete Confirmation Bar */}
                      {isConfirmingDelete && (
                        <div className="bg-rose-950/30 border border-rose-800/60 p-2 rounded-lg text-[11px] space-y-1.5">
                          <div className="text-rose-200 font-medium">Remove "{model.name}"?</div>
                          <div className="flex items-center space-x-1.5">
                            <button
                              onClick={async () => {
                                await onDeleteModel(model.id, false);
                                setDeleteConfirmId(null);
                              }}
                              className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                            >
                              Catalog Only
                            </button>
                            <button
                              onClick={async () => {
                                await onDeleteModel(model.id, true);
                                setDeleteConfirmId(null);
                              }}
                              className="px-2 py-0.5 rounded bg-rose-700 hover:bg-rose-600 text-white cursor-pointer"
                              title="Deletes disk file only if inside OmniDesk managed models directory"
                            >
                              Delete Managed File
                            </button>
                            <button
                              onClick={() => setDeleteConfirmId(null)}
                              className="px-2 py-0.5 text-zinc-400 hover:text-zinc-200 cursor-pointer ml-auto"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-2 border-t border-zinc-800">
                        <div className="flex items-center space-x-1.5">
                          {isLoaded ? (
                            <button
                              onClick={() => onUnloadModel(model.id)}
                              className="flex items-center space-x-1 px-3 py-1 rounded bg-amber-950/80 hover:bg-amber-900 text-amber-300 text-xs font-medium border border-amber-800/80 transition-colors cursor-pointer"
                            >
                              <Square className="w-3 h-3" />
                              <span>Unload</span>
                            </button>
                          ) : (
                            <button
                              onClick={() => onLoadModel(model.id, false)}
                              disabled={isStub}
                              title={isStub ? 'Header-only test fixture (<50MB) cannot run in llama-server' : 'Load weights into llama-server (8089)'}
                              className="flex items-center space-x-1 px-3 py-1 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium transition-colors cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              <span>{isStub ? 'Stub Only' : 'Load Weights'}</span>
                            </button>
                          )}

                          {!model.isDefault && (
                            <button
                              onClick={() => onSetDefaultModel(model.id)}
                              className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs transition-colors cursor-pointer"
                              title="Set as Default Model"
                            >
                              Set Default
                            </button>
                          )}
                        </div>

                        <div className="flex items-center space-x-1">
                          {onUpdateModel && (
                            <button
                              onClick={() => {
                                if (isEditing) {
                                  setEditingModelId(null);
                                } else {
                                  setEditingModelId(model.id);
                                  setEditCtx(String(model.contextLength));
                                  setEditGpuLayers(String(model.gpuLayers));
                                  setEditThreads(String(model.cpuThreads));
                                  setEditTemp(String(model.temperature));
                                  setEditMmprojPath(model.mmprojPath || '');
                                }
                              }}
                              className="p-1 rounded text-zinc-400 hover:text-indigo-300 hover:bg-zinc-800 transition-colors cursor-pointer"
                              title="Tune model parameters"
                            >
                              <Sliders className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => setDeleteConfirmId(isConfirmingDelete ? null : model.id)}
                            className="p-1 rounded text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition-colors cursor-pointer"
                            title="Remove model"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* Hugging Face Hub (LM Studio Experience) */}
      {activeTab === 'huggingface' && (
        <div className="space-y-3">
          {downloadError && (
            <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-800 text-rose-200 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{downloadError}</span>
              </div>
              {onOpenPrivacyTab && (
                <button
                  onClick={onOpenPrivacyTab}
                  className="px-2.5 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 text-[11px] font-medium cursor-pointer"
                >
                  Open Network & Privacy
                </button>
              )}
            </div>
          )}
          <ModelDiscoveryHub onStartDownload={handleStartDownload} onOpenPrivacyTab={onOpenPrivacyTab} />
        </div>
      )}

      {/* Real Download Manager Tab */}
      {activeTab === 'downloads' && (
        <DownloadManagerPanel />
      )}

      {/* llama-server Binary Configuration & Logs Tab */}
      {activeTab === 'settings' && (
        <div className="max-w-3xl space-y-5">
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100 flex items-center space-x-2">
                <Server className="w-4 h-4 text-indigo-400" />
                <span>llama.cpp / llama-server Execution Supervisor</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                Configure the local binary executable path for llama-server.exe (Windows) or llama-server (Linux/macOS).
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-zinc-400 mb-1 font-medium">llama-server Binary Path</label>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    value={customBinaryInput}
                    onChange={e => setCustomBinaryInput(e.target.value)}
                    placeholder="e.g. C:\llama.cpp\llama-server.exe or /usr/local/bin/llama-server"
                    className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleBrowseLlamaBinary}
                    className="flex items-center space-x-1 px-3 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg font-medium transition-colors cursor-pointer shrink-0"
                    title="Select llama-server executable via native OS file dialog"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Browse...</span>
                  </button>
                  <button
                    onClick={handleSaveBinary}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-medium transition-colors cursor-pointer shrink-0"
                  >
                    Save Path
                  </button>
                </div>
              </div>

              {binarySaveMsg && (
                <div className="p-2.5 rounded bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-300">
                  {binarySaveMsg}
                </div>
              )}

              {supervisorStatus && (
                <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800 space-y-1 font-mono text-[11px] text-zinc-400">
                  <div>Status: <span className="text-zinc-200 font-bold">{supervisorStatus.state?.toUpperCase()}</span></div>
                  <div>Active Binary: <span className="text-zinc-300">{supervisorStatus.binaryPath || 'None detected (Install guide below)'}</span></div>
                  <div>Health Port: <span className="text-zinc-300">127.0.0.1:{supervisorStatus.port}</span></div>
                  <div>Process PID: <span className="text-zinc-300">{supervisorStatus.pid || 'Inactive'}</span></div>
                </div>
              )}
            </div>

            {/* Quick Installation Guide */}
            <div className="pt-3 border-t border-zinc-800 text-xs text-zinc-400 space-y-2">
              <h3 className="font-semibold text-zinc-200">How to get llama-server:</h3>
              <ol className="list-decimal list-inside space-y-1 text-zinc-400">
                <li>Download the latest release from the official <a href="https://github.com/ggerganov/llama.cpp/releases" target="_blank" rel="noreferrer" className="text-indigo-400 hover:underline">llama.cpp GitHub Releases</a> (e.g. <code className="bg-zinc-950 px-1 py-0.5 rounded text-zinc-300 font-mono">llama-b...-bin-win-cuda-cu12.4-x64.zip</code> for NVIDIA or <code className="bg-zinc-950 px-1 py-0.5 rounded text-zinc-300 font-mono">win-vulkan</code> for AMD/Intel).</li>
                <li>Extract the folder (e.g. to <code className="bg-zinc-950 px-1 py-0.5 rounded text-zinc-300 font-mono">C:\llama.cpp</code>).</li>
                <li>Paste the path to <code className="bg-zinc-950 px-1 py-0.5 rounded text-zinc-300 font-mono">llama-server.exe</code> above and click "Save Path".</li>
              </ol>
            </div>
          </div>

          {/* Live Server Logs */}
          {supervisorStatus?.logs && supervisorStatus.logs.length > 0 && (
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-2">
              <h3 className="font-semibold text-xs text-zinc-200">llama-server Process Output Logs</h3>
              <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800 font-mono text-[10px] text-zinc-400 max-h-48 overflow-y-auto space-y-0.5">
                {supervisorStatus.logs.map((log: string, idx: number) => (
                  <div key={idx}>{log}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Capability Assessment & Hardware Profiler Tab */}
      {activeTab === 'capabilities' && (
        <div className="space-y-6">
          {/* Hardware Telemetry Card */}
          <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <Cpu className="w-5 h-5 text-indigo-400" />
                <div>
                  <h3 className="font-semibold text-sm text-zinc-100">Workstation Hardware Assessment</h3>
                  <p className="text-xs text-zinc-400">
                    Real physical hardware parameters used to determine model suitability without guessing.
                  </p>
                </div>
              </div>
              <button
                onClick={fetchRecommendations}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs flex items-center space-x-1.5 transition-colors cursor-pointer border border-zinc-700"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingRecs ? 'animate-spin' : ''}`} />
                <span>Re-profile Hardware</span>
              </button>
            </div>

            {recommendations?.hardware && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800/80">
                  <span className="text-[10px] text-zinc-500 uppercase font-mono block">System RAM</span>
                  <span className="text-sm font-bold text-zinc-200 font-mono">
                    {recommendations.hardware.totalRamGb} GB Total
                  </span>
                  <span className="text-[10px] text-zinc-400 block mt-0.5">
                    ({recommendations.hardware.freeRamGb} GB free)
                  </span>
                </div>
                <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800/80">
                  <span className="text-[10px] text-zinc-500 uppercase font-mono block">CPU Cores/Threads</span>
                  <span className="text-sm font-bold text-zinc-200 font-mono">
                    {recommendations.hardware.cpuThreads} Threads
                  </span>
                  <span className="text-[10px] text-emerald-400 block mt-0.5">AVX2 Supported</span>
                </div>
                <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800/80">
                  <span className="text-[10px] text-zinc-500 uppercase font-mono block">System Platform</span>
                  <span className="text-sm font-bold text-zinc-200 font-mono">
                    {recommendations.hardware.platform.toUpperCase()}
                  </span>
                  <span className="text-[10px] text-zinc-400 block mt-0.5">
                    {recommendations.hardware.platform === 'win32' ? 'DirectX / Vulkan' : 'Container CPU Mode'}
                  </span>
                </div>
                <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800/80">
                  <span className="text-[10px] text-zinc-500 uppercase font-mono block">GPU / VRAM</span>
                  <span className="text-sm font-bold text-zinc-200 font-mono">
                    {recommendations.hardware.vramGb} GB VRAM
                  </span>
                  <span className="text-[10px] text-zinc-400 block mt-0.5 truncate" title={recommendations.hardware.gpuModel}>
                    {recommendations.hardware.gpuModel}
                  </span>
                </div>
              </div>
            )}

            {recommendations?.summary && (
              <div className="p-3 rounded-lg bg-indigo-950/40 border border-indigo-900/60 text-xs text-indigo-200">
                {recommendations.summary}
              </div>
            )}
          </div>

          {/* Model Domains Grid */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-xs text-zinc-200 uppercase tracking-wider font-mono">
                  Recommended Models for 8GB RAM & Workstation Tiers
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  All .gguf files are allowed (no size limit). If a file is corrupted/truncated or an mmproj projector, loading may fail with a clear error.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {recommendations?.recommended?.map((rec: any) => (
                <div
                  key={rec.id}
                  className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-[10px] uppercase font-mono font-bold text-indigo-400 tracking-wider">
                          {rec.categoryLabel}
                        </div>
                        <h4 className="font-semibold text-sm text-zinc-100">{rec.name}</h4>
                        <div className="text-[11px] text-zinc-500 font-mono">{rec.repoId}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-indigo-950 text-indigo-300 border border-indigo-800 shrink-0">
                        {rec.parameters} • {rec.quantization}
                      </span>
                    </div>

                    <p className="text-xs text-zinc-300 leading-relaxed">{rec.description}</p>

                    <div className="grid grid-cols-3 gap-2 text-[10px] font-mono pt-1">
                      <div className="bg-zinc-950 p-1.5 rounded border border-zinc-800 text-zinc-400">
                        <span className="text-zinc-600 block">FILE SIZE</span>
                        <span className="text-zinc-200 font-semibold">{rec.sizeGb} GB</span>
                      </div>
                      <div className="bg-zinc-950 p-1.5 rounded border border-zinc-800 text-zinc-400">
                        <span className="text-zinc-600 block">MIN VRAM</span>
                        <span className="text-zinc-200 font-semibold">{rec.minVramGb} GB</span>
                      </div>
                      <div className="bg-zinc-950 p-1.5 rounded border border-zinc-800 text-zinc-400">
                        <span className="text-zinc-600 block">SYSTEM RAM</span>
                        <span className="text-zinc-200 font-semibold">{rec.minRamGb} GB</span>
                      </div>
                    </div>

                    <div className="space-y-1 pt-1">
                      <span className="text-[10px] text-zinc-500 uppercase font-mono">Strengths:</span>
                      <div className="flex flex-wrap gap-1">
                        {rec.strengths?.map((str: string, sIdx: number) => (
                          <span
                            key={sIdx}
                            className="px-2 py-0.5 rounded bg-zinc-800/80 text-zinc-300 text-[10px]"
                          >
                            ✓ {str}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-zinc-800/80 flex items-center justify-between">
                    <span className="text-[10px] text-zinc-500 font-mono">Requires User Approval</span>
                    <button
                      onClick={() => handleStartDownload(rec.repoId, rec.filename)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer shadow-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download GGUF</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Providers Tab */}
      {activeTab === 'providers' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {providers.map(prov => (
            <div
              key={prov.id}
              className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-3"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-semibold text-xs text-zinc-100">{prov.name}</h3>
                  <p className="text-[11px] text-zinc-400 font-mono">{prov.endpoint}</p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                    prov.status === 'connected'
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {prov.status}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] text-zinc-400">
                <div className="bg-zinc-950/60 p-2 rounded border border-zinc-800/80">
                  <span className="text-zinc-500 block text-[9px] uppercase">Assigned Role</span>
                  <span className="font-medium text-zinc-200 uppercase">{prov.role}</span>
                </div>
                <div className="bg-zinc-950/60 p-2 rounded border border-zinc-800/80">
                  <span className="text-zinc-500 block text-[9px] uppercase">Native Tool Calling</span>
                  <span className="text-zinc-200">{prov.supportsTools ? 'Supported' : 'Structured Prompt'}</span>
                </div>
              </div>

              <div className="pt-2 border-t border-zinc-800 flex justify-end">
                <button
                  onClick={() => onTestProvider(prov.id)}
                  className="px-3 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition-colors cursor-pointer"
                >
                  Test Connection
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Benchmarks & VRAM Guide */}
      {activeTab === 'benchmarks' && (
        <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl p-5 space-y-4 text-xs text-zinc-300 max-w-3xl">
          <h2 className="font-bold text-sm text-zinc-100 flex items-center space-x-2">
            <Info className="w-4 h-4 text-indigo-400" />
            <span>VRAM Offloading & Quantization Guidelines</span>
          </h2>
          <p className="text-zinc-400">
            For maximum token generation speed, offload all model layers to your GPU using `-ngl` (n-gpu-layers). If your GPU VRAM is smaller than the required memory, offload a partial number of layers to split execution between GPU and system RAM.
          </p>

          <div className="space-y-2 pt-2">
            <h3 className="font-semibold text-zinc-200">Recommended Quantizations:</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px]">
              {KNOWN_QUANTIZATIONS.map(q => (
                <div key={q.name} className="p-2.5 rounded bg-zinc-950 border border-zinc-800/80 space-y-1">
                  <div className="flex justify-between text-indigo-300 font-bold">
                    <span>{q.name}</span>
                    <span>~{q.bpw} bpw</span>
                  </div>
                  <p className="text-zinc-400 font-sans text-[10px]">{q.description}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Enhanced Add Model Modal with Real Windows / Browser Picker and Disk Validation */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div className="flex items-center space-x-2">
                <Cpu className="w-4 h-4 text-indigo-400" />
                <h3 className="font-bold text-sm text-zinc-100">Register GGUF Model</h3>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-zinc-400 hover:text-zinc-200 text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleRegisterSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block text-zinc-400 mb-1 font-medium">Model Display Name</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  placeholder="e.g. Llama-3.1-8B-Instruct-Q4_K_M"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-3 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-zinc-400 font-medium">Local File Path on Disk</label>
                  <button
                    type="button"
                    onClick={() => validateDiskPath()}
                    disabled={isValidating || !formFilePath}
                    className="text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer disabled:opacity-40"
                  >
                    {isValidating ? 'Validating...' : 'Verify on Disk'}
                  </button>
                </div>

                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    required
                    value={formFilePath}
                    onChange={e => setFormFilePath(e.target.value)}
                    placeholder="e.g. C:\models\model.gguf or data/models/model.gguf"
                    className="flex-1 bg-zinc-950 border border-zinc-800 rounded-md px-3 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleBrowseGGUF}
                    className="flex items-center space-x-1 px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium transition-colors cursor-pointer shrink-0"
                    title="Open native Windows file picker or select file"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Browse...</span>
                  </button>
                </div>

                <p className="text-[10px] text-zinc-500 mt-1">
                  In Electron, Browse uses the native Windows file picker. In browser preview, select a file to inspect its header, then verify the local path.
                </p>
              </div>

              <div>
                <label className="block text-zinc-400 mb-1 font-medium">Optional Multimodal Projector (.mmproj GGUF)</label>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    value={formMmprojPath}
                    onChange={e => setFormMmprojPath(e.target.value)}
                    placeholder="Optional: C:\models\mmproj-model-f16.gguf (for vision models)"
                    className="flex-1 bg-zinc-950 border border-zinc-800 rounded-md px-3 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => handleBrowseMmproj('add')}
                    className="flex items-center space-x-1 px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium transition-colors cursor-pointer shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Browse...</span>
                  </button>
                </div>
              </div>

              {/* Validation Feedback Banner */}
              {validationResult && (
                <div
                  className={`p-2.5 rounded text-xs flex items-center space-x-2 ${
                    validationResult.valid
                      ? 'bg-emerald-950/60 border border-emerald-800/80 text-emerald-300'
                      : 'bg-red-950/60 border border-red-800/80 text-red-300'
                  }`}
                >
                  {validationResult.valid ? (
                    <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  )}
                  <span>{validationResult.message}</span>
                </div>
              )}

              {/* Library Copy Option */}
              <div className="bg-zinc-950 p-2.5 rounded border border-zinc-800 flex items-center justify-between">
                <div>
                  <span className="font-medium text-zinc-200 block">Copy to Managed Library</span>
                  <span className="text-[10px] text-zinc-500">
                    Copies file to ./data/models/ while leaving original file untouched.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={formCopyToLibrary}
                  onChange={e => setFormCopyToLibrary(e.target.checked)}
                  className="rounded border-zinc-700 text-indigo-600 focus:ring-0 cursor-pointer"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-400 mb-1">Architecture</label>
                  <select
                    value={formArch}
                    onChange={e => setFormArch(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2.5 py-1.5 text-zinc-200 focus:outline-none"
                  >
                    <option value="Llama 3.1">Llama 3 / 3.1 / 3.2</option>
                    <option value="Qwen 2.5">Qwen 2.5 / 3 / Coder</option>
                    <option value="Mistral">Mistral / Mixtral</option>
                    <option value="DeepSeek">DeepSeek R1 / V3</option>
                    <option value="Gemma 2">Gemma 2</option>
                    <option value="Phi-3">Phi 3 / 3.5</option>
                  </select>
                </div>

                <div>
                  <label className="block text-zinc-400 mb-1">Quantization</label>
                  <select
                    value={formQuant}
                    onChange={e => setFormQuant(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2.5 py-1.5 text-zinc-200 focus:outline-none font-mono"
                  >
                    {KNOWN_QUANTIZATIONS.map(q => (
                      <option key={q.name} value={q.name}>
                        {q.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-zinc-400 mb-1">File Size (GB)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={formSizeGb}
                    onChange={e => setFormSizeGb(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Context Length</label>
                  <input
                    type="number"
                    value={formCtx}
                    onChange={e => setFormCtx(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">GPU Offload (-ngl)</label>
                  <input
                    type="number"
                    value={formGpuLayers}
                    onChange={e => setFormGpuLayers(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-200 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-zinc-400 mb-1">CPU Threads (-t)</label>
                  <input
                    type="number"
                    value={formThreads}
                    onChange={e => setFormThreads(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Temperature</label>
                  <input
                    type="number"
                    step="0.05"
                    value={formTemp}
                    onChange={e => setFormTemp(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Prompt Template</label>
                  <select
                    value={formTemplate}
                    onChange={e => setFormTemplate(e.target.value as any)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2 py-1.5 text-zinc-200 font-mono"
                  >
                    <option value="llama-3">Llama-3</option>
                    <option value="chatml">ChatML</option>
                    <option value="mistral">Mistral</option>
                    <option value="alpaca">Alpaca</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium shadow-sm cursor-pointer"
                >
                  Register Model
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

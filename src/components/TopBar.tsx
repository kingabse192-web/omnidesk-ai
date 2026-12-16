import React from 'react';
import {
  Cpu,
  Monitor,
  ShieldAlert,
  AlertTriangle,
  Radio,
  CheckCircle2,
  HelpCircle,
  PanelRightClose,
  PanelRightOpen,
  Wand2,
  Bot,
  UserCheck,
  Zap,
  Briefcase,
  WifiOff,
  Globe,
  Lock,
} from 'lucide-react';
import { GGUFModelInfo } from '../models/gguf';
import { CompanionStatus, OperationMode, ActiveContext, NetworkPolicyMode } from '../types';

interface TopBarProps {
  activeModel: GGUFModelInfo | null;
  companionStatus: CompanionStatus;
  activePermissionsCount: number;
  operationMode: OperationMode;
  onChangeOperationMode: (mode: OperationMode) => void;
  activeContext: ActiveContext | null;
  onOpenCompanionModal: () => void;
  onOpenSetupWizard: () => void;
  onEmergencyStop: () => void;
  onOpenSettings: () => void;
  networkPolicy?: NetworkPolicyMode;
  onOpenPrivacyTab?: () => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeModel,
  companionStatus,
  activePermissionsCount,
  operationMode,
  onChangeOperationMode,
  activeContext,
  onOpenCompanionModal,
  onOpenSetupWizard,
  onEmergencyStop,
  onOpenSettings,
  networkPolicy = 'local_only',
  onOpenPrivacyTab,
  inspectorOpen,
  onToggleInspector,
}) => {
  const getWorkModeIcon = (mode?: string) => {
    switch (mode) {
      case 'Software Development':
        return '💻';
      case 'Cybersecurity & Lab Testing':
        return '🛡️';
      case 'Research & Web Exploration':
        return '🔍';
      case 'Document Editing & Writing':
        return '📝';
      case 'System Administration':
        return '⚙️';
      default:
        return '🖥️';
    }
  };

  return (
    <header className="h-14 shrink-0 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-md px-3 sm:px-4 flex items-center justify-between select-none z-30">
      {/* Brand & Identity */}
      <div className="flex items-center space-x-3">
        <div className="flex items-center space-x-2">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white shadow-md shadow-indigo-500/20">
            <Monitor className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="font-bold text-sm tracking-tight text-zinc-100">OmniDesk AI</span>
              <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-indigo-950/80 text-indigo-400 border border-indigo-800/60">
                Desktop
              </span>
            </div>
            <p className="text-[10px] text-zinc-400 hidden sm:block">Windows Computer Operator & GGUF Hub</p>
          </div>
        </div>

        {/* Work Mode Detection Badge */}
        {activeContext && (activeContext.companion_online || activeContext.available) ? (
          <div
            title={`Active Window: ${activeContext.active_window_title || 'Desktop'}\nProcess: ${activeContext.active_process_name || 'N/A'}\nMode: ${activeContext.work_mode}`}
            className="hidden lg:flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-300"
          >
            <span>{getWorkModeIcon(activeContext.work_mode)}</span>
            <span className="font-medium text-[11px] text-zinc-300 truncate max-w-[200px]">
              {activeContext.active_process_name
                ? `${activeContext.active_process_name} • ${activeContext.work_mode}`
                : activeContext.work_mode}
            </span>
          </div>
        ) : (
          <div
            title={activeContext?.message || 'Desktop Companion offline — window awareness inactive'}
            className="hidden lg:flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-zinc-900/60 border border-zinc-800/80 text-xs text-zinc-500"
          >
            <span>🖥️</span>
            <span className="font-medium text-[11px]">Screen Inactive</span>
          </div>
        )}
      </div>

      {/* Operating Mode Switcher (Copilot / Assistant / Autonomous) */}
      <div className="flex items-center bg-zinc-900/90 p-0.5 rounded-lg border border-zinc-800 text-xs">
        <button
          onClick={() => onChangeOperationMode('copilot')}
          title="Copilot Mode: High oversight. Every tool action and desktop interaction requires explicit user confirmation."
          className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-md font-medium transition-all ${
            operationMode === 'copilot'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Copilot</span>
        </button>
        <button
          onClick={() => onChangeOperationMode('assistant')}
          title="Assistant Mode: Balanced execution. Routine navigation and inspections auto-run; destructive commands require approval."
          className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-md font-medium transition-all ${
            operationMode === 'assistant'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Bot className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Assistant</span>
        </button>
        <button
          onClick={() => onChangeOperationMode('autonomous')}
          title="Autonomous Mode: Full plan execution with continuous screen feedback and immediate Emergency Stop safety."
          className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-md font-medium transition-all ${
            operationMode === 'autonomous'
              ? 'bg-amber-600 text-white shadow-sm'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Autonomous</span>
        </button>
      </div>

      {/* Status Hub */}
      <div className="flex items-center space-x-2">
        {/* Model Status Pill */}
        <div
          title={activeModel ? `Active Model: ${activeModel.name} (${activeModel.quantization})` : 'No Model Loaded'}
          className="hidden md:flex items-center space-x-2 px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-xs text-zinc-300"
        >
          <Cpu className="w-3.5 h-3.5 text-indigo-400" />
          <div className="flex items-center space-x-1.5">
            <span className="font-medium truncate max-w-[140px] xl:max-w-[180px]">
              {activeModel ? activeModel.name : 'No model selected'}
            </span>
            {activeModel && (
              <span className="text-[10px] px-1 py-0.2 rounded bg-zinc-800 text-zinc-400 font-mono">
                {activeModel.quantization}
              </span>
            )}
          </div>
          <span
            className={`w-2 h-2 rounded-full ${
              activeModel?.isLoaded ? 'bg-emerald-400 shadow-sm shadow-emerald-400/50' : 'bg-zinc-600'
            }`}
            title={activeModel?.isLoaded ? 'Weights loaded in VRAM on 127.0.0.1:8089' : 'Weights not loaded in memory'}
          />
          <span
            className={`text-[9px] px-1 py-0.2 rounded font-mono ${
              activeModel?.isLoaded
                ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/80'
                : 'bg-zinc-800 text-zinc-500 border border-zinc-700/50'
            }`}
          >
            {activeModel?.isLoaded ? 'LOADED' : 'UNLOADED'}
          </span>
        </div>

        {/* Local Companion Status Pill */}
        <button
          onClick={onOpenCompanionModal}
          title="Click to configure companion authentication & connection"
          className={`flex items-center space-x-1.5 px-2 py-1 rounded-md border text-xs transition-colors cursor-pointer ${
            companionStatus.online
              ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-300 hover:bg-emerald-900/40'
              : companionStatus.reachable
              ? 'bg-amber-950/30 border-amber-800/60 text-amber-300 hover:bg-amber-900/40'
              : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
          }`}
        >
          <Radio
            className={`w-3.5 h-3.5 ${
              companionStatus.online
                ? 'text-emerald-400 animate-pulse'
                : companionStatus.reachable
                ? 'text-amber-400'
                : 'text-zinc-500'
            }`}
          />
          <span className="hidden xl:inline">
            {companionStatus.online
              ? `Companion (${companionStatus.latencyMs || 2}ms)`
              : companionStatus.reachable
              ? 'Companion Unpaired'
              : 'Companion Offline'}
          </span>
          <span className="xl:hidden">
            {companionStatus.online ? 'Online' : companionStatus.reachable ? 'Unpaired' : 'Offline'}
          </span>
          {companionStatus.online ? (
            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
          ) : (
            <HelpCircle className="w-3 h-3 text-zinc-500" />
          )}
        </button>

        {/* Network Policy Pill */}
        {onOpenPrivacyTab && (
          <button
            onClick={onOpenPrivacyTab}
            title="Configure offline/network policy & outbound audit logs"
            className={`hidden md:flex items-center space-x-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
              networkPolicy === 'deep_search'
                ? 'bg-amber-950/40 border-amber-800/70 text-amber-300 hover:bg-amber-900/40'
                : networkPolicy === 'offline_strict'
                ? 'bg-rose-950/40 border-rose-800/70 text-rose-300 hover:bg-rose-900/40'
                : 'bg-emerald-950/30 border-emerald-800/60 text-emerald-300 hover:bg-emerald-900/40'
            }`}
          >
            {networkPolicy === 'deep_search' ? (
              <Globe className="w-3.5 h-3.5" />
            ) : networkPolicy === 'offline_strict' ? (
              <Lock className="w-3.5 h-3.5" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            <span className="hidden xl:inline">
              {networkPolicy === 'deep_search'
                ? 'Deep Search'
                : networkPolicy === 'offline_strict'
                ? 'Strict Offline'
                : 'Local Only'}
            </span>
          </button>
        )}

        {/* First-Run Setup Wizard Button */}
        <button
          onClick={onOpenSetupWizard}
          title="Open Setup & Diagnostics Wizard"
          className="flex items-center space-x-1.5 px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
        >
          <Wand2 className="w-3.5 h-3.5 text-indigo-400" />
          <span className="hidden sm:inline">Setup Wizard</span>
        </button>

        {/* Emergency Stop Button */}
        <button
          onClick={onEmergencyStop}
          title="EMERGENCY STOP: Immediately cancel all running tasks, revoke session permissions, and halt desktop control."
          className="flex items-center space-x-1 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white font-medium text-xs shadow-md shadow-rose-900/30 transition-all cursor-pointer"
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span className="font-semibold tracking-wide">STOP</span>
        </button>

        {/* Right Inspector Toggle */}
        <button
          onClick={onToggleInspector}
          aria-label={inspectorOpen ? 'Collapse inspector panel' : 'Open inspector panel'}
          className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors"
        >
          {inspectorOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
};


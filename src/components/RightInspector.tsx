import React from 'react';
import {
  Cpu,
  Monitor,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Play,
  Pause,
  XSquare,
  HardDrive,
  Eye,
  Maximize2,
} from 'lucide-react';
import { GGUFModelInfo, estimateMemoryFootprint } from '../models/gguf';
import { AgentTask, PlanStep } from '../agent/planner';
import { PermissionSettings } from '../security/permissions';

interface RightInspectorProps {
  activeModel: GGUFModelInfo | null;
  activeTask: AgentTask | null;
  permissions: PermissionSettings;
  screenStreamActive: boolean;
  screenSnapshotUrl?: string | null;
  onApproveStep?: (step: PlanStep) => void;
  onRejectStep?: (step: PlanStep) => void;
  onPauseTask?: () => void;
  onResumeTask?: () => void;
  onCancelTask?: () => void;
  onOpenScreenModal?: () => void;
}

export const RightInspector: React.FC<RightInspectorProps> = ({
  activeModel,
  activeTask,
  permissions,
  screenStreamActive,
  screenSnapshotUrl,
  onApproveStep,
  onRejectStep,
  onPauseTask,
  onResumeTask,
  onCancelTask,
  onOpenScreenModal,
}) => {
  const footprint = activeModel
    ? estimateMemoryFootprint(activeModel.sizeGb, activeModel.contextLength, 32, activeModel.gpuLayers)
    : null;

  const currentStep = activeTask ? activeTask.steps[activeTask.currentStepIndex] : null;
  const isWaitingApproval = activeTask?.status === 'waiting_approval' && currentStep;

  return (
    <div className="w-80 border-l border-zinc-800 bg-zinc-950 flex flex-col h-[calc(100vh-3.5rem)] overflow-y-auto select-none p-4 space-y-4 shrink-0 text-xs">
      {/* 1. Active Model & VRAM Footprint */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2 text-zinc-300 font-semibold">
            <Cpu className="w-4 h-4 text-indigo-400" />
            <span>Active GGUF Engine</span>
          </div>
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
              activeModel?.isLoaded
                ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                : 'bg-zinc-800 text-zinc-400 border border-zinc-700/60'
            }`}
            title={activeModel?.isLoaded ? 'Loaded in VRAM on 127.0.0.1:8089' : 'Weights not loaded'}
          >
            {activeModel?.isLoaded ? 'LOADED IN VRAM' : 'NOT LOADED'}
          </span>
        </div>

        {activeModel ? (
          <div className="space-y-1.5 text-zinc-400 text-[11px]">
            <div className="font-medium text-zinc-200 truncate">{activeModel.name}</div>
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <div className="bg-zinc-950/60 p-1.5 rounded border border-zinc-800/80">
                <span className="text-zinc-500 block text-[9px] uppercase">Quantization</span>
                <span className="font-mono text-zinc-200">{activeModel.quantization}</span>
              </div>
              <div className="bg-zinc-950/60 p-1.5 rounded border border-zinc-800/80">
                <span className="text-zinc-500 block text-[9px] uppercase">Context Window</span>
                <span className="font-mono text-zinc-200">{activeModel.contextLength}</span>
              </div>
            </div>

            {footprint && (
              <div className="pt-1.5 space-y-1 border-t border-zinc-800/80 text-[10px]">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Est. VRAM Needed:</span>
                  <span className="text-indigo-300 font-mono font-medium">{footprint.vramRequiredGb} GB</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">System RAM (CPU):</span>
                  <span className="text-zinc-300 font-mono">{footprint.ramRequiredGb} GB</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">KV Cache Footprint:</span>
                  <span className="text-zinc-400 font-mono">{footprint.kvCacheGb} GB</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-zinc-500 italic text-[11px]">No GGUF model currently configured.</p>
        )}
      </div>

      {/* 2. Screen Observation Live Preview */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2 text-zinc-300 font-semibold">
            <Monitor className="w-4 h-4 text-emerald-400" />
            <span>Screen Observation</span>
          </div>
          <span
            className={`w-2 h-2 rounded-full ${
              screenStreamActive ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-600'
            }`}
          />
        </div>

        {screenStreamActive || screenSnapshotUrl ? (
          <div className="relative rounded overflow-hidden border border-zinc-800 group bg-black aspect-video flex items-center justify-center">
            {screenSnapshotUrl ? (
              <img
                src={screenSnapshotUrl}
                alt="Workstation screen preview"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="text-zinc-500 flex flex-col items-center space-y-1">
                <Eye className="w-5 h-5 text-emerald-400 animate-pulse" />
                <span className="text-[10px]">Live Screen Feed Active</span>
              </div>
            )}
            <button
              onClick={onOpenScreenModal}
              className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center space-x-1 text-white transition-opacity font-medium cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="text-[11px]">Full Viewer</span>
            </button>
          </div>
        ) : (
          <div className="bg-zinc-950/60 rounded p-3 text-center border border-zinc-800/80 text-zinc-500 space-y-1">
            <p className="text-[11px]">Screen observation inactive</p>
            <p className="text-[10px] text-zinc-600">Click &quot;Connect to My Computer&quot; to authorize display observation.</p>
          </div>
        )}
      </div>

      {/* 3. Pending User Approval Action (High Priority Modal Card) */}
      {isWaitingApproval && (
        <div className="bg-amber-950/40 border border-amber-600/70 rounded-lg p-3 space-y-2.5 shadow-lg shadow-amber-950/40 animate-in fade-in duration-200">
          <div className="flex items-center space-x-2 text-amber-400 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="tracking-tight">Authorization Required</span>
          </div>
          <div className="text-[11px] text-zinc-300 space-y-1">
            <p className="font-medium text-amber-200">{currentStep.title}</p>
            <p className="text-zinc-400 text-[10px]">{currentStep.description}</p>
            <div className="bg-black/50 p-1.5 rounded font-mono text-[10px] text-amber-300/90 break-all border border-amber-900/40">
              Tool: {currentStep.tool} ({currentStep.permissionDomain})
            </div>
          </div>
          <div className="flex items-center space-x-2 pt-1">
            <button
              onClick={() => onApproveStep?.(currentStep)}
              className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-medium rounded text-[11px] shadow-sm transition-colors cursor-pointer"
            >
              Authorize
            </button>
            <button
              onClick={() => onRejectStep?.(currentStep)}
              className="flex-1 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-medium rounded text-[11px] transition-colors cursor-pointer"
            >
              Reject
            </button>
          </div>
        </div>
      )}

      {/* 4. Active Task Plan Progress */}
      {activeTask && (
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-zinc-300 flex items-center space-x-1.5">
              <span>Task Execution Plan</span>
            </span>
            <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-indigo-400">
              {activeTask.status}
            </span>
          </div>

          <p className="text-[11px] text-zinc-400 font-medium line-clamp-2">{activeTask.goal}</p>

          <div className="space-y-1.5 pt-1">
            {activeTask.steps.map((step, idx) => {
              const isCurrent = idx === activeTask.currentStepIndex;
              const isCompleted = step.status === 'completed';
              const isFailed = step.status === 'failed';

              return (
                <div
                  key={step.id}
                  className={`p-2 rounded border text-[11px] space-y-1 ${
                    isCurrent
                      ? 'bg-indigo-950/40 border-indigo-700/60 text-indigo-100'
                      : isCompleted
                      ? 'bg-zinc-950/40 border-zinc-800 text-zinc-400'
                      : isFailed
                      ? 'bg-rose-950/30 border-rose-800/60 text-rose-300'
                      : 'bg-zinc-950/20 border-zinc-900 text-zinc-500'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium truncate max-w-[170px]">
                      {step.order}. {step.title}
                    </span>
                    {isCompleted && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    {isCurrent && <span className="w-2 h-2 rounded-full bg-indigo-400 animate-ping shrink-0" />}
                    {isFailed && <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                  </div>
                  {step.result && (
                    <p className="text-[10px] text-emerald-400/90 font-mono truncate">{step.result}</p>
                  )}
                  {step.error && (
                    <p className="text-[10px] text-rose-400 font-mono">{step.error}</p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Task Controls */}
          <div className="flex items-center space-x-2 pt-2 border-t border-zinc-800">
            {activeTask.status === 'running' && (
              <button
                onClick={onPauseTask}
                className="flex items-center space-x-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] cursor-pointer"
              >
                <Pause className="w-3 h-3" />
                <span>Pause</span>
              </button>
            )}
            {activeTask.status === 'paused' && (
              <button
                onClick={onResumeTask}
                className="flex items-center space-x-1 px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] cursor-pointer"
              >
                <Play className="w-3 h-3" />
                <span>Resume</span>
              </button>
            )}
            <button
              onClick={onCancelTask}
              className="flex items-center space-x-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 text-[10px] cursor-pointer ml-auto"
            >
              <XSquare className="w-3 h-3" />
              <span>Cancel Task</span>
            </button>
          </div>
        </div>
      )}

      {/* 5. Active Security Policy Profile */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-3 space-y-2">
        <div className="flex items-center space-x-2 text-zinc-300 font-semibold">
          <ShieldCheck className="w-4 h-4 text-indigo-400" />
          <span>Security Policy</span>
        </div>
        <div className="space-y-1 text-[10px]">
          <div className="flex justify-between text-zinc-400">
            <span>Terminal:</span>
            <span className="font-mono text-amber-400 uppercase">{permissions.terminal.replace('_', ' ')}</span>
          </div>
          <div className="flex justify-between text-zinc-400">
            <span>File Write:</span>
            <span className="font-mono text-amber-400 uppercase">{permissions.file_write.replace('_', ' ')}</span>
          </div>
          <div className="flex justify-between text-zinc-400">
            <span>Screen Obs.:</span>
            <span className="font-mono text-amber-400 uppercase">{permissions.screen.replace('_', ' ')}</span>
          </div>
          <div className="flex justify-between text-zinc-400">
            <span>Mouse/Keyboard:</span>
            <span className="font-mono text-amber-400 uppercase">{permissions.mouse.replace('_', ' ')}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

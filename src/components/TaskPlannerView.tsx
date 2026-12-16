import React, { useState } from 'react';
import {
  Layers,
  Play,
  Pause,
  XSquare,
  CheckCircle2,
  AlertCircle,
  Clock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ArrowRight,
  ListOrdered,
} from 'lucide-react';
import { AgentTask, PlanStep } from '../agent/planner';

interface TaskPlannerViewProps {
  tasks: AgentTask[];
  activeTask: AgentTask | null;
  onCreateTask: (goal: string) => void;
  onApproveStep: (step: PlanStep, allowSession?: boolean) => void;
  onRejectStep: (step: PlanStep) => void;
  onPauseTask: () => void;
  onResumeTask: () => void;
  onCancelTask: () => void;
  onSelectTask?: (task: AgentTask) => void;
}

export const TaskPlannerView: React.FC<TaskPlannerViewProps> = ({
  tasks,
  activeTask,
  onCreateTask,
  onApproveStep,
  onRejectStep,
  onPauseTask,
  onResumeTask,
  onCancelTask,
  onSelectTask,
}) => {
  const [goalInput, setGoalInput] = useState('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalInput.trim()) return;
    onCreateTask(goalInput.trim());
    setGoalInput('');
  };

  const currentStep = activeTask ? activeTask.steps[activeTask.currentStepIndex] : null;

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="border-b border-zinc-800/80 pb-5">
        <div className="flex items-center space-x-2.5">
          <h1 className="text-xl font-bold tracking-tight text-zinc-100">Automations & Task Planner</h1>
          <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-950 text-indigo-400 font-mono border border-indigo-800">
            Multi-Step Engine
          </span>
        </div>
        <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
          Decompose high-level desktop and coding goals into structured, permission-validated steps. Monitor execution in real time with loop protections.
        </p>
      </div>

      {/* Task Creator Form */}
      <form
        onSubmit={handleCreate}
        className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-3"
      >
        <div className="flex items-center space-x-2 text-zinc-200 font-semibold text-xs">
          <Plus className="w-4 h-4 text-indigo-400" />
          <span>Create New Multi-Step Task</span>
        </div>

        <div className="flex items-center space-x-2">
          <input
            type="text"
            value={goalInput}
            onChange={e => setGoalInput(e.target.value)}
            placeholder="Describe your goal (e.g. 'Analyze my terminal error and fix project configuration', 'Audit local repo files')..."
            className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500 font-sans"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white font-medium text-xs shadow-sm transition-all cursor-pointer shrink-0"
          >
            Plan & Execute
          </button>
        </div>

        <div className="flex items-center space-x-4 text-[10px] text-zinc-500 pt-1 font-mono">
          <span>Max Execution Steps: 12</span>
          <span>•</span>
          <span>Max Retries Per Step: 2</span>
          <span>•</span>
          <span>Guarded Sensitive Actions: Enabled</span>
        </div>
      </form>

      {/* Active Task Live View */}
      {activeTask && (
        <div className="bg-zinc-900/40 border border-indigo-500/40 rounded-xl p-5 space-y-4 shadow-xl shadow-indigo-950/20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-800 pb-3">
            <div>
              <div className="flex items-center space-x-2">
                <span className="font-bold text-sm text-zinc-100">Active Task: {activeTask.goal}</span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                    activeTask.status === 'running'
                      ? 'bg-indigo-950 text-indigo-300 border border-indigo-800 animate-pulse'
                      : activeTask.status === 'waiting_approval'
                      ? 'bg-amber-950 text-amber-300 border border-amber-800'
                      : activeTask.status === 'completed'
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {activeTask.status}
                </span>
              </div>
              <span className="text-[10px] text-zinc-500 font-mono">ID: {activeTask.id}</span>
            </div>

            {/* Task Controls */}
            <div className="flex items-center space-x-2">
              {activeTask.status === 'running' && (
                <button
                  onClick={onPauseTask}
                  className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium flex items-center space-x-1 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause</span>
                </button>
              )}
              {activeTask.status === 'paused' && (
                <button
                  onClick={onResumeTask}
                  className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center space-x-1 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Resume</span>
                </button>
              )}
              <button
                onClick={onCancelTask}
                className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-rose-400 text-xs font-medium flex items-center space-x-1 cursor-pointer"
              >
                <XSquare className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            </div>
          </div>

          {/* Pending Approval Banner with 3-Tier Policy Options */}
          {activeTask.status === 'waiting_approval' && currentStep && (
            <div className="bg-amber-950/40 border border-amber-600/70 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center space-x-2 text-amber-300 font-semibold">
                    <ShieldAlert className="w-4 h-4" />
                    <span>Action Requires Operator Authorization</span>
                  </div>
                  <p className="text-zinc-300 text-[11px]">
                    Step {currentStep.order}: <strong>{currentStep.title}</strong>
                    <span className="ml-2 font-mono text-[10px] px-1.5 py-0.2 rounded bg-amber-900/60 text-amber-200 uppercase border border-amber-800">
                      Domain: {currentStep.permissionDomain}
                    </span>
                  </p>
                </div>

                {/* 3 Explicit Action Choices */}
                <div className="flex items-center space-x-2 shrink-0">
                  <button
                    onClick={() => onApproveStep(currentStep, false)}
                    title="Allow execution of this single step only"
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-medium text-xs shadow-sm transition-all cursor-pointer"
                  >
                    Allow Once
                  </button>
                  <button
                    onClick={() => onApproveStep(currentStep, true)}
                    title="Grant permission for this entire domain for the active session"
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white font-medium text-xs shadow-sm transition-all cursor-pointer"
                  >
                    Allow for Session
                  </button>
                  <button
                    onClick={() => onRejectStep(currentStep)}
                    title="Deny execution and halt this step"
                    className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-rose-900/40 hover:text-rose-300 text-zinc-300 font-medium text-xs border border-zinc-700 transition-all cursor-pointer"
                  >
                    Deny
                  </button>
                </div>
              </div>

              {/* Parameter & Target Inspection */}
              {currentStep.parameters && Object.keys(currentStep.parameters).length > 0 && (
                <div className="bg-black/50 p-2.5 rounded-lg border border-amber-900/40 font-mono text-[11px] text-zinc-300 overflow-x-auto">
                  <span className="text-amber-400 font-semibold block text-[10px] uppercase mb-0.5">Parameters to Execute:</span>
                  <pre className="text-zinc-300 whitespace-pre-wrap">{JSON.stringify(currentStep.parameters, null, 2)}</pre>
                </div>
              )}
            </div>
          )}

          {/* Steps Timeline */}
          <div className="space-y-2 pt-2">
            <h3 className="font-semibold text-xs text-zinc-300 flex items-center space-x-1.5">
              <ListOrdered className="w-3.5 h-3.5 text-indigo-400" />
              <span>Planned Execution Sequence</span>
            </h3>

            <div className="space-y-2">
              {activeTask.steps.map((step, idx) => {
                const isCurrent = idx === activeTask.currentStepIndex;
                const isCompleted = step.status === 'completed';
                const isFailed = step.status === 'failed';

                return (
                  <div
                    key={step.id}
                    className={`p-3 rounded-lg border text-xs space-y-1.5 transition-all ${
                      isCurrent
                        ? 'bg-indigo-950/40 border-indigo-600/80 text-zinc-100 shadow-md'
                        : isCompleted
                        ? 'bg-zinc-900/60 border-zinc-800/80 text-zinc-300'
                        : isFailed
                        ? 'bg-rose-950/30 border-rose-800/60 text-rose-300'
                        : 'bg-zinc-950/40 border-zinc-900 text-zinc-500'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        <span className="font-mono font-bold text-zinc-400">{step.order}.</span>
                        <span className="font-semibold text-zinc-200">{step.title}</span>
                      </div>

                      <div className="flex items-center space-x-2">
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-zinc-950 text-zinc-400 border border-zinc-800">
                          {step.tool}
                        </span>
                        {isCompleted && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                        {isCurrent && <RefreshCw className="w-3.5 h-3.5 text-indigo-400 animate-spin" />}
                        {isFailed && <AlertCircle className="w-4 h-4 text-rose-400" />}
                      </div>
                    </div>

                    <p className="text-[11px] text-zinc-400">{step.description}</p>

                    {step.result && (
                      <div className="bg-black/40 p-2 rounded text-[11px] font-mono text-emerald-400 border border-emerald-950">
                        {step.result}
                      </div>
                    )}
                    {step.error && (
                      <div className="bg-rose-950/40 p-2 rounded text-[11px] font-mono text-rose-400 border border-rose-900/40">
                        {step.error}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Task History Table */}
      <div className="space-y-3">
        <h2 className="font-semibold text-xs text-zinc-300">Previous Tasks & Execution History</h2>
        {tasks.length === 0 ? (
          <p className="text-zinc-500 text-xs italic">No previous tasks recorded.</p>
        ) : (
          <div className="space-y-2">
            {tasks.map(t => (
              <div
                key={t.id}
                onClick={() => onSelectTask?.(t)}
                className="bg-zinc-900/40 border border-zinc-800 hover:border-zinc-700 p-3.5 rounded-xl flex items-center justify-between text-xs cursor-pointer transition-colors"
              >
                <div className="space-y-1">
                  <div className="flex items-center space-x-2">
                    <span className="font-semibold text-zinc-200">{t.goal}</span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-400 font-mono uppercase">
                      {t.status}
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-500 font-mono">
                    {t.steps.length} steps • Created {new Date(t.createdAt).toLocaleTimeString()}
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-zinc-500" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

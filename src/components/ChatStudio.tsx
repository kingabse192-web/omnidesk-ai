import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Paperclip,
  Cpu,
  Monitor,
  Terminal,
  FileCode,
  Copy,
  Check,
  RefreshCw,
  Play,
  CheckCircle2,
  AlertCircle,
  Clock,
  Sparkles,
  ChevronDown,
  ChevronUp,
  X,
  FileText,
  Trash2,
  Sliders,
  RotateCw,
  Square,
  Shield,
  Zap,
} from 'lucide-react';
import { ChatMessage, NetworkPolicyMode, PendingActionSummary } from '../types';
import { GGUFModelInfo } from '../models/gguf';
import { AgentTask, PlanStep } from '../agent/planner';

interface ChatStudioProps {
  messages: ChatMessage[];
  onSendMessage: (
    text: string,
    attachment?: { name: string; content: string },
    options?: { temperature?: number; maxTokens?: number; forceTask?: boolean }
  ) => void;
  activeModel: GGUFModelInfo | null;
  models: GGUFModelInfo[];
  onSelectModel: (modelId: string) => void;
  onLoadModel?: (modelId: string) => void | Promise<void>;
  isDeepSearch?: boolean;
  onToggleDeepSearch?: () => void;
  networkPolicy?: NetworkPolicyMode;
  onOpenPrivacyTab?: () => void;
  activeTask: AgentTask | null;
  onApproveStep?: (step: PlanStep, allowSession?: boolean) => void;
  onRejectStep?: (step: PlanStep) => void;
  pendingApproval?: PendingActionSummary | null;
  onResolvePendingAction?: (actionId: string, decision: 'allow_once' | 'allow_session' | 'deny' | 'cancel') => void;
  resolvingActionId?: string | null;
  statusHint?: string | null;
  isLoading: boolean;
  onStopGeneration?: () => void;
  onClearChat?: () => void;
}

export const ChatStudio: React.FC<ChatStudioProps> = ({
  messages,
  onSendMessage,
  activeModel,
  models,
  onSelectModel,
  onLoadModel,
  isDeepSearch = false,
  onToggleDeepSearch,
  networkPolicy = 'local_only',
  onOpenPrivacyTab,
  activeTask,
  onApproveStep,
  onRejectStep,
  pendingApproval = null,
  onResolvePendingAction,
  resolvingActionId = null,
  statusHint = null,
  isLoading,
  onStopGeneration,
  onClearChat,
}) => {
  const [input, setInput] = useState('');
  const [copiedIndex, setCopiedIndex] = useState<string | null>(null);
  const [attachedFile, setAttachedFile] = useState<{ name: string; content: string } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [customTemp, setCustomTemp] = useState(activeModel?.temperature || 0.7);
  const [customMaxTokens, setCustomMaxTokens] = useState(2048);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  useEffect(() => {
    if (messages.length > 0 || activeTask) {
      scrollToBottom();
    }
  }, [messages, activeTask]);

  useEffect(() => {
    if (activeModel?.temperature) {
      setCustomTemp(activeModel.temperature);
    }
  }, [activeModel?.id]);

  const handleSend = (forceTask = false) => {
    if (!input.trim() && !attachedFile) return;
    onSendMessage(input, attachedFile || undefined, {
      temperature: customTemp,
      maxTokens: customMaxTokens,
      forceTask,
    });
    setInput('');
    setAttachedFile(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend(false);
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(id);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        setAttachedFile({
          name: file.name,
          content: reader.result as string,
        });
      };
      reader.readAsText(file);
    }
  };

  const handleRegenerate = () => {
    const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
    if (lastUserMsg) {
      onSendMessage(lastUserMsg.content, undefined, {
        temperature: customTemp,
        maxTokens: customMaxTokens,
      });
    }
  };

  const quickPrompts = [
    { title: 'Screen Diagnostics', prompt: 'Analyze my current screen and explain the error.' },
    { title: 'Project Inspection', prompt: 'Inspect this project and identify bugs or configuration issues.' },
    { title: 'Web Research', prompt: 'Search the web for latest Qwen 2.5 Coder GGUF benchmarks and summarize.' },
    { title: 'GGUF Status Check', prompt: 'Check the currently loaded GGUF model and memory footprint.' },
  ];

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-hidden">
      {/* Top Header Bar */}
      <div className="px-5 py-2.5 border-b border-zinc-800 bg-zinc-900/60 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-3">
          {/* Deep Search Toggle */}
          <button
            onClick={onToggleDeepSearch}
            title={
              networkPolicy === 'offline_strict'
                ? 'Deep Search is locked while Strict Offline mode is active'
                : networkPolicy === 'local_only'
                ? 'Enable Deep Search (switches outbound policy to explicit Deep Search mode when toggled)'
                : 'Toggle Deep Search on/off'
            }
            className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center space-x-1.5 shadow-sm border ${
              isDeepSearch
                ? 'bg-amber-600 text-white border-amber-500 animate-pulse'
                : networkPolicy === 'offline_strict'
                ? 'bg-zinc-900 text-zinc-500 border-zinc-800 hover:text-zinc-300'
                : 'bg-zinc-800 text-zinc-400 border-zinc-700 hover:bg-zinc-700 hover:text-zinc-200'
            }`}
          >
            <Sparkles className={`w-3.5 h-3.5 ${isDeepSearch ? 'text-amber-200' : 'text-zinc-500'}`} />
            <span>DEEP SEARCH</span>
            {networkPolicy === 'offline_strict' && (
              <span className="text-[9px] px-1 rounded bg-rose-950 text-rose-300 border border-rose-800">
                LOCKED
              </span>
            )}
          </button>

          <div className="h-4 w-px bg-zinc-800" />

          <div className="flex items-center space-x-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                activeModel?.isLoaded ? 'bg-emerald-400 shadow-sm shadow-emerald-400/50' : 'bg-zinc-600'
              }`}
              title={activeModel?.isLoaded ? 'Loaded in VRAM on 127.0.0.1:8089' : 'Weights not loaded'}
            />
            <span className="text-xs font-semibold text-zinc-200">
              {activeModel?.name || 'No Model Selected'}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono">
              {activeModel?.quantization || 'Q4_K_M'}
            </span>
            <span
              className={`text-[10px] px-2 py-0.5 rounded font-mono ${
                activeModel?.isLoaded
                  ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                  : activeModel?.isTestFixture
                  ? 'bg-amber-950 text-amber-300 border border-amber-800'
                  : 'bg-zinc-800 text-zinc-400 border border-zinc-700/60'
              }`}
            >
              {activeModel?.isLoaded
                ? 'LOCAL VRAM ACTIVE'
                : activeModel?.isTestFixture
                ? 'TEST STUB (NOT RUNNABLE)'
                : 'OFFLINE / NOT LOADED'}
            </span>
            {!activeModel?.isLoaded && activeModel && !activeModel.isTestFixture && onLoadModel && (
              <button
                onClick={() => onLoadModel(activeModel.id)}
                className="flex items-center space-x-1 px-2 py-0.5 rounded bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-700 text-indigo-300 hover:text-white text-[10px] font-medium transition-colors cursor-pointer"
                title="Spawn llama-server process and load model into memory"
              >
                <Zap className="w-3 h-3 text-amber-400" />
                <span>Load Model</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`p-1.5 rounded transition-colors text-xs flex items-center space-x-1 cursor-pointer ${
              showSettings ? 'bg-indigo-600 text-white' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
            title="Inference parameters"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span className="text-[11px]">Settings</span>
          </button>

          {onClearChat && messages.length > 0 && (
            <button
              onClick={onClearChat}
              className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors text-xs flex items-center space-x-1 cursor-pointer"
              title="Clear conversation"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="text-[11px]">Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Inference Parameters Popover Bar */}
      {showSettings && (
        <div className="px-5 py-3 border-b border-zinc-800 bg-zinc-900/90 flex flex-wrap items-center gap-4 text-xs text-zinc-300 shrink-0">
          <div className="flex items-center space-x-2">
            <span>Temperature:</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="2"
              value={customTemp}
              onChange={e => setCustomTemp(parseFloat(e.target.value) || 0.7)}
              className="w-16 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-200 font-mono text-xs"
            />
          </div>

          <div className="flex items-center space-x-2">
            <span>Max Tokens:</span>
            <input
              type="number"
              step="256"
              min="256"
              max="16384"
              value={customMaxTokens}
              onChange={e => setCustomMaxTokens(parseInt(e.target.value, 10) || 2048)}
              className="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-200 font-mono text-xs"
            />
          </div>

          <div className="text-[11px] text-zinc-500 font-mono">
            Routing: Local 127.0.0.1:8089 (llama-server) • {isDeepSearch ? 'Deep Search: ON' : `Policy: ${networkPolicy}`}
          </div>
        </div>
      )}

      {isDeepSearch && (
        <div className="px-5 py-1.5 border-b border-amber-800/50 bg-amber-950/30 text-[11px] text-amber-200 flex items-center justify-between shrink-0">
          <span>
            {networkPolicy === 'deep_search'
              ? 'Online Deep Search Active — queries fetch public web sources and synthesize answers with your local GGUF model.'
              : 'Deep Search is toggled, but active Network Policy blocks external connections.'}
          </span>
          <div className="flex items-center space-x-3 ml-3 shrink-0">
            {networkPolicy !== 'deep_search' && onOpenPrivacyTab && (
              <button
                onClick={onOpenPrivacyTab}
                className="text-indigo-300 hover:text-white underline cursor-pointer"
              >
                Network & Privacy
              </button>
            )}
            <button
              onClick={onToggleDeepSearch}
              className="text-amber-300 hover:text-white underline cursor-pointer"
            >
              Return Offline
            </button>
          </div>
        </div>
      )}

      {/* Messages Scroll Area */}
      <div ref={messagesContainerRef} className="flex-1 overflow-y-auto p-5 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
              <Cpu className="w-6 h-6" />
            </div>

            <div>
              <h2 className="text-base font-bold text-zinc-100">OmniDesk AI Agent</h2>
              <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                Local-first desktop agent capable of orchestrating multi-step plans, using custom GGUF models via llama.cpp, observing your workstation display, and executing verified tools with your permission.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full pt-2">
              {quickPrompts.map((q, idx) => (
                <button
                  key={idx}
                  onClick={() => onSendMessage(q.prompt)}
                  className="text-left p-3 rounded-xl bg-zinc-900/60 hover:bg-zinc-800/80 border border-zinc-800/80 hover:border-zinc-700 transition-all text-xs cursor-pointer"
                >
                  <div className="font-semibold text-zinc-200">{q.title}</div>
                  <div className="text-zinc-500 text-[11px] mt-0.5 line-clamp-2">{q.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map(msg => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-xl p-4 space-y-2.5 text-xs ${
                  msg.role === 'user'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-zinc-900 border border-zinc-800 text-zinc-200 shadow-md'
                }`}
              >
                {/* Header for assistant message */}
                {msg.role === 'assistant' && (
                  <div className="flex items-center justify-between pb-1.5 border-b border-zinc-800/60 text-[10px] text-zinc-400">
                    <div className="flex items-center space-x-1.5 font-medium">
                      <span className="px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-800/80 font-mono flex items-center space-x-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        <span>{msg.modelUsed || 'Local GGUF (llama.cpp)'}</span>
                      </span>
                      {msg.deepSearchUsed && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-800/60 font-mono">
                          Deep Search
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-zinc-500">
                      {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                )}

                {/* Tool Execution Trace Cards */}
                {msg.toolExecutions && msg.toolExecutions.length > 0 && (
                  <div className="space-y-1.5 bg-zinc-950/70 p-2.5 rounded-lg border border-zinc-800/80">
                    <div className="text-[10px] uppercase font-mono text-zinc-400">
                      Executed Tools ({msg.toolExecutions.length})
                    </div>
                    {msg.toolExecutions.map(exec => (
                      <div
                        key={exec.id}
                        className="flex items-start justify-between gap-2 text-[11px] bg-zinc-900/70 px-2 py-1.5 rounded border border-zinc-800"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-indigo-300 font-semibold">{exec.tool}</span>
                          {exec.output && (
                            <p className="text-zinc-400 text-[10px] mt-0.5 break-words">{exec.output}</p>
                          )}
                        </div>
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-mono uppercase shrink-0 ${
                            exec.status === 'completed'
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                              : exec.status === 'pending'
                              ? 'bg-amber-950 text-amber-300 border border-amber-800'
                              : 'bg-rose-950 text-rose-300 border border-rose-800'
                          }`}
                        >
                          {exec.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Content */}
                <div className="leading-relaxed whitespace-pre-wrap font-sans">{msg.content}</div>

                {/* Deep Search Sources Citations */}
                {msg.sources && msg.sources.length > 0 && (
                  <div className="pt-2 border-t border-zinc-800/60 space-y-1.5">
                    <div className="text-[10px] uppercase font-mono text-zinc-400">Sources</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {msg.sources.map((src, idx) => (
                        <a
                          key={`${src.url}_${idx}`}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="p-2 rounded bg-zinc-950 hover:bg-zinc-800/80 border border-zinc-800 text-[11px] transition-colors block"
                        >
                          <div className="font-medium text-indigo-300 truncate">
                            [{src.index ?? idx + 1}] {src.title}
                          </div>
                          <div className="text-[10px] text-zinc-500 font-mono truncate">
                            {src.domain || src.url}
                          </div>
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {/* Assistant Copy & Feedback Toolbar */}
                {msg.role === 'assistant' && (
                  <div className="flex items-center justify-between pt-1 text-zinc-500 border-t border-zinc-800/60">
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => copyToClipboard(msg.content, msg.id)}
                        className="hover:text-zinc-300 p-1 rounded transition-colors flex items-center space-x-1 cursor-pointer"
                      >
                        {copiedIndex === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            <span className="text-[10px] text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span className="text-[10px]">Copy</span>
                          </>
                        )}
                      </button>

                      <button
                        onClick={handleRegenerate}
                        className="hover:text-zinc-300 p-1 rounded transition-colors flex items-center space-x-1 cursor-pointer"
                        title="Regenerate with active model"
                      >
                        <RotateCw className="w-3 h-3" />
                        <span className="text-[10px]">Regenerate</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {/* Active Autonomous Agent Task Card in Chat Stream */}
        {activeTask && (
          <div className="bg-zinc-900/90 border border-indigo-500/30 rounded-xl p-4 space-y-3 shadow-lg max-w-2xl my-2">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
              <div className="flex items-center space-x-2">
                <span className="w-2 h-2 rounded-full bg-indigo-400 animate-ping" />
                <span className="font-semibold text-xs text-zinc-100">
                  Task Execution: {activeTask.goal}
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                  activeTask.status === 'running'
                    ? 'bg-indigo-950 text-indigo-300 border border-indigo-800'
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

            {/* Steps progress */}
            <div className="space-y-2">
              {activeTask.steps.map((step, idx) => {
                const isCurrent = activeTask.currentStepIndex === idx;
                const isCompleted = step.status === 'completed';
                const isFailed = step.status === 'failed';
                const isWaiting = (isCurrent && activeTask.status === 'waiting_approval') || (step.status === 'pending' && step.requiresPermission);

                return (
                  <div
                    key={step.id}
                    className={`p-2.5 rounded-lg border text-xs transition-colors ${
                      isCurrent
                        ? 'bg-zinc-950 border-indigo-500/50'
                        : isCompleted
                        ? 'bg-zinc-950/50 border-zinc-800 text-zinc-400'
                        : 'bg-zinc-950/30 border-zinc-900 text-zinc-500'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        {isCompleted ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : isFailed ? (
                          <AlertCircle className="w-4 h-4 text-rose-400" />
                        ) : (
                          <Clock className={`w-4 h-4 ${isCurrent ? 'text-indigo-400 animate-spin' : 'text-zinc-600'}`} />
                        )}
                        <span className={`font-medium ${isCurrent ? 'text-zinc-200' : ''}`}>
                          {step.title}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono">
                          {step.tool}
                        </span>
                      </div>

                      {step.requiresPermission && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-400 border border-amber-800/60 font-mono flex items-center space-x-1">
                          <Shield className="w-2.5 h-2.5" />
                          <span>Guarded</span>
                        </span>
                      )}
                    </div>

                    {step.result && (
                      <div className="mt-1.5 text-[11px] text-zinc-400 bg-zinc-900 px-2 py-1 rounded font-mono truncate">
                        {typeof step.result === 'string' ? step.result : JSON.stringify(step.result)}
                      </div>
                    )}

                    {/* Permission Approval Prompt for Current Step */}
                    {isWaiting && activeTask.status !== 'completed' && activeTask.status !== 'failed' && onApproveStep && (
                      <div className="mt-2.5 pt-2 border-t border-zinc-800/80 flex items-center justify-between">
                        <span className="text-[11px] text-amber-300 font-medium">
                          Authorize action on domain: <span className="font-mono text-zinc-300">{step.permissionDomain || 'system'}</span>?
                        </span>
                        <div className="flex items-center space-x-1.5">
                          <button
                            onClick={() => onApproveStep(step, false)}
                            className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-[11px] cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => onApproveStep(step, true)}
                            className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-[11px] cursor-pointer"
                            title="Authorize this domain for remainder of session"
                          >
                            Session
                          </button>
                          {onRejectStep && (
                            <button
                              onClick={() => onRejectStep(step)}
                              className="px-2 py-0.5 rounded bg-rose-950 hover:bg-rose-900 text-rose-300 border border-rose-800 text-[11px] cursor-pointer"
                            >
                              Reject
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Unified Pending Action Authorization Card */}
        {pendingApproval && pendingApproval.status === 'pending' && onResolvePendingAction && (
          <div
            data-testid="pending-approval-card"
            className="bg-amber-950/30 border border-amber-700/70 rounded-xl p-4 space-y-3 shadow-lg max-w-2xl my-2"
          >
            <div className="flex items-center justify-between border-b border-amber-800/50 pb-2">
              <div className="flex items-center space-x-2">
                <Shield className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="font-semibold text-xs text-amber-100">
                  Permission Required: <span className="font-mono text-amber-300">{pendingApproval.toolName}</span>
                </span>
              </div>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-amber-950 text-amber-300 border border-amber-800">
                domain: {pendingApproval.permissionDomain}
              </span>
            </div>

            <p className="text-xs text-amber-100/90 leading-relaxed">{pendingApproval.reason}</p>

            <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-2.5 text-[11px] font-mono text-zinc-300 overflow-x-auto">
              <div className="text-[10px] text-zinc-500 uppercase mb-1">Exact Validated Arguments</div>
              <pre className="whitespace-pre-wrap break-all">
                {JSON.stringify(pendingApproval.validatedParameters || {}, null, 2)}
              </pre>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={resolvingActionId === pendingApproval.id}
                onClick={() => onResolvePendingAction(pendingApproval.id, 'allow_once')}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium text-xs transition-colors cursor-pointer"
              >
                Allow Once
              </button>
              <button
                type="button"
                disabled={resolvingActionId === pendingApproval.id}
                onClick={() => onResolvePendingAction(pendingApproval.id, 'allow_session')}
                className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white font-medium text-xs transition-colors cursor-pointer"
              >
                Allow for Session
              </button>
              <button
                type="button"
                disabled={resolvingActionId === pendingApproval.id}
                onClick={() => onResolvePendingAction(pendingApproval.id, 'deny')}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 font-medium text-xs transition-colors cursor-pointer"
              >
                Deny
              </button>
              <button
                type="button"
                disabled={resolvingActionId === pendingApproval.id}
                onClick={() => onResolvePendingAction(pendingApproval.id, 'cancel')}
                className="px-3 py-1.5 rounded-lg bg-rose-950 hover:bg-rose-900 border border-rose-800 disabled:opacity-50 text-rose-200 font-medium text-xs transition-colors cursor-pointer ml-auto"
              >
                Cancel Task
              </button>
            </div>
          </div>
        )}

        {/* Live Loading Indicator with Stop Generation */}
        {isLoading && (
          <div className="flex items-center justify-between text-xs text-zinc-300 bg-zinc-900/80 border border-zinc-800 p-3 rounded-lg max-w-md shadow-lg">
            <div className="flex items-center space-x-2.5">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-400" />
              <span>{statusHint || `Generating response from ${activeModel?.name || 'model'}...`}</span>
            </div>
            {onStopGeneration && (
              <button
                onClick={onStopGeneration}
                className="flex items-center space-x-1 px-2.5 py-1 rounded bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-800 text-[11px] font-medium cursor-pointer"
              >
                <Square className="w-2.5 h-2.5" />
                <span>Stop</span>
              </button>
            )}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Console Bar */}
      <div className="p-4 border-t border-zinc-800 bg-zinc-950/90 backdrop-blur-md shrink-0">
        <div className="max-w-4xl mx-auto space-y-2">
          {/* Attached file chip */}
          {attachedFile && (
            <div className="flex items-center space-x-2 px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 w-fit">
              <FileText className="w-3.5 h-3.5 text-indigo-400" />
              <span className="truncate max-w-[200px]">{attachedFile.name}</span>
              <button
                onClick={() => setAttachedFile(null)}
                className="hover:text-rose-400 transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Prompt Box */}
          <div className="relative rounded-xl border border-zinc-800 bg-zinc-900/90 focus-within:border-indigo-500/80 focus-within:ring-1 focus-within:ring-indigo-500/40 transition-all shadow-md">
            <textarea
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask OmniDesk or give instructions (e.g. 'Analyze error on my screen', 'Search web for Qwen GGUF', 'Inspect project files')..."
              rows={2}
              className="w-full bg-transparent px-3 py-2.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none resize-none font-sans"
            />

            {/* Bottom Actions Row */}
            <div className="flex items-center justify-between px-3 py-2 border-t border-zinc-800/80 text-xs">
              <div className="flex items-center space-x-2">
                {/* Model Selector Dropdown with Loaded Status */}
                <div className="flex items-center space-x-1.5 text-zinc-400 bg-zinc-950 px-2 py-1 rounded border border-zinc-800">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      activeModel?.isLoaded ? 'bg-emerald-400' : 'bg-zinc-600'
                    }`}
                  />
                  <select
                    value={activeModel?.id || ''}
                    onChange={e => onSelectModel(e.target.value)}
                    className="bg-transparent text-[11px] text-zinc-300 focus:outline-none cursor-pointer font-mono"
                  >
                    {models.map(m => (
                      <option key={m.id} value={m.id} className="bg-zinc-900 text-zinc-200">
                        {m.name} ({m.quantization}) {m.isLoaded ? '● LOADED' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* File Attachment Button */}
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach file / code snippet"
                  className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  <Paperclip className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => handleSend(true)}
                  disabled={!input.trim()}
                  title="Execute as a step-by-step supervised desktop/coding task plan"
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:pointer-events-none text-zinc-200 text-[11px] font-medium flex items-center space-x-1 transition-colors cursor-pointer"
                >
                  <Play className="w-3 h-3 text-indigo-400" />
                  <span className="hidden sm:inline">Run Task</span>
                </button>
                <button
                  onClick={() => handleSend(false)}
                  disabled={!input.trim() && !attachedFile}
                  className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 disabled:opacity-40 disabled:pointer-events-none text-white font-medium flex items-center space-x-1.5 shadow-sm transition-all cursor-pointer"
                >
                  <span>Send</span>
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

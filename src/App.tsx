/**
 * OmniDesk AI - Main Application Component
 * Orchestrates views, state management, model selection, agent planning,
 * computer use, companion pairing, and security permissions.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { RightInspector } from './components/RightInspector';
import { ChatStudio } from './components/ChatStudio';
import { ModelManager } from './components/ModelManager';
import { ComputerControl } from './components/ComputerControl';
import { ToolRegistryView } from './components/ToolRegistryView';
import { PermissionsCenter } from './components/PermissionsCenter';
import { TaskPlannerView } from './components/TaskPlannerView';
import { ProjectsView } from './components/ProjectsView';
import { MemoryView } from './components/MemoryView';
import { AuditLogView } from './components/AuditLogView';
import { CompanionModal } from './components/CompanionModal';
import { SetupWizardModal } from './components/SetupWizardModal';
import { EnvironmentBanner } from './components/EnvironmentBanner';
import { BrowserView } from './components/BrowserView';
import { NetworkPrivacyView } from './components/NetworkPrivacyView';
import { DiagnosticsCenterView } from './components/DiagnosticsCenterView';
import { SystemCapabilities, DEFAULT_CAPABILITIES, evaluateCapabilities } from './services/capabilities';

import {
  ActiveTab,
  ChatMessage,
  ProviderInfo,
  ProjectWorkspace,
  MemoryItem,
  AuditLogEntry,
  CompanionStatus,
  OperationMode,
  ActiveContext,
  NetworkPolicyMode,
  ConversationSummary,
  PendingActionSummary,
} from './types';
import { GGUFModelInfo } from './models/gguf';
import { AgentTask, PlanStep } from './agent/planner';
import {
  PermissionSettings,
  DEFAULT_PERMISSION_SETTINGS,
  PermissionDomain,
  PermissionPolicy,
} from './security/permissions';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [companionModalOpen, setCompanionModalOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<SystemCapabilities>(DEFAULT_CAPABILITIES);

  // Core Data States
  const [models, setModels] = useState<GGUFModelInfo[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);
  const [isDeepSearch, setIsDeepSearch] = useState(false);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [permissions, setPermissions] = useState<PermissionSettings>(DEFAULT_PERMISSION_SETTINGS);
  const [sessionGrants, setSessionGrants] = useState<Record<string, boolean>>({});
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [activeTask, setActiveTask] = useState<AgentTask | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [projects, setProjects] = useState<ProjectWorkspace[]>([]);
  const [memoryItems, setMemoryItems] = useState<MemoryItem[]>([]);
  const [memoryEnabled, setMemoryEnabled] = useState(true);

  // Companion state
  const [companionStatus, setCompanionStatus] = useState<CompanionStatus>({
    online: false,
    endpoint: 'http://127.0.0.1:8765',
  });
  const [modelLoadWarning, setModelLoadWarning] = useState<{
    modelId: string;
    modelName: string;
    message: string;
    memoryBlocked?: boolean;
  } | null>(null);

  // Chat & SQLite Conversation History State
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [chatStatusHint, setChatStatusHint] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingActionSummary | null>(null);
  const [resolvingActionId, setResolvingActionId] = useState<string | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);

  // Screen preview state
  const [screenStreamActive, setScreenStreamActive] = useState(false);
  const [screenSnapshotUrl, setScreenSnapshotUrl] = useState<string | null>(null);

  // Persisted SQLite Conversations (replaces hardcoded demo sessions)
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  // Local-First Network Policy Mode
  const [networkPolicy, setNetworkPolicy] = useState<NetworkPolicyMode>('local_only');

  // Operating Mode & Desktop Context
  const [operationMode, setOperationMode] = useState<OperationMode>('assistant');
  const [activeContext, setActiveContext] = useState<ActiveContext | null>(null);
  const [setupWizardOpen, setSetupWizardOpen] = useState<boolean>(false);

  // Active Model convenience getter
  const activeModel = models.find(m => m.id === activeModelId) || models[0] || null;

  // ----------------- Data Fetching -----------------

  const fetchActiveContext = useCallback(async () => {
    try {
      const res = await fetch('/api/context/active');
      if (res.ok) {
        const data = await res.json();
        setActiveContext(data);
      }
    } catch {
      // offline
    }
  }, []);

  const fetchCapabilities = useCallback(async () => {
    try {
      const res = await fetch('/api/environment/capabilities');
      if (res.ok) {
        const data = await res.json();
        setCapabilities(evaluateCapabilities(data));
        if (data.networkPolicy) {
          setNetworkPolicy(data.networkPolicy);
        }
      }
    } catch {
      // offline fallback
    }
  }, []);

  const fetchConversations = useCallback(async () => {
    try {
      const res = await fetch('/api/conversations');
      if (res.ok) {
        const data = await res.json();
        setConversations(data.conversations || []);
      }
    } catch {
      // ignore offline
    }
  }, []);

  const fetchCompanionStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/companion/status');
      if (res.ok) {
        const data = await res.json();
        setCompanionStatus(data);
      }
    } catch {
      setCompanionStatus(prev => ({ ...prev, online: false }));
    }
  }, []);

  const fetchInitialData = useCallback(async () => {
    try {
      // 1. Models
      const mRes = await fetch('/api/models');
      if (mRes.ok) {
        const mData = await mRes.json();
        setModels(mData.models || []);
        setActiveModelId(mData.activeModelId || mData.models?.[0]?.id || null);
      }

      // 2. Providers
      const provRes = await fetch('/api/providers');
      if (provRes.ok) {
        const provData = await provRes.json();
        setProviders(provData.providers || []);
      }

      // 3. Permissions
      const pRes = await fetch('/api/permissions');
      if (pRes.ok) {
        const pData = await pRes.json();
        if (pData.settings) setPermissions(pData.settings);
        if (pData.sessionGrants) setSessionGrants(pData.sessionGrants);
      }

      // 4. Audit Logs
      const aRes = await fetch('/api/audit');
      if (aRes.ok) {
        const aData = await aRes.json();
        setAuditLogs(aData.logs || []);
      }

      // 5. Projects
      const prRes = await fetch('/api/projects');
      if (prRes.ok) {
        const prData = await prRes.json();
        setProjects(prData.projects || []);
      }

      // 6. Memory
      const memRes = await fetch('/api/memory');
      if (memRes.ok) {
        const memData = await memRes.json();
        setMemoryItems(memData.items || []);
        setMemoryEnabled(memData.enabled ?? true);
      }

      // 7. Persisted SQLite Conversations, Pending Actions & Network Policy
      await fetchConversations();
      const [sRes, paRes] = await Promise.all([
        fetch('/api/settings'),
        fetch('/api/pending-actions?status=pending'),
      ]);
      if (sRes.ok) {
        const sData = await sRes.json();
        if (sData.networkPolicy) setNetworkPolicy(sData.networkPolicy);
      }
      if (paRes.ok) {
        const paData = await paRes.json();
        const firstPending = Array.isArray(paData.pendingActions) ? paData.pendingActions[0] : null;
        if (firstPending && !firstPending.stepId) {
          setPendingApproval(firstPending);
        }
      }
    } catch (err) {
      console.warn('Initial data load warning:', err);
    }
  }, [fetchConversations]);

  useEffect(() => {
    fetchInitialData();
    fetchCompanionStatus();
    fetchActiveContext();
    fetchCapabilities();

    // Periodic companion heartbeat check & context polling
    const interval = setInterval(() => {
      fetchCompanionStatus();
      fetchActiveContext();
      fetchCapabilities();
    }, 8000);
    return () => clearInterval(interval);
  }, [fetchInitialData, fetchCompanionStatus, fetchActiveContext, fetchCapabilities]);

  // ----------------- Model Management Handlers -----------------

  const handleAddModel = async (newModelData: Partial<GGUFModelInfo> & { copyToLibrary?: boolean }) => {
    try {
      const res = await fetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newModelData),
      });
      if (res.ok) {
        const data = await res.json();
        setModels(prev => [...prev, data.model]);
        // Always select the newly added model so chat/agent uses what the user just entered.
        setActiveModelId(data.activeModelId || data.model.id);
      }
    } catch (err) {
      console.error('Failed to add model:', err);
    }
  };

  const handleUpdateModel = async (id: string, patch: Partial<GGUFModelInfo>) => {
    try {
      const res = await fetch(`/api/models/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = await res.json();
        setModels(prev => prev.map(m => (m.id === id ? data.model : m)));
      }
    } catch (err) {
      console.error('Failed to update model:', err);
    }
  };

  const handleDeleteModel = async (id: string, deleteFile: boolean = false) => {
    try {
      const res = await fetch(`/api/models/${id}${deleteFile ? '?deleteFile=true' : ''}`, { method: 'DELETE' });
      if (res.ok) {
        setModels(prev => prev.filter(m => m.id !== id));
        if (activeModelId === id) {
          setActiveModelId(models.find(m => m.id !== id)?.id || null);
        }
      } else {
        const err = await res.json().catch(() => ({ error: 'Delete failed' }));
        setModelLoadWarning({
          modelId: id,
          modelName: models.find(m => m.id === id)?.name || id,
          message: err.error || 'Failed to delete model',
        });
      }
    } catch (err) {
      console.error('Failed to delete model:', err);
    }
  };

  const [isScanning, setIsScanning] = useState(false);

  const handleScanLocalModels = async (dirPath?: string) => {
    setIsScanning(true);
    try {
      const res = await fetch('/api/models/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dirPath ? { dirPath } : {}),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.models) {
          setModels(data.models);
          if (data.activeModelId) setActiveModelId(data.activeModelId);
        }
      }
    } catch (err) {
      console.error('Scan local models failed:', err);
    } finally {
      setIsScanning(false);
    }
  };

  const handleLoadModel = async (id: string, force: boolean = false) => {
    setModelLoadWarning(null);
    const modelName = models.find(m => m.id === id)?.name || id;
    try {
      const res = await fetch(`/api/models/${id}/load`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setActiveModelId(id);
        setModels(prev =>
          prev.map(m => ({
            ...m,
            isLoaded: m.id === id && Boolean(data.isLoaded),
          }))
        );
        if (!data.isLoaded && data.message) {
          setModelLoadWarning({
            modelId: id,
            modelName,
            message: data.message,
          });
        }
        fetchCapabilities();
      } else {
        setModelLoadWarning({
          modelId: id,
          modelName,
          message: data.message || data.error || `HTTP ${res.status}: Failed to load model`,
          memoryBlocked: Boolean(data.memoryBlocked),
        });
      }
    } catch (err: any) {
      setModelLoadWarning({
        modelId: id,
        modelName,
        message: err.message || 'Network error loading model',
      });
    }
  };

  const handleUnloadModel = async (id: string) => {
    try {
      const res = await fetch(`/api/models/${id}/unload`, { method: 'POST' });
      if (res.ok) {
        setModels(prev =>
          prev.map(m => (m.id === id ? { ...m, isLoaded: false } : m))
        );
        fetchCapabilities();
      }
    } catch (err) {
      console.error('Failed to unload model:', err);
    }
  };

  const handleSetDefaultModel = async (id: string) => {
    try {
      const res = await fetch(`/api/models/${id}/default`, { method: 'POST' });
      if (res.ok) {
        setModels(prev =>
          prev.map(m => ({
            ...m,
            isDefault: m.id === id,
          }))
        );
      }
    } catch (err) {
      console.error('Failed to set default model:', err);
    }
  };

  const handleTestProvider = async (id: string) => {
    try {
      const res = await fetch(`/api/providers/${id}/test`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setProviders(prev =>
          prev.map(p =>
            p.id === id ? { ...p, status: data.success ? 'connected' : 'disconnected' } : p
          )
        );
      }
    } catch (err) {
      console.error('Failed to test provider:', err);
    }
  };

  // ----------------- Permissions & Emergency Stop -----------------

  const handleUpdatePolicy = async (domain: keyof PermissionSettings, policy: PermissionPolicy) => {
    try {
      const res = await fetch('/api/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain, policy }),
      });
      if (res.ok) {
        const data = await res.json();
        setPermissions(data.permissions);
      }
    } catch (err) {
      console.error('Failed to update permission policy:', err);
    }
  };

  const handleRevokeAllGrants = async () => {
    try {
      const res = await fetch('/api/permissions/revoke_all', { method: 'POST' });
      if (res.ok) {
        setSessionGrants({});
        setPermissions(DEFAULT_PERMISSION_SETTINGS);
      }
    } catch (err) {
      console.error('Failed to revoke session grants:', err);
    }
  };

  const handleEmergencyStop = async () => {
    try {
      const res = await fetch('/api/emergency_stop', { method: 'POST' });
      if (res.ok) {
        setSessionGrants({});
        setPermissions(DEFAULT_PERMISSION_SETTINGS);
        if (activeTask) {
          setActiveTask(prev => (prev ? { ...prev, status: 'cancelled' } : null));
        }
        setIsLoading(false);
        // Add emergency notification message
        setMessages(prev => [
          ...prev,
          {
            id: `msg_emergency_${Date.now()}`,
            role: 'system',
            content: '🚨 EMERGENCY STOP EXECUTED: All running tasks cancelled, active session grants revoked, and desktop interaction halted immediately.',
            timestamp: Date.now(),
          },
        ]);
      }
    } catch (err) {
      console.error('Emergency stop error:', err);
    }
  };

  // ----------------- Agent Task Planning & Execution Loop -----------------

  const handleCreateTask = async (goal: string) => {
    try {
      const res = await fetch('/api/agent/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal }),
      });
      if (res.ok) {
        const data = await res.json();
        setActiveTask(data.task);
        setTasks(prev => [data.task, ...prev]);

        // Auto trigger first step
        executeTaskStep(data.task.id, data.task.steps[0].id, false);
      }
    } catch (err) {
      console.error('Task creation failed:', err);
    }
  };

  const executeTaskStep = async (taskId: string, stepId: string, userApproved: boolean, allowSession: boolean = false) => {
    try {
      const res = await fetch('/api/agent/execute_step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, stepId, userApproved, allowSession, operationMode }),
      });

      if (res.ok) {
        const data = await res.json();
        setActiveTask(data.task);
        setTasks(prev => prev.map(t => (t.id === data.task.id ? data.task : t)));

        // If session was granted, sync session grants
        if (allowSession && data.task?.steps) {
          const step = data.task.steps.find((s: PlanStep) => s.id === stepId);
          if (step?.permissionDomain && step.permissionDomain !== 'none') {
            setSessionGrants(prev => ({ ...prev, [step.permissionDomain]: true }));
          }
        }

        // Update audit log and state
        fetchInitialData();

        // If step completed and task is still running, advance next step automatically if no approval needed
        if (data.task.status === 'running') {
          const nextStep = data.task.steps[data.task.currentStepIndex];
          if (nextStep) {
            setTimeout(() => {
              executeTaskStep(data.task.id, nextStep.id, false, false);
            }, 600);
          }
        }
      }
    } catch (err) {
      console.error('Step execution failed:', err);
    }
  };

  const handleApproveStep = (step: PlanStep, allowSession: boolean = false) => {
    if (!activeTask) return;
    executeTaskStep(activeTask.id, step.id, true, allowSession);
  };

  const handleRejectStep = (step: PlanStep) => {
    if (!activeTask) return;
    setActiveTask(prev =>
      prev
        ? {
            ...prev,
            status: 'failed',
            summary: `User rejected authorization for step: ${step.title}`,
          }
        : null
    );
  };

  const handleResolvePendingAction = async (
    actionId: string,
    decision: 'allow_once' | 'allow_session' | 'deny' | 'cancel'
  ) => {
    setResolvingActionId(actionId);
    setChatStatusHint(`Resolving action (${decision})...`);
    try {
      const res = await fetch(`/api/pending-actions/${encodeURIComponent(actionId)}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessages(prev => [
          ...prev,
          {
            id: `msg_err_${Date.now()}`,
            role: 'assistant',
            content: `Failed to resolve pending action: ${data.error || `HTTP ${res.status}`}`,
            timestamp: Date.now(),
          },
        ]);
        return;
      }

      if (data.sessionGrants) {
        setSessionGrants(data.sessionGrants);
      }

      if (data.pendingApproval && data.pendingApproval.status === 'pending') {
        setPendingApproval(data.pendingApproval);
      } else {
        setPendingApproval(null);
      }

      if (data.content) {
        setMessages(prev => [
          ...prev,
          {
            id: `msg_a_${Date.now()}`,
            role: 'assistant',
            content: data.content,
            timestamp: Date.now(),
            modelUsed: data.model || activeModel?.name || 'Local GGUF',
            toolExecutions: data.toolExecutions,
            pendingApproval: data.pendingApproval || null,
          },
        ]);
      }

      await fetchInitialData();
    } catch (err: any) {
      setMessages(prev => [
        ...prev,
        {
          id: `msg_err_${Date.now()}`,
          role: 'assistant',
          content: `Failed to resolve pending action: ${err?.message || String(err)}`,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setResolvingActionId(null);
      setChatStatusHint(null);
    }
  };

  // ----------------- Unified Chat & Tool Loop Execution -----------------

  const handleSendMessage = async (
    text: string,
    attachment?: { name: string; content: string },
    options?: { temperature?: number; maxTokens?: number; forceTask?: boolean }
  ) => {
    const userMsg: ChatMessage = {
      id: `msg_u_${Date.now()}`,
      role: 'user',
      content: attachment
        ? `${text}\n\n[Attached File: ${attachment.name}]\n\`\`\`\n${attachment.content.slice(0, 1500)}\n\`\`\``
        : text,
      timestamp: Date.now(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setPendingApproval(null);
    setIsLoading(true);
    setChatStatusHint('Routing request with local GGUF...');

    const lower = text.toLowerCase().trim();
    const isExplicitPlannerTask =
      Boolean(options?.forceTask) ||
      lower.startsWith('/task ') ||
      lower.startsWith('task:') ||
      lower.startsWith('agent:');

    if (isExplicitPlannerTask && !activeTask) {
      const taskGoal = text.replace(/^(\/task\s+|task:\s*|agent:\s*)/i, '').trim();
      handleCreateTask(taskGoal);
      setIsLoading(false);
      setChatStatusHint(null);
      return;
    }

    chatAbortRef.current = new AbortController();

    let convId = activeConversationId;
    if (!convId) {
      try {
        const convRes = await fetch('/api/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: text.trim().slice(0, 60) || 'New Conversation',
            modelId: activeModelId,
          }),
        });
        if (convRes.ok) {
          const convData = await convRes.json();
          if (convData?.conversation?.id) {
            convId = convData.conversation.id;
            setActiveConversationId(convId);
          }
        }
      } catch {
        // continue gracefully even if conversation pre-create failed
      }
    }

    try {
      // Unified SSE path for all natural-language requests: local GGUF intent classification,
      // tool-calling agent loop, pending permission approval, and optional Deep Search.
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map(m => ({ role: m.role, content: m.content })),
          modelId: activeModelId,
          conversationId: convId,
          deepSearch: isDeepSearch,
          operationMode,
          runTools: Boolean(options?.forceTask),
          temperature: options?.temperature,
          maxTokens: options?.maxTokens,
        }),
        signal: chatAbortRef.current.signal,
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: 'Inference stream failed' }));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }

      const assistantId = `msg_a_${Date.now()}`;
      setMessages(prev => [
        ...prev,
        {
          id: assistantId,
          role: 'assistant',
          content: '',
          timestamp: Date.now(),
          modelUsed: activeModel?.name || 'Local GGUF (llama.cpp)',
          deepSearchUsed: isDeepSearch,
        },
      ]);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let streamSources: ChatMessage['sources'] | undefined;
      let streamTools: ChatMessage['toolExecutions'] | undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            if (typeof parsed.omnidesk_status === 'string') {
              setChatStatusHint(parsed.omnidesk_status);
            }
            if (Array.isArray(parsed.omnidesk_sources)) {
              streamSources = parsed.omnidesk_sources;
              setMessages(prev =>
                prev.map(m => (m.id === assistantId ? { ...m, sources: streamSources } : m))
              );
            }
            if (Array.isArray(parsed.omnidesk_tool_executions)) {
              streamTools = parsed.omnidesk_tool_executions;
              setMessages(prev =>
                prev.map(m => (m.id === assistantId ? { ...m, toolExecutions: streamTools } : m))
              );
            }
            if (parsed.omnidesk_pending_approval) {
              setPendingApproval(parsed.omnidesk_pending_approval);
              setMessages(prev =>
                prev.map(m =>
                  m.id === assistantId ? { ...m, pendingApproval: parsed.omnidesk_pending_approval } : m
                )
              );
            }
            if (parsed.omnidesk_done?.model) {
              setMessages(prev =>
                prev.map(m => (m.id === assistantId ? { ...m, modelUsed: parsed.omnidesk_done.model } : m))
              );
            }
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              accumulated += delta;
              setMessages(prev =>
                prev.map(m => (m.id === assistantId ? { ...m, content: accumulated } : m))
              );
            }
          } catch {
            // ignore partial JSON chunks
          }
        }
      }

      if (!accumulated.trim()) {
        setMessages(prev =>
          prev.map(m =>
            m.id === assistantId && !m.content.trim()
              ? { ...m, content: '(No output produced by local llama-server.)' }
              : m
          )
        );
      }

      if (streamTools && streamTools.length > 0) {
        fetchInitialData();
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        setMessages(prev => [
          ...prev,
          {
            id: `msg_stop_${Date.now()}`,
            role: 'assistant',
            content: '[Generation stopped by user]',
            timestamp: Date.now(),
          },
        ]);
      } else {
        setMessages(prev => [
          ...prev,
          {
            id: `msg_err_${Date.now()}`,
            role: 'assistant',
            content: `Unable to complete chat request: ${err.message || String(err)}. Ensure a runnable GGUF model is loaded on port ${capabilities.llamaPort || 8089}.`,
            timestamp: Date.now(),
          },
        ]);
      }
    } finally {
      setIsLoading(false);
      setChatStatusHint(null);
      chatAbortRef.current = null;
      fetchConversations();
    }
  };

  // ----------------- Network Policy & Conversation CRUD -----------------

  const handleChangeNetworkPolicy = async (mode: NetworkPolicyMode) => {
    try {
      const res = await fetch('/api/network/policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      if (res.ok) {
        const data = await res.json();
        setNetworkPolicy(data.mode);
        if (data.mode !== 'deep_search') {
          setIsDeepSearch(false);
        }
        fetchCapabilities();
      }
    } catch (err) {
      console.error('Failed to change network policy:', err);
    }
  };

  const handleSelectConversation = async (id: string) => {
    setActiveTab('chat');
    setActiveConversationId(id);
    setActiveTask(null);
    try {
      const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`);
      if (res.ok) {
        const data = await res.json();
        setMessages(Array.isArray(data.messages) ? data.messages : []);
      }
    } catch (err) {
      console.error('Failed to load conversation messages:', err);
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        setConversations(prev => prev.filter(c => c.id !== id));
        if (activeConversationId === id) {
          setActiveConversationId(null);
          setMessages([]);
          setActiveTask(null);
        }
      }
    } catch (err) {
      console.error('Failed to delete conversation:', err);
    }
  };

  // ----------------- Companion Pairing & Projects & Memory Handlers -----------------

  const handlePairCompanion = async (token: string) => {
    try {
      const res = await fetch('/api/companion/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      await fetchCompanionStatus();
      await fetchCapabilities();
      return {
        success: Boolean(res.ok && data.success),
        message: data.message || data.error,
      };
    } catch (err: any) {
      return { success: false, message: err.message || 'Pairing request failed' };
    }
  };

  const handleRevokeCompanion = async () => {
    try {
      await fetch('/api/companion/revoke', { method: 'POST' });
      setSessionGrants({});
      await fetchCompanionStatus();
      await fetchCapabilities();
    } catch (err) {
      console.error('Revoke companion failed:', err);
    }
  };

  const handleRegenerateCompanion = async () => {
    try {
      const res = await fetch('/api/companion/regenerate', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      await fetchCompanionStatus();
      await fetchCapabilities();
      return {
        success: Boolean(res.ok && data.success),
        message: data.message || data.error,
        maskedToken: data.maskedToken,
      };
    } catch (err: any) {
      return { success: false, message: err.message || 'Token regeneration failed' };
    }
  };

  const handleCreateProject = async (projData: { name: string; description: string; directoryPath: string; notes: string }) => {
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(projData),
      });
      if (res.ok) {
        const data = await res.json();
        setProjects(prev => [...prev, data.project]);
      }
    } catch (err) {
      console.error('Failed to create project:', err);
    }
  };

  const handleSelectProject = async (id: string) => {
    setProjects(prev => prev.map(p => ({ ...p, active: p.id === id })));
    try {
      const res = await fetch(`/api/projects/${id}/activate`, { method: 'PATCH' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.projects)) {
          setProjects(data.projects);
        }
      }
    } catch (err) {
      console.error('Failed to persist active project:', err);
    }
  };

  const handleAddMemoryItem = async (itemData: { category: any; content: string }) => {
    try {
      const res = await fetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(itemData),
      });
      if (res.ok) {
        const data = await res.json();
        setMemoryItems(prev => [...prev, data.item]);
      }
    } catch (err) {
      console.error('Failed to save memory item:', err);
    }
  };

  const handleDeleteMemoryItem = async (id: string) => {
    try {
      const res = await fetch(`/api/memory/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setMemoryItems(prev => prev.filter(m => m.id !== id));
      }
    } catch (err) {
      console.error('Failed to delete memory item:', err);
    }
  };

  const handleToggleMemory = async () => {
    try {
      const res = await fetch('/api/memory/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !memoryEnabled }),
      });
      if (res.ok) {
        const data = await res.json();
        setMemoryEnabled(data.memoryEnabled);
      }
    } catch (err) {
      console.error('Failed to toggle memory:', err);
    }
  };

  const handleClearAuditLogs = async () => {
    try {
      await fetch('/api/audit/clear', { method: 'POST' });
      setAuditLogs([]);
    } catch (err) {
      console.error('Failed to clear logs:', err);
    }
  };

  // Companion mouse/keyboard dispatchers
  const handleRequestCompanionMouse = async (action: string, x?: number, y?: number) => {
    try {
      const res = await fetch('/api/companion/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: '/computer/mouse',
          method: 'POST',
          body: { action, x, y },
        }),
      });
      return await res.json();
    } catch (e) {
      return { error: String(e) };
    }
  };

  const handleRequestCompanionKeyboard = async (action: string, text?: string, key?: string) => {
    try {
      const res = await fetch('/api/companion/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: '/computer/keyboard',
          method: 'POST',
          body: { action, text, key },
        }),
      });
      return await res.json();
    } catch (e) {
      return { error: String(e) };
    }
  };

  const activeGrantsCount = Object.values(sessionGrants).filter(Boolean).length;

  return (
    <div className="h-screen overflow-hidden bg-zinc-950 text-zinc-100 flex flex-col font-sans antialiased selection:bg-indigo-600 selection:text-white">
      {/* Top Header */}
      <TopBar
        activeModel={activeModel}
        companionStatus={companionStatus}
        activePermissionsCount={activeGrantsCount}
        operationMode={operationMode}
        onChangeOperationMode={setOperationMode}
        activeContext={activeContext}
        onOpenCompanionModal={() => setCompanionModalOpen(true)}
        onOpenSetupWizard={() => setSetupWizardOpen(true)}
        onEmergencyStop={handleEmergencyStop}
        onOpenSettings={() => setActiveTab('permissions')}
        networkPolicy={networkPolicy}
        onOpenPrivacyTab={() => setActiveTab('privacy')}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen(!inspectorOpen)}
      />

      {/* Real-World Environment & Capabilities Status Banner */}
      <EnvironmentBanner
        capabilities={capabilities}
        onRefresh={fetchCapabilities}
        onOpenCompanionModal={() => setCompanionModalOpen(true)}
        onOpenSetupWizard={() => setSetupWizardOpen(true)}
      />

      {/* Main Workspace Body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Navigation Sidebar */}
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onNewChat={() => {
            setActiveTab('chat');
            setActiveConversationId(null);
            setMessages([]);
            setActiveTask(null);
          }}
          companionStatus={companionStatus}
          conversations={conversations}
          activeConversationId={activeConversationId}
          onSelectConversation={handleSelectConversation}
          onDeleteConversation={handleDeleteConversation}
        />

        {/* Center Dynamic Content Area */}
        <main className="flex-1 flex flex-col min-w-0 bg-zinc-950">
          {activeTab === 'chat' && (
            <ChatStudio
              messages={messages}
              onSendMessage={handleSendMessage}
              activeModel={activeModel}
              models={models}
              onSelectModel={setActiveModelId}
              onLoadModel={handleLoadModel}
              isDeepSearch={isDeepSearch}
              onToggleDeepSearch={() => setIsDeepSearch(!isDeepSearch)}
              networkPolicy={networkPolicy}
              onOpenPrivacyTab={() => setActiveTab('privacy')}
              activeTask={activeTask}
              onApproveStep={handleApproveStep}
              onRejectStep={handleRejectStep}
              pendingApproval={pendingApproval}
              onResolvePendingAction={handleResolvePendingAction}
              resolvingActionId={resolvingActionId}
              statusHint={chatStatusHint}
              isLoading={isLoading}
              onStopGeneration={() => {
                chatAbortRef.current?.abort();
                setIsLoading(false);
              }}
              onClearChat={() => {
                setActiveConversationId(null);
                setMessages([]);
                setPendingApproval(null);
              }}
            />
          )}

          {activeTab === 'models' && (
            <ModelManager
              models={models}
              activeModelId={activeModelId}
              providers={providers}
              onAddModel={handleAddModel}
              onUpdateModel={handleUpdateModel}
              onDeleteModel={handleDeleteModel}
              onLoadModel={handleLoadModel}
              onUnloadModel={handleUnloadModel}
              onSetDefaultModel={handleSetDefaultModel}
              onTestProvider={handleTestProvider}
              onScanLocalModels={handleScanLocalModels}
              isScanning={isScanning}
              loadWarning={modelLoadWarning}
              onDismissLoadWarning={() => setModelLoadWarning(null)}
              onOpenPrivacyTab={() => setActiveTab('privacy')}
              onRolesUpdated={() => {
                fetchInitialData();
                fetchCapabilities();
              }}
            />
          )}

          {activeTab === 'browser' && (
            <BrowserView
              onSendToChat={handleSendMessage}
              onSettingsSaved={() => {
                fetchCapabilities();
              }}
              onOpenPrivacyTab={() => setActiveTab('privacy')}
            />
          )}

          {activeTab === 'computer' && (
            <ComputerControl
              companionStatus={companionStatus}
              permissions={permissions}
              onEmergencyStop={handleEmergencyStop}
              onSendAgentCommand={handleSendMessage}
              onRequestCompanionMouse={handleRequestCompanionMouse}
              onRequestCompanionKeyboard={handleRequestCompanionKeyboard}
            />
          )}

          {activeTab === 'tools' && <ToolRegistryView onTestTool={() => fetchInitialData()} />}

          {activeTab === 'permissions' && (
            <PermissionsCenter
              permissions={permissions}
              sessionGrants={sessionGrants}
              onUpdatePolicy={handleUpdatePolicy}
              onRevokeAllGrants={handleRevokeAllGrants}
              onSettingsSaved={() => {
                fetchInitialData();
                fetchCapabilities();
                fetchCompanionStatus();
              }}
              onOpenSetupWizard={() => setSetupWizardOpen(true)}
            />
          )}

          {activeTab === 'privacy' && (
            <NetworkPrivacyView
              networkPolicy={networkPolicy}
              onChangeNetworkPolicy={handleChangeNetworkPolicy}
              onSyncCapabilities={fetchCapabilities}
            />
          )}

          {activeTab === 'tasks' && (
            <TaskPlannerView
              tasks={tasks}
              activeTask={activeTask}
              onCreateTask={handleCreateTask}
              onApproveStep={handleApproveStep}
              onRejectStep={handleRejectStep}
              onPauseTask={() => setActiveTask(prev => (prev ? { ...prev, status: 'paused' } : null))}
              onResumeTask={() => setActiveTask(prev => (prev ? { ...prev, status: 'running' } : null))}
              onCancelTask={() => setActiveTask(prev => (prev ? { ...prev, status: 'cancelled' } : null))}
              onSelectTask={task => setActiveTask(task)}
            />
          )}

          {activeTab === 'projects' && (
            <ProjectsView
              projects={projects}
              onSelectProject={handleSelectProject}
              onCreateProject={handleCreateProject}
            />
          )}

          {activeTab === 'memory' && (
            <MemoryView
              memoryItems={memoryItems}
              memoryEnabled={memoryEnabled}
              onToggleMemory={handleToggleMemory}
              onAddMemoryItem={handleAddMemoryItem}
              onDeleteMemoryItem={handleDeleteMemoryItem}
            />
          )}

          {activeTab === 'audit' && (
            <AuditLogView logs={auditLogs} onClearLogs={handleClearAuditLogs} />
          )}

          {activeTab === 'diagnostics' && <DiagnosticsCenterView />}

          {activeTab === 'companion' && (
            <div className="flex-1 p-6 overflow-y-auto">
              <div className="max-w-3xl mx-auto space-y-6">
                <div>
                  <h1 className="text-xl font-bold tracking-tight text-zinc-100">
                    Desktop Companion Setup & Configuration
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    The companion service runs locally on your workstation to manage GGUF models with llama.cpp, observe your screen with permission, and perform authorized desktop actions.
                  </p>
                </div>

                <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-zinc-200">Local Bridge Status</span>
                    <button
                      onClick={fetchCompanionStatus}
                      className="px-3 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded text-xs cursor-pointer"
                    >
                      Refresh Status
                    </button>
                  </div>
                  <div className="bg-zinc-950 p-3 rounded border border-zinc-800 text-xs font-mono space-y-1">
                    <div>Endpoint: {companionStatus.endpoint}</div>
                    <div>Status: {companionStatus.online ? 'CONNECTED (127.0.0.1:8765)' : 'OFFLINE'}</div>
                    {companionStatus.latencyMs && <div>Latency: {companionStatus.latencyMs}ms</div>}
                  </div>
                </div>

                <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-4 text-xs">
                  <h2 className="font-bold text-zinc-100">Quick Start Terminal Commands</h2>
                  <div className="space-y-3 font-mono text-[11px]">
                    <div>
                      <span className="text-zinc-400 block font-sans text-xs mb-1">Linux / macOS:</span>
                      <pre className="bg-zinc-950 p-2.5 rounded border border-zinc-800 text-emerald-400 overflow-x-auto">
                        cd local-agent && chmod +x start.sh && ./start.sh
                      </pre>
                    </div>
                    <div>
                      <span className="text-zinc-400 block font-sans text-xs mb-1">Windows:</span>
                      <pre className="bg-zinc-950 p-2.5 rounded border border-zinc-800 text-emerald-400 overflow-x-auto">
                        cd local-agent && start.bat
                      </pre>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Right Collapsible Inspector */}
        {inspectorOpen && (
          <RightInspector
            activeModel={activeModel}
            activeTask={activeTask}
            permissions={permissions}
            screenStreamActive={screenStreamActive}
            screenSnapshotUrl={screenSnapshotUrl}
            onApproveStep={handleApproveStep}
            onRejectStep={handleRejectStep}
            onPauseTask={() => setActiveTask(prev => (prev ? { ...prev, status: 'paused' } : null))}
            onResumeTask={() => setActiveTask(prev => (prev ? { ...prev, status: 'running' } : null))}
            onCancelTask={() => setActiveTask(prev => (prev ? { ...prev, status: 'cancelled' } : null))}
            onOpenScreenModal={() => setActiveTab('computer')}
          />
        )}
      </div>

      {/* Companion Setup & Pairing Modal */}
      <CompanionModal
        isOpen={companionModalOpen}
        onClose={() => setCompanionModalOpen(false)}
        companionStatus={companionStatus}
        onCheckStatus={fetchCompanionStatus}
        onPairToken={handlePairCompanion}
        onRevokeToken={handleRevokeCompanion}
        onRegenerateToken={handleRegenerateCompanion}
      />

      {/* First-Run Setup & Diagnostics Wizard */}
      <SetupWizardModal
        isOpen={setupWizardOpen}
        onClose={() => setSetupWizardOpen(false)}
        companionStatus={companionStatus}
        onRefreshCompanion={fetchCompanionStatus}
        onSettingsSaved={() => {
          fetchInitialData();
          fetchCapabilities();
          fetchCompanionStatus();
        }}
      />
    </div>
  );
}

import { GGUFModelInfo } from '../models/gguf';
import { AgentTask, PlanStep } from '../agent/planner';
import { PermissionSettings, PermissionDomain, PermissionPolicy } from '../security/permissions';

export interface ChatSource {
  index?: number;
  title: string;
  url: string;
  domain?: string;
  snippet?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  modelUsed?: string;
  taskId?: string;
  deepSearchUsed?: boolean;
  sources?: ChatSource[];
  pendingApproval?: PendingActionSummary | null;
  toolExecutions?: Array<{
    id: string;
    tool: string;
    parameters: Record<string, unknown>;
    status: 'pending' | 'approved' | 'rejected' | 'running' | 'completed' | 'failed';
    output?: string;
    error?: string;
    durationMs?: number;
  }>;
}

export interface PendingActionSummary {
  id: string;
  taskId?: string;
  conversationId?: string;
  stepId?: string;
  toolName: string;
  validatedParameters: Record<string, unknown>;
  permissionDomain: string;
  reason: string;
  status: 'pending' | 'approved_once' | 'approved_session' | 'denied' | 'cancelled' | 'completed' | 'failed';
  createdAt: number;
}

export interface DiagnosticCheckResult {
  id: string;
  name: string;
  status: 'passed' | 'failed' | 'warning' | 'blocked';
  durationMs: number;
  endpoint?: string;
  error?: string;
  details: string;
  remediation?: string;
  timestamp: number;
}

export interface ProviderInfo {
  id: string;
  name: string;
  type: 'llamacpp' | 'ollama' | 'lmstudio' | 'openai';
  endpoint: string;
  apiKey?: string;
  modelName: string;
  status: 'connected' | 'disconnected' | 'testing';
  role: 'chat' | 'planner' | 'coding' | 'vision' | 'summarizer';
  supportsTools: boolean;
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  description: string;
  directoryPath: string;
  createdAt: number;
  active: boolean;
  notes: string;
}

export interface MemoryItem {
  id: string;
  category: 'instruction' | 'context' | 'preference' | 'fact';
  content: string;
  createdAt: number;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  tool: string;
  domain: string;
  parameters: Record<string, unknown>;
  decision: 'allowed' | 'approved_by_user' | 'denied' | 'blocked_by_policy';
  status: 'success' | 'failed';
  durationMs: number;
  resultSummary?: string;
}

export interface CompanionStatus {
  online: boolean;
  reachable?: boolean;
  authenticated?: boolean;
  tokenConfigured?: boolean;
  maskedToken?: string;
  endpoint: string;
  latencyMs?: number;
  details?: {
    os?: string;
    cpu_count?: number;
    ram_total_gb?: number;
    gpu?: string;
    llama_running?: boolean;
    has_screen_capture?: boolean;
    has_desktop_control?: boolean;
    has_uia?: boolean;
    has_ocr?: boolean;
  };
  message?: string;
}

export type NetworkPolicyMode = 'local_only' | 'deep_search' | 'offline_strict';

export interface ConversationSummary {
  id: string;
  title: string;
  modelId?: string | null;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface OutboundNetworkLogEntry {
  id: string;
  timestamp: number;
  category: 'loopback' | 'deep_search' | 'web_browser' | 'model_discovery' | 'model_download' | 'internet_check' | 'other';
  url: string;
  method: string;
  allowed: boolean;
  blockedReason?: string;
  statusCode?: number;
}

export interface NetworkPrivacyStatus {
  mode: NetworkPolicyMode;
  offlineByDefault: boolean;
  storageMode: string;
  dbPath: string;
  searxngUrl: string;
  searchProviders?: {
    searxngConfigured: boolean;
    searxngUrl: string;
    activePrimaryProvider: string;
    fallbackProviders: Array<{ id: string; name: string; requiresKey: boolean; description: string }>;
    offlineNotice: string;
  };
  llamaEndpoint: string;
  llamaPort: number;
  llamaRunning: boolean;
  companionEndpoint: string;
  companionOnline: boolean;
  companionReachable: boolean;
  outboundLogs: OutboundNetworkLogEntry[];
  allowedCount: number;
  blockedCount: number;
}

export type ActiveTab =
  | 'chat'
  | 'models'
  | 'browser'
  | 'computer'
  | 'tools'
  | 'permissions'
  | 'privacy'
  | 'tasks'
  | 'projects'
  | 'memory'
  | 'audit'
  | 'companion'
  | 'diagnostics';

export type OperationMode = 'copilot' | 'assistant' | 'autonomous';

export type WorkMode =
  | 'Software Development'
  | 'Cybersecurity & Lab Testing'
  | 'Research & Web Exploration'
  | 'Document Editing & Writing'
  | 'System Administration'
  | 'General Computer Usage';

export interface ActiveContext {
  available?: boolean;
  companion_online?: boolean;
  active_window_title: string | null;
  active_process_name: string | null;
  active_pid: number | null;
  work_mode: WorkMode;
  detected_apps: string[];
  suggested_skills: string[];
  timestamp: number;
  message?: string;
}

export interface HuggingFaceModelResult {
  id: string;
  repo: string;
  author: string;
  likes: number;
  downloads: number;
  tags: string[];
  pipeline_tag?: string;
  last_modified?: string;
  gguf_files: Array<{
    filename: string;
    size_bytes: number;
    quantization: string;
    download_url: string;
  }>;
}

export interface DownloadJob {
  id: string;
  repo: string;
  filename: string;
  status: 'downloading' | 'completed' | 'failed' | 'paused';
  progress_percent: number;
  downloaded_bytes: number;
  total_bytes: number;
  speed_mb_s?: number;
  target_path: string;
  error?: string;
}

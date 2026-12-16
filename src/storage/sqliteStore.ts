/**
 * OmniDesk AI - Local SQLite Persistent Storage Engine
 * Stores models, settings, permissions, conversations, messages, projects,
 * memory, agent tasks, audit logs, and outbound network history in %APPDATA% / dataDir.
 */

import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { ensureDirExists, readJsonWithRecovery } from './appDataStore';
import type { GGUFModelInfo } from '../models/gguf';
import type { PermissionSettings } from '../security/permissions';
import type { AgentTask } from '../agent/planner';
import type { OutboundNetworkLogEntry, NetworkPolicyMode } from '../security/networkPolicy';

export interface ConversationSummary {
  id: string;
  title: string;
  modelId: string | null;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  lastMessagePreview?: string;
}

export interface PersistedChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  modelUsed?: string;
  deepSearchUsed?: boolean;
  sources?: Array<{
    index?: number;
    title: string;
    url: string;
    domain?: string;
    snippet?: string;
  }>;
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

export interface PersistentStoreShape {
  models: GGUFModelInfo[];
  activeModelId: string | null;
  providers: Array<{
    id: string;
    name: string;
    type: 'llamacpp' | 'ollama' | 'lmstudio' | 'openai';
    endpoint: string;
    apiKey?: string;
    modelName: string;
    status: 'connected' | 'disconnected' | 'testing';
    role: 'chat' | 'planner' | 'coding' | 'vision' | 'summarizer';
    supportsTools: boolean;
  }>;
  permissions: PermissionSettings;
  sessionGrants: Record<string, boolean>;
  tasks: AgentTask[];
  auditLogs: Array<{
    id: string;
    timestamp: number;
    tool: string;
    domain: string;
    parameters: Record<string, unknown>;
    decision: 'allowed' | 'approved_by_user' | 'denied' | 'blocked_by_policy';
    status: 'success' | 'failed';
    durationMs: number;
    resultSummary?: string;
  }>;
  projects: Array<{
    id: string;
    name: string;
    description: string;
    directoryPath: string;
    createdAt: number;
    active: boolean;
    notes: string;
  }>;
  memory: Array<{
    id: string;
    category: 'instruction' | 'context' | 'preference' | 'fact';
    content: string;
    createdAt: number;
  }>;
  memoryEnabled: boolean;
  companionConfig: {
    host: string;
    port: number;
    token: string;
  };
  companionRevoked?: boolean;
  llamaServerPort: number;
  customLlamaBinaryPath?: string;
  customModelsDir?: string;
  searxngUrl?: string;
  setupCompleted?: boolean;
  networkPolicy: NetworkPolicyMode;
  modelRoles?: {
    chatModelId?: string;
    codingModelId?: string;
    visionModelId?: string;
  };
}

export interface PendingActionRecord {
  id: string;
  taskId?: string;
  conversationId?: string;
  stepId?: string;
  toolName: string;
  validatedParameters: Record<string, unknown>;
  permissionDomain: string;
  reason: string;
  status: 'pending' | 'approved_once' | 'approved_session' | 'denied' | 'cancelled' | 'completed' | 'failed';
  continuationContext?: {
    modelId?: string;
    operationMode?: 'copilot' | 'assistant' | 'autonomous';
    workingMessages?: Array<any>;
    toolCallId?: string;
    toolTrace?: Array<any>;
  };
  resultSummary?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function deriveConversationTitle(firstPrompt: string): string {
  const cleaned = String(firstPrompt || '')
    .replace(/\s+/g, ' ')
    .replace(/\[Attached File:.*?\]/g, '')
    .trim();
  if (!cleaned) return 'Local Conversation';
  return cleaned.length > 52 ? `${cleaned.slice(0, 49)}...` : cleaned;
}

export class OmniDeskDatabase {
  public readonly dbPath: string;
  private db: DatabaseSync;

  constructor(private readonly dataDir: string, dbFilename = 'omnidesk.db') {
    ensureDirExists(dataDir);
    this.dbPath = path.join(dataDir, dbFilename);
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS kv_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS models (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        data_json TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        model_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        model_used TEXT,
        deep_search_used INTEGER NOT NULL DEFAULT 0,
        sources_json TEXT,
        tool_executions_json TEXT,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv_seq ON messages(conversation_id, seq);

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        active INTEGER NOT NULL DEFAULT 0,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memory_items (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        tool TEXT NOT NULL,
        domain TEXT NOT NULL,
        decision TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outbound_network_logs (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        category TEXT NOT NULL,
        url TEXT NOT NULL,
        method TEXT NOT NULL,
        allowed INTEGER NOT NULL,
        blocked_reason TEXT,
        status_code INTEGER
      );

      CREATE TABLE IF NOT EXISTS pending_actions (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        conversation_id TEXT,
        tool_name TEXT NOT NULL,
        permission_domain TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pending_actions_status ON pending_actions(status, created_at);
    `);
  }

  public close(): void {
    try {
      this.db.close();
    } catch {}
  }

  public getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value_json FROM kv_settings WHERE key = ?').get(key) as
      | { value_json: string }
      | undefined;
    if (!row) return fallback;
    return safeJsonParse<T>(row.value_json, fallback);
  }

  public setSetting(key: string, value: unknown): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO kv_settings(key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value === undefined ? null : value), now);
  }

  /**
   * Imports legacy JSON store into SQLite once if SQLite has not yet been initialized.
   */
  public migrateLegacyJsonIfNeeded(legacyJsonPath: string): boolean {
    const alreadyMigrated = this.getSetting<boolean>('migrated_from_json', false);
    const hasSettings = this.getSetting<unknown>('core_settings', null) !== null;
    if (alreadyMigrated || hasSettings || !fs.existsSync(legacyJsonPath)) {
      return false;
    }

    const recovered = readJsonWithRecovery<Partial<PersistentStoreShape>>(legacyJsonPath, {});
    if (recovered.recoveredFromCorruption) {
      return false;
    }

    const legacy = recovered.data;
    this.saveLegacyPartial(legacy);
    this.setSetting('migrated_from_json', true);
    try {
      const bakPath = `${legacyJsonPath}.migrated.bak`;
      if (!fs.existsSync(bakPath)) {
        fs.copyFileSync(legacyJsonPath, bakPath);
      }
    } catch {}
    return true;
  }

  private saveLegacyPartial(partial: Partial<PersistentStoreShape>): void {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.setSetting('core_settings', {
        activeModelId: partial.activeModelId ?? null,
        permissions: partial.permissions,
        sessionGrants: partial.sessionGrants || {},
        memoryEnabled: partial.memoryEnabled ?? true,
        companionConfig: partial.companionConfig,
        companionRevoked: Boolean(partial.companionRevoked),
        llamaServerPort: partial.llamaServerPort,
        customLlamaBinaryPath: partial.customLlamaBinaryPath,
        customModelsDir: partial.customModelsDir,
        searxngUrl: partial.searxngUrl,
        setupCompleted: Boolean(partial.setupCompleted),
        networkPolicy: partial.networkPolicy || 'local_only',
        modelRoles: partial.modelRoles,
      });

      if (Array.isArray(partial.models)) {
        const stmt = this.db.prepare(
          'INSERT OR REPLACE INTO models(id, name, file_path, data_json, is_default, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
        );
        for (const m of partial.models) {
          stmt.run(m.id, m.name, m.filePath, JSON.stringify(m), m.isDefault ? 1 : 0, now);
        }
      }

      if (Array.isArray(partial.providers)) {
        const stmt = this.db.prepare('INSERT OR REPLACE INTO providers(id, type, data_json) VALUES (?, ?, ?)');
        for (const p of partial.providers) {
          stmt.run(p.id, p.type, JSON.stringify(p));
        }
      }

      if (Array.isArray(partial.projects)) {
        const stmt = this.db.prepare('INSERT OR REPLACE INTO projects(id, active, data_json, created_at) VALUES (?, ?, ?, ?)');
        for (const pr of partial.projects) {
          stmt.run(pr.id, pr.active ? 1 : 0, JSON.stringify(pr), pr.createdAt || now);
        }
      }

      if (Array.isArray(partial.memory)) {
        const stmt = this.db.prepare('INSERT OR REPLACE INTO memory_items(id, category, content, created_at) VALUES (?, ?, ?, ?)');
        for (const mem of partial.memory) {
          stmt.run(mem.id, mem.category, mem.content, mem.createdAt || now);
        }
      }

      if (Array.isArray(partial.tasks)) {
        const stmt = this.db.prepare('INSERT OR REPLACE INTO tasks(id, status, data_json, created_at) VALUES (?, ?, ?, ?)');
        for (const t of partial.tasks) {
          stmt.run(t.id, t.status, JSON.stringify(t), (t as any).createdAt || now);
        }
      }

      if (Array.isArray(partial.auditLogs)) {
        const stmt = this.db.prepare(
          'INSERT OR REPLACE INTO audit_logs(id, timestamp, tool, domain, decision, status, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        for (const a of partial.auditLogs) {
          stmt.run(a.id, a.timestamp, a.tool, a.domain, a.decision, a.status, JSON.stringify(a));
        }
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public loadStore(defaults: PersistentStoreShape): PersistentStoreShape {
    const core = this.getSetting<Record<string, any> | null>('core_settings', null);

    const modelRows = this.db.prepare('SELECT data_json FROM models ORDER BY updated_at ASC').all() as Array<{
      data_json: string;
    }>;
    const providerRows = this.db.prepare('SELECT data_json FROM providers').all() as Array<{ data_json: string }>;
    const projectRows = this.db.prepare('SELECT data_json FROM projects ORDER BY created_at ASC').all() as Array<{
      data_json: string;
    }>;
    const memoryRows = this.db
      .prepare('SELECT id, category, content, created_at FROM memory_items ORDER BY created_at ASC')
      .all() as Array<{ id: string; category: any; content: string; created_at: number }>;
    const taskRows = this.db.prepare('SELECT data_json FROM tasks ORDER BY created_at DESC LIMIT 50').all() as Array<{
      data_json: string;
    }>;
    const auditRows = this.db
      .prepare('SELECT data_json FROM audit_logs ORDER BY timestamp ASC LIMIT 500')
      .all() as Array<{ data_json: string }>;

    const models = modelRows.map(r => safeJsonParse<GGUFModelInfo | null>(r.data_json, null)).filter(Boolean) as GGUFModelInfo[];
    const providers = providerRows.map(r => safeJsonParse<any>(r.data_json, null)).filter(Boolean);
    const projects = projectRows.map(r => safeJsonParse<any>(r.data_json, null)).filter(Boolean);
    const memory = memoryRows.map(r => ({
      id: r.id,
      category: r.category,
      content: r.content,
      createdAt: r.created_at,
    }));
    const tasks = taskRows.map(r => safeJsonParse<AgentTask | null>(r.data_json, null)).filter(Boolean) as AgentTask[];
    const auditLogs = auditRows.map(r => safeJsonParse<any>(r.data_json, null)).filter(Boolean);

    return {
      ...structuredClone(defaults),
      ...(core || {}),
      models,
      providers: providers.length > 0 ? providers : structuredClone(defaults.providers),
      projects: projects.length > 0 ? projects : structuredClone(defaults.projects),
      memory: core ? memory : structuredClone(defaults.memory),
      tasks,
      auditLogs,
      permissions: {
        ...structuredClone(defaults.permissions),
        ...(core?.permissions || {}),
      },
      companionConfig: {
        ...structuredClone(defaults.companionConfig),
        ...(core?.companionConfig || {}),
      },
      networkPolicy: core?.networkPolicy || defaults.networkPolicy || 'local_only',
    };
  }

  public saveStore(store: PersistentStoreShape): void {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.setSetting('core_settings', {
        activeModelId: store.activeModelId,
        permissions: store.permissions,
        sessionGrants: store.sessionGrants,
        memoryEnabled: store.memoryEnabled,
        companionConfig: store.companionConfig,
        companionRevoked: Boolean(store.companionRevoked),
        llamaServerPort: store.llamaServerPort,
        customLlamaBinaryPath: store.customLlamaBinaryPath,
        customModelsDir: store.customModelsDir,
        searxngUrl: store.searxngUrl,
        setupCompleted: Boolean(store.setupCompleted),
        networkPolicy: store.networkPolicy || 'local_only',
        modelRoles: store.modelRoles,
      });

      this.db.exec('DELETE FROM models');
      const mStmt = this.db.prepare(
        'INSERT INTO models(id, name, file_path, data_json, is_default, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const m of store.models) {
        mStmt.run(m.id, m.name, m.filePath, JSON.stringify(m), m.isDefault ? 1 : 0, now);
      }

      this.db.exec('DELETE FROM providers');
      const pStmt = this.db.prepare('INSERT INTO providers(id, type, data_json) VALUES (?, ?, ?)');
      for (const p of store.providers) {
        pStmt.run(p.id, p.type, JSON.stringify(p));
      }

      this.db.exec('DELETE FROM projects');
      const prStmt = this.db.prepare('INSERT INTO projects(id, active, data_json, created_at) VALUES (?, ?, ?, ?)');
      for (const pr of store.projects) {
        prStmt.run(pr.id, pr.active ? 1 : 0, JSON.stringify(pr), pr.createdAt || now);
      }

      this.db.exec('DELETE FROM memory_items');
      const memStmt = this.db.prepare('INSERT INTO memory_items(id, category, content, created_at) VALUES (?, ?, ?, ?)');
      for (const mem of store.memory) {
        memStmt.run(mem.id, mem.category, mem.content, mem.createdAt || now);
      }

      this.db.exec('DELETE FROM tasks');
      const tStmt = this.db.prepare('INSERT INTO tasks(id, status, data_json, created_at) VALUES (?, ?, ?, ?)');
      for (const t of store.tasks.slice(0, 50)) {
        tStmt.run(t.id, t.status, JSON.stringify(t), (t as any).createdAt || now);
      }

      this.db.exec('DELETE FROM audit_logs');
      const aStmt = this.db.prepare(
        'INSERT INTO audit_logs(id, timestamp, tool, domain, decision, status, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const a of store.auditLogs.slice(-500)) {
        aStmt.run(a.id, a.timestamp, a.tool, a.domain, a.decision, a.status, JSON.stringify(a));
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ----------------- Conversations & Messages CRUD -----------------

  public createConversation(title?: string, modelId?: string | null): ConversationSummary {
    const now = Date.now();
    const id = `conv_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanTitle = (title || 'New Conversation').trim() || 'New Conversation';
    this.db
      .prepare('INSERT INTO conversations(id, title, model_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, cleanTitle, modelId ?? null, now, now);

    return {
      id,
      title: cleanTitle,
      modelId: modelId ?? null,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    };
  }

  public listConversations(limit = 40): ConversationSummary[] {
    const rows = this.db
      .prepare(
        `SELECT
           c.id,
           c.title,
           c.model_id,
           c.created_at,
           c.updated_at,
           COUNT(m.id) AS message_count,
           (SELECT content FROM messages WHERE conversation_id = c.id ORDER BY seq DESC LIMIT 1) AS last_preview
         FROM conversations c
         LEFT JOIN messages m ON m.conversation_id = c.id
         GROUP BY c.id
         ORDER BY c.updated_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<{
      id: string;
      title: string;
      model_id: string | null;
      created_at: number;
      updated_at: number;
      message_count: number;
      last_preview: string | null;
    }>;

    return rows.map(r => ({
      id: r.id,
      title: r.title,
      modelId: r.model_id,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      messageCount: Number(r.message_count || 0),
      lastMessagePreview: r.last_preview ? r.last_preview.slice(0, 80) : undefined,
    }));
  }

  public getConversation(id: string): { conversation: ConversationSummary; messages: PersistedChatMessage[] } | null {
    const conv = this.db
      .prepare('SELECT id, title, model_id, created_at, updated_at FROM conversations WHERE id = ?')
      .get(id) as
      | { id: string; title: string; model_id: string | null; created_at: number; updated_at: number }
      | undefined;

    if (!conv) return null;

    const msgRows = this.db
      .prepare(
        `SELECT id, conversation_id, role, content, timestamp, model_used, deep_search_used, sources_json, tool_executions_json
         FROM messages
         WHERE conversation_id = ?
         ORDER BY seq ASC`
      )
      .all(id) as Array<{
      id: string;
      conversation_id: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      timestamp: number;
      model_used: string | null;
      deep_search_used: number;
      sources_json: string | null;
      tool_executions_json: string | null;
    }>;

    const messages: PersistedChatMessage[] = msgRows.map(m => ({
      id: m.id,
      conversationId: m.conversation_id,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
      modelUsed: m.model_used || undefined,
      deepSearchUsed: Boolean(m.deep_search_used),
      sources: safeJsonParse(m.sources_json, undefined),
      toolExecutions: safeJsonParse(m.tool_executions_json, undefined),
    }));

    return {
      conversation: {
        id: conv.id,
        title: conv.title,
        modelId: conv.model_id,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
        messageCount: messages.length,
        lastMessagePreview: messages[messages.length - 1]?.content.slice(0, 80),
      },
      messages,
    };
  }

  public renameConversation(id: string, title: string): boolean {
    const clean = title.trim();
    if (!clean) return false;
    const res = this.db
      .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?')
      .run(clean, Date.now(), id);
    return Number(res.changes || 0) > 0;
  }

  public deleteConversation(id: string): boolean {
    const res = this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  public appendMessage(
    conversationId: string,
    msg: Omit<PersistedChatMessage, 'conversationId'>
  ): PersistedChatMessage {
    const exists = this.db.prepare('SELECT id, title FROM conversations WHERE id = ?').get(conversationId) as
      | { id: string; title: string }
      | undefined;

    if (!exists) {
      this.db
        .prepare('INSERT INTO conversations(id, title, model_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(conversationId, msg.role === 'user' ? deriveConversationTitle(msg.content) : 'New Conversation', null, msg.timestamp, msg.timestamp);
    }

    const maxSeqRow = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM messages WHERE conversation_id = ?')
      .get(conversationId) as { max_seq: number };
    const nextSeq = Number(maxSeqRow?.max_seq || 0) + 1;

    this.db
      .prepare(
        `INSERT OR REPLACE INTO messages
         (id, conversation_id, seq, role, content, timestamp, model_used, deep_search_used, sources_json, tool_executions_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        msg.id,
        conversationId,
        nextSeq,
        msg.role,
        msg.content,
        msg.timestamp,
        msg.modelUsed || null,
        msg.deepSearchUsed ? 1 : 0,
        msg.sources ? JSON.stringify(msg.sources) : null,
        msg.toolExecutions ? JSON.stringify(msg.toolExecutions) : null
      );

    if (exists && exists.title === 'New Conversation' && msg.role === 'user') {
      this.db
        .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?')
        .run(deriveConversationTitle(msg.content), msg.timestamp, conversationId);
    } else {
      this.db
        .prepare('UPDATE conversations SET updated_at = ? WHERE id = ?')
        .run(msg.timestamp, conversationId);
    }

    return { ...msg, conversationId };
  }

  // ----------------- Outbound Network Audit Log -----------------

  public appendOutboundNetworkLog(entry: OutboundNetworkLogEntry): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO outbound_network_logs
         (id, timestamp, category, url, method, allowed, blocked_reason, status_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.timestamp,
        entry.category,
        entry.url,
        entry.method,
        entry.allowed ? 1 : 0,
        entry.blockedReason || null,
        entry.statusCode ?? null
      );
  }

  public listOutboundNetworkLogs(limit = 100): OutboundNetworkLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, timestamp, category, url, method, allowed, blocked_reason, status_code
         FROM outbound_network_logs
         ORDER BY timestamp DESC
         LIMIT ?`
      )
      .all(limit) as Array<{
      id: string;
      timestamp: number;
      category: any;
      url: string;
      method: string;
      allowed: number;
      blocked_reason: string | null;
      status_code: number | null;
    }>;

    return rows.map(r => ({
      id: r.id,
      timestamp: r.timestamp,
      category: r.category,
      url: r.url,
      method: r.method,
      allowed: Boolean(r.allowed),
      blockedReason: r.blocked_reason || undefined,
      statusCode: r.status_code ?? undefined,
    }));
  }

  public clearOutboundNetworkLogs(): void {
    this.db.exec('DELETE FROM outbound_network_logs');
  }

  // ----------------- Pending Action Authorization Queue -----------------

  public createPendingAction(
    record: Omit<PendingActionRecord, 'createdAt' | 'updatedAt'> & { createdAt?: number; updatedAt?: number }
  ): PendingActionRecord {
    const now = Date.now();
    const full: PendingActionRecord = {
      ...record,
      createdAt: record.createdAt || now,
      updatedAt: record.updatedAt || now,
    };
    this.db
      .prepare(
        `INSERT OR REPLACE INTO pending_actions
         (id, task_id, conversation_id, tool_name, permission_domain, status, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        full.id,
        full.taskId || null,
        full.conversationId || null,
        full.toolName,
        full.permissionDomain,
        full.status,
        JSON.stringify(full),
        full.createdAt,
        full.updatedAt
      );
    return full;
  }

  public getPendingAction(id: string): PendingActionRecord | null {
    const row = this.db.prepare('SELECT data_json FROM pending_actions WHERE id = ?').get(id) as
      | { data_json: string }
      | undefined;
    if (!row) return null;
    return safeJsonParse<PendingActionRecord | null>(row.data_json, null);
  }

  public listPendingActions(status?: PendingActionRecord['status'], limit = 50): PendingActionRecord[] {
    const rows = (status
      ? this.db
          .prepare('SELECT data_json FROM pending_actions WHERE status = ? ORDER BY created_at DESC LIMIT ?')
          .all(status, limit)
      : this.db
          .prepare('SELECT data_json FROM pending_actions ORDER BY created_at DESC LIMIT ?')
          .all(limit)) as Array<{ data_json: string }>;
    return rows.map(r => safeJsonParse<PendingActionRecord | null>(r.data_json, null)).filter(Boolean) as PendingActionRecord[];
  }

  public updatePendingAction(
    id: string,
    patch: Partial<PendingActionRecord>
  ): PendingActionRecord | null {
    const existing = this.getPendingAction(id);
    if (!existing) return null;
    const updated: PendingActionRecord = {
      ...existing,
      ...patch,
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `UPDATE pending_actions
         SET status = ?, data_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(updated.status, JSON.stringify(updated), updated.updatedAt, id);
    return updated;
  }

  // ----------------- SQLite Backup & Restore -----------------

  public backupDatabase(targetPath?: string): { backupPath: string; sizeBytes: number } {
    const backupDir = path.join(this.dataDir, 'backups');
    ensureDirExists(backupDir);
    const finalPath = targetPath
      ? path.resolve(targetPath)
      : path.join(backupDir, `omnidesk_backup_${Date.now()}.db`);
    ensureDirExists(path.dirname(finalPath));

    if (fs.existsSync(finalPath)) {
      fs.unlinkSync(finalPath);
    }

    try {
      const escaped = finalPath.replace(/'/g, "''");
      this.db.exec(`VACUUM INTO '${escaped}'`);
    } catch {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      fs.copyFileSync(this.dbPath, finalPath);
    }

    const stats = fs.statSync(finalPath);
    return { backupPath: finalPath, sizeBytes: stats.size };
  }

  public restoreDatabase(backupPath: string): void {
    const resolved = path.resolve(backupPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Backup file not found: ${resolved}`);
    }

    const fd = fs.openSync(resolved, 'r');
    const hdr = Buffer.alloc(16);
    fs.readSync(fd, hdr, 0, 16, 0);
    fs.closeSync(fd);

    if (hdr.toString('utf-8', 0, 15) === 'SQLite format 3') {
      this.close();
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(`${this.dbPath}${suffix}`)) {
          try {
            fs.unlinkSync(`${this.dbPath}${suffix}`);
          } catch {}
        }
      }
      fs.copyFileSync(resolved, this.dbPath);
      this.db = new DatabaseSync(this.dbPath);
      this.initSchema();
      return;
    }

    // Also allow restoring from legacy JSON backup snapshots safely
    const recovered = readJsonWithRecovery<Partial<PersistentStoreShape>>(resolved, {});
    if (recovered.recoveredFromCorruption) {
      throw new Error('Backup file is neither a valid SQLite database nor valid JSON.');
    }
    this.saveLegacyPartial(recovered.data);
  }
}

/**
 * OmniDesk AI - Main Express Server & Vite Middleware
 * 100% local-first GGUF runtime on unified port 8089, authenticated Windows companion bridge (8765),
 * SSRF-protected Deep Search with local LLM citation synthesis, and %APPDATA% atomic persistence.
 */

import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import os from 'os';
import { spawn, exec, ChildProcess } from 'child_process';
import { promisify } from 'util';
import si from 'systeminformation';
import {
  evaluateActionPermission,
  DEFAULT_PERMISSION_SETTINGS,
  PermissionSettings,
  PermissionDomain,
  isDangerousCommand,
} from './src/security/permissions.ts';
import {
  createAgentPlan,
  advanceTaskStep,
  AgentTask,
} from './src/agent/planner.ts';
import {
  resolveAppDataDir,
  ensureDirExists,
  atomicWriteFileSync,
  ensureOrCreateCompanionSecret,
  generateSecureCompanionToken,
  maskSecretToken,
  normalizeLlamaPort,
  validateSearxngUrl,
  discoverLlamaBinaryOnHost,
} from './src/storage/appDataStore.ts';
import {
  OmniDeskDatabase,
  PersistentStoreShape,
  PendingActionRecord,
} from './src/storage/sqliteStore.ts';
import {
  outboundNetworkController,
  NetworkPolicyBlockedError,
  NetworkPolicyMode,
  normalizeNetworkPolicyMode,
} from './src/security/networkPolicy.ts';
import {
  GGUFModelInfo,
  estimateMemoryFootprint,
  assessModelMemoryBudget,
  parseGGUFHeader,
  getOmniDeskSystemPrompt,
  detectModelToolCapability,
} from './src/models/gguf.ts';
import {
  assessHardwareCompatibility,
} from './src/models/modelCapabilities.ts';
import { downloadManager } from './src/models/downloadManager.ts';
import {
  searchWeb,
  fetchAndExtractPage,
  captureScreenshot,
  summarizeResearch,
  deepSearchAndSynthesize,
  getSearchProviderDiagnostics,
  SSRFBlockedError,
  SearchNetworkError,
  PageContent,
} from './src/services/browserService.ts';
import { agentOrchestrator, TOOL_DEFINITIONS } from './src/agent/agentOrchestrator.ts';
import {
  classifyAssistantIntent,
  classifyIntentWithLocalModel,
  runLocalModelToolLoop,
  resumeLocalModelToolLoop,
  validateToolArguments,
  PendingApprovalPayload,
} from './src/agent/toolLoop.ts';
import { developerService, PathEscapeError } from './src/services/developerService.ts';
import { visionService } from './src/services/visionService.ts';

dotenv.config();

const execAsync = promisify(exec);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = resolveAppDataDir();
ensureDirExists(DATA_DIR);
const LEGACY_STORE_FILE = path.join(DATA_DIR, 'omnidesk_store.json');
const sqliteDb = new OmniDeskDatabase(DATA_DIR);
sqliteDb.migrateLegacyJsonIfNeeded(LEGACY_STORE_FILE);
downloadManager.setModelsDir(path.join(DATA_DIR, 'models'));

const DEFAULT_LLAMA_PORT = normalizeLlamaPort(process.env.LLAMA_SERVER_PORT, 8089);

function getLlamaPort(): number {
  return normalizeLlamaPort(store?.llamaServerPort, DEFAULT_LLAMA_PORT);
}

type PersistentStore = PersistentStoreShape;

const DEFAULT_STORE: PersistentStore = {
  models: [],
  activeModelId: null,
  modelRoles: {},
  llamaServerPort: DEFAULT_LLAMA_PORT,
  networkPolicy: 'local_only',
  providers: [
    {
      id: 'prov_llamacpp',
      name: 'Local llama.cpp (llama-server)',
      type: 'llamacpp',
      endpoint: `http://127.0.0.1:${DEFAULT_LLAMA_PORT}`,
      modelName: 'local-gguf',
      status: 'disconnected',
      role: 'chat',
      supportsTools: true,
    },
    {
      id: 'prov_ollama',
      name: 'Local Ollama Instance',
      type: 'ollama',
      endpoint: 'http://127.0.0.1:11434',
      modelName: 'llama3:latest',
      status: 'disconnected',
      role: 'planner',
      supportsTools: true,
    },
    {
      id: 'prov_lmstudio',
      name: 'LM Studio OpenAI Endpoint',
      type: 'lmstudio',
      endpoint: 'http://127.0.0.1:1234/v1',
      modelName: 'local-model',
      status: 'disconnected',
      role: 'coding',
      supportsTools: true,
    },
  ],
  permissions: { ...DEFAULT_PERMISSION_SETTINGS },
  sessionGrants: {},
  tasks: [],
  auditLogs: [],
  projects: [
    {
      id: 'proj_default',
      name: 'OmniDesk Automation Workspace',
      description: 'Primary workspace for desktop agent scripting, system administration, and workflow automation.',
      directoryPath: '.',
      createdAt: Date.now() - 86400000,
      active: true,
      notes: 'Contains local helper scripts, configuration templates, and testing notes.',
    },
  ],
  memory: [
    {
      id: 'mem_1',
      category: 'instruction',
      content: 'Always show execution preview diffs before overwriting any file.',
      createdAt: Date.now() - 3600000,
    },
  ],
  memoryEnabled: true,
  companionConfig: {
    host: '127.0.0.1',
    port: 8765,
    token: '',
  },
};

function scanLocalGGUFDirectory(dirPath: string): GGUFModelInfo[] {
  const models: GGUFModelInfo[] = [];
  if (!dirPath || !fs.existsSync(dirPath)) return models;

  try {
    const entries = fs.readdirSync(dirPath);
    for (const f of entries) {
      if (f.toLowerCase().endsWith('.gguf')) {
        const fullPath = path.resolve(dirPath, f);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile() || stat.size === 0) continue;
          const fd = fs.openSync(fullPath, 'r');
          const buf = Buffer.alloc(Math.min(stat.size, 65536));
          fs.readSync(fd, buf, 0, buf.length, 0);
          fs.closeSync(fd);

          const parsed = parseGGUFHeader(buf, f, fullPath, stat.size);
          if (parsed) {
            models.push(parsed);
          }
        } catch (err) {
          console.warn('[GGUF Scan] Failed reading:', f, err);
        }
      }
    }
  } catch (e) {
    console.warn('[GGUF Scan] Error reading directory:', dirPath, e);
  }
  return models;
}

function saveStore(data: PersistentStore): void {
  try {
    sqliteDb.saveStore(data);
  } catch (e) {
    console.error('[SQLite Store] Failed to save store:', e);
  }
}

function loadStore(): PersistentStore {
  const fromDb = sqliteDb.loadStore(DEFAULT_STORE);
  const isRevoked = Boolean(fromDb.companionRevoked);
  const ensuredSecret = ensureOrCreateCompanionSecret(
    DATA_DIR,
    fromDb.companionConfig?.token,
    isRevoked
  );
  const effectivePort = normalizeLlamaPort(fromDb.llamaServerPort, DEFAULT_LLAMA_PORT);
  const effectiveNetworkPolicy = normalizeNetworkPolicyMode(fromDb.networkPolicy);

  const loaded: PersistentStore = {
    ...DEFAULT_STORE,
    ...fromDb,
    llamaServerPort: effectivePort,
    networkPolicy: effectiveNetworkPolicy,
    companionRevoked: isRevoked,
    searxngUrl: validateSearxngUrl(fromDb.searxngUrl).normalizedUrl || undefined,
    permissions: { ...DEFAULT_PERMISSION_SETTINGS, ...(fromDb.permissions || {}) },
    companionConfig: {
      host: fromDb.companionConfig?.host || '127.0.0.1',
      port: fromDb.companionConfig?.port || 8765,
      token: ensuredSecret.token,
    },
  };

  // Strip any removed cloud/gemini providers & synchronize llamacpp port
  loaded.providers = (loaded.providers || DEFAULT_STORE.providers)
    .filter((p: any) => p.type !== 'gemini' && !String(p.endpoint || '').includes('googleapis.com'))
    .map(p => (p.type === 'llamacpp' ? { ...p, endpoint: `http://127.0.0.1:${effectivePort}` } : p));

  // Scan repo src/models, managed AppData models directory, and optional user custom models dir
  const dirsToSync = [
    path.join(__dirname, 'src', 'models'),
    downloadManager.getModelsDir(),
    ...(loaded.customModelsDir ? [loaded.customModelsDir] : []),
  ];
  for (const dir of dirsToSync) {
    const found = scanLocalGGUFDirectory(dir);
    for (const rm of found) {
      const idx = loaded.models.findIndex(m => m.id === rm.id || m.filePath === rm.filePath);
      if (idx !== -1) {
        loaded.models[idx] = { ...loaded.models[idx], ...rm, isLoaded: false };
      } else {
        loaded.models.push(rm);
      }
    }
  }

  // Keep only models whose files actually exist on disk
  loaded.models = loaded.models.filter(m => {
    try {
      return Boolean(m.filePath && fs.existsSync(m.filePath) && fs.statSync(m.filePath).size > 0);
    } catch {
      return false;
    }
  });

  loaded.models.forEach(m => (m.isLoaded = false));

  // Prefer small, fast, non-mmproj models for activeModelId (better for 8GB machines)
  const nonMmproj = loaded.models.filter(m => !/mmproj/i.test(m.name || '') && !/mmproj/i.test(path.basename(m.filePath || '')));
  const preferred = [...nonMmproj].sort((a,b)=> (a.sizeGb||999)-(b.sizeGb||999))[0] || loaded.models[0];
  if (!loaded.activeModelId || !loaded.models.some(m => m.id === loaded.activeModelId)) {
    loaded.activeModelId = preferred?.id || loaded.models[0]?.id || null;
  }

  saveStore(loaded);
  return loaded;
}

let store = loadStore();

// Initialize local-first network policy & persist outbound logs to SQLite
outboundNetworkController.setMode(store.networkPolicy);
outboundNetworkController.seedLogs(sqliteDb.listOutboundNetworkLogs(200).reverse());
outboundNetworkController.setOnLog(entry => {
  try {
    sqliteDb.appendOutboundNetworkLog(entry);
  } catch {}
});

// Sync orchestrator and developerService with loaded store
agentOrchestrator.setCompanionConfig(store.companionConfig);
const initialActiveProject = store.projects.find(p => p.active) || store.projects[0];
if (initialActiveProject?.directoryPath) {
  try {
    developerService.setAuthorizedRoot(initialActiveProject.directoryPath);
  } catch {}
}

// ----------------- llama-server Binary Detection & Supervision (Single Port 8089) -----------------

function findLlamaServerBinary(): string | null {
  return discoverLlamaBinaryOnHost({
    customPath: store?.customLlamaBinaryPath,
    appRoot: __dirname,
  });
}

let llamaProcess: ChildProcess | null = null;
let llamaSupervisorState: 'unloaded' | 'launching' | 'loading_weights' | 'ready' | 'error' | 'binary_missing' = 'unloaded';
let llamaProcessLogs: string[] = [];
let llamaActiveModelId: string | null = null;

function addLlamaLog(msg: string) {
  const line = `[${new Date().toISOString()}] ${msg.trim()}`;
  llamaProcessLogs.push(line);
  if (llamaProcessLogs.length > 200) llamaProcessLogs.shift();
}

/**
 * Checks unified configured llama-server port (default 8089) for an active llama-server instance
 * and verifies OpenAI/llama /health + /v1/models identity.
 */
async function checkLlamaHealth(): Promise<{ isHealthy: boolean; isLoading: boolean; port: number; endpoint: string; servedModel?: string }> {
  const llamaPort = getLlamaPort();
  const endpoint = `http://127.0.0.1:${llamaPort}`;
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 1000);
    const res = await fetch(`${endpoint}/health`, { signal: ctrl.signal });
    clearTimeout(to);
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('json')) {
      const body: any = await res.json().catch(() => null);
      if (body && (body.status === 'ok' || body.status === 'loading model')) {
        let servedModel: string | undefined;
        try {
          const mRes = await fetch(`${endpoint}/v1/models`, { signal: AbortSignal.timeout(800) });
          if (mRes.ok) {
            const mData: any = await mRes.json();
            servedModel = mData?.data?.[0]?.id;
          }
        } catch {}
        return {
          isHealthy: body.status === 'ok',
          isLoading: body.status === 'loading model',
          port: llamaPort,
          endpoint,
          servedModel,
        };
      }
    } else if (res.ok) {
      // Some builds return plain ok
      return { isHealthy: true, isLoading: false, port: llamaPort, endpoint };
    }
  } catch {}
  return { isHealthy: false, isLoading: false, port: llamaPort, endpoint };
}

async function stopHostLlamaProcess(): Promise<void> {
  if (llamaProcess) {
    try {
      llamaProcess.kill('SIGTERM');
    } catch {}
    llamaProcess = null;
  }
  llamaSupervisorState = 'unloaded';
}

async function startLlamaServerForModel(model: GGUFModelInfo): Promise<boolean> {
  const looksLikeMmproj = /mmproj/i.test(model.name || '') || /mmproj/i.test(path.basename(model.filePath || ''));
  if (looksLikeMmproj) {
    llamaSupervisorState = 'error';
    addLlamaLog(`"${model.name}" looks like an mmproj projector file, not a chat model. Load the main GGUF model instead.`);
    return false;
  }

  const binaryPath = findLlamaServerBinary();
  if (!binaryPath) {
    llamaSupervisorState = 'binary_missing';
    addLlamaLog('Cannot start llama-server: binary not found.');
    return false;
  }
  if (!fs.existsSync(model.filePath)) {
    llamaSupervisorState = 'error';
    addLlamaLog(`Cannot start llama-server: model file not found at ${model.filePath}`);
    return false;
  }
  const modelStat = fs.statSync(model.filePath);
  if (modelStat.size < 50 * 1024 * 1024) {
    addLlamaLog(`Warning: "${model.name}" is small (${(modelStat.size / 1024 / 1024).toFixed(1)} MB). Attempting to load anyway (no limit mode).`);
  }

  const currentHealth = await checkLlamaHealth();
  if (currentHealth.isHealthy && llamaActiveModelId === model.id) {
    llamaSupervisorState = 'ready';
    return true;
  }
  // If it's loading the same model, wait for readiness instead of restarting.
  if (currentHealth.isLoading && llamaActiveModelId === model.id) {
    addLlamaLog(`llama-server is already loading model "${model.name}" on port ${getLlamaPort()} - waiting for readiness...`);
    for (let i = 0; i < 360; i++) {
      await new Promise(r => setTimeout(r, 500));
      const ping = await checkLlamaHealth();
      if (ping.isHealthy) {
        llamaSupervisorState = 'ready';
        store.models.forEach(m => (m.isLoaded = m.id === model.id));
        saveStore(store);
        agentOrchestrator.setActiveLlamaContext({
          endpoint: ping.endpoint,
          modelName: ping.servedModel || model.name,
          supportsVision: Boolean(model.supportsVision || model.mmprojPath),
        });
        return true;
      }
      if (!ping.isLoading && !ping.isHealthy && i > 10) break;
    }
  }

  await stopHostLlamaProcess();

  const llamaPort = getLlamaPort();
  llamaSupervisorState = 'loading_weights';
  addLlamaLog(`Spawning host llama-server: ${binaryPath} with model: ${model.filePath} on port ${llamaPort}`);

  // Speed-first defaults: small context + small batch reduce RAM pressure and load time.
  const safeCtx = Math.max(512, Math.min(Number(model.contextLength) || 4096, 8192));
  const requestedNgl = Number.isFinite(Number(model.gpuLayers)) ? Number(model.gpuLayers) : 0;
  const nBatch = model.sizeGb && model.sizeGb > 8 ? 128 : 256;
  const buildArgs = (ngl: number) => [
    '-m', model.filePath,
    '-c', String(safeCtx),
    '-b', String(nBatch),
    '--port', String(llamaPort),
    '--host', '127.0.0.1',
    '-ngl', String(ngl),
    '--jinja',
  ];
  let args = buildArgs(requestedNgl);
  if (model.cpuThreads) {
    args.push('-t', String(model.cpuThreads));
  }
  if (model.mmprojPath && fs.existsSync(model.mmprojPath) && fs.statSync(model.mmprojPath).isFile()) {
    args.push('--mmproj', model.mmprojPath);
    addLlamaLog(`Attaching multimodal projector (--mmproj): ${model.mmprojPath}`);
  }

  const libDir = path.dirname(binaryPath);
  const ldPath = `${libDir}:/usr/local/lib:${process.env.LD_LIBRARY_PATH || ''}`;

  const attemptLoad = async (ngl: number): Promise<boolean> => {
    await stopHostLlamaProcess();
    const attemptArgs = buildArgs(ngl);
    if (model.cpuThreads) attemptArgs.push('-t', String(model.cpuThreads));
    if (model.mmprojPath && fs.existsSync(model.mmprojPath) && fs.statSync(model.mmprojPath).isFile()) {
      attemptArgs.push('--mmproj', model.mmprojPath);
      addLlamaLog(`Attaching multimodal projector (--mmproj): ${model.mmprojPath}`);
    }
    llamaSupervisorState = 'loading_weights';
    addLlamaLog(`Starting llama-server (ngl=${ngl}, ctx=${safeCtx}, batch=${nBatch})...`);
    try {
      if (process.platform !== 'win32') {
        try { fs.chmodSync(binaryPath, 0o755); } catch {}
      }
      llamaProcess = spawn(binaryPath, attemptArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, LD_LIBRARY_PATH: ldPath, GGML_BACKEND_SEARCH_PATH: libDir },
      });
      llamaActiveModelId = model.id;
      llamaProcess.on('error', (err: any) => {
        addLlamaLog(`Host llama-server process error: ${err.message}`);
        llamaSupervisorState = 'error';
        llamaProcess = null;
      });
      llamaProcess.stdout?.on('data', d => addLlamaLog(d.toString()));
      llamaProcess.stderr?.on('data', d => addLlamaLog(d.toString()));
      llamaProcess.on('exit', code => {
        addLlamaLog(`Host llama-server exited with code ${code}`);
        if (llamaSupervisorState !== 'ready') llamaSupervisorState = 'unloaded';
        llamaProcess = null;
        store.models.forEach(m => (m.isLoaded = false));
        saveStore(store);
      });

      // Wait for model to finish loading (fast poll, then back off).
      for (let i = 0; i < 720; i++) { // up to ~180s (fast early polls)
        const delay = i < 40 ? 100 : i < 120 ? 250 : 500;
        await new Promise(r => setTimeout(r, delay));
        const pingCheck = await checkLlamaHealth();
        if (pingCheck.isHealthy) {
          llamaSupervisorState = 'ready';
          store.models.forEach(m => (m.isLoaded = m.id === model.id));
          saveStore(store);
          agentOrchestrator.setActiveLlamaContext({
            endpoint: pingCheck.endpoint,
            modelName: pingCheck.servedModel || model.name,
            supportsVision: Boolean(model.supportsVision || model.mmprojPath),
          });
          addLlamaLog(`llama-server loaded ${model.name} (served id: ${pingCheck.servedModel || 'local'}) on ${pingCheck.endpoint}.`);
          return true;
        }
        if (pingCheck.isLoading && i % 20 === 0) {
          addLlamaLog(`Waiting for llama-server to finish loading weights... (${Math.round((i * delay) / 1000)}s)`);
        }
        if (!llamaProcess && i > 4) {
          addLlamaLog('llama-server process exited before becoming ready.');
          break;
        }
      }
    } catch (err: any) {
      llamaSupervisorState = 'error';
      addLlamaLog(`Failed to spawn llama-server: ${err.message}`);
      return false;
    }
    return false;
  };

  // Try requested GPU layers first; on failure fall back to CPU-only.
  const ok = await attemptLoad(requestedNgl);
  if (ok) return true;
  if (requestedNgl !== 0) {
    addLlamaLog(`Load failed with ngl=${requestedNgl}. Retrying with CPU-only (ngl=0)...`);
    const cpuOk = await attemptLoad(0);
    if (cpuOk) return true;
  }

  llamaSupervisorState = 'error';
  addLlamaLog('llama-server failed to load model. Check binary path, model file, RAM/VRAM, and logs.');
  return false;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // ----------------- Environment & Capabilities Diagnostics -----------------

  app.get('/api/environment/capabilities', async (_req: Request, res: Response) => {
    const isWindows = process.platform === 'win32';
    const hasDisplay = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY || isWindows);
    const isHeadless = !hasDisplay;

    const compHealth = await agentOrchestrator.checkCompanionHealth();
    const llamaHealth = await checkLlamaHealth();
    const binaryPath = findLlamaServerBinary();

    const activeModel = store.models.find(m => m.id === store.activeModelId) || null;
    if (llamaHealth.isHealthy && activeModel) {
      agentOrchestrator.setActiveLlamaContext({
        endpoint: llamaHealth.endpoint,
        modelName: activeModel.name,
        supportsVision: activeModel.supportsVision,
      });
    } else if (!llamaHealth.isHealthy) {
      agentOrchestrator.setActiveLlamaContext({});
    }

    res.json({
      platform: process.platform,
      isHeadless,
      displayAvailable: hasDisplay,
      companionStatus: compHealth.online ? 'connected' : compHealth.reachable ? 'unpaired' : 'offline',
      companionReachable: compHealth.reachable,
      companionAuthenticated: compHealth.authenticated,
      companionEndpoint: `http://${store.companionConfig.host}:${store.companionConfig.port}`,
      companionLatencyMs: compHealth.latencyMs,
      companionDetails: compHealth.details || null,
      llamaBinary: binaryPath,
      llamaPort: getLlamaPort(),
      llamaServerRunning: llamaHealth.isHealthy,
      llamaSupervisorState: llamaHealth.isHealthy ? 'ready' : llamaSupervisorState,
      gpuInfo: isWindows ? 'DirectX / Vulkan / CUDA' : 'Local Linux Runtime',
      runtimeMode: isWindows ? 'windows_native' : 'local_linux_dev',
      networkPolicy: outboundNetworkController.getMode(),
      storageMode: 'sqlite',
      dbPath: sqliteDb.dbPath,
      dataDir: DATA_DIR,
      setupCompleted: Boolean(store.setupCompleted),
      searchProviders: getSearchProviderDiagnostics(store.searxngUrl),
      activeModel,
    });
  });

  // ----------------- Network & Privacy Dashboard APIs -----------------

  app.get('/api/network/status', async (_req: Request, res: Response) => {
    const llamaHealth = await checkLlamaHealth();
    const compHealth = await agentOrchestrator.checkCompanionHealth();
    const logs = sqliteDb.listOutboundNetworkLogs(100);
    res.json({
      mode: outboundNetworkController.getMode(),
      offlineByDefault: true,
      storageMode: 'sqlite',
      dbPath: sqliteDb.dbPath,
      searxngUrl: store.searxngUrl || '',
      searchProviders: getSearchProviderDiagnostics(store.searxngUrl),
      llamaEndpoint: llamaHealth.endpoint,
      llamaPort: llamaHealth.port,
      llamaRunning: llamaHealth.isHealthy,
      companionEndpoint: `http://${store.companionConfig.host}:${store.companionConfig.port}`,
      companionOnline: compHealth.online,
      companionReachable: compHealth.reachable,
      outboundLogs: logs,
      allowedCount: logs.filter(l => l.allowed).length,
      blockedCount: logs.filter(l => !l.allowed).length,
    });
  });

  app.post('/api/network/policy', (req: Request, res: Response) => {
    const rawMode = req.body?.mode;
    if (rawMode !== 'local_only' && rawMode !== 'deep_search' && rawMode !== 'offline_strict') {
      return res.status(400).json({ error: 'mode must be local_only, deep_search, or offline_strict.' });
    }
    store.networkPolicy = rawMode as NetworkPolicyMode;
    outboundNetworkController.setMode(rawMode as NetworkPolicyMode);
    saveStore(store);
    res.json({
      success: true,
      mode: outboundNetworkController.getMode(),
    });
  });

  app.post('/api/network/check-internet', async (_req: Request, res: Response) => {
    const targetUrl = 'https://duckduckgo.com';
    try {
      outboundNetworkController.assertAllowed({
        category: 'internet_check',
        url: targetUrl,
        method: 'HEAD',
      });
    } catch (err: any) {
      if (err instanceof NetworkPolicyBlockedError) {
        return res.status(403).json({
          online: false,
          blockedByPolicy: true,
          code: err.code,
          policyMode: err.policyMode,
          error: err.message,
        });
      }
      return res.status(403).json({ online: false, error: err.message });
    }

    try {
      const start = Date.now();
      const resp = await fetch(targetUrl, {
        method: 'HEAD',
        signal: AbortSignal.timeout(4000),
      });
      return res.json({
        online: resp.ok || resp.status < 500,
        statusCode: resp.status,
        latencyMs: Date.now() - start,
        checkedAt: Date.now(),
      });
    } catch (err: any) {
      return res.json({
        online: false,
        error: err?.message || 'Host has no external internet connectivity',
        checkedAt: Date.now(),
      });
    }
  });

  app.post('/api/network/logs/clear', (_req: Request, res: Response) => {
    outboundNetworkController.clearLogs();
    sqliteDb.clearOutboundNetworkLogs();
    res.json({ success: true });
  });

  // ----------------- Local Conversation History CRUD (SQLite) -----------------

  app.get('/api/conversations', (_req: Request, res: Response) => {
    res.json({ conversations: sqliteDb.listConversations(50) });
  });

  app.post('/api/conversations', (req: Request, res: Response) => {
    const { title, modelId } = req.body || {};
    const conv = sqliteDb.createConversation(title, modelId ?? store.activeModelId);
    res.status(201).json({ conversation: conv });
  });

  app.get('/api/conversations/:id', (req: Request, res: Response) => {
    const found = sqliteDb.getConversation(req.params.id);
    if (!found) return res.status(404).json({ error: 'Conversation not found' });
    res.json(found);
  });

  app.patch('/api/conversations/:id', (req: Request, res: Response) => {
    const ok = sqliteDb.renameConversation(req.params.id, String(req.body?.title || ''));
    if (!ok) return res.status(400).json({ error: 'Valid title and existing conversation required' });
    res.json({ success: true });
  });

  app.delete('/api/conversations/:id', (req: Request, res: Response) => {
    const deleted = sqliteDb.deleteConversation(req.params.id);
    res.json({ deleted });
  });

  // ----------------- Companion Script & Bundle Downloads -----------------

  app.get('/api/download/companion-script', (_req: Request, res: Response) => {
    const filePath = path.join(__dirname, 'local-agent', 'main.py');
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Disposition', 'attachment; filename="desktop_bridge.py"');
      res.setHeader('Content-Type', 'text/x-python');
      return res.sendFile(filePath);
    }
    res.status(404).send('Companion script not found');
  });

  app.get('/api/download/companion-bat', (_req: Request, res: Response) => {
    const filePath = path.join(__dirname, 'local-agent', 'start.bat');
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Disposition', 'attachment; filename="start.bat"');
      res.setHeader('Content-Type', 'application/x-bat');
      return res.sendFile(filePath);
    }
    res.status(404).send('start.bat not found');
  });

  app.get('/api/download/companion-sh', (_req: Request, res: Response) => {
    const filePath = path.join(__dirname, 'local-agent', 'start.sh');
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Disposition', 'attachment; filename="start.sh"');
      res.setHeader('Content-Type', 'application/x-sh');
      return res.sendFile(filePath);
    }
    res.status(404).send('start.sh not found');
  });

  // ----------------- Companion Health, Pairing & Proxy -----------------

  app.get('/api/companion/status', async (_req: Request, res: Response) => {
    const health = await agentOrchestrator.checkCompanionHealth();
    const tokenConfigured = Boolean(store.companionConfig.token);
    const maskedToken = maskSecretToken(store.companionConfig.token);
    const endpoint = `http://${store.companionConfig.host}:${store.companionConfig.port}`;

    if (health.online) {
      const data = health.details || {};
      const hasScreen = Boolean(data.has_screen_capture ?? true);
      const hasControl = Boolean(data.has_desktop_control ?? true);
      const screenPerm = store.permissions.screen;
      const screenGranted = store.sessionGrants.screen || screenPerm === 'allow_session';

      let screenStatus: string;
      if (!hasScreen) {
        screenStatus = 'Screen Unavailable';
      } else if (screenGranted) {
        screenStatus = 'Screen Available';
      } else {
        screenStatus = 'Screen Permission Required';
      }

      return res.json({
        online: true,
        reachable: true,
        authenticated: true,
        tokenConfigured,
        maskedToken,
        endpoint,
        latencyMs: health.latencyMs,
        companionStatus: 'Companion Connected',
        screenStatus,
        desktopControlStatus: hasControl ? 'Desktop Control Ready' : 'Desktop Control Unavailable',
        details: data,
      });
    }

    if (health.reachable && !health.authenticated) {
      return res.json({
        online: false,
        reachable: true,
        authenticated: false,
        tokenConfigured,
        maskedToken,
        endpoint,
        latencyMs: health.latencyMs,
        companionStatus: 'Companion Unpaired (Token Mismatch)',
        screenStatus: 'Authentication Required',
        desktopControlStatus: 'Authentication Required',
        details: health.details,
        message: 'Desktop companion is reachable on 127.0.0.1:8765, but token verification failed. Paste the active companion token to pair.',
      });
    }

    return res.json({
      online: false,
      reachable: false,
      authenticated: false,
      tokenConfigured,
      maskedToken,
      endpoint,
      companionStatus: 'Companion Offline',
      screenStatus: 'Screen Unavailable',
      desktopControlStatus: 'Desktop Control Unavailable',
      message: 'Local companion service is not reachable at 127.0.0.1:8765. Run local-agent/start.bat on your PC.',
      guide: 'Run ./local-agent/start.sh or local-agent/start.bat on your workstation.',
    });
  });

  app.post('/api/companion/pair', async (req: Request, res: Response) => {
    const { token, host, port } = req.body || {};
    const targetHost = typeof host === 'string' && host.trim() ? host.trim() : store.companionConfig.host;
    const targetPort = Number(port) || store.companionConfig.port;
    const candidateToken = typeof token === 'string' ? token.trim() : '';

    if (!candidateToken) {
      return res.status(400).json({ error: 'Pairing token is required.' });
    }

    store.companionConfig = { host: targetHost, port: targetPort, token: candidateToken };
    store.companionRevoked = false;
    agentOrchestrator.setCompanionConfig(store.companionConfig);
    try {
      atomicWriteFileSync(path.join(DATA_DIR, 'companion.secret'), candidateToken);
    } catch {}
    saveStore(store);

    const health = await agentOrchestrator.checkCompanionHealth();
    return res.json({
      success: health.online,
      reachable: health.reachable,
      authenticated: health.authenticated,
      maskedToken: maskSecretToken(candidateToken),
      endpoint: `http://${targetHost}:${targetPort}`,
      message: health.online
        ? 'Companion paired and authenticated successfully.'
        : health.reachable
        ? 'Token saved, but companion rejected authentication (check local-agent/config.json).'
        : 'Token saved. Start local-agent companion on port 8765 to complete verification.',
    });
  });

  app.post('/api/companion/regenerate', async (_req: Request, res: Response) => {
    const freshToken = generateSecureCompanionToken();
    store.companionConfig.token = freshToken;
    store.companionRevoked = false;
    agentOrchestrator.setCompanionConfig(store.companionConfig);
    try {
      fs.writeFileSync(path.join(DATA_DIR, 'companion.secret'), freshToken, { encoding: 'utf-8', mode: 0o600 });
    } catch {}
    saveStore(store);

    const health = await agentOrchestrator.checkCompanionHealth();
    res.json({
      success: true,
      online: health.online,
      reachable: health.reachable,
      authenticated: health.authenticated,
      tokenConfigured: true,
      maskedToken: maskSecretToken(freshToken),
      message: health.online
        ? 'Rotated cryptographic companion token and verified active session.'
        : 'Generated fresh 48-char cryptographic companion token in companion.secret.',
    });
  });

  app.post('/api/companion/revoke', (_req: Request, res: Response) => {
    store.companionConfig.token = '';
    store.companionRevoked = true;
    store.sessionGrants = {};
    agentOrchestrator.setCompanionConfig({ token: '' });
    agentOrchestrator.revokeAllSessionGrants();
    try {
      const secretPath = path.join(DATA_DIR, 'companion.secret');
      if (fs.existsSync(secretPath)) fs.unlinkSync(secretPath);
    } catch {}
    saveStore(store);
    res.json({
      success: true,
      online: false,
      authenticated: false,
      message: 'Companion pairing token and active session grants revoked.',
    });
  });

  // ----------------- Unified Local Runtime & Deep Search Settings -----------------

  app.get('/api/settings', (_req: Request, res: Response) => {
    const detectedBinary = findLlamaServerBinary();
    res.json({
      llamaServerPort: getLlamaPort(),
      customLlamaBinaryPath: store.customLlamaBinaryPath || '',
      detectedLlamaBinary: detectedBinary,
      expectedBinaryName: process.platform === 'win32' ? 'llama-server.exe' : 'llama-server',
      dataDir: DATA_DIR,
      modelsDir: downloadManager.getModelsDir(),
      customModelsDir: store.customModelsDir || '',
      companionTokenConfigured: Boolean(store.companionConfig.token),
      companionMaskedToken: maskSecretToken(store.companionConfig.token),
      searxngUrl: store.searxngUrl || '',
      searchProviders: getSearchProviderDiagnostics(store.searxngUrl),
      setupCompleted: Boolean(store.setupCompleted),
      networkPolicy: outboundNetworkController.getMode(),
      modelRoles: store.modelRoles || {},
      storageMode: 'sqlite',
      dbPath: sqliteDb.dbPath,
      platform: process.platform,
    });
  });

  app.post('/api/settings', (req: Request, res: Response) => {
    const {
      llamaServerPort,
      customLlamaBinaryPath,
      customModelsDir,
      searxngUrl,
      setupCompleted,
      modelRoles,
    } = req.body || {};

    if (llamaServerPort !== undefined) {
      const parsedPort = Number(llamaServerPort);
      if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
        return res.status(400).json({ error: 'llama-server port must be an integer between 1024 and 65535.' });
      }
      store.llamaServerPort = parsedPort;
      store.providers = store.providers.map(p =>
        p.type === 'llamacpp' ? { ...p, endpoint: `http://127.0.0.1:${parsedPort}` } : p
      );
    }

    if (customLlamaBinaryPath !== undefined) {
      const trimmedBin = String(customLlamaBinaryPath || '').trim();
      if (!trimmedBin) {
        store.customLlamaBinaryPath = undefined;
      } else {
        const resolvedBin = path.resolve(trimmedBin);
        if (!fs.existsSync(resolvedBin) || !fs.statSync(resolvedBin).isFile()) {
          return res.status(400).json({ error: `Selected binary not found on disk: ${resolvedBin}` });
        }
        store.customLlamaBinaryPath = resolvedBin;
      }
    }

    if (customModelsDir !== undefined) {
      const trimmedDir = String(customModelsDir || '').trim();
      store.customModelsDir = trimmedDir ? path.resolve(trimmedDir.replace(/^~/, os.homedir())) : undefined;
    }

    if (searxngUrl !== undefined) {
      const check = validateSearxngUrl(String(searxngUrl || ''));
      if (!check.valid) {
        return res.status(400).json({ error: check.reason || 'Invalid SearXNG URL.' });
      }
      store.searxngUrl = check.normalizedUrl || undefined;
    }

    if (typeof setupCompleted === 'boolean') {
      store.setupCompleted = setupCompleted;
    }

    if (modelRoles && typeof modelRoles === 'object') {
      store.modelRoles = {
        ...(store.modelRoles || {}),
        ...(modelRoles.chatModelId !== undefined ? { chatModelId: modelRoles.chatModelId || undefined } : {}),
        ...(modelRoles.codingModelId !== undefined ? { codingModelId: modelRoles.codingModelId || undefined } : {}),
        ...(modelRoles.visionModelId !== undefined ? { visionModelId: modelRoles.visionModelId || undefined } : {}),
      };
    }

    saveStore(store);

    return res.json({
      success: true,
      llamaServerPort: getLlamaPort(),
      customLlamaBinaryPath: store.customLlamaBinaryPath || '',
      detectedLlamaBinary: findLlamaServerBinary(),
      dataDir: DATA_DIR,
      customModelsDir: store.customModelsDir || '',
      searxngUrl: store.searxngUrl || '',
      searchProviders: getSearchProviderDiagnostics(store.searxngUrl),
      setupCompleted: Boolean(store.setupCompleted),
      networkPolicy: outboundNetworkController.getMode(),
      modelRoles: store.modelRoles || {},
    });
  });

  app.post('/api/settings/llama-binary/detect', (_req: Request, res: Response) => {
    store.customLlamaBinaryPath = undefined;
    saveStore(store);
    const detected = findLlamaServerBinary();
    res.json({
      detectedLlamaBinary: detected,
      platform: process.platform,
      expectedBinaryName: process.platform === 'win32' ? 'llama-server.exe' : 'llama-server',
    });
  });

  app.post('/api/companion/proxy', async (req: Request, res: Response) => {
    const { endpoint, method = 'GET', body } = req.body;
    const safePath = String(endpoint || '').startsWith('/') ? String(endpoint) : `/${String(endpoint || '')}`;
    const companionUrl = `http://${store.companionConfig.host}:${store.companionConfig.port}${safePath}`;
    try {
      const response = await fetch(companionUrl, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-OmniDesk-Token': store.companionConfig.token,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      res.status(response.status).json(data);
    } catch (e: any) {
      res.status(502).json({
        error: 'Companion communication failed',
        details: e.message || String(e),
      });
    }
  });

  // ----------------- Desktop Awareness & Windows Context (NO FAKE DATA) -----------------

  app.get('/api/context/active', async (_req: Request, res: Response) => {
    const health = await agentOrchestrator.checkCompanionHealth();
    if (health.online) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 1200);
        const resp = await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/context/active`, {
          headers: { 'X-OmniDesk-Token': store.companionConfig.token },
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (resp.ok) {
          const data: any = await resp.json();
          return res.json({
            available: Boolean(data.window_title),
            companion_online: true,
            active_window_title: data.window_title || null,
            active_process_name: data.app_name || null,
            active_pid: data.pid ?? null,
            work_mode: data.work_mode || 'General Computer Usage',
            detected_apps: data.app_name ? [data.app_name] : [],
            suggested_skills: data.detected_context ? [data.detected_context] : [],
            timestamp: Date.now() / 1000,
          });
        }
      } catch {}
    }

    // Honest offline/unavailable payload (never fabricates desktop apps or window titles)
    res.json({
      available: false,
      companion_online: false,
      active_window_title: null,
      active_process_name: null,
      active_pid: null,
      work_mode: 'General Computer Usage',
      detected_apps: [],
      suggested_skills: [],
      timestamp: Date.now() / 1000,
      message: health.reachable && !health.authenticated
        ? 'Desktop companion requires valid pairing token before reading active windows.'
        : 'Desktop companion is offline (127.0.0.1:8765). Connect companion to observe real foreground applications.',
    });
  });

  app.post('/api/applications/launch', async (req: Request, res: Response) => {
    const { app_name, args = [], target_path } = req.body;
    const health = await agentOrchestrator.checkCompanionHealth();
    if (!health.online) {
      return res.status(503).json({
        error: 'CompanionOfflineError',
        status: 'offline',
        app_name,
        message: `Physical process launch of '${app_name}' requires connecting & pairing the desktop companion.`,
      });
    }
    try {
      const resp = await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/applications/launch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OmniDesk-Token': store.companionConfig.token,
        },
        body: JSON.stringify({ app_name, args, target_path }),
      });
      const data = await resp.json();
      return res.status(resp.status).json(data);
    } catch {
      return res.status(503).json({
        error: 'CompanionOfflineError',
        status: 'offline',
        app_name,
        message: `Physical process launch of '${app_name}' requires running the desktop companion on your computer.`,
      });
    }
  });

  app.post('/api/windows/action', async (req: Request, res: Response) => {
    const { action, window_title } = req.body;
    const health = await agentOrchestrator.checkCompanionHealth();
    if (!health.online) {
      return res.status(503).json({
        error: 'CompanionOfflineError',
        status: 'offline',
        action,
        message: `Window management action '${action}' requires a paired desktop companion on Windows.`,
      });
    }
    try {
      const resp = await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/windows/action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OmniDesk-Token': store.companionConfig.token,
        },
        body: JSON.stringify({ action, window_title }),
      });
      const data = await resp.json();
      return res.status(resp.status).json(data);
    } catch {
      return res.status(503).json({
        error: 'CompanionOfflineError',
        status: 'offline',
        action,
        message: `Window management action '${action}' requires running the desktop companion on Windows.`,
      });
    }
  });

  // Wire auto-registration when downloads finish
  downloadManager.setOnModelCompleted((modelInfo) => {
    const existing = store.models.find(m => m.id === modelInfo.id || m.filePath === modelInfo.filePath);
    if (!existing) {
      store.models.push(modelInfo);
      if (!store.activeModelId) {
        store.activeModelId = modelInfo.id;
      }
      saveStore(store);
      addLlamaLog(`Downloaded model "${modelInfo.name}" auto-registered into catalog.`);
    }
  });

  // ----------------- Hugging Face Discovery & Downloads -----------------

  app.get('/api/models/huggingface/search', async (req: Request, res: Response) => {
    const q = (req.query.q as string) || '';
    const category = (req.query.category as string) || 'all';
    const architecture = (req.query.architecture as string) || '';
    const quantization = (req.query.quantization as string) || '';
    const sort = (req.query.sort as string) || 'downloads';
    const limit = parseInt(req.query.limit as string, 10) || 18;

    let searchQuery = q.trim();
    if (architecture && !searchQuery.toLowerCase().includes(architecture.toLowerCase())) {
      searchQuery = `${searchQuery} ${architecture}`.trim();
    }
    if (quantization && !searchQuery.toUpperCase().includes(quantization.toUpperCase())) {
      searchQuery = `${searchQuery} ${quantization}`.trim();
    }
    if (!searchQuery) searchQuery = 'gguf';

    let categoryFilter = '';
    if (category === 'coding') categoryFilter = '&pipeline_tag=text-generation';
    else if (category === 'vision') categoryFilter = '&pipeline_tag=image-text-to-text';
    else if (category === 'reasoning') categoryFilter = '&pipeline_tag=text-generation';
    else if (category === 'embedding') categoryFilter = '&pipeline_tag=feature-extraction';

    const hfUrl = `https://huggingface.co/api/models?search=${encodeURIComponent(searchQuery)}&filter=gguf${categoryFilter}&sort=${encodeURIComponent(sort)}&direction=-1&limit=${limit}&full=true`;

    try {
      outboundNetworkController.assertAllowed({
        category: 'model_discovery',
        url: hfUrl,
        method: 'GET',
      });
    } catch (err: any) {
      if (err instanceof NetworkPolicyBlockedError) {
        return res.status(403).json({
          error: err.message,
          code: err.code,
          policyMode: err.policyMode,
          offlineBlocked: true,
        });
      }
      return res.status(403).json({ error: err.message, offlineBlocked: true });
    }

    try {
      const hfResp = await fetch(hfUrl, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'OmniDesk-AI/2.1' },
      });
      if (hfResp.ok) {
        const data = await hfResp.json();
        return res.json({
          query: q,
          category,
          count: data.length,
          models: data.map((m: any) => ({
            id: m.id,
            author: m.author || m.id.split('/')[0],
            downloads: m.downloads || 0,
            likes: m.likes || 0,
            lastModified: m.lastModified,
            tags: m.tags || [],
            pipeline_tag: m.pipeline_tag,
            description: m.cardData?.description || `${m.id} GGUF quantized model repository for llama.cpp`,
          })),
        });
      }
    } catch (err: any) {
      console.warn('[HuggingFace search error]', err.message);
    }

    res.json({
      query: q,
      offlineCatalog: true,
      count: 6,
      models: [
        { id: 'Qwen/Qwen2.5-3B-Instruct-GGUF', author: 'Qwen', downloads: 210000, likes: 1650, tags: ['8gb-friendly', 'gguf', 'llama-cpp'], description: 'Balanced 3B Q4_K_M (~2.1 GB) recommended for 8GB RAM laptops.' },
        { id: 'Qwen/Qwen2.5-Coder-3B-Instruct-GGUF', author: 'Qwen', downloads: 145000, likes: 1200, tags: ['code', '8gb-friendly', 'gguf'], description: 'Fast local coding model tailored for 8GB RAM systems.' },
        { id: 'bartowski/Llama-3.2-3B-Instruct-GGUF', author: 'bartowski', downloads: 390000, likes: 2400, tags: ['text-generation', '8gb-friendly', 'gguf'], description: 'Meta compact 3B assistant model ideal for 8GB workstations.' },
        { id: 'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF', author: 'Qwen', downloads: 354000, likes: 2100, tags: ['code', 'gguf', 'llama-cpp'], description: '7B coding assistant (use Q3_K_M on 8GB RAM or Q4_K_M on 16GB+).' },
        { id: 'bartowski/SmolLM2-1.7B-Instruct-GGUF', author: 'bartowski', downloads: 120000, likes: 850, tags: ['small', 'fast', 'gguf'], description: 'Ultra-lightweight 1.7B model (~1.1 GB) for rapid local responses.' },
        { id: 'Qwen/Qwen2-VL-7B-Instruct-GGUF', author: 'Qwen', downloads: 88000, likes: 950, tags: ['vision', 'multimodal', 'gguf'], description: 'Vision-language model for screenshot inspection (requires 12GB+ RAM).' },
      ],
    });
  });

  app.get('/api/models/huggingface/tree', async (req: Request, res: Response) => {
    const repoId = (req.query.repo_id as string) || '';
    if (!repoId) return res.status(400).json({ error: 'repo_id is required' });

    const treeUrl = `https://huggingface.co/api/models/${encodeURIComponent(repoId)}/tree/main`;
    try {
      outboundNetworkController.assertAllowed({
        category: 'model_discovery',
        url: treeUrl,
        method: 'GET',
      });
    } catch (err: any) {
      if (err instanceof NetworkPolicyBlockedError) {
        return res.status(403).json({
          error: err.message,
          code: err.code,
          policyMode: err.policyMode,
        });
      }
      return res.status(403).json({ error: err.message });
    }

    try {
      const hfResp = await fetch(treeUrl, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'OmniDesk-AI/2.1' },
      });

      if (hfResp.ok) {
        const files = await hfResp.json();
        if (Array.isArray(files)) {
          const quantOrder = ['Q4_K_M', 'Q5_K_M', 'Q8_0', 'Q6_K', 'Q4_K_S', 'Q3_K_M', 'Q2_K', 'BF16', 'F16'];
          const ggufFiles = files
            .filter((f: any) => f.type === 'file' && f.path && f.path.toLowerCase().endsWith('.gguf'))
            .map((f: any) => {
              const filename = f.path;
              const sizeBytes = f.size || 0;
              const sizeGb = Math.round((sizeBytes / (1024 ** 3)) * 100) / 100;
              const sizeMb = Math.round((sizeBytes / (1024 ** 2)) * 10) / 10;

              let detectedQuant = 'GGUF';
              for (const q of quantOrder) {
                if (filename.toUpperCase().includes(q)) {
                  detectedQuant = q;
                  break;
                }
              }

              return {
                filename,
                sizeBytes,
                sizeGb,
                sizeMb,
                quantization: detectedQuant,
                downloadUrl: `https://huggingface.co/${repoId}/resolve/main/${filename}`,
              };
            });

          return res.json({ repoId, count: ggufFiles.length, files: ggufFiles });
        }
      }
      return res.status(hfResp.status).json({ error: `Hugging Face tree lookup failed: HTTP ${hfResp.status}` });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Tree fetch failed' });
    }
  });

  app.post('/api/models/validate-path', (req: Request, res: Response) => {
    let { filePath, copyToLibrary = false, customName } = req.body || {};
    if (!filePath || typeof filePath !== 'string') return res.status(400).json({ valid: false, error: 'File path is required.' });
    filePath = filePath.trim().replace(/^["']|["']$/g, '');

    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return res.status(404).json({ valid: false, error: `File not found on disk at: ${resolved}` });
    }
    if (!resolved.toLowerCase().endsWith('.gguf')) {
      return res.status(400).json({ valid: false, error: 'Only .gguf model files are supported.' });
    }

    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      return res.status(400).json({ valid: false, error: `Path is not a regular file: ${resolved}` });
    }

    try {
      const fd = fs.openSync(resolved, 'r');
      const headerBuf = Buffer.alloc(Math.min(stat.size, 65536));
      fs.readSync(fd, headerBuf, 0, headerBuf.length, 0);
      fs.closeSync(fd);

      let parsed: any = parseGGUFHeader(headerBuf, path.basename(resolved), resolved, stat.size);
      if (!parsed) {
        // Fallback: allow .gguf files even if header parsing failed (still usable by llama-server in many cases)
        const sizeGb = Math.round((stat.size / (1024 ** 3)) * 100) / 100;
        parsed = {
          id: `model_${Date.now()}`,
          name: path.basename(resolved).replace(/\.gguf$/i, ''),
          filePath: resolved,
          fileSizeBytes: stat.size,
          sizeGb,
          architecture: 'Unknown GGUF',
          quantization: 'Unknown',
          contextLength: 4096,
          gpuLayers: 0,
          cpuThreads: 8,
          temperature: 0.7,
          topP: 0.9,
          topK: 40,
          repeatPenalty: 1.1,
          isLoaded: false,
          isDefault: false,
          supportsNativeToolCalls: false,
          promptTemplate: 'llama-3',
          isTestFixture: false,
          isRunnable: true,
        };
      }

      let finalPath = resolved;
      let copied = false;
      if (copyToLibrary) {
        const dest = path.join(downloadManager.getModelsDir(), path.basename(resolved));
        if (dest !== resolved) {
          fs.copyFileSync(resolved, dest);
          finalPath = dest;
          copied = true;
        }
      }

      if (customName && customName.trim()) {
        parsed.name = customName.trim();
      }
      parsed.filePath = finalPath;

      return res.json({
        valid: true,
        modelInfo: parsed,
        sizeBytes: stat.size,
        sizeGb: parsed.sizeGb,
        resolvedPath: finalPath,
        copiedToLibrary: copied,
        originalPreserved: true,
      });
    } catch (err: any) {
      return res.status(500).json({ valid: false, error: `Error reading file: ${err.message}` });
    }
  });

  // ----------------- Download Manager -----------------

  app.post('/api/models/downloads/start', async (req: Request, res: Response) => {
    const { repoId, filename, downloadUrl, targetDir } = req.body;
    if (!repoId || !filename) return res.status(400).json({ error: 'repoId and filename are required.' });
    try {
      const job = await downloadManager.startDownload({ repoId, filename, downloadUrl, targetDir });
      res.json({ status: 'started', job });
    } catch (err: any) {
      if (err instanceof NetworkPolicyBlockedError) {
        return res.status(403).json({ error: err.message, code: err.code, policyMode: err.policyMode });
      }
      res.status(500).json({ error: err.message || 'Failed to start download' });
    }
  });

  app.get('/api/models/downloads', (_req: Request, res: Response) => {
    res.json({ jobs: downloadManager.getJobs(), modelsDir: downloadManager.getModelsDir() });
  });

  app.post('/api/models/downloads/:id/pause', (req: Request, res: Response) => {
    res.json({ success: downloadManager.pauseDownload(req.params.id), id: req.params.id });
  });

  app.post('/api/models/downloads/:id/resume', (req: Request, res: Response) => {
    try {
      res.json({ success: downloadManager.resumeDownload(req.params.id), id: req.params.id });
    } catch (err: any) {
      if (err instanceof NetworkPolicyBlockedError) {
        return res.status(403).json({ error: err.message, code: err.code, policyMode: err.policyMode });
      }
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/models/downloads/:id/cancel', (req: Request, res: Response) => {
    res.json({ success: downloadManager.cancelDownload(req.params.id), id: req.params.id });
  });

  app.post('/api/models/downloads/:id/retry', (req: Request, res: Response) => {
    try {
      res.json({ success: downloadManager.retryDownload(req.params.id), id: req.params.id });
    } catch (err: any) {
      if (err instanceof NetworkPolicyBlockedError) {
        return res.status(403).json({ error: err.message, code: err.code, policyMode: err.policyMode });
      }
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/models/llama/configure', (req: Request, res: Response) => {
    const { binaryPath } = req.body;
    if (binaryPath && typeof binaryPath === 'string') {
      const resolved = path.resolve(binaryPath);
      if (fs.existsSync(resolved)) {
        store.customLlamaBinaryPath = resolved;
        saveStore(store);
        addLlamaLog(`Configured custom llama-server binary at: ${resolved}`);
        return res.json({ status: 'configured', binaryPath: resolved, exists: true });
      }
      return res.status(400).json({ error: `Binary does not exist on disk at: ${resolved}` });
    }
    store.customLlamaBinaryPath = undefined;
    saveStore(store);
    res.json({ status: 'reset_to_default' });
  });

  // ----------------- Models CRUD, 8GB Budget Check & Supervisor -----------------

  app.get('/api/models', async (_req: Request, res: Response) => {
    const llamaHealth = await checkLlamaHealth();
    const llamaRunning = llamaHealth.isHealthy;

    store.models.forEach(m => {
      m.isLoaded = Boolean(llamaRunning && m.id === (llamaActiveModelId || store.activeModelId));
    });

    res.json({
      models: store.models,
      activeModelId: store.activeModelId,
      activeModel: store.models.find(m => m.id === store.activeModelId) || store.models[0] || null,
      llamaRunning,
      llamaPort: getLlamaPort(),
      supervisorState: llamaRunning ? 'ready' : llamaSupervisorState,
    });
  });

  app.get('/api/models/capabilities/recommendations', async (_req: Request, res: Response) => {
    try {
      const mem = await si.mem();
      const cpu = await si.cpu();
      const graphics = await si.graphics();
      const gpu = graphics.controllers[0];

      const totalRamGb = mem.total / (1024 ** 3);
      const freeRamGb = mem.available / (1024 ** 3);
      const vramGb = gpu ? (Number(gpu.vram || gpu.vramDynamic || 0)) / 1024 : 0;

      const assessment = assessHardwareCompatibility({
        totalRamGb,
        freeRamGb,
        gpuVramGb: vramGb,
        hasGpu: Boolean(gpu),
        cpuThreads: cpu.cores,
        platform: process.platform,
      });

      res.json({
        hardware: {
          totalRamGb: Math.round(totalRamGb * 10) / 10,
          freeRamGb: Math.round(freeRamGb * 10) / 10,
          cpuThreads: cpu.cores,
          cpuModel: `${cpu.manufacturer} ${cpu.brand}`,
          gpuModel: gpu?.model || 'Generic / Integrated',
          vramGb: Math.round(vramGb * 10) / 10,
          platform: process.platform,
        },
        ...assessment,
      });
    } catch {
      const totalRamGb = os.totalmem() / (1024 ** 3);
      const freeRamGb = os.freemem() / (1024 ** 3);
      res.json({
        hardware: {
          totalRamGb: Math.round(totalRamGb * 10) / 10,
          freeRamGb: Math.round(freeRamGb * 10) / 10,
          platform: process.platform,
        },
        ...assessHardwareCompatibility({
          totalRamGb,
          freeRamGb,
          gpuVramGb: 0,
          hasGpu: false,
          cpuThreads: os.cpus().length,
          platform: process.platform,
        }),
      });
    }
  });

  app.post('/api/models/import', async (req: Request, res: Response) => {
    let { filePath, copyToLibrary = false, customName } = req.body || {};
    if (!filePath || typeof filePath !== 'string') return res.status(400).json({ error: 'filePath is required' });
    filePath = filePath.trim().replace(/^["']|["']$/g, '');
    if (!filePath.toLowerCase().endsWith('.gguf')) return res.status(400).json({ error: 'Only .gguf model files are supported.' });

    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) return res.status(404).json({ error: `File not found: ${resolved}` });

    try {
      const stat = fs.statSync(resolved);
      const fd = fs.openSync(resolved, 'r');
      const headerBuf = Buffer.alloc(Math.min(stat.size, 65536));
      fs.readSync(fd, headerBuf, 0, headerBuf.length, 0);
      fs.closeSync(fd);

      let parsed: any = parseGGUFHeader(headerBuf, path.basename(resolved), resolved, stat.size);
      if (!parsed) {
        const sizeGb = Math.round((stat.size / (1024 ** 3)) * 100) / 100;
        parsed = {
          id: `model_${Date.now()}`,
          name: path.basename(resolved).replace(/\.gguf$/i, ''),
          filePath: resolved,
          fileSizeBytes: stat.size,
          sizeGb,
          architecture: 'Unknown GGUF',
          quantization: 'Unknown',
          contextLength: 4096,
          gpuLayers: 0,
          cpuThreads: 8,
          temperature: 0.7,
          topP: 0.9,
          topK: 40,
          repeatPenalty: 1.1,
          isLoaded: false,
          isDefault: false,
          supportsNativeToolCalls: false,
          promptTemplate: 'llama-3',
          isTestFixture: false,
          isRunnable: true,
        };
      }

      let finalPath = resolved;
      if (copyToLibrary) {
        const dest = path.join(downloadManager.getModelsDir(), path.basename(resolved));
        if (dest !== resolved) {
          fs.copyFileSync(resolved, dest);
          finalPath = dest;
        }
      }

      const newModel: GGUFModelInfo = {
        ...parsed,
        id: `model_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name: customName || parsed.name,
        filePath: finalPath,
        isLoaded: false,
        isDefault: store.models.length === 0,
      };

      store.models.push(newModel);
      // Make explicitly imported model active so the app actually uses it.
      store.activeModelId = newModel.id;
      saveStore(store);
      res.json({ status: 'imported', model: newModel, activeModelId: store.activeModelId });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/models', (req: Request, res: Response) => {
    const body = req.body || {};
    if (typeof body.filePath === 'string') body.filePath = body.filePath.trim().replace(/^["']|["']$/g, '');
    const {
      name,
      filePath,
      fileSizeBytes = 0,
      sizeGb = 0,
      architecture = 'Custom Llama',
      quantization = 'Q4_K_M',
      contextLength = 4096,
      gpuLayers = 0,
      cpuThreads = 8,
      temperature = 0.7,
      topP = 0.9,
      topK = 40,
      repeatPenalty = 1.1,
      promptTemplate = 'llama-3',
      supportsNativeToolCalls,
      mmprojPath,
      isDefault = false,
      copyToLibrary = false,
    } = req.body;

    if (!name || !filePath) {
      return res.status(400).json({ error: 'Name and filePath are required.' });
    }
    if (typeof filePath !== 'string' || !filePath.toLowerCase().endsWith('.gguf')) {
      return res.status(400).json({ error: 'Only .gguf model files are supported.' });
    }

    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return res.status(404).json({ error: `Model file does not exist on disk: ${resolved}` });
    }

    const stat = fs.statSync(resolved);
    let parsed: GGUFModelInfo | null = null;
    try {
      const fd = fs.openSync(resolved, 'r');
      const headerBuf = Buffer.alloc(Math.min(stat.size, 65536));
      fs.readSync(fd, headerBuf, 0, headerBuf.length, 0);
      fs.closeSync(fd);
      parsed = parseGGUFHeader(headerBuf, path.basename(resolved), resolved, stat.size);
    } catch {}

    let finalFilePath = resolved;
    if (copyToLibrary) {
      const dest = path.join(downloadManager.getModelsDir(), path.basename(resolved));
      if (dest !== resolved) {
        fs.copyFileSync(resolved, dest);
        finalFilePath = dest;
      }
    }

    const resolvedMmproj = typeof mmprojPath === 'string' && mmprojPath.trim() ? path.resolve(mmprojPath.trim()) : undefined;
    if (resolvedMmproj && (!fs.existsSync(resolvedMmproj) || !fs.statSync(resolvedMmproj).isFile())) {
      return res.status(400).json({ error: `mmproj file does not exist on disk: ${resolvedMmproj}` });
    }

    const candidateModel: Partial<GGUFModelInfo> = {
      name: name.trim(),
      architecture: parsed?.architecture ?? architecture,
      promptTemplate: parsed?.promptTemplate || promptTemplate || 'llama-3',
      parameterSizeB: parsed?.parameterSizeB,
      sizeGb: parsed?.sizeGb ?? (Math.round((stat.size / (1024 ** 3)) * 100) / 100 || sizeGb),
      kvMetadata: parsed?.kvMetadata,
    };
    const toolCap = detectModelToolCapability(candidateModel);

    const newModel: GGUFModelInfo = {
      id: `model_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: name.trim(),
      filePath: finalFilePath,
      fileSizeBytes: parsed?.fileSizeBytes ?? stat.size ?? fileSizeBytes,
      sizeGb: candidateModel.sizeGb as number,
      architecture: candidateModel.architecture as string,
      quantization: parsed?.quantization ?? quantization,
      contextLength: parseInt(contextLength, 10) || 4096,
      gpuLayers: parseInt(gpuLayers, 10) || 0,
      cpuThreads: parseInt(cpuThreads, 10) || 8,
      temperature: parseFloat(temperature) || 0.7,
      topP: parseFloat(topP) || 0.9,
      topK: parseInt(topK, 10) || 40,
      repeatPenalty: parseFloat(repeatPenalty) || 1.1,
      isLoaded: false,
      isDefault: Boolean(isDefault),
      supportsNativeToolCalls:
        typeof supportsNativeToolCalls === 'boolean'
          ? supportsNativeToolCalls
          : toolCap.supportsNativeToolCalls,
      supportsVision: Boolean(parsed?.supportsVision || resolvedMmproj),
      mmprojPath: resolvedMmproj,
      promptTemplate: candidateModel.promptTemplate as GGUFModelInfo['promptTemplate'],
      isTestFixture: parsed?.isTestFixture,
      isRunnable: parsed?.isRunnable,
      blockCount: parsed?.blockCount,
      parameterSizeB: parsed?.parameterSizeB,
      kvMetadata: parsed?.kvMetadata,
    };

    if (newModel.isDefault) {
      store.models.forEach(m => (m.isDefault = false));
    }

    // When a user explicitly registers a model, make it the active selection so chat/agent uses it.
    store.activeModelId = newModel.id;
    if (store.models.length === 0) {
      newModel.isDefault = true;
    }

    store.models.push(newModel);
    saveStore(store);

    res.status(201).json({ status: 'registered', model: newModel, preservedOriginal: true, activeModelId: store.activeModelId });
  });

  app.patch('/api/models/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const model = store.models.find(m => m.id === id);
    if (!model) {
      return res.status(404).json({ error: 'Model not found' });
    }

    const allowedFields: Array<keyof GGUFModelInfo> = [
      'name',
      'contextLength',
      'gpuLayers',
      'cpuThreads',
      'temperature',
      'topP',
      'topK',
      'repeatPenalty',
      'promptTemplate',
      'supportsNativeToolCalls',
      'supportsVision',
      'mmprojPath',
    ];

    for (const key of allowedFields) {
      if (req.body[key] !== undefined) {
        if (key === 'mmprojPath') {
          const val = String(req.body.mmprojPath || '').trim();
          if (val) {
            const resolvedMm = path.resolve(val);
            if (!fs.existsSync(resolvedMm) || !fs.statSync(resolvedMm).isFile()) {
              return res.status(400).json({ error: `mmproj file not found on disk: ${resolvedMm}` });
            }
            model.mmprojPath = resolvedMm;
            model.supportsVision = true;
          } else {
            model.mmprojPath = undefined;
          }
        } else {
          (model as any)[key] = req.body[key];
        }
      }
    }

    if (req.body.isDefault === true) {
      store.models.forEach(m => (m.isDefault = m.id === id));
      store.activeModelId = id;
    }

    saveStore(store);
    res.json({ status: 'updated', model });
  });

  app.delete('/api/models/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const deleteFile = req.query.deleteFile === 'true';
    const target = store.models.find(m => m.id === id);
    if (!target) {
      return res.status(404).json({ error: 'Model not found' });
    }

    let deletedFromDisk = false;
    let fileNotice = 'Original GGUF file on disk untouched.';

    if (deleteFile) {
      if (downloadManager.isPathInsideManagedModelsDir(target.filePath)) {
        try {
          if (fs.existsSync(target.filePath)) {
            fs.unlinkSync(target.filePath);
            deletedFromDisk = true;
            fileNotice = `Deleted managed model file: ${target.filePath}`;
          }
        } catch (err: any) {
          return res.status(500).json({ error: `Failed to delete file: ${err.message}` });
        }
      } else {
        return res.status(403).json({
          error: 'Safety guard: deleteFile=true is only allowed for files inside OmniDesk managed models directory.',
        });
      }
    }

    store.models = store.models.filter(m => m.id !== id);
    if (store.activeModelId === id) {
      store.activeModelId = store.models[0]?.id || null;
    }
    saveStore(store);
    res.json({
      status: deletedFromDisk ? 'deleted' : 'unregistered',
      deletedFromDisk,
      message: `Model removed from catalog (${fileNotice})`,
      removed: true,
    });
  });

  app.post('/api/models/scan', (req: Request, res: Response) => {
    const customDir = req.body.dirPath ? path.resolve(req.body.dirPath) : null;
    const dirsToScan = [
      path.join(__dirname, 'src', 'models'),
      downloadManager.getModelsDir(),
      store.customModelsDir,
      customDir,
      path.join(os.homedir(), 'models'),
    ].filter(Boolean) as string[];

    let newlyFound = 0;
    for (const d of dirsToScan) {
      const models = scanLocalGGUFDirectory(d);
      for (const m of models) {
        const existing = store.models.find(old => old.id === m.id || old.filePath === m.filePath);
        if (!existing) {
          store.models.push(m);
          newlyFound++;
        } else {
          existing.filePath = m.filePath;
          existing.fileSizeBytes = m.fileSizeBytes;
          existing.sizeGb = m.sizeGb;
          existing.quantization = m.quantization;
          existing.architecture = m.architecture;
          existing.promptTemplate = m.promptTemplate;
          existing.isTestFixture = m.isTestFixture;
          existing.isRunnable = m.isRunnable;
          existing.supportsVision = m.supportsVision;
          existing.blockCount = m.blockCount;
          existing.parameterSizeB = m.parameterSizeB;
        }
      }
    }
    if (!store.activeModelId && store.models.length > 0) {
      store.activeModelId = (store.models.find(m => !/mmproj/i.test(m.name||'')) || store.models[0]).id;
    }
    saveStore(store);

    res.json({
      status: 'scanned',
      count: store.models.length,
      newlyFound,
      models: store.models,
      activeModelId: store.activeModelId,
    });
  });

  app.get('/api/models/scan', (_req: Request, res: Response) => {
    const modelsDir = path.join(__dirname, 'src', 'models');
    res.json({
      directory: modelsDir,
      managedDirectory: downloadManager.getModelsDir(),
      models: scanLocalGGUFDirectory(modelsDir),
    });
  });

  // ----------------- Model Roles (Single-Slot Auto-Swap for 8GB RAM) -----------------

  app.get('/api/models/roles', (_req: Request, res: Response) => {
    res.json({
      modelRoles: store.modelRoles || {},
      activeModelId: store.activeModelId,
    });
  });

  app.post('/api/models/roles', async (req: Request, res: Response) => {
    const { chatModelId, codingModelId, visionModelId, activateRole } = req.body || {};
    const nextRoles = {
      ...(store.modelRoles || {}),
      ...(chatModelId !== undefined ? { chatModelId: chatModelId || undefined } : {}),
      ...(codingModelId !== undefined ? { codingModelId: codingModelId || undefined } : {}),
      ...(visionModelId !== undefined ? { visionModelId: visionModelId || undefined } : {}),
    };
    store.modelRoles = nextRoles;
    saveStore(store);

    let switchedToModelId: string | null = null;
    let llamaLoaded = false;

    if (activateRole === 'chat' || activateRole === 'coding' || activateRole === 'vision') {
      const targetId =
        activateRole === 'chat'
          ? nextRoles.chatModelId
          : activateRole === 'coding'
          ? nextRoles.codingModelId
          : nextRoles.visionModelId;
      const targetModel = store.models.find(m => m.id === targetId);
      if (targetModel) {
        switchedToModelId = targetModel.id;
        store.activeModelId = targetModel.id;
        if (!/mmproj/i.test(targetModel.name || '') && !/mmproj/i.test(path.basename(targetModel.filePath || ''))) {
          llamaLoaded = await startLlamaServerForModel(targetModel);
        }
        saveStore(store);
      }
    }

    res.json({
      success: true,
      modelRoles: store.modelRoles,
      activeModelId: store.activeModelId,
      switchedToModelId,
      llamaLoaded,
    });
  });

  // ----------------- Model Supervisor & Lifecycle (8GB RAM Guard + Single Authoritative Port 8089) -----------------

  app.get('/api/models/supervisor/status', async (_req: Request, res: Response) => {
    const llamaHealth = await checkLlamaHealth();
    res.json({
      supervisor: 'omnidesk-node-host',
      isRunning: llamaHealth.isHealthy,
      state: llamaHealth.isHealthy ? 'ready' : llamaSupervisorState,
      activeModelId: llamaActiveModelId || store.activeModelId,
      servedModel: llamaHealth.servedModel || null,
      binaryPath: findLlamaServerBinary(),
      pid: llamaProcess?.pid || null,
      port: getLlamaPort(),
      logs: llamaProcessLogs.slice(-40),
    });
  });

  app.post('/api/models/:id/load', async (req: Request, res: Response) => {
    const { id } = req.params;
    const force = Boolean(req.body?.force);
    const model = store.models.find(m => m.id === id);
    if (!model) return res.status(404).json({ error: 'Model not found' });

    const fileSize = fs.existsSync(model.filePath) ? fs.statSync(model.filePath).size : (model.fileSizeBytes || 0);
    const looksLikeMmproj = /mmproj/i.test(model.name || '') || /mmproj/i.test(path.basename(model.filePath || ''));
    if (looksLikeMmproj) {
      return res.status(400).json({
        status: 'blocked',
        error: 'MMPROJ_NOT_CHAT_MODEL',
        message: `"${model.name}" looks like an mmproj (vision projector) file, not a chat model. Select the main .gguf model instead (mmproj is used as a companion projector only).`,
      });
    }

    const totalRamGb = os.totalmem() / (1024 ** 3);
    const freeRamGb = os.freemem() / (1024 ** 3);
    // Single-slot auto-swap unloads previous model cleanly before starting the next model,
    // so concurrent loaded RAM stays 0 during clean switches.
    const budget = assessModelMemoryBudget(
      model,
      { totalRamGb, freeRamGb, hasGpu: model.gpuLayers > 0 },
      0
    );

    // No hard RAM/size limit: warn but allow loading attempt (user may know their hardware).
    if (!budget.fits) {
      addLlamaLog(`Warning: "${model.name}" may exceed available RAM (${budget.reason || 'budget exceeded'}). Attempting load anyway (no limit mode).`);
    }
    if (fileSize > 0 && fileSize < 50 * 1024 * 1024) {
      addLlamaLog(`Warning: "${model.name}" is small (${Math.round(fileSize / 1024 / 1024)} MB). Attempting load anyway.`);
    }

    const llamaHealth = await checkLlamaHealth();
    let llamaRunning = llamaHealth.isHealthy;
    let launchMethod: 'host_process' | 'none' = llamaRunning ? 'host_process' : 'none';

    if (!llamaRunning || llamaActiveModelId !== id) {
      // Ensure any stray companion-launched llama process is stopped cleanly before spawning via single authoritative host supervisor
      try {
        await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/llama/stop`, {
          method: 'POST',
          signal: AbortSignal.timeout(1000),
          headers: { 'X-OmniDesk-Token': store.companionConfig.token },
        });
      } catch {}

      const started = await startLlamaServerForModel(model);
      if (started) {
        llamaRunning = true;
        launchMethod = 'host_process';
      } else {
        llamaRunning = false;
        launchMethod = 'none';
      }
    }

    const activeLlamaPort = getLlamaPort();
    store.models.forEach(m => (m.isLoaded = m.id === id && llamaRunning));
    store.activeModelId = id;
    saveStore(store);

    if (llamaRunning) {
      agentOrchestrator.setActiveLlamaContext({
        endpoint: `http://127.0.0.1:${activeLlamaPort}`,
        modelName: model.name,
        supportsVision: Boolean(model.supportsVision || model.mmprojPath),
      });
    } else {
      agentOrchestrator.setActiveLlamaContext({});
    }

    const footprint = estimateMemoryFootprint(model.sizeGb, model.contextLength, model.blockCount || 32, model.gpuLayers);

    const binaryPath = findLlamaServerBinary();
    res.json({
      status: llamaRunning ? 'loaded' : 'unloaded',
      isLoaded: llamaRunning,
      activeModel: model,
      memoryFootprint: footprint,
      memoryBudget: budget,
      launchMethod,
      port: activeLlamaPort,
      supervisorState: llamaRunning ? 'ready' : llamaSupervisorState,
      binaryPath,
      logsTail: llamaProcessLogs.slice(-12),
      message: llamaRunning
        ? `Model "${model.name}" loaded successfully on port ${activeLlamaPort}.`
        : `Model "${model.name}" selected, but llama-server is not running on port ${activeLlamaPort}. ${binaryPath ? `Binary: ${binaryPath}.` : 'llama-server binary not found. Download it: run DOWNLOAD-LLAMA-SERVER-WINDOWS.bat, or place llama-server.exe in bin\ (Windows: llama-server.exe). Then set it in GGUF Models -> llama-server Setup.'} Check llama-server logs.`,
    });
  });

  app.post('/api/models/:id/unload', async (req: Request, res: Response) => {
    const { id } = req.params;
    const model = store.models.find(m => m.id === id);
    if (model) {
      model.isLoaded = false;
      saveStore(store);
    }

    await stopHostLlamaProcess();
    llamaActiveModelId = null;
    agentOrchestrator.setActiveLlamaContext({});

    try {
      await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/llama/stop`, {
        method: 'POST',
        signal: AbortSignal.timeout(1500),
        headers: { 'X-OmniDesk-Token': store.companionConfig.token },
      });
    } catch {}

    res.json({ status: 'unloaded', modelId: id });
  });

  app.post('/api/models/:id/default', (req: Request, res: Response) => {
    const { id } = req.params;
    store.models.forEach(m => (m.isDefault = m.id === id));
    store.activeModelId = id;
    saveStore(store);
    res.json({ status: 'updated', defaultModelId: id });
  });

  // ----------------- SQLite Storage Backup & Restore -----------------

  app.post('/api/storage/backup', (_req: Request, res: Response) => {
    try {
      saveStore(store);
      const result = sqliteDb.backupDatabase();
      res.json({
        success: true,
        backupPath: result.backupPath,
        sizeBytes: result.sizeBytes,
        dbPath: sqliteDb.dbPath,
        dataDir: DATA_DIR,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/storage/restore', (req: Request, res: Response) => {
    const { backupPath } = req.body || {};
    if (!backupPath || !fs.existsSync(backupPath)) {
      return res.status(400).json({ error: 'Valid backupPath is required.' });
    }
    try {
      sqliteDb.restoreDatabase(backupPath);
      store = loadStore();
      outboundNetworkController.setMode(store.networkPolicy);
      res.json({
        success: true,
        message: 'SQLite database restored successfully from backup.',
        dbPath: sqliteDb.dbPath,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Backup restore failed.' });
    }
  });

  // ----------------- Providers API -----------------

  app.get('/api/providers', (_req: Request, res: Response) => {
    res.json({ providers: store.providers });
  });

  app.post('/api/providers/:id/test', async (req: Request, res: Response) => {
    const { id } = req.params;
    const provider = store.providers.find(p => p.id === id);
    if (!provider) return res.status(404).json({ error: 'Provider not found' });

    try {
      const resp = await fetch(`${provider.endpoint}/health`, { signal: AbortSignal.timeout(2000) }).catch(() => null);
      const isOnline = Boolean(resp && resp.status >= 200 && resp.status < 500);
      provider.status = isOnline ? 'connected' : 'disconnected';
      saveStore(store);

      return res.json({
        success: isOnline,
        message: isOnline
          ? `Connected to ${provider.name} at ${provider.endpoint}`
          : `Failed to connect to ${provider.endpoint}. Service may not be running.`,
      });
    } catch (e: any) {
      provider.status = 'disconnected';
      saveStore(store);
      return res.json({ success: false, message: e.message });
    }
  });

  // ----------------- Permissions & Audit API -----------------

  app.get('/api/permissions', (_req: Request, res: Response) => {
    res.json({ settings: store.permissions, sessionGrants: store.sessionGrants });
  });

  app.post('/api/permissions', (req: Request, res: Response) => {
    const { domain, policy } = req.body;
    if (domain && policy && domain in store.permissions) {
      store.permissions[domain as keyof PermissionSettings] = policy;
      saveStore(store);
      return res.json({ status: 'updated', permissions: store.permissions });
    }
    res.status(400).json({ error: 'Invalid domain or policy' });
  });

  app.post('/api/permissions/grant_session', (req: Request, res: Response) => {
    const { domain } = req.body;
    if (domain) {
      store.sessionGrants[domain] = true;
      agentOrchestrator.grantSession(domain);
      saveStore(store);
      return res.json({ status: 'granted', domain, sessionGrants: store.sessionGrants });
    }
    res.status(400).json({ error: 'Domain required' });
  });

  app.post('/api/permissions/revoke_all', (_req: Request, res: Response) => {
    store.sessionGrants = {};
    store.permissions = { ...DEFAULT_PERMISSION_SETTINGS };
    agentOrchestrator.revokeAllSessionGrants();
    saveStore(store);
    res.json({ status: 'revoked', message: 'All active session permissions revoked.' });
  });

  app.get('/api/audit', (_req: Request, res: Response) => {
    res.json({ logs: store.auditLogs.slice(-100).reverse() });
  });

  app.post('/api/audit/clear', (_req: Request, res: Response) => {
    store.auditLogs = [];
    saveStore(store);
    res.json({ status: 'cleared' });
  });

  // ----------------- Real Screen Vision Diagnostics API (Strict Screen Permission Boundary) -----------------

  app.post('/api/vision/analyze-screen', async (req: Request, res: Response) => {
    const {
      screenshotDataUrl,
      prompt = 'Inspect the screen. Identify the active application, window title, any error dialogs or visible text, and interactive UI elements.',
      userApproved = false,
      taskId,
    } = req.body || {};

    const isAuthorized =
      Boolean(userApproved) ||
      store.permissions.screen === 'allow_session' ||
      store.sessionGrants.screen === true;

    if (!isAuthorized) {
      return res.status(403).json({
        success: false,
        error: 'Explicit screen observation permission is required before processing workstation screen pixels.',
        code: 'PERMISSION_REQUIRED',
        permissionDomain: 'screen',
      });
    }

    if (!screenshotDataUrl) {
      return res.status(400).json({ error: 'screenshotDataUrl is required' });
    }

    const compHealth = await agentOrchestrator.checkCompanionHealth();
    let observation: any = null;
    if (compHealth.online) {
      try {
        const obsResp = await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/screen/observe`, {
          method: 'POST',
          signal: AbortSignal.timeout(4000),
          headers: {
            'Content-Type': 'application/json',
            'X-OmniDesk-Token': store.companionConfig.token,
          },
          body: JSON.stringify({ include_uia: true, include_ocr: true }),
        });
        if (obsResp.ok) observation = await obsResp.json();
      } catch {}
    }

    if (taskId) {
      agentOrchestrator.setTaskArtifact(String(taskId), {
        lastScreenshotDataUrl: screenshotDataUrl,
        lastObservation: observation,
      });
    }

    const llamaHealth = await checkLlamaHealth();
    const activeModel =
      store.models.find(m => m.id === store.modelRoles?.visionModelId) ||
      store.models.find(m => m.id === store.activeModelId);
    const hasVision = Boolean(activeModel?.supportsVision || activeModel?.mmprojPath);

    const inspection = await visionService.inspectScreenContent(screenshotDataUrl, prompt, true, {
      observation,
      llamaEndpoint: llamaHealth.isHealthy ? llamaHealth.endpoint : undefined,
      modelName: activeModel?.name,
      modelSupportsVision: hasVision,
    });

    res.json({
      success: inspection.available,
      model: hasVision && llamaHealth.isHealthy ? activeModel?.name : 'OmniDesk Local UIA/OCR Vision Engine',
      analysis: JSON.stringify(inspection, null, 2),
      inspection,
      timestamp: Date.now(),
    });
  });

  // ----------------- Deep Search & Web Research API (SSRF-Protected + Local Synthesis) -----------------

  app.post('/api/search/deep', async (req: Request, res: Response) => {
    const { query, limit = 5 } = req.body;
    if (!query) return res.status(400).json({ error: 'Query is required' });

    const llamaHealth = await checkLlamaHealth();
    const activeModel = store.models.find(m => m.id === store.activeModelId);

    try {
      const report = await deepSearchAndSynthesize({
        query,
        maxResults: limit,
        llamaEndpoint: llamaHealth.isHealthy ? llamaHealth.endpoint : undefined,
        modelName: activeModel?.name,
        searxngUrl: store.searxngUrl,
      });

      res.json({
        query: report.query,
        synthesizedByLlm: report.synthesizedByLlm,
        resultsCount: report.sources.length,
        pagesFetched: report.sources.filter(s => s.extractedText).length,
        sources: report.sources.map(s => ({
          index: s.index,
          title: s.title,
          url: s.url,
          domain: s.domain,
          snippet: s.snippet,
        })),
        context: report.sources.map(s => `[${s.index}] ${s.title} (${s.url})\n${s.extractedText || s.snippet}`).join('\n\n---\n\n'),
        summary: report.answer,
      });
    } catch (err: any) {
      if (err instanceof NetworkPolicyBlockedError) {
        return res.status(403).json({
          error: err.message,
          code: err.code,
          policyMode: err.policyMode,
        });
      }
      const status = err instanceof SearchNetworkError ? 503 : 500;
      res.status(status).json({ error: 'Deep Search unavailable: ' + err.message });
    }
  });

  app.post('/api/browser/search', async (req: Request, res: Response) => {
    const { query, limit = 8 } = req.body;
    if (!query) return res.status(400).json({ error: 'Search query is required' });
    try {
      const results = await searchWeb(query, limit, {
        throwOnError: true,
        searxngUrl: store.searxngUrl,
        category: 'web_browser',
      });
      res.json({ query, count: results.length, results });
    } catch (err: any) {
      if (err instanceof NetworkPolicyBlockedError) {
        return res.status(403).json({ error: err.message, code: err.code, policyMode: err.policyMode });
      }
      res.status(503).json({ error: err.message || 'Web search failed' });
    }
  });

  app.post('/api/browser/navigate', async (req: Request, res: Response) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ error: 'URL is required' });
    try {
      const page = await fetchAndExtractPage(url, { category: 'web_browser' });
      res.json(page);
    } catch (err: any) {
      const code = err instanceof SSRFBlockedError || err instanceof NetworkPolicyBlockedError ? 403 : 500;
      res.status(code).json({
        error: err.message || 'Navigation failed',
        code: err instanceof NetworkPolicyBlockedError ? err.code : undefined,
      });
    }
  });

  app.post('/api/browser/screenshot', async (req: Request, res: Response) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ error: 'URL is required' });
    try {
      const base64 = await captureScreenshot(url);
      if (base64) {
        return res.json({ url, screenshotBase64: base64, status: 'captured' });
      }
      return res.status(500).json({ error: 'Screenshot capture failed or headless display unavailable' });
    } catch (err: any) {
      const code = err instanceof SSRFBlockedError || err instanceof NetworkPolicyBlockedError ? 403 : 500;
      return res.status(code).json({ error: err.message || 'Screenshot blocked' });
    }
  });

  app.post('/api/browser/summarize', async (req: Request, res: Response) => {
    const { url, focus } = req.body;
    if (!url) return res.status(400).json({ error: 'URL is required' });
    try {
      const page = await fetchAndExtractPage(url, { category: 'web_browser' });
      const summary = summarizeResearch(page, focus);

      // Enhance with local LLM synthesis when active
      const llamaHealth = await checkLlamaHealth();
      if (llamaHealth.isHealthy) {
        try {
          const activeModel = store.models.find(m => m.id === store.activeModelId);
          const llmRes = await fetch(`${llamaHealth.endpoint}/v1/chat/completions`, {
            method: 'POST',
            signal: AbortSignal.timeout(20_000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: activeModel?.name || 'local-gguf',
              messages: [
                {
                  role: 'system',
                  content: 'Summarize the provided webpage concisely in 3-5 sentences and cite the source URL accurately.',
                },
                {
                  role: 'user',
                  content: `Focus: ${focus || page.title}\nSource: ${page.url}\n\n${page.text.slice(0, 3500)}`,
                },
              ],
              temperature: 0.3,
              max_tokens: 450,
            }),
          });
          if (llmRes.ok) {
            const d: any = await llmRes.json();
            const llmText = d?.choices?.[0]?.message?.content?.trim();
            if (llmText) {
              summary.summary = llmText;
            }
          }
        } catch {}
      }

      res.json(summary);
    } catch (err: any) {
      const code = err instanceof SSRFBlockedError || err instanceof NetworkPolicyBlockedError ? 403 : 500;
      res.status(code).json({ error: err.message || 'Summarization failed' });
    }
  });

  // ----------------- Agent Planning & Execution -----------------

  app.post('/api/agent/plan', (req: Request, res: Response) => {
    const { goal } = req.body;
    if (!goal) return res.status(400).json({ error: 'Goal is required' });

    const task = createAgentPlan(goal);
    store.tasks.unshift(task);
    if (store.tasks.length > 50) store.tasks.pop();
    saveStore(store);

    res.json({ task });
  });

  app.post('/api/agent/execute_step', async (req: Request, res: Response) => {
    const { taskId, stepId, userApproved = false, allowSession = false, operationMode = 'assistant' } = req.body;
    const task = store.tasks.find(t => t.id === taskId);
    if (!task) return res.status(404).json({ error: 'Task not found' });

    const stepIndex = task.steps.findIndex(s => s.id === stepId);
    if (stepIndex === -1) return res.status(404).json({ error: 'Step not found' });

    const step = task.steps[stepIndex];
    const startTime = Date.now();
    const domain = step.permissionDomain as PermissionDomain;

    if (userApproved && allowSession && domain && (domain as string) !== 'none') {
      store.sessionGrants[domain] = true;
      agentOrchestrator.grantSession(domain);
      saveStore(store);
    }

    const isGrantedBySession = store.sessionGrants[domain] === true;

    if (step.requiresPermission && !userApproved && !isGrantedBySession) {
      const evaluation = evaluateActionPermission(
        domain,
        step.tool,
        step.parameters,
        store.permissions,
        operationMode as any,
        store.sessionGrants
      );

      if (!evaluation.allowed) {
        store.auditLogs.push({
          id: `audit_${Date.now()}`,
          timestamp: Date.now(),
          tool: step.tool,
          domain: step.permissionDomain,
          parameters: step.parameters,
          decision: 'blocked_by_policy',
          status: 'failed',
          durationMs: Date.now() - startTime,
          resultSummary: evaluation.reason,
        });
        saveStore(store);

        const updated = advanceTaskStep(task, { success: false, error: evaluation.reason });
        Object.assign(task, updated);
        saveStore(store);
        return res.json({ task, blocked: true, reason: evaluation.reason });
      }

      if (evaluation.requiresUserApproval) {
        task.status = 'waiting_approval';
        const pendingRec = sqliteDb.createPendingAction({
          id: `pend_step_${task.id}_${step.id}_${Date.now()}`,
          taskId: task.id,
          stepId: step.id,
          toolName: step.tool,
          validatedParameters: step.parameters || {},
          permissionDomain: domain,
          reason: evaluation.reason,
          status: 'pending',
        });
        saveStore(store);
        return res.json({
          task,
          needsApproval: true,
          evaluation,
          step,
          pendingApproval: {
            id: pendingRec.id,
            taskId: pendingRec.taskId,
            stepId: pendingRec.stepId,
            toolName: pendingRec.toolName,
            validatedParameters: pendingRec.validatedParameters,
            permissionDomain: pendingRec.permissionDomain,
            reason: pendingRec.reason,
            status: pendingRec.status,
            createdAt: pendingRec.createdAt,
          },
        });
      }
    }

    const execResult = await agentOrchestrator.executeTool(
      {
        tool: step.tool,
        parameters: step.parameters,
        taskId,
        stepId,
        userApproved,
        allowSession,
        operationMode: operationMode as any,
      },
      store.permissions
    );

    if (execResult.blockedByPermission) {
      task.status = 'waiting_approval';
      const pendingRec = sqliteDb.createPendingAction({
        id: `pend_step_${task.id}_${step.id}_${Date.now()}`,
        taskId: task.id,
        stepId: step.id,
        toolName: step.tool,
        validatedParameters: step.parameters || {},
        permissionDomain: domain,
        reason: execResult.permissionReason || execResult.outputSummary,
        status: 'pending',
      });
      saveStore(store);
      return res.json({
        task,
        needsApproval: true,
        reason: execResult.permissionReason,
        step,
        pendingApproval: {
          id: pendingRec.id,
          taskId: pendingRec.taskId,
          stepId: pendingRec.stepId,
          toolName: pendingRec.toolName,
          validatedParameters: pendingRec.validatedParameters,
          permissionDomain: pendingRec.permissionDomain,
          reason: pendingRec.reason,
          status: pendingRec.status,
          createdAt: pendingRec.createdAt,
        },
      });
    }

    const stepOutput = execResult.outputSummary;
    const success = execResult.success;
    const duration = Date.now() - startTime;

    if (execResult.diff) (step as any).diff = execResult.diff;
    if (execResult.verification) (step as any).verification = execResult.verification;

    store.auditLogs.push({
      id: `audit_${Date.now()}`,
      timestamp: Date.now(),
      tool: step.tool,
      domain: step.permissionDomain,
      parameters: step.parameters,
      decision: userApproved ? 'approved_by_user' : 'allowed',
      status: success ? 'success' : 'failed',
      durationMs: duration,
      resultSummary: stepOutput.slice(0, 300),
    });

    const updatedTask = advanceTaskStep(task, { success, output: stepOutput, error: success ? undefined : stepOutput });
    Object.assign(task, updatedTask);
    saveStore(store);

    res.json({
      task,
      stepOutput,
      durationMs: duration,
      diff: execResult.diff,
      verification: execResult.verification,
      result: execResult.result,
    });
  });

  app.get('/api/agent/tools', (_req: Request, res: Response) => {
    res.json({ tools: Object.values(TOOL_DEFINITIONS) });
  });

  app.post('/api/agent/execute_tool', async (req: Request, res: Response) => {
    const { tool, parameters = {}, taskId, userApproved = false, allowSession = false, operationMode = 'assistant' } = req.body;
    const result = await agentOrchestrator.executeTool(
      { tool, parameters, taskId, userApproved, allowSession, operationMode },
      store.permissions
    );
    res.json(result);
  });

  function haltEverything(reason: string) {
    const resObj = agentOrchestrator.triggerEmergencyStop(reason);
    store.sessionGrants = {};
    agentOrchestrator.revokeAllSessionGrants();
    store.tasks.forEach(t => {
      if (t.status === 'running' || t.status === 'planning' || t.status === 'waiting_approval') {
        t.status = 'cancelled';
        t.completedAt = Date.now();
        t.summary = `Halted by Emergency Stop: ${reason}`;
      }
    });
    saveStore(store);
    return resObj;
  }

  app.post('/api/agent/emergency_stop', (req: Request, res: Response) => {
    const { reason = 'Emergency stop triggered by user' } = req.body || {};
    const resObj = haltEverything(reason);
    res.json({ success: true, ...resObj, reason });
  });

  app.post('/api/agent/emergency_stop/reset', (_req: Request, res: Response) => {
    agentOrchestrator.resetEmergencyStop();
    res.json({ success: true, emergencyStopped: false });
  });

  app.get('/api/agent/emergency_stop/status', (_req: Request, res: Response) => {
    res.json({ active: agentOrchestrator.isEmergencyStopped() });
  });

  // ----------------- Dedicated Coding Workspace Endpoints -----------------

  app.post('/api/projects/inspect', async (req: Request, res: Response) => {
    try {
      const summary = await developerService.inspectProject(req.body.path);
      res.json(summary);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/projects/run_tests', async (req: Request, res: Response) => {
    try {
      const result = await developerService.runProjectTests(req.body.path, req.body.command);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/projects/git_status', async (_req: Request, res: Response) => {
    res.json(await developerService.gitStatus());
  });

  app.get('/api/projects/git_diff', async (_req: Request, res: Response) => {
    res.json({ diff: await developerService.gitDiff() });
  });

  app.post('/api/screen/inspect', async (req: Request, res: Response) => {
    const { image, prompt, permissionGranted = false } = req.body;
    res.json(await visionService.inspectScreenContent(image, prompt, permissionGranted));
  });

  // ----------------- Projects & Memory API -----------------

  app.get('/api/projects', (_req: Request, res: Response) => {
    res.json({ projects: store.projects });
  });

  app.post('/api/projects', (req: Request, res: Response) => {
    const { name, description, directoryPath, notes } = req.body;
    if (!name) return res.status(400).json({ error: 'Name is required' });

    const newProject = {
      id: `proj_${Date.now()}`,
      name,
      description: description || '',
      directoryPath: directoryPath || '.',
      createdAt: Date.now(),
      active: store.projects.length === 0,
      notes: notes || '',
    };
    store.projects.push(newProject);
    saveStore(store);
    res.status(201).json({ project: newProject });
  });

  app.patch('/api/projects/:id/activate', (req: Request, res: Response) => {
    const { id } = req.params;
    const target = store.projects.find(p => p.id === id);
    if (!target) return res.status(404).json({ error: 'Project not found' });

    store.projects.forEach(p => (p.active = p.id === id));
    saveStore(store);
    try {
      developerService.setAuthorizedRoot(target.directoryPath || '.');
    } catch {}
    res.json({ status: 'activated', project: target, projects: store.projects });
  });

  app.delete('/api/projects/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const before = store.projects.length;
    store.projects = store.projects.filter(p => p.id !== id);
    if (store.projects.length > 0 && !store.projects.some(p => p.active)) {
      store.projects[0].active = true;
      try {
        developerService.setAuthorizedRoot(store.projects[0].directoryPath || '.');
      } catch {}
    }
    saveStore(store);
    res.json({ removed: store.projects.length !== before, projects: store.projects });
  });

  app.get('/api/memory', (_req: Request, res: Response) => {
    res.json({ items: store.memory, enabled: store.memoryEnabled });
  });

  app.post('/api/memory', (req: Request, res: Response) => {
    const { category, content } = req.body;
    if (!content) return res.status(400).json({ error: 'Content is required' });
    const newItem = {
      id: `mem_${Date.now()}`,
      category: category || 'context',
      content,
      createdAt: Date.now(),
    };
    store.memory.push(newItem);
    saveStore(store);
    res.status(201).json({ item: newItem });
  });

  app.delete('/api/memory/:id', (req: Request, res: Response) => {
    store.memory = store.memory.filter(m => m.id !== req.params.id);
    saveStore(store);
    res.json({ status: 'deleted', id: req.params.id });
  });

  app.post('/api/memory/toggle', (req: Request, res: Response) => {
    const { enabled } = req.body;
    store.memoryEnabled = typeof enabled === 'boolean' ? enabled : !store.memoryEnabled;
    saveStore(store);
    res.json({ memoryEnabled: store.memoryEnabled });
  });

  // ----------------- Emergency Stop -----------------

  app.post('/api/emergency_stop', async (req: Request, res: Response) => {
    const reason = req.body?.reason || 'Emergency stop invoked by user.';
    haltEverything(reason);

    await stopHostLlamaProcess();
    try {
      await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/llama/stop`, {
        method: 'POST',
        signal: AbortSignal.timeout(1000),
        headers: { 'X-OmniDesk-Token': store.companionConfig.token },
      });
    } catch {}

    store.auditLogs.push({
      id: `audit_emergency_${Date.now()}`,
      timestamp: Date.now(),
      tool: 'EMERGENCY_STOP',
      domain: 'security',
      parameters: { action: 'HALT_ALL' },
      decision: 'approved_by_user',
      status: 'success',
      durationMs: 0,
      resultSummary: 'EMERGENCY STOP EXECUTED: Orchestrator halted, tasks cancelled, host processes stopped, and session grants revoked.',
    });
    saveStore(store);

    res.json({
      status: 'stopped',
      emergencyStopped: true,
      message: 'Emergency Stop executed. All tasks cancelled and permissions reset.',
    });
  });

  // ----------------- Chat & Model-Driven Tool Loop (100% Local GGUF) -----------------

  async function getDesktopRuntimeContext(): Promise<{
    activeWindow: string;
    screenAvailable: boolean;
    companionStatus: 'connected' | 'offline';
  }> {
    const compHealth = await agentOrchestrator.checkCompanionHealth();
    if (compHealth.online) {
      try {
        const res = await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/context/active`, {
          headers: { 'X-OmniDesk-Token': store.companionConfig.token },
          signal: AbortSignal.timeout(600),
        });
        if (res.ok) {
          const data: any = await res.json().catch(() => null);
          if (data && data.window_title) {
            return {
              activeWindow: `${data.app_name || 'Application'} — "${data.window_title}"`,
              screenAvailable: true,
              companionStatus: 'connected',
            };
          }
        }
      } catch {}
    }
    return {
      activeWindow: 'None (Desktop Companion offline)',
      screenAvailable: false,
      companionStatus: 'offline',
    };
  }

  async function prepareChatMessages(
    rawMessages: Array<{ role: string; content: string }>,
    options?: {
      operationMode?: 'copilot' | 'assistant' | 'autonomous';
      searchContext?: string;
    }
  ) {
    const activeProject = store.projects.find(p => p.active) || store.projects[0];
    const lastUserMsg = [...rawMessages].reverse().find(m => m.role === 'user')?.content.toLowerCase() || '';
    const isScreenQuery = /screen|desktop|visible on my|open window|active window|what app/i.test(lastUserMsg);

    const runtimeContext = await getDesktopRuntimeContext();
    let systemPrompt = getOmniDeskSystemPrompt({
      mode: options?.operationMode || 'assistant',
      platform: process.platform === 'win32' ? 'Windows Workstation' : 'Local Linux Host',
      activeWindow: runtimeContext.activeWindow,
      screenAvailable: runtimeContext.screenAvailable,
      companionStatus: runtimeContext.companionStatus,
      authorizedProjectDir: activeProject?.directoryPath || '.',
    });

    if (store.memoryEnabled && store.memory.length > 0) {
      const memoryLines = store.memory.slice(0, 15).map(m => `- [${m.category}] ${m.content}`).join('\n');
      systemPrompt += `\n\nPERSISTENT USER PREFERENCES & MEMORY:\n${memoryLines}`;
    }

    if (isScreenQuery && runtimeContext.companionStatus === 'offline') {
      systemPrompt += `\n\nCRITICAL DESKTOP NOTICE: Screen observation and the Desktop Companion are currently OFFLINE. You CANNOT see the user's desktop or active windows. State clearly that the desktop companion must be connected to inspect windows, and NEVER guess open applications.`;
    }

    if (options?.searchContext) {
      systemPrompt += `\n\nOPTIONAL DEEP SEARCH CITATIONS (cite inline using [1], [2], ...):\n${options.searchContext}\n\nCite only facts present in these sources and preserve exact source URLs.`;
    }

    const withoutSystem = rawMessages
      .filter(m => m.role !== 'system')
      .map(m => ({ role: m.role as 'user' | 'assistant', content: String(m.content || '') }));
    return [{ role: 'system' as const, content: systemPrompt }, ...withoutSystem];
  }

  function createPendingActionSummary(
    pending: PendingApprovalPayload,
    activeConvId: string | undefined,
    modelId: string | undefined,
    operationMode: 'copilot' | 'assistant' | 'autonomous'
  ) {
    const actionId = `pend_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const record = sqliteDb.createPendingAction({
      id: actionId,
      conversationId: activeConvId,
      toolName: pending.tool,
      validatedParameters: pending.parameters,
      permissionDomain: pending.permissionDomain,
      reason: pending.reason,
      status: 'pending',
      continuationContext: {
        modelId,
        operationMode,
        workingMessages: pending.workingMessages,
        toolCallId: pending.toolCallId,
        toolTrace: pending.toolTrace,
      },
    });
    return {
      id: record.id,
      taskId: record.taskId,
      conversationId: record.conversationId,
      stepId: record.stepId,
      toolName: record.toolName,
      validatedParameters: record.validatedParameters,
      permissionDomain: record.permissionDomain,
      reason: record.reason,
      status: record.status,
      createdAt: record.createdAt,
    };
  }

  function recordToolTraceAuditLogs(toolTrace: Array<{ tool: string; parameters: Record<string, any>; blockedByPermission?: boolean; success: boolean; durationMs: number; outputSummary: string }>) {
    for (const t of toolTrace) {
      store.auditLogs.push({
        id: `audit_loop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        tool: t.tool,
        domain: TOOL_DEFINITIONS[t.tool]?.domain || 'none',
        parameters: t.parameters,
        decision: t.blockedByPermission ? 'denied' : 'allowed',
        status: t.success ? 'success' : 'failed',
        durationMs: t.durationMs,
        resultSummary: t.outputSummary.slice(0, 300),
      });
    }
    if (toolTrace.length > 0) saveStore(store);
  }

  app.get('/api/pending-actions', (req: Request, res: Response) => {
    const status = req.query.status ? String(req.query.status) as PendingActionRecord['status'] : undefined;
    const actions = sqliteDb.listPendingActions(status).map(a => ({
      id: a.id,
      taskId: a.taskId,
      conversationId: a.conversationId,
      stepId: a.stepId,
      toolName: a.toolName,
      validatedParameters: a.validatedParameters,
      permissionDomain: a.permissionDomain,
      reason: a.reason,
      status: a.status,
      resultSummary: a.resultSummary,
      error: a.error,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    }));
    res.json({ pendingActions: actions });
  });

  app.post('/api/pending-actions/:id/resolve', async (req: Request, res: Response) => {
    const { id } = req.params;
    const decision = String(req.body?.decision || '').trim() as 'allow_once' | 'allow_session' | 'deny' | 'cancel';
    if (!['allow_once', 'allow_session', 'deny', 'cancel'].includes(decision)) {
      return res.status(400).json({ error: 'decision must be one of allow_once, allow_session, deny, cancel.' });
    }

    const record = sqliteDb.getPendingAction(id);
    if (!record) {
      return res.status(404).json({ error: `Pending action "${id}" not found.` });
    }
    if (record.status !== 'pending') {
      return res.status(409).json({ error: `Pending action "${id}" was already resolved with status "${record.status}".` });
    }

    if (decision === 'deny' || decision === 'cancel') {
      const nextStatus = decision === 'cancel' ? 'cancelled' : 'denied';
      const updated = sqliteDb.updatePendingAction(id, {
        status: nextStatus,
        resultSummary: `User chose ${nextStatus} for ${record.toolName}.`,
      });
      store.auditLogs.push({
        id: `audit_pending_${Date.now()}`,
        timestamp: Date.now(),
        tool: record.toolName,
        domain: record.permissionDomain,
        parameters: record.validatedParameters,
        decision: 'denied',
        status: 'failed',
        durationMs: 0,
        resultSummary: `Pending action ${nextStatus} by user.`,
      });

      if (record.taskId) {
        const task = store.tasks.find(t => t.id === record.taskId);
        if (task) {
          task.status = decision === 'cancel' ? 'cancelled' : 'failed';
          task.summary = `User ${nextStatus} step ${record.toolName}.`;
        }
      }
      saveStore(store);

      const denialText = `Action \`${record.toolName}\` was ${nextStatus} by user.`;
      if (record.conversationId) {
        sqliteDb.appendMessage(record.conversationId, {
          id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          content: denialText,
          timestamp: Date.now(),
          modelUsed: 'OmniDesk Permission Guard',
        });
      }

      return res.json({
        resolved: true,
        decision,
        pendingAction: updated,
        content: denialText,
        toolExecutions: [],
      });
    }

    // Approved once or session
    const allowSession = decision === 'allow_session';
    if (allowSession && record.permissionDomain && record.permissionDomain !== 'none') {
      store.sessionGrants[record.permissionDomain] = true;
      agentOrchestrator.grantSession(record.permissionDomain);
      saveStore(store);
    }

    // Planner-based task step resumption
    if (record.taskId && record.stepId) {
      const task = store.tasks.find(t => t.id === record.taskId);
      const step = task?.steps.find(s => s.id === record.stepId);
      if (!task || !step) {
        sqliteDb.updatePendingAction(id, { status: 'failed', error: 'Associated planner task or step no longer exists.' });
        return res.status(404).json({ error: 'Associated planner task/step not found.' });
      }
      const started = Date.now();
      const execResult = await agentOrchestrator.executeTool(
        {
          tool: step.tool,
          parameters: record.validatedParameters,
          taskId: task.id,
          stepId: step.id,
          userApproved: true,
          allowSession,
          operationMode: (record.continuationContext?.operationMode || 'assistant') as any,
        },
        store.permissions
      );
      const durationMs = Date.now() - started;
      const updatedTask = advanceTaskStep(task, {
        success: execResult.success,
        output: execResult.outputSummary,
        error: execResult.success ? undefined : execResult.outputSummary,
      });
      Object.assign(task, updatedTask);
      sqliteDb.updatePendingAction(id, {
        status: execResult.success ? 'completed' : 'failed',
        resultSummary: execResult.outputSummary,
        error: execResult.error,
      });
      store.auditLogs.push({
        id: `audit_pending_${Date.now()}`,
        timestamp: Date.now(),
        tool: step.tool,
        domain: record.permissionDomain,
        parameters: record.validatedParameters,
        decision: 'approved_by_user',
        status: execResult.success ? 'success' : 'failed',
        durationMs,
        resultSummary: execResult.outputSummary.slice(0, 300),
      });
      saveStore(store);
      return res.json({
        resolved: true,
        decision,
        task,
        stepOutput: execResult.outputSummary,
        content: execResult.outputSummary,
      });
    }

    // Direct conversational tool-loop resumption using exact validated parameters
    const ctx = record.continuationContext || {};
    const activeModel =
      store.models.find(m => m.id === ctx.modelId) ||
      store.models.find(m => m.id === store.activeModelId) ||
      store.models[0];
    const llamaHealth = await checkLlamaHealth();
    const modelLabel = `${activeModel?.name || 'llama-server'} (Local GGUF: ${llamaHealth.endpoint})`;

    const outcome = await resumeLocalModelToolLoop({
      llamaEndpoint: llamaHealth.isHealthy ? llamaHealth.endpoint : undefined,
      modelName: activeModel?.name || 'local-gguf',
      modelInfo: activeModel,
      toolName: record.toolName,
      validatedParameters: record.validatedParameters,
      toolCallId: ctx.toolCallId || `tc_resumed_${Date.now()}`,
      workingMessages: ctx.workingMessages || [],
      priorToolTrace: ctx.toolTrace || [],
      operationMode: ctx.operationMode || 'assistant',
      permissions: store.permissions,
      userApproved: true,
      allowSession,
      taskId: record.conversationId,
      temperature: activeModel?.temperature,
    });

    sqliteDb.updatePendingAction(id, {
      status: outcome.pendingApproval ? 'approved_once' : 'completed',
      resultSummary: outcome.content.slice(0, 400),
    });

    for (const t of outcome.toolTrace) {
      store.auditLogs.push({
        id: `audit_resume_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        tool: t.tool,
        domain: TOOL_DEFINITIONS[t.tool]?.domain || record.permissionDomain,
        parameters: t.parameters,
        decision: t.tool === record.toolName ? 'approved_by_user' : t.blockedByPermission ? 'denied' : 'allowed',
        status: t.success ? 'success' : 'failed',
        durationMs: t.durationMs,
        resultSummary: t.outputSummary.slice(0, 300),
      });
    }
    saveStore(store);

    let nextPendingSummary: any = null;
    if (outcome.pendingApproval) {
      nextPendingSummary = createPendingActionSummary(
        outcome.pendingApproval,
        record.conversationId,
        activeModel?.id,
        ctx.operationMode || 'assistant'
      );
    }

    const toolExecs = outcome.toolTrace.map((t, i) => ({
      id: `exec_${Date.now()}_${i}`,
      tool: t.tool,
      parameters: t.parameters,
      status: (t.blockedByPermission ? 'pending' : t.success ? 'completed' : 'failed') as
        | 'pending'
        | 'completed'
        | 'failed',
      output: t.outputSummary,
      error: t.error,
      durationMs: t.durationMs,
    }));

    if (record.conversationId) {
      sqliteDb.appendMessage(record.conversationId, {
        id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: outcome.content,
        timestamp: Date.now(),
        modelUsed: modelLabel,
        toolExecutions: toolExecs,
      });
    }

    return res.json({
      resolved: true,
      decision,
      sessionGrants: store.sessionGrants,
      content: outcome.content,
      model: modelLabel,
      toolExecutions: toolExecs,
      pendingApproval: nextPendingSummary,
    });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const {
      messages = [],
      modelId,
      conversationId,
      deepSearch = false,
      operationMode = 'assistant',
      runTools = false,
      temperature,
      topP,
      topK,
      repeatPenalty,
      maxTokens,
      stop,
    } = req.body;

    if (agentOrchestrator.isEmergencyStopped()) {
      return res.status(423).json({
        error: 'Global Emergency Stop is active. Reset Emergency Stop before resuming AI actions.',
        emergencyStopped: true,
      });
    }

    const lastUserObj = [...messages].reverse().find((m: any) => m.role === 'user');
    const activeConvId: string | undefined = conversationId || undefined;
    if (activeConvId && lastUserObj?.content) {
      sqliteDb.appendMessage(activeConvId, {
        id: `msg_u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        content: String(lastUserObj.content),
        timestamp: Date.now(),
      });
    }

    let searchContext = '';
    let searchSources: Array<{ index: number; title: string; url: string; domain: string; snippet: string }> = [];

    if (deepSearch) {
      const lastUserMsg = lastUserObj?.content;
      if (lastUserMsg) {
        try {
          const results = await searchWeb(lastUserMsg, 5, {
            throwOnError: true,
            searxngUrl: store.searxngUrl,
            category: 'deep_search',
            deepSearchExplicitlyEnabled: true,
          });
          const pages: Array<{ resultIndex: number; page: PageContent }> = [];
          await Promise.all(
            results.slice(0, 3).map(async (r, i) => {
              try {
                const page = await fetchAndExtractPage(r.url, {
                  category: 'deep_search',
                  deepSearchExplicitlyEnabled: true,
                });
                pages.push({ resultIndex: i + 1, page });
              } catch {}
            })
          );

          searchSources = results.map((r, idx) => ({
            index: idx + 1,
            title: r.title,
            url: r.url,
            domain: r.domain,
            snippet: r.snippet,
          }));
          searchContext = searchSources
            .map(s => {
              const p = pages.find(item => item.resultIndex === s.index)?.page;
              return `[${s.index}] ${s.title} (${s.url})\nSnippet: ${s.snippet}${p ? `\nExcerpt: ${p.text.slice(0, 1400)}` : ''}`;
            })
            .join('\n\n');
        } catch (err: any) {
          if (err instanceof NetworkPolicyBlockedError) {
            return res.status(403).json({
              error: err.message,
              code: err.code,
              policyMode: err.policyMode,
              deepSearchError: true,
            });
          }
          return res.status(503).json({
            error: `Deep Search failed (network offline or upstream error): ${err.message}. Turn off Deep Search to chat 100% offline with local GGUF.`,
            deepSearchError: true,
          });
        }
      }
    }

    const activeModel =
      store.models.find(m => m.id === modelId) ||
      store.models.find(m => m.id === store.activeModelId) ||
      store.models[0];

    let llamaHealth = await checkLlamaHealth();
    let llamaRunning = llamaHealth.isHealthy;

    if (!llamaRunning && activeModel && fs.existsSync(activeModel.filePath) && !/mmproj/i.test(activeModel.name||'') && !/mmproj/i.test(path.basename(activeModel.filePath||''))) {
      llamaRunning = await startLlamaServerForModel(activeModel);
      if (llamaRunning) llamaHealth = await checkLlamaHealth();
    }

    if (!llamaRunning) {
      const activeLlamaPort = getLlamaPort();
      return res.status(503).json({
        error: `Local inference server (llama-server) is offline on port ${activeLlamaPort}.`,
        provider: 'llamacpp',
        model: activeModel?.name,
        isLoaded: false,
        isLocal: true,
        sources: searchSources,
        actionRequired: `Load a runnable GGUF model in the GGUF Models tab or start llama-server on port ${activeLlamaPort}.`,
      });
    }

    const enrichedMessages = await prepareChatMessages(messages, { operationMode, searchContext });
    const lastPrompt = lastUserObj?.content || '';
    const intent = await classifyIntentWithLocalModel({
      prompt: lastPrompt,
      llamaEndpoint: llamaHealth.endpoint,
      modelName: activeModel?.name || 'local-gguf',
      deepSearchEnabled: Boolean(deepSearch),
      operationMode,
      forceTask: Boolean(runTools),
    });

    try {
      if ((intent.kind === 'computer_task' || runTools) && !deepSearch) {
        const outcome = await runLocalModelToolLoop({
          llamaEndpoint: llamaHealth.endpoint,
          modelName: activeModel?.name || 'local-gguf',
          modelInfo: activeModel,
          messages: enrichedMessages,
          operationMode,
          permissions: store.permissions,
          taskId: activeConvId,
          temperature: temperature ?? activeModel?.temperature ?? 0.6,
          topP: topP ?? activeModel?.topP,
          topK: topK ?? activeModel?.topK,
          repeatPenalty: repeatPenalty ?? activeModel?.repeatPenalty,
          maxTokens: maxTokens ?? 1536,
          stop,
        });

        recordToolTraceAuditLogs(outcome.toolTrace);
        const pendingApproval = outcome.pendingApproval
          ? createPendingActionSummary(outcome.pendingApproval, activeConvId, activeModel?.id, operationMode)
          : null;

        const toolExecs = outcome.toolTrace.map((t, i) => ({
          id: `exec_${Date.now()}_${i}`,
          tool: t.tool,
          parameters: t.parameters,
          status: (t.blockedByPermission ? 'pending' : t.success ? 'completed' : 'failed') as
            | 'pending'
            | 'completed'
            | 'failed',
          output: t.outputSummary,
          error: t.error,
          durationMs: t.durationMs,
        }));
        const modelLabel = `${activeModel?.name || 'llama-server'} (Local GGUF: ${llamaHealth.endpoint})`;

        if (activeConvId) {
          sqliteDb.appendMessage(activeConvId, {
            id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role: 'assistant',
            content: outcome.content,
            timestamp: Date.now(),
            modelUsed: modelLabel,
            deepSearchUsed: false,
            sources: searchSources,
            toolExecutions: toolExecs,
          });
        }

        return res.json({
          role: 'assistant',
          content: outcome.content,
          model: modelLabel,
          provider: 'llamacpp',
          isLocal: true,
          intent,
          capabilityMode: outcome.capabilityMode,
          conversationId: activeConvId,
          sources: searchSources,
          toolExecutions: toolExecs,
          pendingApproval,
        });
      }

      const llamaResp = await fetch(`${llamaHealth.endpoint}/v1/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(60_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: activeModel?.name || 'local-gguf',
          messages: enrichedMessages,
          temperature: temperature ?? activeModel?.temperature ?? 0.7,
          top_p: topP ?? activeModel?.topP ?? 0.9,
          top_k: topK ?? activeModel?.topK ?? 40,
          repeat_penalty: repeatPenalty ?? activeModel?.repeatPenalty ?? 1.1,
          max_tokens: maxTokens ?? 2048,
          ...(stop ? { stop } : {}),
        }),
      });

      if (llamaResp.ok) {
        const data: any = await llamaResp.json();
        const replyText = data.choices?.[0]?.message?.content || '';
        const modelLabel = `${activeModel?.name || 'llama-server'} (Local GGUF: ${llamaHealth.endpoint})`;

        if (activeConvId) {
          sqliteDb.appendMessage(activeConvId, {
            id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role: 'assistant',
            content: replyText,
            timestamp: Date.now(),
            modelUsed: modelLabel,
            deepSearchUsed: Boolean(deepSearch),
            sources: searchSources,
          });
        }

        return res.json({
          role: 'assistant',
          content: replyText,
          model: modelLabel,
          provider: 'llamacpp',
          finishReason: 'stop',
          isLocal: true,
          intent,
          conversationId: activeConvId,
          sources: searchSources,
          tokens: data.usage?.completion_tokens,
          timings: data.timings,
        });
      }

      const errorText = await llamaResp.text();
      return res.status(502).json({
        error: `llama-server returned HTTP ${llamaResp.status}: ${errorText}`,
        provider: 'llamacpp',
        isLocal: true,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: `Local inference failed: ${err.message}`,
        provider: 'llamacpp',
        isLocal: true,
      });
    }
  });

  app.post('/api/chat/stream', async (req: Request, res: Response) => {
    const {
      messages = [],
      modelId,
      conversationId,
      deepSearch = false,
      operationMode = 'assistant',
      runTools = false,
      temperature,
      topP,
      topK,
      repeatPenalty,
      maxTokens,
      stop,
    } = req.body;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    if (agentOrchestrator.isEmergencyStopped()) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Execution paused: Global Emergency Stop is currently active.' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }

    const lastUserObj = [...messages].reverse().find((m: any) => m.role === 'user');
    const activeConvId: string | undefined = conversationId || undefined;
    if (activeConvId && lastUserObj?.content) {
      sqliteDb.appendMessage(activeConvId, {
        id: `msg_u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        content: String(lastUserObj.content),
        timestamp: Date.now(),
      });
    }

    let searchContext = '';
    let searchSources: Array<{ index: number; title: string; url: string; domain: string; snippet: string }> = [];

    if (deepSearch) {
      const lastUserMsg = lastUserObj?.content;
      if (lastUserMsg) {
        try {
          res.write(`data: ${JSON.stringify({ omnidesk_status: 'Searching the web...' })}\n\n`);
          const results = await searchWeb(lastUserMsg, 5, {
            throwOnError: true,
            searxngUrl: store.searxngUrl,
            category: 'deep_search',
            deepSearchExplicitlyEnabled: true,
          });
          const pages: Array<{ resultIndex: number; page: PageContent }> = [];
          await Promise.all(
            results.slice(0, 3).map(async (r, i) => {
              try {
                const page = await fetchAndExtractPage(r.url, {
                  category: 'deep_search',
                  deepSearchExplicitlyEnabled: true,
                });
                pages.push({ resultIndex: i + 1, page });
              } catch {}
            })
          );
          searchSources = results.map((r, idx) => ({
            index: idx + 1,
            title: r.title,
            url: r.url,
            domain: r.domain,
            snippet: r.snippet,
          }));
          searchContext = searchSources
            .map(s => {
              const p = pages.find(item => item.resultIndex === s.index)?.page;
              return `[${s.index}] ${s.title} (${s.url})\nSnippet: ${s.snippet}${p ? `\nExcerpt: ${p.text.slice(0, 1400)}` : ''}`;
            })
            .join('\n\n');
          res.write(`data: ${JSON.stringify({ omnidesk_sources: searchSources })}\n\n`);
        } catch (err: any) {
          const msg =
            err instanceof NetworkPolicyBlockedError
              ? `[Blocked by Local Network Policy] ${err.message}\n\nSwitch to Deep Search Mode in Network & Privacy or turn off Deep Search for 100% offline chat.`
              : `[Deep Search Error] ${err.message}\n\nDisable Deep Search to continue offline local chat.`;
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: msg } }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          return res.end();
        }
      }
    }

    const activeModel =
      store.models.find(m => m.id === modelId) ||
      store.models.find(m => m.id === store.activeModelId) ||
      store.models[0];

    let llamaHealth = await checkLlamaHealth();
    let llamaRunning = llamaHealth.isHealthy;

    if (!llamaRunning && activeModel && fs.existsSync(activeModel.filePath) && !/mmproj/i.test(activeModel.name||'') && !/mmproj/i.test(path.basename(activeModel.filePath||''))) {
      llamaRunning = await startLlamaServerForModel(activeModel);
      if (llamaRunning) llamaHealth = await checkLlamaHealth();
    }

    if (!llamaRunning) {
      const activeLlamaPort = getLlamaPort();
      const binaryPath = findLlamaServerBinary();
      const offlineMsg = `[Inference Offline]\nLocal llama-server is currently offline on port ${activeLlamaPort} for model "${activeModel?.name || 'Local GGUF'}".\n\nTo fix:\n1. Open GGUF Models tab and make sure your model is selected.\n2. Set llama-server binary path (Windows: llama-server.exe) in GGUF Models -> llama-server Setup.${binaryPath ? `\nDetected binary: ${binaryPath}` : '\nNo llama-server binary was detected.'}\n3. Click "Load / Load Weights" and wait until it becomes Ready.\n4. Then send your message again.`;
      if (activeConvId) {
        sqliteDb.appendMessage(activeConvId, {
          id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          content: offlineMsg,
          timestamp: Date.now(),
          modelUsed: activeModel?.name || 'Local GGUF',
          deepSearchUsed: Boolean(deepSearch),
        });
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: offlineMsg } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }

    const enrichedMessages = await prepareChatMessages(messages, { operationMode, searchContext });
    const lastPrompt = lastUserObj?.content || '';
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const intent = await classifyIntentWithLocalModel({
      prompt: lastPrompt,
      llamaEndpoint: llamaHealth.endpoint,
      modelName: activeModel?.name || 'local-gguf',
      deepSearchEnabled: Boolean(deepSearch),
      operationMode,
      forceTask: Boolean(runTools),
      signal: controller.signal,
    });

    res.write(`data: ${JSON.stringify({ omnidesk_intent: intent })}\n\n`);

    try {
      // Unified agent/tool pipeline inside SSE stream whenever intent classifies as actionable task
      if ((intent.kind === 'computer_task' || runTools) && !deepSearch) {
        const outcome = await runLocalModelToolLoop({
          llamaEndpoint: llamaHealth.endpoint,
          modelName: activeModel?.name || 'local-gguf',
          modelInfo: activeModel,
          messages: enrichedMessages,
          operationMode,
          permissions: store.permissions,
          taskId: activeConvId,
          temperature: temperature ?? activeModel?.temperature ?? 0.6,
          topP: topP ?? activeModel?.topP,
          topK: topK ?? activeModel?.topK,
          repeatPenalty: repeatPenalty ?? activeModel?.repeatPenalty,
          maxTokens: maxTokens ?? 1536,
          stop,
          signal: controller.signal,
          onProgress: ev => {
            if (ev.type === 'status' && ev.message) {
              res.write(`data: ${JSON.stringify({ omnidesk_status: ev.message })}\n\n`);
            } else if (ev.type === 'tool_trace' && ev.item) {
              res.write(`data: ${JSON.stringify({ omnidesk_tool_trace_item: ev.item })}\n\n`);
            }
          },
        });

        recordToolTraceAuditLogs(outcome.toolTrace);
        const pendingApproval = outcome.pendingApproval
          ? createPendingActionSummary(outcome.pendingApproval, activeConvId, activeModel?.id, operationMode)
          : null;

        const toolExecs = outcome.toolTrace.map((t, i) => ({
          id: `exec_${Date.now()}_${i}`,
          tool: t.tool,
          parameters: t.parameters,
          status: (t.blockedByPermission ? 'pending' : t.success ? 'completed' : 'failed') as
            | 'pending'
            | 'completed'
            | 'failed',
          output: t.outputSummary,
          error: t.error,
          durationMs: t.durationMs,
        }));
        const modelLabel = `${activeModel?.name || 'llama-server'} (Local GGUF: ${llamaHealth.endpoint})`;

        res.write(`data: ${JSON.stringify({ omnidesk_tool_executions: toolExecs })}\n\n`);
        if (pendingApproval) {
          res.write(`data: ${JSON.stringify({ omnidesk_pending_approval: pendingApproval })}\n\n`);
        }

        const contentText = outcome.content || '';
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: contentText } }] })}\n\n`);
        res.write(
          `data: ${JSON.stringify({
            omnidesk_done: { model: modelLabel, intent, capabilityMode: outcome.capabilityMode },
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');

        if (activeConvId) {
          sqliteDb.appendMessage(activeConvId, {
            id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role: 'assistant',
            content: contentText,
            timestamp: Date.now(),
            modelUsed: modelLabel,
            deepSearchUsed: false,
            sources: searchSources,
            toolExecutions: toolExecs,
          });
        }
        return res.end();
      }

      const llamaResp = await fetch(`${llamaHealth.endpoint}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: activeModel?.name || 'local-gguf',
          messages: enrichedMessages,
          temperature: temperature ?? activeModel?.temperature ?? 0.7,
          top_p: topP ?? activeModel?.topP ?? 0.9,
          top_k: topK ?? activeModel?.topK ?? 40,
          repeat_penalty: repeatPenalty ?? activeModel?.repeatPenalty ?? 1.1,
          max_tokens: maxTokens ?? 2048,
          ...(stop ? { stop } : {}),
          stream: true,
        }),
        signal: controller.signal,
      });

      if (llamaResp.ok && llamaResp.body) {
        const reader = llamaResp.body.getReader();
        const decoder = new TextDecoder();
        let accumulatedReply = '';
        let sseBuf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          res.write(chunk);

          sseBuf += chunk;
          const lines = sseBuf.split('\n');
          sseBuf = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const parsed = JSON.parse(payload);
              const delta = parsed?.choices?.[0]?.delta?.content;
              if (typeof delta === 'string') accumulatedReply += delta;
            } catch {}
          }
        }
        if (activeConvId && accumulatedReply.trim()) {
          sqliteDb.appendMessage(activeConvId, {
            id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            role: 'assistant',
            content: accumulatedReply,
            timestamp: Date.now(),
            modelUsed: `${activeModel?.name || 'Local GGUF'} (llama.cpp)`,
            deepSearchUsed: Boolean(deepSearch),
            sources: searchSources,
          });
        }
        return res.end();
      }

      const errTxt = await llamaResp.text();
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `\n[llama-server Error HTTP ${llamaResp.status}: ${errTxt}]` } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    } catch (streamErr: any) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `\n[Local Stream Error: ${streamErr.message}]` } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }
  });

  // ----------------- Developer Assistant API (Strictly Confined to Authorized Workspace Root) -----------------

  function ensureActiveDeveloperRoot(requestedDir?: string): string {
    const activeProject = store.projects.find(p => p.active) || store.projects[0];
    const configuredRoot = activeProject?.directoryPath || '.';
    developerService.setAuthorizedRoot(configuredRoot);
    if (!requestedDir || requestedDir === '.' || requestedDir === configuredRoot) {
      return developerService.getAuthorizedRoot();
    }
    return developerService.resolveWithinRoot(requestedDir);
  }

  app.post('/api/developer/inspect', async (req: Request, res: Response) => {
    const { directoryPath = '.' } = req.body || {};
    let targetDir: string;
    try {
      targetDir = ensureActiveDeveloperRoot(String(directoryPath));
    } catch (err: any) {
      if (err instanceof PathEscapeError) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      return res.status(400).json({ error: err.message });
    }

    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      return res.status(404).json({ error: `Project directory does not exist: ${targetDir}` });
    }

    try {
      const entries = fs.readdirSync(targetDir, { withFileTypes: true });
      const files: Array<{ name: string; isDir: boolean; size: number; ext: string }> = [];

      for (const entry of entries) {
        if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
        if (['node_modules', 'dist', 'venv', 'bin', 'release', 'dist-electron'].includes(entry.name)) continue;
        const full = path.join(targetDir, entry.name);
        try {
          const stat = fs.statSync(full);
          files.push({ name: entry.name, isDir: entry.isDirectory(), size: stat.size, ext: path.extname(entry.name) });
        } catch {}
      }

      const frameworkChecks: Record<string, string> = {
        'package.json': 'Node.js / JavaScript / TypeScript',
        'tsconfig.json': 'TypeScript',
        'requirements.txt': 'Python',
        'pyproject.toml': 'Python Poetry/Flit',
        'Cargo.toml': 'Rust (Cargo)',
        'go.mod': 'Go',
      };

      const detectedFrameworks = Object.entries(frameworkChecks)
        .filter(([cfg]) => fs.existsSync(path.join(targetDir, cfg)))
        .map(([, label]) => label);

      let testCommand = '';
      if (fs.existsSync(path.join(targetDir, 'package.json'))) {
        try {
          const pkg = JSON.parse(fs.readFileSync(path.join(targetDir, 'package.json'), 'utf-8'));
          if (pkg.scripts?.test) testCommand = 'npm test';
        } catch {}
      } else if (fs.existsSync(path.join(targetDir, 'requirements.txt')) || fs.existsSync(path.join(targetDir, 'pytest.ini'))) {
        testCommand = 'pytest';
      }

      let gitBranch = 'N/A';
      let gitStatus = 'Not a git repo';
      try {
        gitBranch = (await execAsync('git rev-parse --abbrev-ref HEAD', { cwd: targetDir, timeout: 2000 })).stdout.trim();
        gitStatus = (await execAsync('git status --short', { cwd: targetDir, timeout: 2000 })).stdout.trim() || 'Clean working tree';
      } catch {}

      res.json({
        directory: targetDir,
        detectedFrameworks: detectedFrameworks.length > 0 ? detectedFrameworks : ['Generic Workspace'],
        testCommand,
        gitBranch,
        gitStatus,
        files: files.slice(0, 60),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/developer/read-file', async (req: Request, res: Response) => {
    const { filePath, directoryPath = '.' } = req.body || {};
    if (!filePath) return res.status(400).json({ error: 'filePath is required' });
    try {
      ensureActiveDeveloperRoot(String(directoryPath));
      const resolvedFile = developerService.resolveWithinRoot(String(filePath));
      if (!fs.existsSync(resolvedFile) || !fs.statSync(resolvedFile).isFile()) {
        return res.status(404).json({ error: `File not found in workspace: ${filePath}` });
      }
      const data = await developerService.readFile(String(filePath));
      res.json({
        filePath: resolvedFile,
        content: data.content,
        lineCount: data.lines,
        sizeBytes: data.sizeBytes,
        ext: path.extname(resolvedFile),
      });
    } catch (err: any) {
      if (err instanceof PathEscapeError) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/developer/diff-preview', async (req: Request, res: Response) => {
    const { filePath, content, directoryPath = '.' } = req.body || {};
    if (!filePath || content === undefined) {
      return res.status(400).json({ error: 'filePath and content are required' });
    }
    try {
      ensureActiveDeveloperRoot(String(directoryPath));
      const preview = await developerService.diffPreview(String(filePath), String(content));
      res.json(preview);
    } catch (err: any) {
      if (err instanceof PathEscapeError) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/developer/write-file', async (req: Request, res: Response) => {
    const { filePath, content, directoryPath = '.' } = req.body || {};
    if (!filePath || content === undefined) {
      return res.status(400).json({ error: 'filePath and content are required' });
    }
    try {
      ensureActiveDeveloperRoot(String(directoryPath));
      const targetPath = developerService.resolveWithinRoot(String(filePath));
      let originalContent = '';
      let backupPath = '';
      if (fs.existsSync(targetPath)) {
        originalContent = fs.readFileSync(targetPath, 'utf-8');
        backupPath = await developerService.createBackup(String(filePath));
      }
      const diff = developerService.compareChanges(String(filePath), originalContent, String(content));
      atomicWriteFileSync(targetPath, String(content));
      res.json({
        success: true,
        filePath: targetPath,
        backupPath,
        diff,
        originalLength: originalContent.length,
        newLength: String(content).length,
        linesWritten: String(content).split('\n').length,
      });
    } catch (err: any) {
      if (err instanceof PathEscapeError) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/developer/run-tests', async (req: Request, res: Response) => {
    const { command = 'npm test', directoryPath = '.' } = req.body || {};
    let targetDir: string;
    try {
      targetDir = ensureActiveDeveloperRoot(String(directoryPath));
    } catch (err: any) {
      if (err instanceof PathEscapeError) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      return res.status(400).json({ error: err.message });
    }

    const startT = Date.now();
    try {
      const check = isDangerousCommand(String(command));
      if (check.dangerous) return res.status(403).json({ error: `Rejected dangerous command: ${check.pattern}` });

      const proc = await execAsync(String(command), { cwd: targetDir, timeout: 30000, maxBuffer: 1024 * 1024 });
      res.json({ exitCode: 0, success: true, stdout: proc.stdout, stderr: proc.stderr, durationMs: Date.now() - startT });
    } catch (err: any) {
      res.json({
        exitCode: err.code ?? 1,
        success: false,
        stdout: err.stdout || '',
        stderr: err.stderr || err.message,
        durationMs: Date.now() - startT,
      });
    }
  });

  // ----------------- Real Diagnostics Center API (14 Runnable Subsystems) -----------------

  const DIAGNOSTIC_CHECK_CATALOG = [
    { id: 'backend', name: 'Backend Server & SQLite Storage', category: 'Core Runtime', endpoint: '/api/environment/capabilities' },
    { id: 'companion', name: 'Desktop Companion Connectivity', category: 'Desktop Bridge', endpoint: '127.0.0.1:8765/health' },
    { id: 'auth', name: 'Companion Token Authentication', category: 'Desktop Bridge', endpoint: '127.0.0.1:8765/auth/verify' },
    { id: 'screenshot', name: 'Workstation Screen Capture', category: 'Vision & Screen', endpoint: '/screen/capture' },
    { id: 'ocr', name: 'Local Screen OCR Extraction', category: 'Vision & Screen', endpoint: '/screen/observe (OCR)' },
    { id: 'uia', name: 'Windows UI Automation Tree', category: 'Vision & Screen', endpoint: '/screen/observe (UIA)' },
    { id: 'app_launch', name: 'Installed Application Discovery', category: 'OS Control', endpoint: '/applications/discover' },
    { id: 'mouse', name: 'Virtual Desktop Bounds & Mouse Readiness', category: 'OS Control', endpoint: '/monitors' },
    { id: 'keyboard', name: 'Foreground Window & Keyboard Dispatch Readiness', category: 'OS Control', endpoint: '/context/active' },
    { id: 'file_access', name: 'Authorized Project Root & Escape Guard', category: 'Developer Security', endpoint: 'developerService.resolveWithinRoot' },
    { id: 'terminal', name: 'Workstation Safe Terminal Boundary', category: 'OS Control', endpoint: '/terminal/execute' },
    { id: 'gguf_runtime', name: 'llama-server OS Binary & Runnable GGUF', category: 'Local AI', endpoint: 'discoverLlamaBinaryOnHost' },
    { id: 'model_inference', name: 'Live Local GGUF Completion Probe', category: 'Local AI', endpoint: `127.0.0.1:${DEFAULT_LLAMA_PORT}/v1/chat/completions` },
    { id: 'agent_tool_calling', name: 'Tool Registry, Schema Validator & Capability Detector', category: 'Agent Engine', endpoint: 'TOOL_DEFINITIONS' },
  ] as const;

  app.get('/api/diagnostics/checks', (_req: Request, res: Response) => {
    const port = getLlamaPort();
    res.json({
      checks: DIAGNOSTIC_CHECK_CATALOG.map(c =>
        c.id === 'model_inference' ? { ...c, endpoint: `127.0.0.1:${port}/v1/chat/completions` } : c
      ),
    });
  });

  async function runDiagnosticCheck(checkId: string) {
    const start = Date.now();
    const meta = DIAGNOSTIC_CHECK_CATALOG.find(c => c.id === checkId);
    if (!meta) {
      return {
        id: checkId,
        name: checkId,
        category: 'Unknown',
        status: 'failed' as const,
        endpoint: 'N/A',
        durationMs: 0,
        summary: `Unknown diagnostic check "${checkId}".`,
        error: 'UNKNOWN_CHECK_ID',
        remediation: 'Choose a valid check ID from /api/diagnostics/checks.',
        timestamp: Date.now(),
      };
    }

    const companionBase = `http://${store.companionConfig.host}:${store.companionConfig.port}`;
    const finish = (
      status: 'passed' | 'failed' | 'blocked',
      summary: string,
      opts?: { error?: string; remediation?: string; details?: Record<string, any>; endpoint?: string }
    ) => ({
      id: meta.id,
      name: meta.name,
      category: meta.category,
      status,
      endpoint: opts?.endpoint || meta.endpoint,
      durationMs: Date.now() - start,
      summary,
      error: opts?.error,
      remediation: opts?.remediation,
      details: opts?.details,
      timestamp: Date.now(),
    });

    const compHealth = await agentOrchestrator.checkCompanionHealth();

    switch (checkId) {
      case 'backend': {
        const convCount = sqliteDb.listConversations(5).length;
        return finish('passed', `SQLite operational at ${sqliteDb.dbPath}; ${store.models.length} models & ${convCount} recent conversations persisted.`, {
          details: { dbPath: sqliteDb.dbPath, dataDir: DATA_DIR, modelsCount: store.models.length },
        });
      }

      case 'companion': {
        if (compHealth.reachable) {
          return finish('passed', `Companion reachable at ${companionBase} (${compHealth.latencyMs}ms).`, {
            details: compHealth.details,
          });
        }
        return finish('blocked', `Companion is offline at ${companionBase}.`, {
          error: 'COMPANION_OFFLINE',
          remediation: 'Run local-agent/start.bat on Windows or launch the packaged OmniDesk Desktop Electron app.',
        });
      }

      case 'auth': {
        if (!compHealth.reachable) {
          return finish('blocked', `Cannot verify companion token: bridge is offline at ${companionBase}.`, {
            error: 'COMPANION_OFFLINE',
            remediation: 'Start local-agent first on 127.0.0.1:8765.',
          });
        }
        if (compHealth.authenticated) {
          return finish('passed', `Authenticated companion handshake verified (${maskSecretToken(store.companionConfig.token)}).`);
        }
        return finish('failed', `Companion responded on ${companionBase}, but X-OmniDesk-Token authentication failed.`, {
          error: 'INVALID_COMPANION_TOKEN',
          remediation: 'Open Desktop Companion Setup and regenerate or pair the matching companion.secret token.',
        });
      }

      case 'screenshot': {
        if (!compHealth.online) {
          return finish('blocked', 'Screen capture check skipped because desktop companion is offline or unpaired.', {
            error: 'COMPANION_OFFLINE',
            remediation: 'Connect desktop companion on Windows with an active desktop session.',
          });
        }
        try {
          const r = await fetch(`${companionBase}/screen/capture`, {
            method: 'POST',
            signal: AbortSignal.timeout(4000),
            headers: { 'Content-Type': 'application/json', 'X-OmniDesk-Token': store.companionConfig.token },
            body: JSON.stringify({ mode: 'desktop' }),
          });
          const data: any = await r.json().catch(() => ({}));
          if (r.ok && (data.data_url || data.base64)) {
            return finish('passed', `Captured display image ${data.width}x${data.height} (${data.format || 'png'}).`, {
              details: { width: data.width, height: data.height },
            });
          }
          return finish('failed', `Screen capture returned HTTP ${r.status}: ${data.detail || 'No pixel data'}.`, {
            error: data.detail || `HTTP_${r.status}`,
            remediation: 'Verify an unlocked interactive display and mss/Pillow installation in local-agent.',
          });
        } catch (err: any) {
          return finish('failed', `Screen capture error: ${err.message}`, { error: err.message });
        }
      }

      case 'ocr':
      case 'uia': {
        if (!compHealth.online) {
          return finish('blocked', `${checkId.toUpperCase()} check skipped because desktop companion is offline or unpaired.`, {
            error: 'COMPANION_OFFLINE',
            remediation: 'Connect desktop companion on Windows.',
          });
        }
        try {
          const r = await fetch(`${companionBase}/screen/observe`, {
            method: 'POST',
            signal: AbortSignal.timeout(5000),
            headers: { 'Content-Type': 'application/json', 'X-OmniDesk-Token': store.companionConfig.token },
            body: JSON.stringify({ include_ocr: checkId === 'ocr', include_uia: checkId === 'uia' }),
          });
          const data: any = await r.json().catch(() => ({}));
          if (checkId === 'ocr') {
            if (r.ok && data.ocr_available) {
              return finish('passed', `OCR engine (${data.ocr_engine}) active; extracted ${String(data.ocr_text || '').length} chars.`, {
                details: { engine: data.ocr_engine, chars: String(data.ocr_text || '').length },
              });
            }
            return finish('failed', `No local OCR engine returned text (engine: ${data.ocr_engine || 'none'}).`, {
              error: 'OCR_ENGINE_UNAVAILABLE',
              remediation: 'Use Windows 10/11 built-in WinRT OCR or install Tesseract OCR + pytesseract.',
            });
          }
          if (r.ok && Array.isArray(data.uia_elements) && data.uia_elements.length > 0) {
            return finish('passed', `UI Automation enumerated ${data.uia_elements.length} interactive controls on active window.`, {
              details: { count: data.uia_elements.length, activeWindow: data.active_window?.window_title },
            });
          }
          return finish('failed', `UIA tree returned 0 elements on current window.`, {
            error: 'UIA_EMPTY',
            remediation: 'Run on Windows with pywinauto/uiautomation installed and an active desktop window.',
          });
        } catch (err: any) {
          return finish('failed', `${checkId.toUpperCase()} check error: ${err.message}`, { error: err.message });
        }
      }

      case 'app_launch': {
        if (!compHealth.online) {
          return finish('blocked', 'Application discovery requires online Windows companion.', {
            error: 'COMPANION_OFFLINE',
            remediation: 'Start desktop companion on Windows.',
          });
        }
        const r = await fetch(`${companionBase}/applications/discover`, {
          headers: { 'X-OmniDesk-Token': store.companionConfig.token },
          signal: AbortSignal.timeout(4000),
        }).catch(() => null);
        if (!r || !r.ok) {
          return finish('failed', 'Companion /applications/discover endpoint failed.', { error: 'APP_DISCOVERY_FAILED' });
        }
        const d: any = await r.json().catch(() => ({}));
        const count = Array.isArray(d.applications) ? d.applications.length : 0;
        return finish(count > 0 ? 'passed' : 'failed', `Discovered ${count} installed applications.`, {
          details: { count, sample: (d.applications || []).slice(0, 5).map((a: any) => a.name) },
        });
      }

      case 'mouse': {
        if (!compHealth.online) {
          return finish('blocked', 'Mouse/bounds check requires online desktop companion.', {
            error: 'COMPANION_OFFLINE',
            remediation: 'Start desktop companion on an interactive desktop session.',
          });
        }
        const r = await fetch(`${companionBase}/monitors`, {
          headers: { 'X-OmniDesk-Token': store.companionConfig.token },
          signal: AbortSignal.timeout(3000),
        }).catch(() => null);
        const d: any = r ? await r.json().catch(() => ({})) : {};
        const mons = Array.isArray(d.monitors) ? d.monitors : [];
        return mons.length > 0
          ? finish('passed', `Virtual display bounds ready (${mons.length} monitor(s), primary ${mons[0]?.width}x${mons[0]?.height}).`, { details: d })
          : finish('failed', 'No physical monitors reported for mouse coordinate validation.', { error: 'NO_MONITORS' });
      }

      case 'keyboard': {
        if (!compHealth.online) {
          return finish('blocked', 'Keyboard target verification requires online desktop companion.', {
            error: 'COMPANION_OFFLINE',
            remediation: 'Start desktop companion on Windows.',
          });
        }
        const r = await fetch(`${companionBase}/context/active`, {
          headers: { 'X-OmniDesk-Token': store.companionConfig.token },
          signal: AbortSignal.timeout(2500),
        }).catch(() => null);
        const d: any = r ? await r.json().catch(() => ({})) : {};
        return r?.ok && d.window_title
          ? finish('passed', `Active foreground target ready: "${d.window_title}" (${d.app_name}).`, { details: d })
          : finish('failed', 'No foreground window detected to accept verified keyboard input.', {
              error: 'NO_FOREGROUND_WINDOW',
              remediation: 'Ensure desktop is unlocked with an active application window.',
            });
      }

      case 'file_access': {
        const root = developerService.getAuthorizedRoot();
        let escapeBlocked = false;
        try {
          developerService.resolveWithinRoot('../../../../../../etc/passwd');
        } catch (err: any) {
          escapeBlocked = err instanceof PathEscapeError;
        }
        return escapeBlocked
          ? finish('passed', `Workspace confinement active at "${root}"; path traversal probe rejected.`, {
              details: { authorizedRoot: root, escapeBlocked },
            })
          : finish('failed', 'Workspace path-escape check failed!', { error: 'PATH_CONFINEMENT_FAILED' });
      }

      case 'terminal': {
        if (!compHealth.online) {
          return finish('blocked', 'Workstation terminal execution boundary requires online desktop companion.', {
            error: 'COMPANION_OFFLINE',
            remediation: 'Start desktop companion on Windows to validate /terminal/execute.',
          });
        }
        const r = await fetch(`${companionBase}/terminal/execute`, {
          method: 'POST',
          signal: AbortSignal.timeout(5000),
          headers: { 'Content-Type': 'application/json', 'X-OmniDesk-Token': store.companionConfig.token },
          body: JSON.stringify({ command: 'echo omnidesk_diag_ok' }),
        }).catch(() => null);
        const d: any = r ? await r.json().catch(() => ({})) : {};
        return r?.ok && d.exit_code === 0 && String(d.stdout || '').includes('omnidesk_diag_ok')
          ? finish('passed', 'Safe terminal executed diagnostic echo with exit code 0.')
          : finish('failed', `Terminal check failed: ${d.detail || d.stderr || 'No response'}`, { error: 'TERMINAL_FAILED' });
      }

      case 'gguf_runtime': {
        const bin = findLlamaServerBinary();
        const runnableModels = store.models.filter(m => !/mmproj/i.test(m.name||'') && !/mmproj/i.test(path.basename(m.filePath||'')));
        if (!bin) {
          return finish(
            'blocked',
            `Compatible llama-server executable for ${process.platform} not found (${runnableModels.length} runnable GGUF registered).`,
            {
              error: 'LLAMA_BINARY_MISSING',
              remediation:
                process.platform === 'win32'
                  ? 'Select llama-server.exe in GGUF Models -> llama-server Setup.'
                  : 'Install Linux llama-server or test on Windows with llama-server.exe.',
            }
          );
        }
        return runnableModels.length > 0
          ? finish('passed', `Found OS-compatible runtime ${bin} and ${runnableModels.length} runnable GGUF model(s).`, {
              details: { binaryPath: bin, runnableCount: runnableModels.length },
            })
          : finish('blocked', `Found runtime ${bin}, but no runnable (>=50MB) GGUF model is registered yet.`, {
              error: 'NO_RUNNABLE_GGUF',
              remediation: 'Download or select a full >=50MB GGUF weight file in GGUF Models.',
            });
      }

      case 'model_inference': {
        const llamaHealth = await checkLlamaHealth();
        if (!llamaHealth.isHealthy) {
          return finish('blocked', `llama-server is not running on port ${llamaHealth.port}.`, {
            endpoint: `${llamaHealth.endpoint}/v1/chat/completions`,
            error: 'LLAMA_SERVER_OFFLINE',
            remediation: 'Load a runnable GGUF model in GGUF Models first.',
          });
        }
        try {
          const r = await fetch(`${llamaHealth.endpoint}/v1/chat/completions`, {
            method: 'POST',
            signal: AbortSignal.timeout(12000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: llamaHealth.servedModel || 'local-gguf',
              messages: [{ role: 'user', content: 'Reply strictly with OK' }],
              max_tokens: 6,
              temperature: 0,
            }),
          });
          const d: any = await r.json().catch(() => ({}));
          const text = d?.choices?.[0]?.message?.content?.trim();
          return r.ok && text
            ? finish('passed', `Live local GGUF responded: "${text.slice(0, 60)}" (model: ${llamaHealth.servedModel || 'local'}).`, {
                endpoint: `${llamaHealth.endpoint}/v1/chat/completions`,
              })
            : finish('failed', `llama-server /v1/chat/completions returned HTTP ${r.status}.`, {
                endpoint: `${llamaHealth.endpoint}/v1/chat/completions`,
                error: `HTTP_${r.status}`,
              });
        } catch (err: any) {
          return finish('failed', `Inference request failed: ${err.message}`, { error: err.message });
        }
      }

      case 'agent_tool_calling': {
        const valid = validateToolArguments('launch_application', { appName: 'notepad' });
        const invalid = validateToolArguments('launch_application', {});
        const activeModel = store.models.find(m => m.id === store.activeModelId);
        const cap = detectModelToolCapability(activeModel);
        if (valid.valid && !invalid.valid) {
          return finish(
            'passed',
            `${Object.keys(TOOL_DEFINITIONS).length} registered tools; schema validator operational; active model capability: ${cap.mode}.`,
            { details: { toolCount: Object.keys(TOOL_DEFINITIONS).length, activeModelCapability: cap } }
          );
        }
        return finish('failed', 'Tool argument schema validation check failed.', { error: 'VALIDATOR_FAILED' });
      }

      default:
        return finish('failed', 'Unhandled diagnostic check.');
    }
  }

  app.post('/api/diagnostics/run/:checkId', async (req: Request, res: Response) => {
    const result = await runDiagnosticCheck(req.params.checkId);
    res.json(result);
  });

  app.post('/api/diagnostics/run-all', async (_req: Request, res: Response) => {
    const results = [];
    for (const c of DIAGNOSTIC_CHECK_CATALOG) {
      results.push(await runDiagnosticCheck(c.id));
    }
    res.json({ results, timestamp: Date.now() });
  });

  app.post('/api/shutdown', async (_req: Request, res: Response) => {
    await stopHostLlamaProcess();
    try {
      await fetch(`http://${store.companionConfig.host}:${store.companionConfig.port}/llama/stop`, {
        method: 'POST',
        signal: AbortSignal.timeout(800),
        headers: { 'X-OmniDesk-Token': store.companionConfig.token },
      });
    } catch {}
    res.json({ success: true });
    setTimeout(() => {
      sqliteDb.close();
      process.exit(0);
    }, 100);
  });

  // ----------------- Vite Dev Middleware or Production Static Serving -----------------

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const listenHost = process.env.HOST || '127.0.0.1';
  const httpServer = app.listen(PORT, listenHost, () => {
    const activeLlamaPort = getLlamaPort();
    console.log(`[OmniDesk AI] Local server bound strictly to http://${listenHost}:${PORT} (SQLite: ${sqliteDb.dbPath}, LlamaPort: ${activeLlamaPort}, Policy: ${outboundNetworkController.getMode()})`);
    // Auto-warm ONLY genuinely runnable models (never header-only test fixtures)
    const defaultModel =
      store.models.find(m => m.id === store.activeModelId && m.isRunnable !== false && !m.isTestFixture) ||
      store.models.find(m => m.isRunnable !== false && !m.isTestFixture);

    if (defaultModel && fs.existsSync(defaultModel.filePath)) {
      startLlamaServerForModel(defaultModel).then(ok => {
        if (ok) console.log(`[OmniDesk AI] Active GGUF model "${defaultModel.name}" auto-loaded on port ${activeLlamaPort}.`);
      }).catch(() => {});
    }
  });

  const gracefulExit = async () => {
    await stopHostLlamaProcess();
    sqliteDb.close();
    httpServer.close(() => process.exit(0));
  };
  process.once('SIGTERM', gracefulExit);
  process.once('SIGINT', gracefulExit);
}

startServer().catch(err => {
  console.error('[OmniDesk AI] Failed to start server:', err);
  process.exit(1);
});

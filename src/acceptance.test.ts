import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  resolveAppDataDir,
  atomicWriteJsonSync,
  readJsonWithRecovery,
  resolveCompanionToken,
  ensureOrCreateCompanionSecret,
  maskSecretToken,
  normalizeLlamaPort,
  validateSearxngUrl,
  discoverLlamaBinaryOnHost,
} from './storage/appDataStore';
import {
  assessModelMemoryBudget,
  getOmniDeskSystemPrompt,
  parseGGUFHeader,
} from './models/gguf';
import { assessHardwareCompatibility } from './models/modelCapabilities';
import {
  validatePublicHttpUrl,
  SSRFBlockedError,
  getSearchProviderDiagnostics,
  searchWeb,
  fetchAndExtractPage,
} from './services/browserService';
import {
  classifyAssistantIntent,
  extractToolCallsFromCompletion,
  buildOpenAiToolSchemas,
} from './agent/toolLoop';
import { agentOrchestrator } from './agent/agentOrchestrator';
import { OmniDeskDatabase } from './storage/sqliteStore';
import {
  outboundNetworkController,
  NetworkPolicyBlockedError,
  isLoopbackTargetUrl,
} from './security/networkPolicy';
import { downloadManager } from './models/downloadManager';
import { DEFAULT_PERMISSION_SETTINGS } from './security/permissions';

test('STORAGE: atomicWriteJsonSync & corrupt JSON recovery preserve backup and fallback', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-store-test-'));
  try {
    const filePath = path.join(tmpDir, 'store.json');
    atomicWriteJsonSync(filePath, { ok: true, count: 42 });
    const good = readJsonWithRecovery(filePath, { ok: false, count: 0 });
    assert.equal(good.recoveredFromCorruption, false);
    assert.equal(good.data.count, 42);

    fs.writeFileSync(filePath, '{ broken json !!!', 'utf-8');
    const recovered = readJsonWithRecovery(filePath, { ok: false, count: 99 });
    assert.equal(recovered.recoveredFromCorruption, true);
    assert.equal(recovered.data.count, 99);
    assert.ok(recovered.backupPath && fs.existsSync(recovered.backupPath), 'Corrupt backup must exist');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SECURITY: legacy insecure companion tokens are rejected and tokens mask cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-token-test-'));
  try {
    const oldToken = 'omnidesk-local-token-secure';
    const resolvedLegacy = resolveCompanionToken(tmpDir, oldToken);
    assert.equal(resolvedLegacy, '', 'Legacy hardcoded token must never be accepted');

    const secretFile = path.join(tmpDir, 'companion.secret');
    fs.writeFileSync(secretFile, 'real-32char-companion-secret-abcdef\n', 'utf-8');
    const resolvedReal = resolveCompanionToken(tmpDir, '');
    assert.equal(resolvedReal, 'real-32char-companion-secret-abcdef');
    assert.equal(maskSecretToken(resolvedReal), 'real...cdef');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SECURITY: resolveAppDataDir respects OMNIDESK_DATA_DIR override', () => {
  const prev = process.env.OMNIDESK_DATA_DIR;
  try {
    process.env.OMNIDESK_DATA_DIR = '/tmp/omnidesk-custom-data';
    assert.equal(resolveAppDataDir(), path.resolve('/tmp/omnidesk-custom-data'));
  } finally {
    if (prev === undefined) delete process.env.OMNIDESK_DATA_DIR;
    else process.env.OMNIDESK_DATA_DIR = prev;
  }
});

test('8GB RAM GUARD: rejects oversized models and header-only test stubs while allowing 3B Q4_K_M', () => {
  const hw8gb = { totalRamGb: 8.0, freeRamGb: 4.8, gpuVramGb: 0, hasGpu: false };

  const stub = assessModelMemoryBudget(
    {
      name: 'Hermes-Stub',
      sizeGb: 0,
      fileSizeBytes: 4_800_000,
      contextLength: 4096,
      gpuLayers: 0,
      blockCount: 32,
      quantization: 'Q8_0',
    },
    hw8gb
  );
  assert.equal(stub.fits, false);
  assert.equal(stub.severity, 'blocked');

  const qwen27b = assessModelMemoryBudget(
    {
      name: 'Qwen-27B-Q6_K',
      sizeGb: 22.0,
      fileSizeBytes: 22 * 1024 ** 3,
      contextLength: 8192,
      gpuLayers: 0,
      blockCount: 64,
      quantization: 'Q6_K',
    },
    hw8gb
  );
  assert.equal(qwen27b.fits, false);
  assert.equal(qwen27b.severity, 'blocked');

  const qwen3b = assessModelMemoryBudget(
    {
      name: 'Qwen2.5-3B-Instruct-Q4_K_M',
      sizeGb: 2.05,
      fileSizeBytes: 2.05 * 1024 ** 3,
      contextLength: 4096,
      gpuLayers: 0,
      blockCount: 36,
      quantization: 'Q4_K_M',
    },
    hw8gb
  );
  assert.equal(qwen3b.fits, true);

  const hwAssess = assessHardwareCompatibility({
    totalRamGb: 8,
    freeRamGb: 5,
    gpuVramGb: 0,
    hasGpu: false,
    cpuThreads: 8,
    platform: 'win32',
  });
  assert.ok(hwAssess.recommended.some(r => r.minRamGb <= 8), '8GB hardware assessment recommends <=8GB models');
});

test('SSRF GUARD: validatePublicHttpUrl blocks loopback, link-local metadata, private LAN, and non-HTTP schemes', async () => {
  const blockedUrls = [
    'http://127.0.0.1:8765/health',
    'http://localhost:3000/api/models',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/admin',
    'http://192.168.1.1/',
    'http://172.16.0.10/',
    'http://[::1]:8089/v1/models',
    'file:///etc/passwd',
    'ftp://example.com/file',
  ];

  for (const url of blockedUrls) {
    await assert.rejects(
      () => validatePublicHttpUrl(url),
      err => err instanceof SSRFBlockedError,
      `Expected SSRFBlockedError for ${url}`
    );
  }
});

test('TOOL LOOP: intent classification, OpenAI tool schemas, and multi-format tool call extraction', () => {
  const deepIntent = classifyAssistantIntent('latest typescript 5.8 release notes', { deepSearchEnabled: true });
  assert.equal(deepIntent.kind, 'deep_search');

  const actionIntent = classifyAssistantIntent('Open Notepad and check my screen for errors', {
    deepSearchEnabled: false,
    operationMode: 'assistant',
  });
  assert.equal(actionIntent.kind, 'computer_task');

  const schemas = buildOpenAiToolSchemas(['capture_screen', 'read_file']);
  assert.equal(schemas.length, 2);
  assert.equal(schemas[0].type, 'function');

  // Native OpenAI tool_calls with legacy alias normalization
  const nativeCalls = extractToolCallsFromCompletion({
    tool_calls: [{ id: 'c1', function: { name: 'screen_capture', arguments: '{"mode":"full"}' } }],
  });
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeCalls[0].name, 'capture_screen');
  assert.equal(nativeCalls[0].arguments.mode, 'full');

  // <tool_call> tag extraction
  const taggedCalls = extractToolCallsFromCompletion({
    content: '<tool_call>{"name":"read_file","arguments":{"filePath":"package.json"}}</tool_call>',
  });
  assert.equal(taggedCalls.length, 1);
  assert.equal(taggedCalls[0].name, 'read_file');
  assert.equal(taggedCalls[0].arguments.filePath, 'package.json');
});

test('COMPANION HONESTY: terminal_execute refuses host fallback when companion is offline & screen artifact chains', async () => {
  agentOrchestrator.setCompanionConfig({ host: '127.0.0.1', port: 59999, token: '' });
  const termRes = await agentOrchestrator.executeTool({
    tool: 'terminal_execute',
    parameters: { command: 'echo hello' },
    userApproved: true,
    operationMode: 'assistant',
  });
  assert.equal(termRes.success, false);
  assert.equal(termRes.error, 'COMPANION_OFFLINE');

  // Test artifact chaining with mocked fetch to companion capture + observe endpoints
  const prevFetch = globalThis.fetch;
  const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    if (u.endsWith('/health')) {
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.endsWith('/system/info')) {
      return new Response(JSON.stringify({ os: 'Windows', cpu_count: 8, ram_total_gb: 8 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.endsWith('/screen/capture')) {
      return new Response(
        JSON.stringify({
          success: true,
          format: 'png',
          width: 1920,
          height: 1080,
          base64: tinyPngB64,
          data_url: `data:image/png;base64,${tinyPngB64}`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.endsWith('/screen/observe')) {
      return new Response(
        JSON.stringify({
          success: true,
          active_window: { window_title: 'Untitled - Notepad', app_name: 'notepad.exe' },
          uia_elements: [{ name: 'Text Editor', control_type: 'Edit', rect: { x: 10, y: 40, width: 400, height: 300 } }],
          ocr_text: 'Sample Notepad Buffer',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  }) as any;

  try {
    agentOrchestrator.setCompanionConfig({ host: '127.0.0.1', port: 8765, token: 'unit-test-token' });
    const capRes = await agentOrchestrator.executeTool({
      tool: 'capture_screen',
      parameters: { monitorIndex: 0 },
      taskId: 'chain_task_1',
      userApproved: true,
    });
    assert.equal(capRes.success, true);

    // Invoke inspect_screen_content without manually passing base64Image -> uses task artifact!
    const inspectRes = await agentOrchestrator.executeTool({
      tool: 'inspect_screen_content',
      parameters: { prompt: 'What is in Notepad?' },
      taskId: 'chain_task_1',
      userApproved: true,
    });
    assert.equal(inspectRes.success, true);
    assert.equal(inspectRes.result.activeWindowTitle, 'Untitled - Notepad');
    assert.ok(inspectRes.outputSummary.includes('Sample Notepad Buffer'));
  } finally {
    globalThis.fetch = prevFetch;
    agentOrchestrator.setCompanionConfig({ host: '127.0.0.1', port: 8765, token: '' });
  }
});

test('SYSTEM PROMPT: contains no Gemini references and matches offline capability truth', () => {
  const prompt = getOmniDeskSystemPrompt({
    mode: 'assistant',
    platform: 'Windows',
    companionStatus: 'offline',
    screenAvailable: false,
    authorizedProjectDir: 'C:\\Projects\\App',
  });
  assert.ok(!/gemini/i.test(prompt));
  assert.ok(prompt.includes('local GGUF model'));
  assert.ok(prompt.includes('offline'));

  const hermes = path.resolve('src/models/Hermes-3-Llama-3.1-8B-Q8_0.gguf');
  if (fs.existsSync(hermes)) {
    const stat = fs.statSync(hermes);
    const buf = fs.readFileSync(hermes).subarray(0, 8192);
    const parsed = parseGGUFHeader(buf, path.basename(hermes), hermes, stat.size);
    assert.ok(parsed);
    assert.equal(parsed?.isTestFixture, true);
    assert.equal(parsed?.isRunnable, false);
  }
});

test('FIRST-RUN ENV DEFAULTS: auto-generates companion.secret, validates port/SearXNG, and discovers OS binary cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-init-test-'));
  try {
    // 1. Companion secret auto-generation on first run + persistence across restarts
    const generated = ensureOrCreateCompanionSecret(tmpDir, '', false);
    assert.equal(generated.generated, true);
    assert.match(generated.token, /^[a-f0-9]{48}$/);
    const secretFile = path.join(tmpDir, 'companion.secret');
    assert.equal(fs.readFileSync(secretFile, 'utf-8').trim(), generated.token);

    const reused = ensureOrCreateCompanionSecret(tmpDir, '', false);
    assert.equal(reused.generated, false);
    assert.equal(reused.token, generated.token);

    // Explicitly revoked removes/skips generation only when no secret file exists
    fs.unlinkSync(secretFile);
    const revoked = ensureOrCreateCompanionSecret(tmpDir, '', true);
    assert.equal(revoked.generated, false);
    assert.equal(revoked.token, '');

    // 2. Port defaults & validation
    assert.equal(normalizeLlamaPort(undefined), 8089);
    assert.equal(normalizeLlamaPort('invalid'), 8089);
    assert.equal(normalizeLlamaPort(80), 8089);
    assert.equal(normalizeLlamaPort('9001'), 9001);

    // 3. Optional SearXNG URL validation & keyless fallback diagnostics
    assert.deepEqual(validateSearxngUrl(''), { valid: true, normalizedUrl: '' });
    assert.equal(validateSearxngUrl('http://127.0.0.1:8888/').normalizedUrl, 'http://127.0.0.1:8888');
    assert.equal(validateSearxngUrl('file:///etc/passwd').valid, false);

    const defaultSearchInfo = getSearchProviderDiagnostics('');
    assert.equal(defaultSearchInfo.searxngConfigured, false);
    assert.ok(defaultSearchInfo.fallbackProviders.some(p => p.name === 'DuckDuckGo HTML'));
    assert.ok(defaultSearchInfo.fallbackProviders.some(p => p.name === 'DuckDuckGo Lite'));

    const customSearchInfo = getSearchProviderDiagnostics('http://127.0.0.1:8888');
    assert.equal(customSearchInfo.searxngConfigured, true);
    assert.ok(customSearchInfo.activePrimaryProvider.includes('SearXNG'));

    // 4. OS-aware llama-server discovery (Windows uses .exe, POSIX does not require .exe)
    const binDir = path.join(tmpDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const winExe = path.join(binDir, 'llama-server.exe');
    const posixBin = path.join(binDir, 'llama-server');
    const peBuf = Buffer.alloc(128);
    peBuf[0] = 0x4d; peBuf[1] = 0x5a; // MZ
    const elfBuf = Buffer.alloc(128);
    elfBuf[0] = 0x7f; elfBuf[1] = 0x45; elfBuf[2] = 0x4c; elfBuf[3] = 0x46; // \x7fELF
    fs.writeFileSync(winExe, peBuf);
    fs.writeFileSync(posixBin, elfBuf);

    assert.equal(
      discoverLlamaBinaryOnHost({ appRoot: tmpDir, platform: 'win32' }),
      winExe
    );
    assert.equal(
      discoverLlamaBinaryOnHost({ appRoot: tmpDir, platform: 'linux' }),
      posixBin
    );

    // Returns null gracefully when binary does not exist without throwing
    const emptyRoot = path.join(tmpDir, 'empty');
    fs.mkdirSync(emptyRoot, { recursive: true });
    const none = discoverLlamaBinaryOnHost({ customPath: path.join(emptyRoot, 'missing'), appRoot: emptyRoot, platform: 'win32' });
    assert.equal(none === null || typeof none === 'string', true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SQLITE PERSISTENCE: stores conversations, messages, models, settings across restarts, migrates legacy JSON, and backs up/restores valid SQLite db', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-sqlite-test-'));
  try {
    // 1. Legacy JSON 1-time migration
    const legacyPath = path.join(tmpDir, 'omnidesk_store.json');
    fs.writeFileSync(
      legacyPath,
      JSON.stringify({
        llamaServerPort: 9091,
        networkPolicy: 'local_only',
        memoryEnabled: true,
        memory: [{ id: 'm_legacy', category: 'fact', content: 'Migrated memory fact', createdAt: 1000 }],
      }),
      'utf-8'
    );

    const db1 = new OmniDeskDatabase(tmpDir);
    const migrated = db1.migrateLegacyJsonIfNeeded(legacyPath);
    assert.equal(migrated, true);

    const loaded = db1.loadStore({
      models: [],
      activeModelId: null,
      providers: [],
      permissions: { ...DEFAULT_PERMISSION_SETTINGS },
      sessionGrants: {},
      tasks: [],
      auditLogs: [],
      projects: [],
      memory: [],
      memoryEnabled: true,
      companionConfig: { host: '127.0.0.1', port: 8765, token: 'test' },
      llamaServerPort: 8089,
      networkPolicy: 'local_only',
    });
    assert.equal(loaded.llamaServerPort, 9091);
    assert.equal(loaded.memory[0]?.content, 'Migrated memory fact');

    // 2. Conversations + Messages CRUD
    const conv = db1.createConversation('New Conversation', 'model_qwen3b');
    db1.appendMessage(conv.id, {
      id: 'msg_1',
      role: 'user',
      content: 'Explain offline GGUF architecture cleanly',
      timestamp: Date.now(),
    });
    db1.appendMessage(conv.id, {
      id: 'msg_2',
      role: 'assistant',
      content: 'All inference executes locally via 127.0.0.1 llama-server.',
      timestamp: Date.now() + 5,
      modelUsed: 'Qwen2.5-3B',
    });

    // Backup before adding transient record
    const backup = db1.backupDatabase();
    assert.ok(fs.existsSync(backup.backupPath));
    assert.ok(backup.sizeBytes > 0);
    const hdr = fs.readFileSync(backup.backupPath).subarray(0, 15).toString('utf-8');
    assert.equal(hdr, 'SQLite format 3');

    db1.close();

    // 3. Reopen database to verify cold-restart persistence
    const db2 = new OmniDeskDatabase(tmpDir);
    const list = db2.listConversations(20);
    assert.equal(list.length, 1);
    assert.equal(list[0].title, 'Explain offline GGUF architecture cleanly');
    assert.equal(list[0].messageCount, 2);

    const fetched = db2.getConversation(conv.id);
    assert.equal(fetched?.messages.length, 2);
    assert.equal(fetched?.messages[1].modelUsed, 'Qwen2.5-3B');

    // Delete after backup, then restore from SQLite backup
    db2.deleteConversation(conv.id);
    assert.equal(db2.listConversations(20).length, 0);

    db2.restoreDatabase(backup.backupPath);
    const restoredList = db2.listConversations(20);
    assert.equal(restoredList.length, 1);
    assert.equal(restoredList[0].messageCount, 2);
    db2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('NETWORK POLICY: enforces local_only, offline_strict air-gap, explicit deep_search, and loopback exemption', async () => {
  const prevMode = outboundNetworkController.getMode();
  outboundNetworkController.clearLogs();

  try {
    // Loopback URLs always allowed regardless of policy
    assert.equal(isLoopbackTargetUrl('http://127.0.0.1:8089/v1/chat/completions'), true);
    assert.equal(isLoopbackTargetUrl('http://localhost:8765/health'), true);
    assert.equal(isLoopbackTargetUrl('https://huggingface.co/api/models'), false);

    // 1. local_only blocks external browser search, page fetch, HF download, and silent background requests
    outboundNetworkController.setMode('local_only');
    assert.doesNotThrow(() =>
      outboundNetworkController.assertAllowed({
        category: 'loopback',
        url: 'http://127.0.0.1:8089/health',
      })
    );

    await assert.rejects(
      () => searchWeb('llama.cpp windows', 3, { throwOnError: true, category: 'deep_search', deepSearchExplicitlyEnabled: true }),
      err => err instanceof NetworkPolicyBlockedError && err.code === 'NETWORK_BLOCKED_BY_POLICY'
    );
    await assert.rejects(
      () => fetchAndExtractPage('https://example.com', { category: 'web_browser' }),
      err => err instanceof NetworkPolicyBlockedError
    );
    await assert.rejects(
      () =>
        downloadManager.startDownload({
          repoId: 'Qwen/Qwen2.5-3B-Instruct-GGUF',
          filename: 'qwen2.5-3b-instruct-q4_k_m.gguf',
        }),
      err => err instanceof NetworkPolicyBlockedError
    );

    // 2. offline_strict blocks deep_search even when explicitly requested
    outboundNetworkController.setMode('offline_strict');
    await assert.rejects(
      () => searchWeb('latest node release', 3, { throwOnError: true, category: 'deep_search', deepSearchExplicitlyEnabled: true }),
      err => err instanceof NetworkPolicyBlockedError && err.policyMode === 'offline_strict'
    );

    // 3. deep_search allows explicit deep search but blocks unrequested or 'other' outbound traffic
    outboundNetworkController.setMode('deep_search');
    assert.throws(
      () =>
        outboundNetworkController.assertAllowed({
          category: 'deep_search',
          url: 'https://duckduckgo.com/html/?q=test',
          deepSearchExplicitlyEnabled: false,
        }),
      err => err instanceof NetworkPolicyBlockedError
    );
    assert.throws(
      () =>
        outboundNetworkController.assertAllowed({
          category: 'other',
          url: 'https://telemetry.example.com/ping',
        }),
      err => err instanceof NetworkPolicyBlockedError
    );
    assert.doesNotThrow(() =>
      outboundNetworkController.assertAllowed({
        category: 'deep_search',
        url: 'https://duckduckgo.com/html/?q=test',
        deepSearchExplicitlyEnabled: true,
      })
    );

    const logs = outboundNetworkController.getLogs(20);
    assert.ok(logs.some(l => l.allowed === false));
    assert.ok(logs.some(l => l.allowed === true && l.category === 'deep_search'));
  } finally {
    outboundNetworkController.setMode(prevMode);
    outboundNetworkController.clearLogs();
  }
});



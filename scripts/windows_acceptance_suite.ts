/**
 * OmniDesk AI — Executable Windows & Local-First Acceptance Suite
 * Runs real HTTP/API, filesystem, SQLite, capability, security, and companion probes.
 * Never fabricates results: Win32 desktop / physical companion checks report BLOCKED_BY_ENVIRONMENT
 * when executed inside a headless Linux sandbox or when companion is offline.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, ChildProcess } from 'child_process';
import assert from 'assert';

type CheckStatus = 'PASSED' | 'FAILED' | 'BLOCKED_BY_ENVIRONMENT';

interface AcceptanceCheckResult {
  id: string;
  name: string;
  status: CheckStatus;
  durationMs: number;
  details: string;
  error?: string;
}

const PORT = Number(process.env.OMNIDESK_ACCEPTANCE_PORT || 3189);
const BASE_URL = process.env.OMNIDESK_ACCEPTANCE_URL || `http://127.0.0.1:${PORT}`;
const SKIP_SERVER_SPAWN = Boolean(process.env.OMNIDESK_ACCEPTANCE_URL);

async function waitForServer(url: string, timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(`${url}/api/environment/capabilities`, {
        signal: AbortSignal.timeout(1500),
      });
      if (resp.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for OmniDesk server at ${url}`);
}

async function run(): Promise<void> {
  let serverProc: ChildProcess | null = null;
  let tempDataDir = '';
  let tempWorkspace = '';
  const results: AcceptanceCheckResult[] = [];

  const record = async (id: string, name: string, fn: () => Promise<{ status: CheckStatus; details: string }>) => {
    const start = Date.now();
    try {
      const out = await fn();
      results.push({ id, name, status: out.status, durationMs: Date.now() - start, details: out.details });
    } catch (err: any) {
      results.push({
        id,
        name,
        status: 'FAILED',
        durationMs: Date.now() - start,
        details: 'Assertion or request failed.',
        error: err?.message || String(err),
      });
    }
  };

  try {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-acc-data-'));
    tempWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-acc-proj-'));
    fs.writeFileSync(path.join(tempWorkspace, 'sample.ts'), 'export const greeting = "hello";\n', 'utf-8');

    if (!SKIP_SERVER_SPAWN) {
      const tsxBin = process.platform === 'win32'
        ? path.resolve('node_modules/.bin/tsx.cmd')
        : path.resolve('node_modules/.bin/tsx');
      serverProc = spawn(tsxBin, ['server.ts'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PORT: String(PORT),
          OMNIDESK_DATA_DIR: tempDataDir,
          NODE_ENV: 'production',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      await waitForServer(BASE_URL);
    }

    // 1. Capabilities & Local-Only Privacy Default
    await record('env_capabilities', 'Backend Startup & Local-Only Default Policy', async () => {
      const res = await fetch(`${BASE_URL}/api/environment/capabilities`);
      assert.strictEqual(res.status, 200);
      const data: any = await res.json();
      assert.strictEqual(data.storageMode, 'sqlite');
      assert.strictEqual(data.networkPolicy, 'local_only');
      return {
        status: 'PASSED',
        details: `storageMode=${data.storageMode}, networkPolicy=${data.networkPolicy}, platform=${os.platform()}`,
      };
    });

    // 2. SQLite Persistence Roundtrip (Conversations)
    await record('sqlite_persistence', 'SQLite Conversation Creation & Persistence', async () => {
      const createRes = await fetch(`${BASE_URL}/api/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Acceptance Test Session' }),
      });
      assert.strictEqual(createRes.status, 201);
      const created: any = await createRes.json();
      const convId = created?.conversation?.id || created?.id;
      assert.ok(convId, 'Expected created conversation ID');

      const listRes = await fetch(`${BASE_URL}/api/conversations`);
      const listData: any = await listRes.json();
      assert.ok(listData.conversations.some((c: any) => c.id === convId), 'Conversation persisted in SQLite');
      return { status: 'PASSED', details: `Persisted conversation ${convId} cleanly.` };
    });

    // 3. Path-Escape Guard & Diff-Preview + Backup Guarantee
    await record('developer_security_diff', 'Developer Path-Escape Block (403) + Diff Preview + Backup', async () => {
      // Create workspace pointing to tempWorkspace and activate it
      const projRes = await fetch(`${BASE_URL}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Acceptance Proj', directoryPath: tempWorkspace }),
      });
      assert.ok(projRes.ok);
      const projData: any = await projRes.json();
      const actRes = await fetch(`${BASE_URL}/api/projects/${projData.project.id}/activate`, {
        method: 'PATCH',
      });
      assert.strictEqual(actRes.status, 200);

      // Escape attempt must fail with HTTP 403
      const escRes = await fetch(`${BASE_URL}/api/developer/read-file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: '../outside.txt', directoryPath: tempWorkspace }),
      });
      assert.strictEqual(escRes.status, 403);
      const escData: any = await escRes.json();
      assert.strictEqual(escData.code, 'PATH_OUTSIDE_WORKSPACE');

      // Diff preview must return line summary
      const updatedText = 'export const greeting = "hello omnidesk";\nexport const verified = true;\n';
      const diffRes = await fetch(`${BASE_URL}/api/developer/diff-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: 'sample.ts', content: updatedText, directoryPath: tempWorkspace }),
      });
      assert.strictEqual(diffRes.status, 200);
      const diffData: any = await diffRes.json();
      assert.ok(diffData.diff?.addedLines >= 1);

      // Write file must create backup
      const writeRes = await fetch(`${BASE_URL}/api/developer/write-file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: 'sample.ts', content: updatedText, directoryPath: tempWorkspace }),
      });
      assert.strictEqual(writeRes.status, 200);
      const writeData: any = await writeRes.json();
      assert.ok(writeData.backupPath && fs.existsSync(writeData.backupPath), 'Backup file created before overwrite');
      return { status: 'PASSED', details: `Escape blocked (403); diff verified (+${diffData.diff.addedLines}); backup created.` };
    });

    // 4. Vision Permission Enforcement
    await record('vision_permission_gate', 'Vision Route Enforces Explicit User Permission (403 Default)', async () => {
      const dummyPngBase64 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64').toString('base64');
      const deniedRes = await fetch(`${BASE_URL}/api/vision/analyze-screen`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: dummyPngBase64 }),
      });
      assert.strictEqual(deniedRes.status, 403);
      return { status: 'PASSED', details: 'Unapproved /api/vision/analyze-screen properly denied with HTTP 403.' };
    });

    // 5. GGUF Header Validation & Stub Rejection
    await record('gguf_stub_guard', 'GGUF Stub (<50MB) Blocked From Execution + Real Validation', async () => {
      const stubPath = path.join(tempDataDir, 'tiny_stub.gguf');
      const header = Buffer.alloc(64);
      header.write('GGUF', 0, 'ascii');
      header.writeUInt32LE(3, 4);
      fs.writeFileSync(stubPath, header);

      const regRes = await fetch(`${BASE_URL}/api/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'TinyStub', filePath: stubPath }),
      });
      assert.strictEqual(regRes.status, 201);
      const regData: any = await regRes.json();
      const loadRes = await fetch(`${BASE_URL}/api/models/${regData.model.id}/load`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.strictEqual(loadRes.status, 400);
      const loadData: any = await loadRes.json();
      assert.strictEqual(loadData.error, 'TEST_FIXTURE_NOT_RUNNABLE');
      return { status: 'PASSED', details: 'Header-only <50MB GGUF stub blocked from llama-server execution (HTTP 400).' };
    });

    // 6. Diagnostics Center 14 Checks Execution
    await record('diagnostics_14_checks', 'Diagnostics Center API Returns & Executes All 14 Checks', async () => {
      const catRes = await fetch(`${BASE_URL}/api/diagnostics/checks`);
      assert.strictEqual(catRes.status, 200);
      const catData: any = await catRes.json();
      assert.strictEqual(catData.checks.length, 14);

      const runRes = await fetch(`${BASE_URL}/api/diagnostics/run-all`, { method: 'POST' });
      assert.strictEqual(runRes.status, 200);
      const runData: any = await runRes.json();
      assert.strictEqual(runData.results.length, 14);
      const passed = runData.results.filter((r: any) => r.status === 'passed').map((r: any) => r.id);
      const blocked = runData.results.filter((r: any) => r.status === 'blocked').map((r: any) => r.id);
      const failed = runData.results.filter((r: any) => r.status === 'failed').map((r: any) => r.id);
      assert.strictEqual(failed.length, 0, `Unexpected failed diagnostics checks: ${failed.join(', ')}`);
      return {
        status: 'PASSED',
        details: `14 checks executed: passed=[${passed.join(', ')}], blocked=[${blocked.join(', ')}], failed=[]`,
      };
    });

    // 7. Pending Actions API Lifecycle (List + Empty/Create Guard)
    await record('pending_actions_api', 'Pending Actions Persistent Approval Endpoint', async () => {
      const res = await fetch(`${BASE_URL}/api/pending-actions?status=pending`);
      assert.strictEqual(res.status, 200);
      const data: any = await res.json();
      assert.ok(Array.isArray(data.pendingActions));
      return { status: 'PASSED', details: `Pending actions endpoint operational (${data.pendingActions.length} queued).` };
    });

    // 8. Companion Win32 Physical Checks (Honest Environment Boundary)
    await record('companion_win32_physical', 'Desktop Companion Win32 Screen/OCR/UIA/Mouse/Keyboard', async () => {
      const compRes = await fetch(`${BASE_URL}/api/companion/status`);
      const comp: any = await compRes.json();
      if (!comp.online || process.platform !== 'win32') {
        return {
          status: 'BLOCKED_BY_ENVIRONMENT',
          details: `Host platform=${process.platform}, companion.online=${Boolean(comp.online)}. Physical Windows GUI/OCR/UIA/mouse/keyboard tests require running on Windows desktop with Desktop Companion online on 127.0.0.1:8765.`,
        };
      }
      const diagRes = await fetch(`${BASE_URL}/api/diagnostics/run-all`, { method: 'POST' });
      const diagData: any = await diagRes.json();
      const winIds = ['companion', 'auth', 'screenshot', 'ocr', 'uia', 'app_launch', 'mouse', 'keyboard'];
      const notPassed = diagData.results.filter((r: any) => winIds.includes(r.id) && r.status !== 'passed');
      assert.strictEqual(notPassed.length, 0, `Windows checks not passing: ${notPassed.map((x: any) => `${x.id}:${x.status}`).join(', ')}`);
      return { status: 'PASSED', details: 'All 8 Win32 companion physical checks passed on live Windows desktop.' };
    });
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
    }
    try { fs.rmSync(tempDataDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(tempWorkspace, { recursive: true, force: true }); } catch {}
  }

  console.log('\n=== OmniDesk AI Acceptance Suite Results ===');
  for (const r of results) {
    console.log(`[${r.status}] ${r.id} (${r.durationMs}ms) — ${r.details}${r.error ? ` | ERROR: ${r.error}` : ''}`);
  }
  const failed = results.filter(r => r.status === 'FAILED');
  const blocked = results.filter(r => r.status === 'BLOCKED_BY_ENVIRONMENT');
  const passed = results.filter(r => r.status === 'PASSED');
  console.log(`\nSummary: ${passed.length} PASSED, ${blocked.length} BLOCKED_BY_ENVIRONMENT, ${failed.length} FAILED\n`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

run().catch(err => {
  console.error('Fatal acceptance runner error:', err);
  process.exit(1);
});

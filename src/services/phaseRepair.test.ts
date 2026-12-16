/**
 * OmniDesk AI — Unit & Integration Tests for Source-Code Repair Phase
 * Covers GGUF capability classification, tool argument validation, intent routing,
 * SQLite pending_actions exact-arg persistence, developer PathEscapeError & diffPreview,
 * OS-compatible llama-server binary verification, and vision permission gate.
 */

import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { detectModelToolCapability } from '../models/gguf';
import {
  classifyAssistantIntent,
  validateToolArguments,
  resumeLocalModelToolLoop,
} from '../agent/toolLoop';
import { TOOL_DEFINITIONS } from '../agent/agentOrchestrator';
import { OmniDeskDatabase } from '../storage/sqliteStore';
import { DEFAULT_PERMISSION_SETTINGS } from '../security/permissions';
import { DeveloperService, PathEscapeError } from './developerService';
import { isCompatibleBinaryForPlatform } from '../storage/appDataStore';
import { VisionService } from './visionService';

test('detectModelToolCapability classifies native OpenAI tools, JSON fallback, and too_small models accurately', () => {
  const qwen7b = detectModelToolCapability({
    name: 'Qwen2.5-Coder-7B-Instruct-Q4_K_M',
    architecture: 'Qwen 2.5',
    promptTemplate: 'chatml',
    parameterSizeB: 7,
    sizeGb: 4.5,
  });
  assert.strictEqual(qwen7b.mode, 'native_openai_tools');
  assert.strictEqual(qwen7b.supportsNativeToolCalls, true);

  const legacyAlpaca = detectModelToolCapability({
    name: 'WizardLM-7B-Uncensored-Q4_K_M',
    architecture: 'WizardLM',
    promptTemplate: 'alpaca',
    parameterSizeB: 7,
    sizeGb: 4.2,
  });
  assert.strictEqual(legacyAlpaca.mode, 'json_fallback');
  assert.strictEqual(legacyAlpaca.supportsNativeToolCalls, false);

  const tinyModel = detectModelToolCapability({
    name: 'SmolLM2-360M-Instruct-Q4_K_M',
    architecture: 'SmolLM2',
    promptTemplate: 'chatml',
    parameterSizeB: 0.36,
    sizeGb: 0.25,
  });
  assert.strictEqual(tinyModel.mode, 'too_small');
  assert.strictEqual(tinyModel.supportsNativeToolCalls, false);
});

test('validateToolArguments enforces schema types, enums, and required parameters', () => {
  const validMouse = validateToolArguments('mouse_click', { button: 'left', x: '240', y: 180 });
  assert.strictEqual(validMouse.valid, true);
  assert.strictEqual(validMouse.validatedArgs.x, 240);

  const badEnum = validateToolArguments('mouse_click', { button: 'teleport', x: 10, y: 10 });
  assert.strictEqual(badEnum.valid, false);
  assert.ok(badEnum.errors.some(e => e.includes('must be one of')));

  const missingReq = validateToolArguments('launch_application', {});
  assert.strictEqual(missingReq.valid, false);
  assert.ok(missingReq.errors.some(e => e.includes('Missing required parameter')));

  assert.ok(TOOL_DEFINITIONS.discover_applications, 'discover_applications registered');
  assert.ok(TOOL_DEFINITIONS.restore_window, 'restore_window registered');
});

test('classifyAssistantIntent avoids false triggers on conceptual questions and routes workspace/screen tasks', () => {
  const conceptual = classifyAssistantIntent('What is git status and how does branching work?');
  assert.strictEqual(conceptual.kind, 'chat');

  const devTask = classifyAssistantIntent('Inspect my project files and help me fix this bug');
  assert.strictEqual(devTask.kind, 'computer_task');

  const screenTask = classifyAssistantIntent('Check my screen and tell me what error is visible');
  assert.strictEqual(screenTask.kind, 'computer_task');

  const copilotMode = classifyAssistantIntent('Open Notepad', { operationMode: 'copilot' });
  assert.strictEqual(copilotMode.kind, 'chat');
});

test('SQLite pending_actions CRUD persists exact arguments and respects permission gate on resume', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-sqlite-test-'));
  const db = new OmniDeskDatabase(tmpDir, 'test.db');
  try {
    db.createPendingAction({
      id: 'act_test_1',
      taskId: 'task_1',
      conversationId: 'conv_1',
      toolName: 'create_file',
      validatedParameters: { filePath: 'notes.txt', content: 'exact payload' },
      permissionDomain: 'file_write',
      reason: 'Need user confirmation before writing notes.txt',
      status: 'pending',
    });

    const fetched = db.getPendingAction('act_test_1');
    assert.ok(fetched);
    assert.strictEqual(fetched.toolName, 'create_file');
    assert.deepStrictEqual(fetched.validatedParameters, { filePath: 'notes.txt', content: 'exact payload' });

    const pendingList = db.listPendingActions('pending');
    assert.strictEqual(pendingList.length, 1);

    // Attempting to resume without userApproved keeps it gated without executing
    const blockedOutcome = await resumeLocalModelToolLoop({
      modelName: 'test-model',
      toolName: fetched.toolName,
      validatedParameters: fetched.validatedParameters,
      toolCallId: 'tc_test_1',
      workingMessages: [],
      priorToolTrace: [],
      operationMode: 'assistant',
      permissions: DEFAULT_PERMISSION_SETTINGS,
      userApproved: false,
      taskId: fetched.taskId,
    });
    assert.ok(blockedOutcome.pendingApproval, 'Unapproved resume stays gated');
    assert.strictEqual(blockedOutcome.toolTrace[0]?.blockedByPermission, true);

    db.updatePendingAction('act_test_1', { status: 'denied' });
    assert.strictEqual(db.listPendingActions('pending').length, 0);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DeveloperService blocks path traversal and produces accurate diffPreview inside root', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-dev-root-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-dev-outside-'));
  const targetFile = path.join(tmpRoot, 'app.ts');
  fs.writeFileSync(targetFile, 'const a = 1;\n', 'utf-8');
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'nope', 'utf-8');

  const svc = new DeveloperService(tmpRoot);
  try {
    assert.throws(() => svc.resolveWithinRoot('../escape.txt'), PathEscapeError);
    assert.throws(() => svc.resolveWithinRoot(path.join(outsideDir, 'secret.txt')), PathEscapeError);

    const resolved = svc.resolveWithinRoot('app.ts');
    assert.strictEqual(resolved, fs.realpathSync(targetFile));

    const preview = await svc.diffPreview('app.ts', 'const a = 1;\nconst b = 2;\n');
    assert.strictEqual(preview.exists, true);
    assert.ok(preview.diff.addedLines >= 1);
    assert.ok(preview.diff.diffText.includes('+ const b = 2;'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('isCompatibleBinaryForPlatform distinguishes PE (MZ) and ELF binaries honestly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-bin-'));
  const elfFile = path.join(tmpDir, 'llama-server');
  const peFile = path.join(tmpDir, 'llama-server.exe');
  try {
    const elfBuf = Buffer.alloc(128);
    elfBuf[0] = 0x7f; elfBuf[1] = 0x45; elfBuf[2] = 0x4c; elfBuf[3] = 0x46;
    fs.writeFileSync(elfFile, elfBuf);

    const peBuf = Buffer.alloc(128);
    peBuf[0] = 0x4d; peBuf[1] = 0x5a;
    fs.writeFileSync(peFile, peBuf);

    assert.strictEqual(isCompatibleBinaryForPlatform(elfFile, 'linux'), true);
    assert.strictEqual(isCompatibleBinaryForPlatform(elfFile, 'win32'), false);
    assert.strictEqual(isCompatibleBinaryForPlatform(peFile, 'win32'), true);
    assert.strictEqual(isCompatibleBinaryForPlatform(peFile, 'linux'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('VisionService denies analysis unless userPermissionGranted is explicitly true', async () => {
  const vision = new VisionService();
  const sampleB64 = Buffer.from('a'.repeat(120)).toString('base64');
  const blocked = await vision.inspectScreenContent(sampleB64, 'Analyze screen', false);
  assert.strictEqual(blocked.available, false);
  assert.ok(blocked.requiresPermissionNotice);
});

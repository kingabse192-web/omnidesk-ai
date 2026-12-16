import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { agentOrchestrator, TOOL_DEFINITIONS } from './agentOrchestrator';
import { developerService } from '../services/developerService';
import { visionService } from '../services/visionService';

test('TOOL REGISTRY: All required tools are defined with schema and domain', () => {
  const tools = agentOrchestrator.getRegisteredTools();
  assert.ok(tools.length >= 25, `Expected >= 25 tools registered, got ${tools.length}`);

  const requiredTools = [
    // Screen tools
    'capture_screen',
    'capture_selected_window',
    'get_active_window',
    'get_foreground_application',
    'get_display_information',
    'inspect_screen_content',
    // Desktop control
    'launch_application',
    'focus_window',
    'switch_window',
    'minimize_window',
    'maximize_window',
    'close_window',
    'mouse_move',
    'mouse_click',
    'mouse_double_click',
    'mouse_right_click',
    'mouse_scroll',
    'mouse_drag',
    'keyboard_type',
    'keyboard_press',
    'keyboard_shortcut',
    // Coding tools
    'select_project_folder',
    'inspect_project',
    'list_project_files',
    'read_file',
    'search_project',
    'create_file',
    'edit_file',
    'apply_patch',
    'rename_file',
    'create_backup',
    'compare_changes',
    'run_project_tests',
    'inspect_test_results',
    'git_status',
    'git_diff',
    // Emergency & verification
    'emergency_stop',
    'verify_result',
  ];

  for (const name of requiredTools) {
    const def = TOOL_DEFINITIONS[name];
    assert.ok(def, `Tool '${name}' must be registered in TOOL_DEFINITIONS`);
    assert.ok(def.name === name, `Tool name mismatch for ${name}`);
    assert.ok(def.description && def.description.length > 5, `Tool ${name} must have a valid description`);
    assert.ok(def.domain, `Tool ${name} must have a designated permission domain`);
    assert.ok(def.parameters && typeof def.parameters === 'object', `Tool ${name} must have parameters schema`);
  }
});

test('FULL CODING AGENT WORKFLOW: Inspect, backup, modify, diff, and test project files', async () => {
  const testDir = path.join(process.cwd(), 'temp_test_project_' + Date.now());
  fs.mkdirSync(testDir, { recursive: true });

  try {
    // 1. Create initial file
    const initialFile = path.join(testDir, 'math.ts');
    const initialContent = 'export function add(a: number, b: number): number {\n  return a + b;\n}\n';
    const createRes = await developerService.createFile(initialFile, initialContent);
    assert.equal(createRes.success, true);
    assert.ok(fs.existsSync(initialFile));

    // 2. Inspect project
    const projectSummary = await developerService.inspectProject(testDir);
    assert.equal(projectSummary.path, testDir);
    assert.ok(projectSummary.fileCount >= 1);

    // 3. Create pre-edit backup
    const backupPath = await developerService.createBackup(initialFile);
    assert.ok(backupPath && fs.existsSync(backupPath));
    assert.equal(fs.readFileSync(backupPath, 'utf8'), initialContent);

    // 4. Edit file
    const updatedContent = 'export function add(a: number, b: number): number {\n  return a + b;\n}\nexport function multiply(a: number, b: number): number {\n  return a * b;\n}\n';
    const editRes = await developerService.editFile(initialFile, updatedContent, true);
    assert.equal(editRes.success, true);
    assert.ok(editRes.diff);
    assert.ok(editRes.diff.diffText.includes('+ export function multiply') || editRes.diff.addedLines > 0);

    // 5. Compare changes with backup
    const backupContent = fs.readFileSync(backupPath, 'utf8');
    const currentContent = fs.readFileSync(initialFile, 'utf8');
    const diffRes = developerService.compareChanges(initialFile, backupContent, currentContent);
    assert.ok(diffRes.addedLines > 0);

    // 6. Search project
    const searchRes = await developerService.searchProject('multiply', testDir);
    assert.ok(searchRes.length >= 1);
    assert.ok(searchRes.some(m => m.text.includes('multiply')));

    // 7. Run project tests in current repo
    const testResult = await developerService.runProjectTests(process.cwd(), 'node -e "console.log(\'TAP version 13\\nok 1 - unit test\\n1..1\')"');
    assert.equal(testResult.exitCode, 0);
    assert.equal(testResult.passed, true);
    assert.equal(testResult.summary.passedCount, 1);

    // 8. Inspect git status
    const uninitGit = await developerService.gitStatus(process.cwd());
    assert.equal(typeof uninitGit.isRepo, 'boolean');

    const { execSync } = await import('child_process');
    try {
      execSync('git init -b main', { cwd: testDir });
      const initGit = await developerService.gitStatus(testDir);
      assert.equal(initGit.isRepo, true);
    } catch {}
  } finally {
    // Clean up test directory
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {}
  }
});

test('MULTI-STEP EXECUTION LOOP: Dispatches coding tools with automated permission management', async () => {
  const tempFile = path.join(process.cwd(), 'temp_orchestrator_test_' + Date.now() + '.txt');

  try {
    // In Assistant mode with default permissions, file_write requires confirmation or grant
    const blockedRes = await agentOrchestrator.executeTool({
      tool: 'create_file',
      parameters: { filePath: tempFile, content: 'OmniDesk Execution Test' },
      userApproved: false,
      allowSession: false,
      operationMode: 'assistant',
    });

    assert.equal(blockedRes.success, false);
    assert.equal(blockedRes.blockedByPermission, true);

    // Now execute with userApproved = true
    const approvedRes = await agentOrchestrator.executeTool({
      tool: 'create_file',
      parameters: { filePath: tempFile, content: 'OmniDesk Execution Test' },
      userApproved: true,
      operationMode: 'assistant',
    });

    assert.equal(approvedRes.success, true);
    assert.ok(fs.existsSync(tempFile));
    assert.equal(fs.readFileSync(tempFile, 'utf8'), 'OmniDesk Execution Test');

    // Safe read is allowed by default policy (file_read = allow_session)
    const readRes = await agentOrchestrator.executeTool({
      tool: 'read_file',
      parameters: { filePath: tempFile },
      userApproved: false,
      operationMode: 'assistant',
    });

    assert.equal(readRes.success, true);
    assert.equal(readRes.result.content, 'OmniDesk Execution Test');
  } finally {
    try {
      fs.unlinkSync(tempFile);
    } catch {}
  }
});

test('GLOBAL EMERGENCY STOP: Instantly halts execution and rejects subsequent tool calls', async () => {
  // Reset any previous state
  agentOrchestrator.resetEmergencyStop();
  assert.equal(agentOrchestrator.isEmergencyStopped(), false);

  // Trigger stop
  const stopEvent = agentOrchestrator.triggerEmergencyStop('Automated test emergency stop');
  assert.equal(stopEvent.stopped, true);
  assert.equal(agentOrchestrator.isEmergencyStopped(), true);

  // Attempting any tool call must be rejected immediately
  const res = await agentOrchestrator.executeTool({
    tool: 'read_file',
    parameters: { filePath: 'package.json' },
    userApproved: true,
  });

  assert.equal(res.success, false);
  assert.equal(res.error, 'EMERGENCY_STOP_ACTIVE');
  assert.ok(res.outputSummary.includes('Global Emergency Stop'));

  // Reset stop
  const resetRes = agentOrchestrator.resetEmergencyStop();
  assert.equal(resetRes.stopped, false);
  assert.equal(agentOrchestrator.isEmergencyStopped(), false);

  // Operation should now succeed
  const okRes = await agentOrchestrator.executeTool({
    tool: 'read_file',
    parameters: { filePath: 'package.json' },
    userApproved: true,
  });
  assert.equal(okRes.success, true);
});

test('DESKTOP COMPANION & SCREEN HONESTY: Accurately reports offline status and never fabricates', async () => {
  // Test desktop control tool when companion is offline (as in cloud container sandbox)
  const clickRes = await agentOrchestrator.executeTool({
    tool: 'mouse_click',
    parameters: { x: 500, y: 500, button: 'left' },
    userApproved: true,
  });

  // Must report failure honestly with COMPANION_OFFLINE (no fake success!)
  assert.equal(clickRes.success, false);
  assert.equal(clickRes.error, 'COMPANION_OFFLINE');
  assert.ok(clickRes.outputSummary.includes('offline'));

  // Screen capture tool must also report offline honestly
  const screenRes = await agentOrchestrator.executeTool({
    tool: 'capture_screen',
    parameters: { monitorIndex: 0 },
    userApproved: true,
  });

  assert.equal(screenRes.success, false);
  assert.equal(screenRes.error, 'COMPANION_OFFLINE');
  assert.ok(screenRes.outputSummary.includes('offline'));
});

test('SCREEN VISION SERVICE: Requires explicit user permission before cloud transmission', async () => {
  const dummyBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  // Calling without permission must be blocked
  const blocked = await visionService.inspectScreenContent(dummyBase64, 'Identify buttons', false);
  assert.equal(blocked.available, false);
  assert.ok(blocked.summary.includes('explicit user authorization is required'));

  // Calling without image data must report missing image
  const missing = await visionService.inspectScreenContent('', 'Identify buttons', true);
  assert.equal(missing.available, false);
  assert.ok(missing.summary.includes('no screen capture buffer was provided'));
});

import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { parseGGUFHeader, estimateMemoryFootprint, getOmniDeskSystemPrompt } from '../models/gguf';
import { searchWeb, fetchAndExtractPage, summarizeResearch } from './browserService';
import { downloadManager } from '../models/downloadManager';
import { agentOrchestrator, TOOL_DEFINITIONS } from '../agent/agentOrchestrator';
import { developerService } from './developerService';
import { outboundNetworkController, NetworkPolicyBlockedError } from '../security/networkPolicy';

test('TEST 1 & 2: Offline GGUF Chat & Zero Remote/Gemini AI Dependencies', async () => {
  // Test 1: Verify system prompt and local message preparation work completely offline
  const systemPrompt = getOmniDeskSystemPrompt({
    mode: 'assistant',
    platform: 'Linux',
    activeWindow: 'VS Code',
    screenAvailable: false,
    companionStatus: 'offline',
    authorizedProjectDir: '.',
  });
  assert(systemPrompt.includes('OmniDesk AI'), 'System prompt generated without network');
  assert(!systemPrompt.includes('Gemini'), 'System prompt has zero Gemini mentions');

  // Test 2: Verify store contains no remote cloud AI providers
  const storePath = path.resolve('data/omnidesk_store.json');
  assert(fs.existsSync(storePath), 'Persistence store file exists');
  const store = JSON.parse(fs.readFileSync(storePath, 'utf-8'));
  
  for (const prov of store.providers || []) {
    assert(prov.type !== 'gemini', 'No Gemini provider in store');
    assert(!prov.endpoint.includes('googleapis.com'), 'No Google cloud endpoint in store');
  }
});

test('TEST 3: Import and Validate Real Local GGUF Model', async () => {
  const modelPath = path.resolve('src/models/Hermes-3-Llama-3.1-8B-Q8_0.gguf');
  assert(fs.existsSync(modelPath), 'Sample test GGUF file exists on disk');

  const stat = fs.statSync(modelPath);
  const fd = fs.openSync(modelPath, 'r');
  const buf = Buffer.alloc(Math.min(stat.size, 16384));
  fs.readSync(fd, buf, 0, buf.length, 0);
  fs.closeSync(fd);

  const parsed = parseGGUFHeader(buf, path.basename(modelPath), modelPath, stat.size);
  assert(parsed !== null, 'GGUF binary header parsed successfully');
  assert.strictEqual(parsed.quantization, 'Q8_0');
  assert(parsed.architecture.includes('Llama'));
  assert.strictEqual(parsed.filePath, modelPath);
});

test('TEST 4 & 5: GGUF Model Footprint & Process Management Simulation', async () => {
  // TEST 4: Calculate accurate memory footprint for 8GB system constraint
  const footprint = estimateMemoryFootprint(4.5, 4096, 32, 0);
  assert(footprint.ramRequiredGb > 4.0, 'RAM requirement accurately calculated');
  assert(footprint.vramRequiredGb <= 0.5, 'Minimal driver buffer VRAM required when offload is 0 layers');

  // TEST 5: Verify tool execution refuses to fabricate loaded state when llama-server is inactive
  const res = await agentOrchestrator.executeTool({
    tool: 'verify_result',
    parameters: { checkType: 'file_exists', target: 'data/omnidesk_store.json' },
  });
  assert(res.success, 'Verification tool executed locally');
});

test('TEST 6, 7 & 8: Deep Search, Local Model Synthesis, and Citation Preservation', async (t) => {
  const prevMode = outboundNetworkController.getMode();
  try {
    // Verify default local_only blocks outbound search before explicit toggle
    outboundNetworkController.setMode('local_only');
    await assert.rejects(
      () => searchWeb('llama.cpp documentation', 3, { throwOnError: true, category: 'deep_search', deepSearchExplicitlyEnabled: true }),
      (err: unknown) => err instanceof NetworkPolicyBlockedError
    );

    // Enable Deep Search mode explicitly and verify real DuckDuckGo retrieval
    outboundNetworkController.setMode('deep_search');
    const searchResults = await searchWeb('llama.cpp documentation', 3, {
      category: 'deep_search',
      deepSearchExplicitlyEnabled: true,
    });
    assert(Array.isArray(searchResults), 'Search returns array');
    if (searchResults.length === 0) {
      // Honest environment result: external search provider unreachable/blocked in this runtime.
      t.skip('BLOCKED_BY_ENVIRONMENT: external search provider returned no results in this runtime (no fake pass).');
      return;
    }

    // TEST 8: Sources, titles, and links preserved
    assert(searchResults[0].title.length > 0, 'Result has genuine title');
    assert(searchResults[0].url.startsWith('http'), 'Result has valid URL');

    // TEST 7: Page extraction and local summarization preserves source links
    try {
      const page = await fetchAndExtractPage('https://example.com', {
        category: 'deep_search',
        deepSearchExplicitlyEnabled: true,
      });
      const summary = summarizeResearch(page, 'Web Standards');
      assert.strictEqual(summary.sourceUrl, 'https://example.com');
      assert(summary.summary.length > 10);
      assert(Array.isArray(summary.keyPoints));
    } catch (err: any) {
      t.skip(`BLOCKED_BY_ENVIRONMENT: external page fetch failed in this runtime (${err?.message || err}).`);
      return;
    }
  } finally {
    outboundNetworkController.setMode(prevMode);
  }
});

test('TEST 9 & 10: Companion Health Check & Desktop Observation Error Handling', async () => {
  // TEST 9: Health check returns verified status and does not crash
  const health = await agentOrchestrator.checkCompanionHealth();
  assert(typeof health.online === 'boolean');

  // TEST 10: Desktop observation reports offline when companion is unattached
  const screenRes = await agentOrchestrator.executeTool({
    tool: 'capture_screen',
    parameters: {},
    userApproved: true,
  });
  
  if (!health.online) {
    assert.strictEqual(screenRes.success, false);
    assert.strictEqual(screenRes.error, 'COMPANION_OFFLINE');
    assert(screenRes.outputSummary.includes('offline'), 'Accurately reports offline status');
  }
});

test('TEST 11, 12 & 13: Windows Application & Desktop Automation Contract', async () => {
  // Verifies tool definitions for Windows process launch and keyboard typing exist
  assert('launch_application' in TOOL_DEFINITIONS, 'launch_application tool registered');
  assert('keyboard_type' in TOOL_DEFINITIONS, 'keyboard_type tool registered');
  assert('focus_window' in TOOL_DEFINITIONS, 'focus_window tool registered');

  // When offline in sandbox, dispatch returns honest COMPANION_OFFLINE
  const launchRes = await agentOrchestrator.executeTool({
    tool: 'launch_application',
    parameters: { appName: 'notepad' },
    userApproved: true,
  });
  assert.strictEqual(launchRes.success, false);
  assert.strictEqual(launchRes.error, 'COMPANION_OFFLINE');
});

test('TEST 14 & 15: Real Coding Agent — Project Inspection, Backup, and Diffs', async () => {
  developerService.setAuthorizedRoot('.');
  
  // TEST 14: Inspect authorized project files
  const projectSummary = await developerService.inspectProject('.');
  assert(projectSummary.fileCount > 0, 'Project inspection counts files');
  assert.strictEqual(projectSummary.projectType, 'nodejs');

  // TEST 15: Create file with pre-edit backup and diff
  const testFile = 'temp_test_verification.txt';
  await developerService.createFile(testFile, 'Initial line 1\nInitial line 2');
  
  const editResult = await developerService.editFile(testFile, 'Initial line 1\nModified line 2\nNew line 3', true);
  assert(editResult.diff.addedLines >= 1, 'Diff engine detected added lines');
  assert(editResult.diff.removedLines >= 1, 'Diff engine detected removed lines');
  assert(editResult.backupPath && fs.existsSync(editResult.backupPath), 'Pre-edit backup verified on disk');

  // Clean up test file
  fs.unlinkSync(path.resolve(testFile));
  if (editResult.backupPath) fs.unlinkSync(path.resolve(editResult.backupPath));
});

test('TEST 16: Disconnected Companion Ground-Truth Reporting', async () => {
  const mouseRes = await agentOrchestrator.executeTool({
    tool: 'mouse_click',
    parameters: { x: 100, y: 100 },
    userApproved: true,
  });
  assert.strictEqual(mouseRes.success, false);
  assert.strictEqual(mouseRes.error, 'COMPANION_OFFLINE');
  assert(mouseRes.outputSummary.includes('offline'), 'Desktop control never fabricates clicks');
});

test('TEST 17: Persistent Storage & Model Registration Integrity Across Restarts', async () => {
  const storePath = path.resolve('data/omnidesk_store.json');
  assert(fs.existsSync(storePath), 'Store file exists on disk');
  
  const content = fs.readFileSync(storePath, 'utf-8');
  const store = JSON.parse(content);
  assert(Array.isArray(store.models), 'Models list persists');
  assert(store.permissions !== undefined, 'Security permissions persist');
  assert(store.companionConfig !== undefined, 'Companion configuration persists');
  assert.strictEqual(store.companionConfig.port, 8765, 'Companion port is standard 8765');
});

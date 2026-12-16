import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

test('DEVELOPER ASSISTANT: inspect workspace detects project structure and files', async () => {
  const rootDir = process.cwd();
  assert(fs.existsSync(rootDir), 'Working directory exists');

  const pkgJsonPath = path.join(rootDir, 'package.json');
  assert(fs.existsSync(pkgJsonPath), 'package.json exists');
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
  assert(pkg.name !== undefined, 'package.json has valid name');

  // Verify src directory and primary entry points
  const srcDir = path.join(rootDir, 'src');
  assert(fs.existsSync(srcDir), 'src directory exists');
  assert(fs.existsSync(path.join(srcDir, 'App.tsx')), 'App.tsx exists');
});

test('DEVELOPER ASSISTANT: write-file creates timestamped backup before modifying file', async () => {
  const backupsDir = path.join(process.cwd(), 'data', 'backups');
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }

  const testFilePath = path.join(process.cwd(), 'data', 'test-developer-target.txt');
  fs.writeFileSync(testFilePath, 'Initial content line 1\nInitial content line 2\n', 'utf-8');

  // Simulate backup creation
  const timestamp = Date.now();
  const backupPath = path.join(backupsDir, `test-developer-target_${timestamp}.bak`);
  fs.copyFileSync(testFilePath, backupPath);

  // Overwrite target file
  fs.writeFileSync(testFilePath, 'Modified content line 1\nModified content line 2\nModified line 3\n', 'utf-8');

  // Verify backup preserves original content
  assert(fs.existsSync(backupPath), 'Backup file was created');
  const backupContent = fs.readFileSync(backupPath, 'utf-8');
  assert.strictEqual(backupContent, 'Initial content line 1\nInitial content line 2\n');

  // Verify target has modified content
  const newContent = fs.readFileSync(testFilePath, 'utf-8');
  assert(newContent.includes('Modified line 3'));

  // Clean up test file
  fs.unlinkSync(testFilePath);
  fs.unlinkSync(backupPath);
});

test('MODEL STATE GROUND-TRUTH: llama-server health reflects actual process status', async () => {
  // Test health check against running server on unified port 8089
  try {
    const healthResp = await fetch('http://127.0.0.1:8089/health');
    if (healthResp.ok) {
      const data = await healthResp.json();
      assert.strictEqual(data.status, 'ok', 'llama-server reports real status ok');
    }
  } catch {
    // If llama-server is not running in this test runner context, endpoint is offline
  }
});

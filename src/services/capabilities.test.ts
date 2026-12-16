import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCapabilities,
  formatCapabilityDiagnostics,
} from './capabilities';

test('evaluateCapabilities accurately identifies local linux dev vs native windows', () => {
  const linuxDev = evaluateCapabilities({
    platform: 'linux',
    isHeadless: true,
    displayAvailable: false,
    companionStatus: 'offline',
  });
  assert.equal(linuxDev.runtimeMode, 'local_linux_dev');
  assert.equal(linuxDev.isHeadless, true);
  assert.equal(linuxDev.displayAvailable, false);
  assert.equal(linuxDev.companionStatus, 'offline');

  const windows = evaluateCapabilities({
    platform: 'win32',
    isHeadless: false,
    displayAvailable: true,
    companionStatus: 'connected',
    llamaServerRunning: true,
  });
  assert.equal(windows.runtimeMode, 'windows_native');
  assert.equal(windows.isHeadless, false);
  assert.equal(windows.displayAvailable, true);
  assert.equal(windows.companionStatus, 'connected');
  assert.equal(windows.llamaServerRunning, true);
});

test('formatCapabilityDiagnostics generates scannable status text without mock claims', () => {
  const diag = formatCapabilityDiagnostics({
    platform: 'linux',
    isHeadless: true,
    displayAvailable: false,
    companionStatus: 'offline',
    companionEndpoint: 'http://127.0.0.1:8765',
    llamaBinary: null,
    llamaServerRunning: false,
    llamaSupervisorState: 'binary_missing',
    gpuInfo: 'None',
    runtimeMode: 'local_linux_dev',
  });

  assert.ok(diag.includes('Local Linux Dev Environment'));
  assert.ok(diag.includes('Desktop mouse/keyboard automation requires pairing'));
  assert.ok(diag.includes('llama-server binary not found'));
});

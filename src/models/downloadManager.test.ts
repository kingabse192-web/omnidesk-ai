import { test } from 'node:test';
import assert from 'node:assert';
import { downloadManager } from './downloadManager';

test('downloadManager initializes and reports jobs list', () => {
  const jobs = downloadManager.getJobs();
  assert(Array.isArray(jobs));
  assert(downloadManager.getModelsDir().includes('models'));
});

test('downloadManager rejects invalid pause or resume for nonexistent job', () => {
  const paused = downloadManager.pauseDownload('nonexistent_id');
  assert.strictEqual(paused, false);

  const resumed = downloadManager.resumeDownload('nonexistent_id');
  assert.strictEqual(resumed, false);

  const cancelled = downloadManager.cancelDownload('nonexistent_id');
  assert.strictEqual(cancelled, false);
});

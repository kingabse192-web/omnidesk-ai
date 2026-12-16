import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  assessModelMemoryBudget,
  estimateMemoryFootprint,
  formatPromptTemplate,
  parseGGUFHeader,
} from './gguf';

test('estimateMemoryFootprint calculates GPU VRAM and CPU RAM splits', () => {
  // Model 4.5 GB weights, 4096 context, 32 total layers, all 32 layers offloaded to GPU
  const allGpu = estimateMemoryFootprint(4.5, 4096, 32, 33);
  assert.ok(allGpu.vramRequiredGb > 4.5, 'VRAM should hold model weights plus KV cache');
  assert.ok(allGpu.ramRequiredGb <= 1.0, 'RAM requirement should be minimal when offloaded');

  // CPU only: 0 layers offloaded
  const cpuOnly = estimateMemoryFootprint(4.5, 4096, 32, 0);
  assert.ok(cpuOnly.ramRequiredGb >= 4.5, 'RAM must accommodate all weights');
  assert.ok(cpuOnly.vramRequiredGb <= 0.5, 'VRAM should be minimal');
});

test('formatPromptTemplate renders Llama-3 special tokens correctly', () => {
  const formatted = formatPromptTemplate(
    [
      { role: 'system', content: 'You are OmniDesk AI.' },
      { role: 'user', content: 'What is my CPU usage?' },
    ],
    'llama-3'
  );

  assert.ok(formatted.includes('<|begin_of_text|>'));
  assert.ok(formatted.includes('<|start_header_id|>system<|end_header_id|>'));
  assert.ok(formatted.includes('You are OmniDesk AI.<|eot_id|>'));
  assert.ok(formatted.includes('<|start_header_id|>user<|end_header_id|>'));
  assert.ok(formatted.includes('<|start_header_id|>assistant<|end_header_id|>'));
});

test('formatPromptTemplate renders ChatML format correctly', () => {
  const formatted = formatPromptTemplate(
    [{ role: 'user', content: 'Hello' }],
    'chatml'
  );

  assert.ok(formatted.includes('<|im_start|>user\nHello\n<|im_end|>'));
  assert.ok(formatted.includes('<|im_start|>assistant\n'));
});

test('parseGGUFHeader returns null for non-GGUF binary buffers', () => {
  const invalidBuf = Buffer.from('NOT_A_GGUF_HEADER_DATA');
  const result = parseGGUFHeader(invalidBuf, 'invalid.bin', '/path/invalid.bin', 1024);
  assert.equal(result, null);
});

test('parseGGUFHeader parses real user test GGUF file Hermes-3-Llama-3.1-8B-Q8_0.gguf', () => {
  const p = 'src/models/Hermes-3-Llama-3.1-8B-Q8_0.gguf';
  if (fs.existsSync(p)) {
    const stat = fs.statSync(p);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(Math.min(stat.size, 8192));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);

    const parsed = parseGGUFHeader(buf, 'Hermes-3-Llama-3.1-8B-Q8_0.gguf', p, stat.size);
    assert.ok(parsed !== null, 'Should parse valid GGUF header');
    assert.equal(parsed?.quantization, 'Q8_0');
    assert.equal(parsed?.promptTemplate, 'llama-3');
    assert.ok(parsed?.architecture.includes('Llama') || parsed?.architecture.includes('Hermes'));
    assert.ok(parsed?.fileSizeBytes > 3000000);
  }
});

test('parseGGUFHeader parses real user test GGUF file Qwen3.8-27B-OBLITERATED-Q6_K.gguf', () => {
  const p = 'src/models/Qwen3.8-27B-OBLITERATED-Q6_K.gguf';
  if (fs.existsSync(p)) {
    const stat = fs.statSync(p);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(Math.min(stat.size, 8192));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);

    const parsed = parseGGUFHeader(buf, 'Qwen3.8-27B-OBLITERATED-Q6_K.gguf', p, stat.size);
    assert.ok(parsed !== null, 'Should parse valid GGUF header');
    assert.equal(parsed?.quantization, 'Q6_K');
    assert.equal(parsed?.promptTemplate, 'chatml');
    assert.ok(parsed?.architecture.includes('Qwen'));
  }
});

test('parseGGUFHeader parses real SmolLM2-135M-Instruct-Q4_K_M.gguf', () => {
  const p = 'src/models/SmolLM2-135M-Instruct-Q4_K_M.gguf';
  if (fs.existsSync(p)) {
    const stat = fs.statSync(p);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(Math.min(stat.size, 8192));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);

    const parsed = parseGGUFHeader(buf, 'SmolLM2-135M-Instruct-Q4_K_M.gguf', p, stat.size);
    assert.ok(parsed !== null, 'Should parse valid GGUF header');
    assert.equal(parsed?.quantization, 'Q4_K_M');
    assert.equal(parsed?.promptTemplate, 'chatml');
    assert.ok(parsed?.architecture.includes('SmolLM2'));
    assert.ok(parsed?.fileSizeBytes > 100000000);
  }
});

test('assessModelMemoryBudget rejects <50MB test stubs and enforces 8GB RAM ceiling', () => {
  const stubBudget = assessModelMemoryBudget(
    {
      name: 'Hermes-3-Stub',
      sizeGb: 0.004,
      fileSizeBytes: 4 * 1024 * 1024,
      contextLength: 4096,
      gpuLayers: 0,
      quantization: 'Q8_0',
    },
    { totalRamGb: 8, freeRamGb: 5.5, hasGpu: false }
  );
  assert.equal(stubBudget.fits, false);
  assert.equal(stubBudget.severity, 'blocked');
  assert.match(stubBudget.reason || '', /truncated test fixture/i);

  const oversized = assessModelMemoryBudget(
    {
      name: 'Qwen3.8-27B-Q6_K',
      sizeGb: 22.0,
      fileSizeBytes: 22 * 1024 * 1024 * 1024,
      contextLength: 8192,
      gpuLayers: 0,
      quantization: 'Q6_K',
    },
    { totalRamGb: 8, freeRamGb: 5.5, hasGpu: false }
  );
  assert.equal(oversized.fits, false);
  assert.equal(oversized.severity, 'blocked');
  assert.match(oversized.reason || '', /Memory budget exceeded/i);

  const comfy = assessModelMemoryBudget(
    {
      name: 'Qwen2.5-3B-Q4_K_M',
      sizeGb: 2.0,
      fileSizeBytes: 2 * 1024 * 1024 * 1024,
      contextLength: 4096,
      gpuLayers: 0,
      quantization: 'Q4_K_M',
    },
    { totalRamGb: 8, freeRamGb: 5.5, hasGpu: false }
  );
  assert.equal(comfy.fits, true);
  assert.equal(comfy.severity, 'ok');
});



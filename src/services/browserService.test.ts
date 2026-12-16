import { test } from 'node:test';
import assert from 'node:assert';
import { summarizeResearch, PageContent } from './browserService';

test('summarizeResearch produces structured summary with source URLs', () => {
  const mockPage: PageContent = {
    url: 'https://example.com/ai-research',
    title: 'Modern Quantization Methods',
    description: 'Overview of GGUF quantization techniques.',
    text: 'GGUF is a binary file format for storing large language models with llama.cpp. It replaces legacy formats like GGML with better metadata extensible key-value pairs. Quantization reduces memory footprint from 16 bits per weight to 4 or 5 bits. This allows consumer GPUs with 8GB VRAM to run 8B parameter models. Grouped query attention further reduces the KV cache requirements.',
    headings: ['Introduction', 'Quantization Formats', 'Hardware Requirements'],
    links: [
      { text: 'llama.cpp GitHub', href: 'https://github.com/ggerganov/llama.cpp' },
      { text: 'Hugging Face Hub', href: 'https://huggingface.co' },
    ],
    timestamp: Date.now(),
  };

  const summary = summarizeResearch(mockPage, 'GGUF Models');

  assert.strictEqual(summary.sourceUrl, 'https://example.com/ai-research');
  assert.strictEqual(summary.title, 'Modern Quantization Methods');
  assert.strictEqual(summary.topic, 'GGUF Models');
  assert(summary.summary.length > 20);
  assert(summary.keyPoints.length > 0);
  assert.strictEqual(summary.extractedLinks.length, 2);
  assert.strictEqual(summary.extractedLinks[0].href, 'https://github.com/ggerganov/llama.cpp');
});

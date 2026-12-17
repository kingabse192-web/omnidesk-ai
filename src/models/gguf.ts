/**
 * OmniDesk AI - GGUF Model Management, Binary KV Metadata Parser & 8GB RAM Guard
 * Handles real GGUF v2/v3 metadata parsing, stub detection, VRAM/RAM budgeting, and prompt formatting.
 */

export interface GGUFModelInfo {
  id: string;
  name: string;
  filePath: string;
  fileSizeBytes: number;
  sizeGb: number;
  architecture: string;
  quantization: string;
  contextLength: number;
  gpuLayers: number;
  cpuThreads: number;
  temperature: number;
  topP: number;
  topK: number;
  repeatPenalty: number;
  isLoaded: boolean;
  isDefault: boolean;
  supportsNativeToolCalls: boolean;
  promptTemplate: 'llama-3' | 'chatml' | 'mistral' | 'alpaca' | 'raw';
  isTestFixture?: boolean;
  isRunnable?: boolean;
  parameterSizeB?: number;
  blockCount?: number;
  supportsVision?: boolean;
  mmprojPath?: string;
  kvMetadata?: Record<string, string | number | boolean>;
}

export const MINIMUM_RUNNABLE_GGUF_BYTES = 50 * 1024 * 1024; // 50 MB threshold separates header stubs from real model weights

export const KNOWN_QUANTIZATIONS = [
  { name: 'Q4_K_M', bpw: 4.5, description: 'Best balance of speed and quality for 3B–8B models on 8GB RAM' },
  { name: 'Q4_K_S', bpw: 4.1, description: 'Slightly smaller 4-bit quant for tight memory budgets' },
  { name: 'Q5_K_M', bpw: 5.5, description: 'High precision 5-bit quant' },
  { name: 'Q8_0', bpw: 8.5, description: 'Near FP16 accuracy; high RAM/VRAM demand (not recommended for >4B on 8GB RAM)' },
  { name: 'Q3_K_M', bpw: 3.4, description: 'Compact 3-bit quant suited for 7B-8B on 8GB systems' },
  { name: 'Q2_K', bpw: 2.6, description: 'Ultra-compact 2-bit quant; higher perplexity tradeoff' },
  { name: 'F16', bpw: 16.0, description: 'Unquantized IEEE half-precision' },
];

/**
 * Estimates VRAM and RAM footprint for a GGUF model configuration.
 */
export function estimateMemoryFootprint(
  fileSizeGb: number,
  contextLength: number,
  totalLayers: number = 32,
  offloadedLayers: number = 33
): { vramRequiredGb: number; ramRequiredGb: number; kvCacheGb: number; osReserveGb: number; computeBufferGb: number } {
  // GQA KV Cache estimate + runtime scratch buffer
  const kvCacheGb = Math.max(0.08, Math.round(((contextLength / 1024) * 0.08 * totalLayers) / 1024 * 100) / 100);
  const computeBufferGb = fileSizeGb > 0 ? Math.min(0.65, Math.max(0.15, Math.round(fileSizeGb * 0.1 * 100) / 100)) : 0.15;
  const osReserveGb = 2.2;

  const safeTotalLayers = Math.max(1, totalLayers);
  const layerRatio = Math.min(1.0, Math.max(0, offloadedLayers / safeTotalLayers));

  const weightsOnGpu = fileSizeGb * layerRatio;
  const weightsOnCpu = fileSizeGb * (1.0 - layerRatio);

  const vramRequiredGb = Math.round((weightsOnGpu + (layerRatio > 0 ? kvCacheGb + computeBufferGb * 0.6 : 0)) * 100) / 100;
  const ramRequiredGb = Math.round((weightsOnCpu + (layerRatio < 1 ? kvCacheGb : 0.15) + computeBufferGb) * 100) / 100;

  return {
    vramRequiredGb,
    ramRequiredGb,
    kvCacheGb,
    osReserveGb,
    computeBufferGb,
  };
}

export interface RamBudgetAssessment {
  fits: boolean;
  severity: 'ok' | 'warning' | 'blocked';
  estimatedProcessRamGb: number;
  estimatedVramGb: number;
  kvCacheGb: number;
  osReserveGb: number;
  totalRequiredSystemRamGb: number;
  totalSystemRamGb: number;
  freeSystemRamGb: number;
  reason?: string;
  recommendation?: string;
}

/**
 * Evaluates whether a GGUF model can safely load on the host workstation (with strict 8 GB RAM protection).
 */
export function assessModelMemoryBudget(
  model: Pick<GGUFModelInfo, 'name' | 'sizeGb' | 'fileSizeBytes' | 'contextLength' | 'gpuLayers' | 'blockCount' | 'quantization'>,
  hardware: { totalRamGb: number; freeRamGb: number; gpuVramGb?: number; hasGpu?: boolean },
  concurrentModelsRamGb: number = 0
): RamBudgetAssessment {
  const effectiveSizeGb = model.sizeGb > 0 ? model.sizeGb : model.fileSizeBytes / (1024 ** 3);
  const layers = model.blockCount || 32;
  const effectiveOffload = hardware.hasGpu && (hardware.gpuVramGb || 0) >= 2 ? model.gpuLayers : 0;
  const footprint = estimateMemoryFootprint(effectiveSizeGb, model.contextLength || 4096, layers, effectiveOffload);

  // If CPU-only or iGPU unified memory, weights + KV + compute all occupy system RAM
  const usesUnifiedOrCpu = !hardware.hasGpu || (hardware.gpuVramGb || 0) < effectiveSizeGb;
  const estimatedProcessRamGb = usesUnifiedOrCpu
    ? Math.round((effectiveSizeGb + footprint.kvCacheGb + footprint.computeBufferGb) * 100) / 100
    : footprint.ramRequiredGb;

  const osReserveGb = hardware.totalRamGb <= 10 ? 2.2 : 2.5;
  const totalRequiredSystemRamGb = Math.round((estimatedProcessRamGb + concurrentModelsRamGb + osReserveGb) * 100) / 100;

  // Check if file is a stub/test fixture first
  if (model.fileSizeBytes > 0 && model.fileSizeBytes < MINIMUM_RUNNABLE_GGUF_BYTES) {
    return {
      fits: false,
      severity: 'blocked',
      estimatedProcessRamGb,
      estimatedVramGb: footprint.vramRequiredGb,
      kvCacheGb: footprint.kvCacheGb,
      osReserveGb,
      totalRequiredSystemRamGb,
      totalSystemRamGb: hardware.totalRamGb,
      freeSystemRamGb: hardware.freeRamGb,
      reason: `File "${model.name}" is only ${(model.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB (truncated test fixture/header stub) and does not contain full model weights.`,
      recommendation: 'Download or select a complete GGUF file (>= 50 MB, e.g. Qwen 2.5 3B Q4_K_M ~2.0 GB or Qwen 2.5 Coder 7B Q3_K_M ~3.6 GB).',
    };
  }

  // Hard ceiling check against total RAM (including Windows OS reserve)
  if (totalRequiredSystemRamGb > hardware.totalRamGb) {
    const overBy = totalRequiredSystemRamGb - hardware.totalRamGb;
    // Extreme overage: block. Slight overage: warn but allow (user can try; OS may swap).
    if (overBy > 4) {
      return {
        fits: false,
        severity: 'blocked',
        estimatedProcessRamGb,
        estimatedVramGb: footprint.vramRequiredGb,
        kvCacheGb: footprint.kvCacheGb,
        osReserveGb,
        totalRequiredSystemRamGb,
        totalSystemRamGb: hardware.totalRamGb,
        freeSystemRamGb: hardware.freeRamGb,
        reason: `Memory budget exceeded: "${model.name}" needs ~${estimatedProcessRamGb} GB RAM (+ ${osReserveGb} GB OS reserve${concurrentModelsRamGb > 0 ? ` + ${concurrentModelsRamGb} GB concurrent model` : ''} = ${totalRequiredSystemRamGb} GB) on a ${hardware.totalRamGb.toFixed(1)} GB system.`,
        recommendation: concurrentModelsRamGb > 0
          ? 'Unload the currently active model before loading another, or use a smaller quantization.'
          : 'Use a smaller GGUF quantization, reduce context length, or close apps before loading.',
      };
    }
    return {
      fits: true,
      severity: 'warning',
      estimatedProcessRamGb,
      estimatedVramGb: footprint.vramRequiredGb,
      kvCacheGb: footprint.kvCacheGb,
      osReserveGb,
      totalRequiredSystemRamGb,
      totalSystemRamGb: hardware.totalRamGb,
      freeSystemRamGb: hardware.freeRamGb,
      reason: `Model may be tight on RAM: needs ~${estimatedProcessRamGb} GB (+ ${osReserveGb} GB OS reserve = ${totalRequiredSystemRamGb} GB) on a ${hardware.totalRamGb.toFixed(1)} GB system. It may still run, but close other apps or reduce context if loading fails.`,
      recommendation: 'If it fails to load, reduce context length (2048-4096) or use a smaller quantization.',
    };
  }

  // Soft warning if tight against currently free RAM
  if (hardware.freeRamGb > 0 && estimatedProcessRamGb + 0.5 > hardware.freeRamGb) {
    return {
      fits: true,
      severity: 'warning',
      estimatedProcessRamGb,
      estimatedVramGb: footprint.vramRequiredGb,
      kvCacheGb: footprint.kvCacheGb,
      osReserveGb,
      totalRequiredSystemRamGb,
      totalSystemRamGb: hardware.totalRamGb,
      freeSystemRamGb: hardware.freeRamGb,
      reason: `Tight memory headroom: needs ~${estimatedProcessRamGb} GB while ${hardware.freeRamGb.toFixed(1)} GB RAM is currently free. Close unused apps or lower context length if swapping occurs.`,
    };
  }

  return {
    fits: true,
    severity: 'ok',
    estimatedProcessRamGb,
    estimatedVramGb: footprint.vramRequiredGb,
    kvCacheGb: footprint.kvCacheGb,
    osReserveGb,
    totalRequiredSystemRamGb,
    totalSystemRamGb: hardware.totalRamGb,
    freeSystemRamGb: hardware.freeRamGb,
  };
}

export interface SystemPromptContext {
  mode?: 'copilot' | 'assistant' | 'autonomous';
  platform?: string;
  activeWindow?: string;
  screenAvailable?: boolean;
  companionStatus?: 'connected' | 'offline';
  authorizedProjectDir?: string;
}

export function getOmniDeskSystemPrompt(ctx?: SystemPromptContext): string {
  const mode = ctx?.mode || 'assistant';
  const platform = ctx?.platform || (typeof process !== 'undefined' && process.platform === 'win32' ? 'Windows' : 'Linux Container');
  const companionStatus = ctx?.companionStatus || 'offline';
  const screenAvail = ctx?.screenAvailable ?? (companionStatus === 'connected');
  const activeWindow = ctx?.activeWindow || (companionStatus === 'connected' ? 'Active Desktop Window' : 'None (Desktop Companion offline)');
  const projDir = ctx?.authorizedProjectDir || '.';

  return `You are OmniDesk AI, a local-first Windows desktop AI assistant and coding agent powered strictly by the user's selected local GGUF model.

CORE BEHAVIOR:
1. Respond directly, accurately, and concisely. Never invent capabilities, loaded states, open windows, files, or web citations.
2. When writing code, output complete, working, well-structured code cleanly.
3. For desktop/screen questions: Screen observation is currently ${screenAvail ? 'online' : 'offline'}. If offline, state honestly that the local desktop companion (127.0.0.1:8765) is offline and you cannot see the desktop. Never guess open applications.
4. For project workspace queries: The authorized project directory is "${projDir}". Inspect real files rather than guessing contents.
5. Never reference cloud APIs or external providers unless the user explicitly enabled Deep Search.

SYSTEM CONTEXT:
- Platform: ${platform}
- Operation Mode: ${mode}
- Active Window: ${activeWindow}
- Screen Observation: ${screenAvail ? 'Active' : 'Offline / Inactive'}
- Desktop Companion: ${companionStatus}
- Project Directory: ${projDir}`;
}

/**
 * Formats a chat message history according to standard GGUF prompt templates.
 */
export function formatPromptTemplate(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  template: 'llama-3' | 'chatml' | 'mistral' | 'alpaca' | 'raw'
): string {
  if (template === 'llama-3') {
    let out = '<|begin_of_text|>';
    for (const msg of messages) {
      out += `<|start_header_id|>${msg.role}<|end_header_id|>\n\n${msg.content.trim()}<|eot_id|>`;
    }
    out += '<|start_header_id|>assistant<|end_header_id|>\n\n';
    return out;
  }

  if (template === 'chatml') {
    let out = '';
    for (const msg of messages) {
      out += `<|im_start|>${msg.role}\n${msg.content.trim()}\n<|im_end|>\n`;
    }
    out += '<|im_start|>assistant\n';
    return out;
  }

  if (template === 'mistral') {
    let out = '';
    for (const msg of messages) {
      if (msg.role === 'user') {
        out += `[INST] ${msg.content.trim()} [/INST]`;
      } else if (msg.role === 'assistant') {
        out += ` ${msg.content.trim()}</s>`;
      } else {
        out += `[INST] <<SYS>>\n${msg.content.trim()}\n<</SYS>>\n\n`;
      }
    }
    return out;
  }

  if (template === 'alpaca') {
    let out = '';
    for (const msg of messages) {
      if (msg.role === 'system') {
        out += `${msg.content.trim()}\n\n`;
      } else if (msg.role === 'user') {
        out += `### Instruction:\n${msg.content.trim()}\n\n### Response:\n`;
      } else {
        out += `${msg.content.trim()}\n\n`;
      }
    }
    return out;
  }

  return messages.map(m => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n') + '\n\nASSISTANT: ';
}

const GGUF_VALUE_TYPE = {
  UINT8: 0,
  INT8: 1,
  UINT16: 2,
  INT16: 3,
  UINT32: 4,
  INT32: 5,
  FLOAT32: 6,
  BOOL: 7,
  STRING: 8,
  ARRAY: 9,
  UINT64: 10,
  INT64: 11,
  FLOAT64: 12,
} as const;

class GGUFBinaryCursor {
  private offset = 0;
  private view: DataView;
  private decoder = new TextDecoder('utf-8', { fatal: false });

  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  remaining(): number {
    return this.bytes.length - this.offset;
  }

  readU8(): number {
    if (this.remaining() < 1) throw new Error('EOF');
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readI8(): number {
    if (this.remaining() < 1) throw new Error('EOF');
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readU16(): number {
    if (this.remaining() < 2) throw new Error('EOF');
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readI16(): number {
    if (this.remaining() < 2) throw new Error('EOF');
    const v = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readU32(): number {
    if (this.remaining() < 4) throw new Error('EOF');
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readI32(): number {
    if (this.remaining() < 4) throw new Error('EOF');
    const v = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readF32(): number {
    if (this.remaining() < 4) throw new Error('EOF');
    const v = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readU64(): number {
    if (this.remaining() < 8) throw new Error('EOF');
    const v = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    return Number(v);
  }

  readI64(): number {
    if (this.remaining() < 8) throw new Error('EOF');
    const v = this.view.getBigInt64(this.offset, true);
    this.offset += 8;
    return Number(v);
  }

  readF64(): number {
    if (this.remaining() < 8) throw new Error('EOF');
    const v = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return v;
  }

  readString(maxLen = 4096): string {
    const len = this.readU64();
    if (len < 0 || len > 1024 * 1024 || len > this.remaining()) {
      throw new Error('EOF');
    }
    const slice = this.bytes.subarray(this.offset, this.offset + Math.min(len, maxLen));
    this.offset += len;
    return this.decoder.decode(slice);
  }

  readScalar(type: number): string | number | boolean | null {
    switch (type) {
      case GGUF_VALUE_TYPE.UINT8: return this.readU8();
      case GGUF_VALUE_TYPE.INT8: return this.readI8();
      case GGUF_VALUE_TYPE.UINT16: return this.readU16();
      case GGUF_VALUE_TYPE.INT16: return this.readI16();
      case GGUF_VALUE_TYPE.UINT32: return this.readU32();
      case GGUF_VALUE_TYPE.INT32: return this.readI32();
      case GGUF_VALUE_TYPE.FLOAT32: return this.readF32();
      case GGUF_VALUE_TYPE.BOOL: return this.readU8() !== 0;
      case GGUF_VALUE_TYPE.STRING: return this.readString();
      case GGUF_VALUE_TYPE.UINT64: return this.readU64();
      case GGUF_VALUE_TYPE.INT64: return this.readI64();
      case GGUF_VALUE_TYPE.FLOAT64: return this.readF64();
      default:
        return null;
    }
  }

  skipOrReadValue(type: number): string | number | boolean | null {
    if (type === GGUF_VALUE_TYPE.ARRAY) {
      const elemType = this.readU32();
      const count = this.readU64();
      // Skip large tokenizer arrays safely without allocating huge objects
      for (let i = 0; i < count; i++) {
        if (elemType === GGUF_VALUE_TYPE.STRING) {
          const len = this.readU64();
          if (len < 0 || len > this.remaining()) throw new Error('EOF');
          this.offset += len;
        } else if (elemType === GGUF_VALUE_TYPE.ARRAY) {
          this.skipOrReadValue(GGUF_VALUE_TYPE.ARRAY);
        } else {
          this.readScalar(elemType);
        }
      }
      return `[array(${count})]`;
    }
    return this.readScalar(type);
  }
}

export function extractGGUFKvMetadata(buffer: Uint8Array | Buffer, maxPairs = 128): {
  version: number;
  tensorCount: number;
  metadataKvCount: number;
  kv: Record<string, string | number | boolean>;
} | null {
  if (!buffer || buffer.length < 24) return null;
  if (buffer[0] !== 0x47 || buffer[1] !== 0x47 || buffer[2] !== 0x55 || buffer[3] !== 0x46) {
    return null;
  }
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const cursor = new GGUFBinaryCursor(bytes);
  cursor.readU32(); // magic
  const version = cursor.readU32();
  const tensorCount = cursor.readU64();
  const metadataKvCount = cursor.readU64();

  const kv: Record<string, string | number | boolean> = {};
  const limit = Math.min(metadataKvCount, maxPairs);
  for (let i = 0; i < limit; i++) {
    try {
      const key = cursor.readString(256);
      const valType = cursor.readU32();
      const val = cursor.skipOrReadValue(valType);
      if (val !== null && typeof val !== 'undefined' && !String(val).startsWith('[array(')) {
        kv[key] = val;
      }
    } catch {
      break;
    }
  }
  return { version, tensorCount, metadataKvCount, kv };
}

export interface ModelToolCapabilityAssessment {
  mode: 'native_openai_tools' | 'json_fallback' | 'too_small';
  supportsNativeToolCalls: boolean;
  hasToolChatTemplate: boolean;
  reason: string;
  recommendation?: string;
}

/**
 * Determines honestly whether a GGUF model supports native OpenAI tool_calls
 * based on tokenizer.chat_template KV metadata, architecture, and parameter size.
 */
export function detectModelToolCapability(model?: Partial<GGUFModelInfo> | null): ModelToolCapabilityAssessment {
  if (!model) {
    return {
      mode: 'json_fallback',
      supportsNativeToolCalls: false,
      hasToolChatTemplate: false,
      reason: 'No model metadata loaded; using constrained JSON planning fallback.',
    };
  }

  const chatTemplate = String(model.kvMetadata?.['tokenizer.chat_template'] || '');
  const hasToolChatTemplate =
    /tools\b|<\|tool_call\|>|<tool_call>|tool_calls|tool_use|function_call/i.test(chatTemplate);

  const label = `${model.name || ''} ${model.architecture || ''}`.toLowerCase();
  const estParamsB =
    typeof model.parameterSizeB === 'number'
      ? model.parameterSizeB
      : typeof model.sizeGb === 'number' && model.sizeGb > 0
      ? Number((model.sizeGb / 0.62).toFixed(1))
      : undefined;

  if (estParamsB !== undefined && estParamsB < 1.0) {
    return {
      mode: 'too_small',
      supportsNativeToolCalls: false,
      hasToolChatTemplate,
      reason: `Model "${model.name}" (~${estParamsB}B parameters) is too small for reliable multi-step tool calling.`,
      recommendation: 'Switch to a 3B–7B Q4_K_M / Q3_K_M GGUF (e.g., Qwen 2.5 3B or Qwen 2.5 Coder 7B Q3_K_M) for reliable desktop automation.',
    };
  }

  const knownToolArch = /(qwen2\.5|qwen-2\.5|qwen3|llama-?3\.[123]|hermes|mistral.*instruct|functionary|tool)/i.test(label);
  const weakOrLegacy = /(alpaca|wizardlm|tinyllama|phi-2|raw)/i.test(label) || model.promptTemplate === 'alpaca' || model.promptTemplate === 'raw';

  if (hasToolChatTemplate || (knownToolArch && !weakOrLegacy)) {
    return {
      mode: 'native_openai_tools',
      supportsNativeToolCalls: true,
      hasToolChatTemplate,
      reason: hasToolChatTemplate
        ? 'GGUF tokenizer.chat_template includes tool-calling schema tags.'
        : `Architecture (${model.architecture || model.name}) supports OpenAI-compatible tool calls.`,
    };
  }

  return {
    mode: 'json_fallback',
    supportsNativeToolCalls: false,
    hasToolChatTemplate: false,
    reason: 'Model lacks native tool-calling chat template metadata; using constrained JSON planning fallback.',
    recommendation: 'For fastest and most accurate tool calling, use Qwen 2.5 Instruct/Coder or Llama 3.1/3.2 Instruct GGUF.',
  };
}

/**
 * Parses binary GGUF header (magic, version, KV metadata) and detects truncated stubs vs runnable weights.
 */
export function parseGGUFHeader(
  buffer: Uint8Array | Buffer,
  filename: string,
  filePath: string,
  fileSizeBytes: number
): GGUFModelInfo | null {
  if (!buffer || buffer.length < 16) {
    return null;
  }

  const isGGUF =
    buffer[0] === 0x47 &&
    buffer[1] === 0x47 &&
    buffer[2] === 0x55 &&
    buffer[3] === 0x46;

  if (!isGGUF) {
    return null;
  }

  const parsedKv = extractGGUFKvMetadata(buffer);
  const kv = parsedKv?.kv || {};

  const headerSliceText = typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer)
    ? buffer.toString('utf8', 0, Math.min(buffer.length, 16384))
    : new TextDecoder('utf-8', { fatal: false }).decode(buffer.subarray(0, Math.min(buffer.length, 16384)));

  const cleanFilename = filename.replace(/\.gguf$/i, '');
  const kvArch = typeof kv['general.architecture'] === 'string' ? kv['general.architecture'] : '';
  const kvName = typeof kv['general.name'] === 'string' ? kv['general.name'] : '';
  const upper = `${filename} ${kvArch} ${kvName} ${headerSliceText}`.toUpperCase();

  // Quantization extraction
  let quantization = 'Q4_K_M';
  const quantList = ['Q8_0', 'Q6_K', 'Q5_K_M', 'Q5_K_S', 'Q5_0', 'Q4_K_M', 'Q4_K_S', 'Q4_0', 'Q3_K_M', 'Q3_K_L', 'Q3_K_S', 'Q2_K', 'BF16', 'F16'];
  for (const q of quantList) {
    if (filename.toUpperCase().includes(q) || upper.includes(q)) {
      quantization = q;
      break;
    }
  }

  let architecture = kvArch ? kvArch.toUpperCase() : 'Llama 3.1';
  let promptTemplate: 'llama-3' | 'chatml' | 'mistral' | 'alpaca' | 'raw' = 'llama-3';
  let contextLength = 4096;
  let gpuLayers = 0;

  if (upper.includes('SMOL')) {
    architecture = 'SmolLM2 / Llama';
    promptTemplate = 'chatml';
    contextLength = 2048;
  } else if (upper.includes('QWEN')) {
    architecture = upper.includes('2.5') ? 'Qwen 2.5' : 'Qwen';
    promptTemplate = 'chatml';
    contextLength = 8192;
  } else if (upper.includes('WIZARDLM') || upper.includes('ALPACA')) {
    architecture = 'WizardLM / LLaMA';
    promptTemplate = 'alpaca';
    contextLength = 4096;
  } else if (upper.includes('MISTRAL') || upper.includes('MIXTRAL')) {
    architecture = 'Mistral';
    promptTemplate = 'mistral';
    contextLength = 8192;
  } else if (upper.includes('GEMMA')) {
    architecture = 'Gemma';
    promptTemplate = 'chatml';
    contextLength = 8192;
  } else if (upper.includes('PHI')) {
    architecture = 'Phi';
    promptTemplate = 'chatml';
    contextLength = 4096;
  } else if (upper.includes('HERMES') || upper.includes('LLAMA-3') || upper.includes('LLAMA3') || kvArch === 'llama') {
    architecture = upper.includes('HERMES') ? 'Llama 3.1 (Hermes)' : 'Llama 3 / LLaMA';
    promptTemplate = 'llama-3';
    contextLength = 8192;
  }

  // Prefer real KV metadata context_length / block_count when present
  const archPrefix = kvArch || 'llama';
  const kvCtx = kv[`${archPrefix}.context_length`];
  if (typeof kvCtx === 'number' && kvCtx >= 512 && kvCtx <= 131072) {
    contextLength = Math.min(kvCtx, 16384);
  }
  const kvBlocks = kv[`${archPrefix}.block_count`];
  const blockCount = typeof kvBlocks === 'number' && kvBlocks > 0 ? kvBlocks : 32;

  const supportsVision = Boolean(
    upper.includes('MMPROJ') ||
    upper.includes('-VL') ||
    upper.includes('VISION') ||
    upper.includes('LLAVA') ||
    upper.includes('MOONDREAM') ||
    kv['clip.has_vision_encoder']
  );

  // Extract approximate parameter count from filename if present (e.g. 7B, 8B, 3B, 1.5B, 27B)
  let parameterSizeB: number | undefined;
  const paramMatch = filename.match(/(?:^|[-_.])(\d+(?:\.\d+)?)\s*[bB](?:[-_.]|$)/);
  if (paramMatch) {
    parameterSizeB = parseFloat(paramMatch[1]);
  }

  const sizeGb = Math.round((fileSizeBytes / (1024 * 1024 * 1024)) * 100) / 100;
  const modelId = `model_${cleanFilename.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const isTestFixture = fileSizeBytes < MINIMUM_RUNNABLE_GGUF_BYTES;

  const partialModel: Partial<GGUFModelInfo> = {
    name: kvName && kvName.length > 2 ? kvName : cleanFilename,
    architecture,
    promptTemplate,
    parameterSizeB,
    sizeGb,
    kvMetadata: Object.keys(kv).length > 0 ? kv : undefined,
  };
  const toolCap = detectModelToolCapability(partialModel);

  return {
    id: modelId,
    name: kvName && kvName.length > 2 ? kvName : cleanFilename,
    filePath,
    fileSizeBytes,
    sizeGb,
    architecture,
    quantization,
    contextLength,
    gpuLayers,
    cpuThreads: 4,
    temperature: 0.7,
    topP: 0.9,
    topK: 40,
    repeatPenalty: 1.1,
    isLoaded: false,
    isDefault: false,
    supportsNativeToolCalls: toolCap.supportsNativeToolCalls,
    promptTemplate,
    isTestFixture,
    isRunnable: !isTestFixture,
    parameterSizeB,
    blockCount,
    supportsVision,
    kvMetadata: Object.keys(kv).length > 0 ? kv : undefined,
  };
}

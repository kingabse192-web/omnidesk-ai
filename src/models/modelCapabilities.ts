/**
 * OmniDesk AI - Model Capability Assessment and Hardware Profiler
 * Categorizes models by domain intelligence and recommends optimal GGUF models
 * based on actual workstation hardware (with strict 8 GB Windows RAM safety awareness).
 */

export type ModelCapabilityCategory =
  | 'general_conversation'
  | 'coding'
  | 'reasoning'
  | 'tool_calling'
  | 'vision';

export interface ModelCapabilityRecommendation {
  id: string;
  repoId: string;
  filename: string;
  name: string;
  category: ModelCapabilityCategory;
  categoryLabel: string;
  parameters: string;
  quantization: string;
  sizeGb: number;
  minVramGb: number;
  minRamGb: number;
  recommendedContext: number;
  description: string;
  strengths: string[];
}

export interface HardwareProfile {
  totalRamGb: number;
  freeRamGb: number;
  gpuVramGb: number;
  gpuName?: string;
  cpuThreads: number;
  hasGpu: boolean;
  platform: string;
}

export const RECOMMENDED_MODELS_CATALOG: ModelCapabilityRecommendation[] = [
  // Compact 8GB RAM Safe Champions
  {
    id: 'rec_qwen25_3b',
    repoId: 'Qwen/Qwen2.5-3B-Instruct-GGUF',
    filename: 'qwen2.5-3b-instruct-q4_k_m.gguf',
    name: 'Qwen 2.5 3B Instruct (8GB RAM Optimal)',
    category: 'general_conversation',
    categoryLabel: 'Fast Everyday & Tool Calling (8GB Safe)',
    parameters: '3.1B',
    quantization: 'Q4_K_M',
    sizeGb: 2.1,
    minVramGb: 2.8,
    minRamGb: 5.5,
    recommendedContext: 8192,
    description: 'Sweet-spot local model for 8GB RAM Windows laptops/PCs: leaves generous OS headroom with fast responses and clean JSON tool calls.',
    strengths: ['Comfortable on 8GB RAM', 'Fast CPU/iGPU speed', 'Reliable structured output'],
  },
  {
    id: 'rec_qwen25_coder_3b',
    repoId: 'Qwen/Qwen2.5-Coder-3B-Instruct-GGUF',
    filename: 'qwen2.5-coder-3b-instruct-q4_k_m.gguf',
    name: 'Qwen 2.5 Coder 3B Instruct (8GB Safe)',
    category: 'coding',
    categoryLabel: 'Compact Coding Assistant (8GB Safe)',
    parameters: '3.1B',
    quantization: 'Q4_K_M',
    sizeGb: 2.1,
    minVramGb: 2.8,
    minRamGb: 5.5,
    recommendedContext: 8192,
    description: 'Dedicated TypeScript, Python, and PowerShell coding model sized cleanly for 8GB Windows machines.',
    strengths: ['Fast code diffs on CPU', 'Low 2.1GB disk footprint', 'Strong TypeScript/Python syntax'],
  },
  {
    id: 'rec_llama32_3b',
    repoId: 'bartowski/Llama-3.2-3B-Instruct-GGUF',
    filename: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf',
    name: 'Meta Llama 3.2 3B Instruct',
    category: 'tool_calling',
    categoryLabel: 'Agentic Tool Calling (8GB Safe)',
    parameters: '3.2B',
    quantization: 'Q4_K_M',
    sizeGb: 2.02,
    minVramGb: 2.8,
    minRamGb: 5.5,
    recommendedContext: 8192,
    description: 'Compact Llama 3 architecture tuned for instruction following, concise synthesis, and tool invocations.',
    strengths: ['Fits easily in 8GB RAM', 'Low latency', 'Natural dialogue'],
  },
  {
    id: 'rec_qwen25_coder_7b_q3',
    repoId: 'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF',
    filename: 'qwen2.5-coder-7b-instruct-q3_k_m.gguf',
    name: 'Qwen 2.5 Coder 7B (Q3_K_M Compact)',
    category: 'coding',
    categoryLabel: 'Coding & Software Engineering (Tight 8GB)',
    parameters: '7.6B',
    quantization: 'Q3_K_M',
    sizeGb: 3.81,
    minVramGb: 4.5,
    minRamGb: 7.5,
    recommendedContext: 4096,
    description: 'Full 7B coding model compressed to 3-bit K-quant so it stays under an 8GB RAM ceiling when OS apps are closed.',
    strengths: ['Full 7B coding capability', 'Fits ~4GB footprint', 'Use 4096 context on 8GB PCs'],
  },
  {
    id: 'rec_llama31_8b',
    repoId: 'bartowski/Meta-Llama-3.1-8B-Instruct-GGUF',
    filename: 'Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf',
    name: 'Meta Llama 3.1 8B Instruct',
    category: 'general_conversation',
    categoryLabel: 'General Conversation (12–16GB RAM / 6GB+ VRAM)',
    parameters: '8.0B',
    quantization: 'Q4_K_M',
    sizeGb: 4.92,
    minVramGb: 6.0,
    minRamGb: 9.0,
    recommendedContext: 8192,
    description: 'Premier 8B foundation model for dialogue and instructions; best on 16GB RAM or dedicated 6GB+ VRAM.',
    strengths: ['Natural dialogue flow', 'Strong instruction following', 'Low repetition'],
  },
  {
    id: 'rec_deepseek_r1_8b',
    repoId: 'bartowski/DeepSeek-R1-Distill-Qwen-8B-GGUF',
    filename: 'DeepSeek-R1-Distill-Qwen-8B-Q4_K_M.gguf',
    name: 'DeepSeek R1 Distill Qwen 8B',
    category: 'reasoning',
    categoryLabel: 'Mathematical & Logical Reasoning',
    parameters: '8.1B',
    quantization: 'Q4_K_M',
    sizeGb: 4.92,
    minVramGb: 6.0,
    minRamGb: 9.0,
    recommendedContext: 8192,
    description: 'Chain-of-thought reasoning model with explicit verification trace.',
    strengths: ['Chain-of-thought verification', 'Logical deduction', 'Root cause analysis'],
  },
  {
    id: 'rec_hermes3_8b',
    repoId: 'bartowski/Hermes-3-Llama-3.1-8B-GGUF',
    filename: 'Hermes-3-Llama-3.1-8B-Q4_K_M.gguf',
    name: 'Nous Hermes 3 Llama 3.1 8B',
    category: 'tool_calling',
    categoryLabel: 'Agentic Tool Calling (12–16GB RAM / 6GB+ VRAM)',
    parameters: '8.0B',
    quantization: 'Q4_K_M',
    sizeGb: 4.92,
    minVramGb: 6.0,
    minRamGb: 9.0,
    recommendedContext: 8192,
    description: 'Tuned by Nous Research for strict JSON tool calling and multi-step computer automation.',
    strengths: ['Strict JSON schema compliance', 'Autonomous multi-step execution', 'Zero conversational drift'],
  },
  {
    id: 'rec_qwen25_coder_14b',
    repoId: 'Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
    filename: 'qwen2.5-coder-14b-instruct-q4_k_m.gguf',
    name: 'Qwen 2.5 Coder 14B Instruct',
    category: 'coding',
    categoryLabel: 'High-Capacity Coding (16GB+ RAM)',
    parameters: '14.7B',
    quantization: 'Q4_K_M',
    sizeGb: 8.98,
    minVramGb: 10.0,
    minRamGb: 14.0,
    recommendedContext: 16384,
    description: 'Heavyweight software architecture model for large multi-file refactoring.',
    strengths: ['Multi-file consistency', 'Algorithm design', 'Complex debugging'],
  },
  {
    id: 'rec_smollm2_17b',
    repoId: 'bartowski/SmolLM2-1.7B-Instruct-GGUF',
    filename: 'SmolLM2-1.7B-Instruct-Q4_K_M.gguf',
    name: 'SmolLM2 1.7B Instruct (Compact)',
    category: 'general_conversation',
    categoryLabel: 'Ultra-Compact Assistant (8GB Safe)',
    parameters: '1.7B',
    quantization: 'Q4_K_M',
    sizeGb: 1.05,
    minVramGb: 1.5,
    minRamGb: 3.5,
    recommendedContext: 4096,
    description: 'Fast compact assistant leaving plenty of RAM free alongside Visual Studio Code or browsers on 8GB PCs.',
    strengths: ['Runs smoothly on CPU', 'Minimal 1GB footprint', 'Fast token speed'],
  },
];

/**
 * Assesses detected hardware and categorizes models into Recommended vs Demanding.
 */
export function assessHardwareCompatibility(
  hardware: HardwareProfile
): {
  recommended: ModelCapabilityRecommendation[];
  demanding: ModelCapabilityRecommendation[];
  summary: string;
} {
  const effectiveVram = hardware.hasGpu ? hardware.gpuVramGb : 0;
  const effectiveTotalRam = hardware.totalRamGb || 8;
  // On 8 GB Windows machines, Windows OS takes ~2.2 GB leaving ~5.8 GB ceiling for everything
  const safeMaxRamBudget = Math.max(2, effectiveTotalRam - 2.2);

  const recommended: ModelCapabilityRecommendation[] = [];
  const demanding: ModelCapabilityRecommendation[] = [];

  for (const model of RECOMMENDED_MODELS_CATALOG) {
    const fitsGpu = hardware.hasGpu && effectiveVram >= model.minVramGb;
    const fitsCpuRam = safeMaxRamBudget >= model.sizeGb + 0.6 && effectiveTotalRam >= model.minRamGb;

    if (fitsGpu || fitsCpuRam) {
      recommended.push(model);
    } else {
      demanding.push(model);
    }
  }

  let summary = '';
  if (hardware.hasGpu && hardware.gpuVramGb >= 8) {
    summary = `Detected ${hardware.gpuName || 'GPU'} with ${hardware.gpuVramGb} GB VRAM: Supports 7B–14B models with GPU offload.`;
  } else if (effectiveTotalRam >= 16) {
    summary = `Detected ${Math.round(effectiveTotalRam)} GB System RAM: Supports 7B–8B Q4_K_M models smoothly.`;
  } else {
    summary = `${effectiveTotalRam.toFixed(1)} GB RAM detected (~${safeMaxRamBudget.toFixed(1)} GB usable after OS reserve): 1.7B–3B Q4_K_M models recommended; avoid 8B+ Q8_0 or simultaneous models.`;
  }

  return { recommended, demanding, summary };
}

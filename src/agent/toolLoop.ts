/**
 * OmniDesk AI — Local GGUF Model Tool Calling Loop & Natural-Language Intent Classifier
 * Provides capability-aware OpenAI tool calling & constrained JSON planning fallback,
 * LLM-backed intent classification, strict JSON-schema parameter validation,
 * and resumable persistent pending-action continuation.
 */

import { agentOrchestrator, TOOL_DEFINITIONS, TOOL_ALIASES, ToolExecutionResult } from './agentOrchestrator';
import { PermissionSettings, DEFAULT_PERMISSION_SETTINGS } from '../security/permissions';
import { GGUFModelInfo, detectModelToolCapability, ModelToolCapabilityAssessment } from '../models/gguf';

export interface ParsedToolCall {
  id: string;
  name: string;
  arguments: Record<string, any>;
}

export interface AssistantIntentClassification {
  kind: 'chat' | 'deep_search' | 'computer_task';
  confidence: number;
  reason: string;
  classifiedBy?: 'llm' | 'heuristic' | 'explicit_toggle';
}

export interface ToolArgumentValidationResult {
  valid: boolean;
  canonicalTool: string;
  validatedArgs: Record<string, any>;
  errors: string[];
}

/**
 * Strictly validates tool arguments against TOOL_DEFINITIONS schema before execution.
 * Rejects missing required parameters, invalid enums, non-finite numbers, or prose masquerading as args.
 */
export function validateToolArguments(toolName: string, rawArgs: any): ToolArgumentValidationResult {
  const canonicalTool = TOOL_ALIASES[toolName] || toolName;
  const def = TOOL_DEFINITIONS[canonicalTool];
  if (!def) {
    return {
      valid: false,
      canonicalTool,
      validatedArgs: {},
      errors: [`Unknown tool "${toolName}". Not registered in TOOL_DEFINITIONS.`],
    };
  }

  if (rawArgs !== undefined && rawArgs !== null && (typeof rawArgs !== 'object' || Array.isArray(rawArgs))) {
    return {
      valid: false,
      canonicalTool,
      validatedArgs: {},
      errors: [`Tool "${canonicalTool}" arguments must be a JSON object.`],
    };
  }

  const args: Record<string, any> = rawArgs ? { ...rawArgs } : {};
  const schema = def.parameters || { type: 'object', properties: {}, required: [] };
  const props: Record<string, any> = schema.properties || {};
  const required: string[] = Array.isArray(schema.required) ? schema.required : [];
  const errors: string[] = [];

  for (const reqKey of required) {
    const val = args[reqKey];
    if (val === undefined || val === null || (typeof val === 'string' && val.trim().length === 0)) {
      errors.push(`Missing required parameter "${reqKey}" for tool "${canonicalTool}".`);
    }
  }

  for (const [key, propSpec] of Object.entries(props)) {
    const val = args[key];
    if (val === undefined || val === null) continue;

    if (propSpec.type === 'number') {
      const num = typeof val === 'number' ? val : Number(val);
      if (!Number.isFinite(num)) {
        errors.push(`Parameter "${key}" for "${canonicalTool}" must be a finite number.`);
      } else {
        args[key] = num;
      }
    } else if (propSpec.type === 'boolean') {
      if (typeof val !== 'boolean') {
        if (val === 'true' || val === 'false') {
          args[key] = val === 'true';
        } else {
          errors.push(`Parameter "${key}" for "${canonicalTool}" must be a boolean.`);
        }
      }
    } else if (propSpec.type === 'string') {
      if (typeof val !== 'string') {
        errors.push(`Parameter "${key}" for "${canonicalTool}" must be a string.`);
      }
    } else if (propSpec.type === 'array') {
      if (!Array.isArray(val)) {
        errors.push(`Parameter "${key}" for "${canonicalTool}" must be an array.`);
      }
    }

    if (Array.isArray(propSpec.enum) && !propSpec.enum.includes(args[key])) {
      errors.push(
        `Parameter "${key}" for "${canonicalTool}" must be one of [${propSpec.enum.join(', ')}].`
      );
    }
  }

  return {
    valid: errors.length === 0,
    canonicalTool,
    validatedArgs: args,
    errors,
  };
}

/**
 * Calibrated fast intent classifier (used synchronously in unit tests & as LLM fallback).
 * Avoids false-triggering on general conceptual questions ("What does git status mean?")
 * while catching real screen, project development, debugging, and desktop control requests.
 */
export function classifyAssistantIntent(
  prompt: string,
  options?: {
    deepSearchEnabled?: boolean;
    operationMode?: 'copilot' | 'assistant' | 'autonomous';
    forceTask?: boolean;
  }
): AssistantIntentClassification {
  const trimmed = String(prompt || '').trim();
  const lower = trimmed.toLowerCase();

  if (options?.deepSearchEnabled) {
    return {
      kind: 'deep_search',
      confidence: 1.0,
      reason: 'User toggled Deep Search mode.',
      classifiedBy: 'explicit_toggle',
    };
  }

  if (options?.forceTask || /^(\/task|task:|agent:)/i.test(lower)) {
    return {
      kind: 'computer_task',
      confidence: 1.0,
      reason: 'Explicit task execution requested.',
      classifiedBy: 'explicit_toggle',
    };
  }

  if (options?.operationMode === 'copilot') {
    return {
      kind: 'chat',
      confidence: 0.95,
      reason: 'Copilot mode restricts automatic tool execution unless explicitly requested.',
      classifiedBy: 'heuristic',
    };
  }

  // Filter out pure conceptual / knowledge questions ("What is ...", "How does ... work", "Explain ...")
  const pureConceptualQuestion =
    /^(what is|what are|what does|how does|why does|why is|explain|define|compare|difference between|tell me about|write an essay)\b/i.test(
      trimmed
    ) && !/\b(my screen|on my screen|this project|my project|this code|my code|my desktop|this file|open windows?|active window|clipboard)\b/i.test(lower);

  if (pureConceptualQuestion) {
    return {
      kind: 'chat',
      confidence: 0.9,
      reason: 'Conceptual knowledge question answered directly in chat.',
      classifiedBy: 'heuristic',
    };
  }

  // Imperative or workspace/screen/coding/action requests
  const taskIntentRegex =
    /\b(open|launch|focus|minimize|maximize|restore|close|switch to|click|double click|right click|drag|scroll|type|press|hotkey|shortcut|capture|screenshot|analyze my (?:current )?screen|look at my screen|what'?s on my screen|check my screen|understand what i am doing|what am i working on|inspect (?:this |my )?project|help me develop|develop this project|build a website|create a (?:project|app|website|file|script)|debug this|fix (?:this|the) (?:bug|code|error)|improve my (?:application|app|code|project)|read file|edit file|create file|write file|list files|search project|run tests|run command|execute|git status|git diff|clipboard|discover apps|installed apps)\b/i;

  if (taskIntentRegex.test(trimmed)) {
    return {
      kind: 'computer_task',
      confidence: 0.88,
      reason: 'Detected natural-language desktop, screen, coding workspace, or OS action intent.',
      classifiedBy: 'heuristic',
    };
  }

  return {
    kind: 'chat',
    confidence: 0.88,
    reason: 'Conversational query.',
    classifiedBy: 'heuristic',
  };
}

/**
 * Local-model-backed intent classifier with structured JSON output and deterministic heuristic guardrails.
 */
export async function classifyIntentWithLocalModel(params: {
  prompt: string;
  llamaEndpoint?: string;
  modelName?: string;
  deepSearchEnabled?: boolean;
  operationMode?: 'copilot' | 'assistant' | 'autonomous';
  forceTask?: boolean;
  signal?: AbortSignal;
}): Promise<AssistantIntentClassification> {
  const baseline = classifyAssistantIntent(params.prompt, {
    deepSearchEnabled: params.deepSearchEnabled,
    operationMode: params.operationMode,
    forceTask: params.forceTask,
  });

  // Respect explicit toggles, copilot mode, or missing/offline llama endpoint immediately
  if (
    params.deepSearchEnabled ||
    params.forceTask ||
    params.operationMode === 'copilot' ||
    !params.llamaEndpoint ||
    params.prompt.trim().length < 4
  ) {
    return baseline;
  }

  try {
    const resp = await fetch(`${params.llamaEndpoint.replace(/\/+$/, '')}/v1/chat/completions`, {
      method: 'POST',
      signal: params.signal
        ? AbortSignal.any([params.signal, AbortSignal.timeout(4500)])
        : AbortSignal.timeout(4500),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: params.modelName || 'local-gguf',
        temperature: 0.0,
        max_tokens: 90,
        messages: [
          {
            role: 'system',
            content:
              'Classify the user message into JSON only: {"intent":"chat"|"computer_task","confidence":0.0-1.0,"reason":"brief"}. Use "computer_task" when the user wants to inspect or act on their screen, windows, apps, mouse/keyboard, clipboard, files, code project, debugging local code, or terminal commands. Use "chat" for general conversation, coding theory questions, or creative writing without accessing local files/screen.',
          },
          { role: 'user', content: params.prompt.slice(0, 600) },
        ],
      }),
    });

    if (resp.ok) {
      const data: any = await resp.json().catch(() => null);
      const raw = String(data?.choices?.[0]?.message?.content || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed?.intent === 'computer_task' || parsed?.intent === 'chat') {
          const llmConf = Number(parsed.confidence);
          const confidence = Number.isFinite(llmConf) ? Math.min(1, Math.max(0, llmConf)) : 0.8;
          // Guardrail: if baseline strongly sees a screen/workspace request (e.g. small model under-classifies), honor task
          if (baseline.kind === 'computer_task' && baseline.confidence >= 0.88 && parsed.intent === 'chat' && confidence < 0.85) {
            return baseline;
          }
          return {
            kind: parsed.intent,
            confidence,
            reason: String(parsed.reason || 'Classified by active local GGUF model.'),
            classifiedBy: 'llm',
          };
        }
      }
    }
  } catch {
    // Fall back silently to heuristic baseline if classifier call fails or times out
  }

  return baseline;
}

/**
 * Builds OpenAI-compatible tool schema list for llama-server /v1/chat/completions.
 */
export function buildOpenAiToolSchemas(allowedToolNames?: string[]): Array<{
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}> {
  const defs = allowedToolNames
    ? allowedToolNames.map(n => TOOL_DEFINITIONS[n]).filter(Boolean)
    : Object.values(TOOL_DEFINITIONS);

  return defs.map(def => ({
    type: 'function' as const,
    function: {
      name: def.name,
      description: def.description,
      parameters: def.parameters,
    },
  }));
}

/**
 * Generates compact JSON tool catalog instruction for models without native OpenAI tool_calls templates.
 */
export function buildConstrainedJsonToolsInstruction(allowedToolNames?: string[]): string {
  const defs = allowedToolNames
    ? allowedToolNames.map(n => TOOL_DEFINITIONS[n]).filter(Boolean)
    : Object.values(TOOL_DEFINITIONS);

  const compact = defs
    .map(d => {
      const req = Array.isArray(d.parameters?.required) && d.parameters.required.length > 0
        ? ` required=[${d.parameters.required.join(',')}]`
        : '';
      const props = Object.keys(d.parameters?.properties || {}).join(', ');
      return `- ${d.name}(${props})${req}: ${d.description}`;
    })
    .join('\n');

  return `TOOL INVOCATION PROTOCOL:
If a tool is required to inspect the screen, files, windows, or control the desktop, respond ONLY with one or more <tool_call> blocks matching exact parameter names:
<tool_call>{"name": "tool_name", "arguments": {"param": "value"}}</tool_call>
Never invent results before invoking the tool. When no tool is needed, reply normally.

Available Tools:
${compact}`;
}

/**
 * Extracts structured tool calls from an OpenAI chat completion message.
 * Supports:
 * 1) native message.tool_calls[]
 * 2) <tool_call>{"name":"...", "arguments":{...}}</tool_call>
 * 3) ```json {"tool": "...", "parameters": {...}} ``` or {"name": "...", "arguments": {...}}
 */
export function extractToolCallsFromCompletion(message: {
  content?: string | null;
  tool_calls?: Array<{
    id?: string;
    function?: { name?: string; arguments?: string | Record<string, any> };
  }>;
}): ParsedToolCall[] {
  const calls: ParsedToolCall[] = [];

  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
    message.tool_calls.forEach((tc, idx) => {
      const rawName = tc.function?.name?.trim();
      if (!rawName) return;
      const canonical = TOOL_ALIASES[rawName] || rawName;
      let args: Record<string, any> = {};
      if (typeof tc.function?.arguments === 'string') {
        try {
          args = JSON.parse(tc.function.arguments || '{}');
        } catch {
          args = {};
        }
      } else if (tc.function?.arguments && typeof tc.function.arguments === 'object') {
        args = tc.function.arguments;
      }
      calls.push({
        id: tc.id || `tc_${Date.now()}_${idx}`,
        name: canonical,
        arguments: args,
      });
    });
    return calls;
  }

  const content = String(message.content || '');
  if (!content) return calls;

  const tryParseJsonObject = (raw: string): ParsedToolCall | null => {
    try {
      const parsed = JSON.parse(raw.trim());
      const rawName = parsed?.name || parsed?.tool;
      if (!rawName || typeof rawName !== 'string') return null;
      const canonical = TOOL_ALIASES[rawName] || rawName;
      if (!(canonical in TOOL_DEFINITIONS)) return null;
      const args = parsed.arguments ?? parsed.parameters ?? parsed.params ?? {};
      return {
        id: `tc_${Date.now()}_${calls.length}`,
        name: canonical,
        arguments: typeof args === 'object' && args !== null ? args : {},
      };
    } catch {
      return null;
    }
  };

  // Match <tool_call>...</tool_call>
  for (const m of content.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi)) {
    const tc = tryParseJsonObject(m[1]);
    if (tc) calls.push(tc);
  }
  if (calls.length > 0) return calls;

  // Match ```json ... ``` blocks
  for (const m of content.matchAll(/```json\s*([\s\S]*?)\s*```/gi)) {
    const tc = tryParseJsonObject(m[1]);
    if (tc) calls.push(tc);
  }

  return calls;
}

export interface ToolLoopParams {
  llamaEndpoint: string;
  modelName: string;
  modelInfo?: Partial<GGUFModelInfo> | null;
  messages: Array<{ role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_call_id?: string; name?: string; tool_calls?: any[] }>;
  operationMode: 'copilot' | 'assistant' | 'autonomous';
  permissions?: PermissionSettings;
  temperature?: number;
  topP?: number;
  topK?: number;
  repeatPenalty?: number;
  maxTokens?: number;
  stop?: string[];
  maxTurns?: number;
  taskId?: string;
  signal?: AbortSignal;
  initialToolTrace?: ToolLoopTraceItem[];
  onProgress?: (event: { type: 'status' | 'tool_trace'; message?: string; item?: ToolLoopTraceItem }) => void;
}

export interface ToolLoopTraceItem {
  tool: string;
  parameters: Record<string, any>;
  success: boolean;
  blockedByPermission?: boolean;
  permissionReason?: string;
  outputSummary: string;
  error?: string;
  durationMs: number;
}

export interface PendingApprovalPayload {
  id?: string;
  tool: string;
  parameters: Record<string, any>;
  permissionDomain: string;
  reason: string;
  toolCallId: string;
  workingMessages: Array<any>;
  toolTrace: ToolLoopTraceItem[];
}

export interface ToolLoopOutcome {
  content: string;
  toolTrace: ToolLoopTraceItem[];
  capabilityMode?: ModelToolCapabilityAssessment['mode'];
  pendingApproval?: PendingApprovalPayload;
  aborted?: boolean;
}

/**
 * Sanitizes model output so raw <tool_call> tags don't leak to user-facing text when final reply is shown.
 */
function sanitizeAssistantProse(text: string): string {
  return String(text || '')
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
    .trim();
}

/**
 * Runs a capability-aware, schema-validated tool execution loop against llama-server /v1/chat/completions.
 */
export async function runLocalModelToolLoop(params: ToolLoopParams): Promise<ToolLoopOutcome> {
  const capability = detectModelToolCapability(params.modelInfo);

  // Small models can still chat; tool calling may be unreliable, so use constrained JSON fallback.
  const effectiveCapability = capability.mode === 'too_small'
    ? { ...capability, mode: 'json_fallback' as const, supportsNativeToolCalls: false, reason: `${capability.reason} Falling back to constrained JSON tool mode.` }
    : capability;

  const maxTurns = Math.min(Math.max(params.maxTurns || 6, 1), 10);
  const workingMessages: any[] = [...params.messages];
  const toolTrace: ToolLoopTraceItem[] = params.initialToolTrace ? [...params.initialToolTrace] : [];
  const toolsSchema = buildOpenAiToolSchemas();
  let useNativeTools = effectiveCapability.supportsNativeToolCalls;

  if (!useNativeTools && workingMessages[0]?.role === 'system') {
    workingMessages[0] = {
      ...workingMessages[0],
      content: `${workingMessages[0].content}\n\n${buildConstrainedJsonToolsInstruction()}`,
    };
  }

  for (let turn = 0; turn < maxTurns; turn++) {
    if (params.signal?.aborted || agentOrchestrator.isEmergencyStopped()) {
      return {
        content: 'Execution stopped by user or Global Emergency Stop.',
        toolTrace,
        capabilityMode: effectiveCapability.mode,
        aborted: true,
      };
    }

    params.onProgress?.({
      type: 'status',
      message: turn === 0 ? 'Analyzing request with local GGUF model...' : 'Reviewing tool result and planning next step...',
    });

    const requestBody: Record<string, any> = {
      model: params.modelName,
      messages: workingMessages,
      temperature: params.temperature ?? 0.5,
      top_p: params.topP,
      top_k: params.topK,
      repeat_penalty: params.repeatPenalty,
      max_tokens: params.maxTokens ?? 1536,
      stop: params.stop,
      stream: false,
    };

    if (useNativeTools) {
      requestBody.tools = toolsSchema;
      requestBody.tool_choice = 'auto';
    }

    let res = await fetch(`${params.llamaEndpoint.replace(/\/+$/, '')}/v1/chat/completions`, {
      method: 'POST',
      signal: params.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    });

    // If llama-server rejects `tools` template for this GGUF, downgrade gracefully to JSON fallback once
    if (!res.ok && useNativeTools && (res.status === 400 || res.status === 500 || res.status === 501)) {
      useNativeTools = false;
      delete requestBody.tools;
      delete requestBody.tool_choice;
      if (workingMessages[0]?.role === 'system') {
        workingMessages[0] = {
          ...workingMessages[0],
          content: `${workingMessages[0].content}\n\n${buildConstrainedJsonToolsInstruction()}`,
        };
      }
      requestBody.messages = workingMessages;
      res = await fetch(`${params.llamaEndpoint.replace(/\/+$/, '')}/v1/chat/completions`, {
        method: 'POST',
        signal: params.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`llama-server HTTP ${res.status}: ${errText || res.statusText}`);
    }

    const data: any = await res.json();
    const assistantMsg = data?.choices?.[0]?.message || { content: '' };
    const toolCalls = extractToolCallsFromCompletion(assistantMsg);

    if (toolCalls.length === 0) {
      const finalText = sanitizeAssistantProse(String(assistantMsg.content || ''));
      return {
        content: finalText || '(No response generated by local model)',
        toolTrace,
        capabilityMode: useNativeTools ? 'native_openai_tools' : 'json_fallback',
      };
    }

    workingMessages.push({
      role: 'assistant',
      content: assistantMsg.content || '',
      ...(assistantMsg.tool_calls ? { tool_calls: assistantMsg.tool_calls } : {}),
    });

    for (const tc of toolCalls) {
      const started = Date.now();
      const validation = validateToolArguments(tc.name, tc.arguments);

      if (!validation.valid) {
        const validationTrace: ToolLoopTraceItem = {
          tool: validation.canonicalTool,
          parameters: tc.arguments,
          success: false,
          outputSummary: `Parameter validation failed: ${validation.errors.join(' ')}`,
          error: 'INVALID_TOOL_ARGUMENTS',
          durationMs: Date.now() - started,
        };
        toolTrace.push(validationTrace);
        params.onProgress?.({ type: 'tool_trace', item: validationTrace });

        workingMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: validation.canonicalTool,
          content: JSON.stringify({
            success: false,
            error: 'INVALID_TOOL_ARGUMENTS',
            details: validation.errors,
            instruction: 'Provide valid required parameters matching the tool schema, or answer without invoking the tool.',
          }),
        });
        continue;
      }

      const execResult: ToolExecutionResult = await agentOrchestrator.executeTool(
        {
          tool: validation.canonicalTool,
          parameters: validation.validatedArgs,
          taskId: params.taskId,
          operationMode: params.operationMode,
        },
        params.permissions || DEFAULT_PERMISSION_SETTINGS
      );
      const durationMs = Date.now() - started;

      const traceItem: ToolLoopTraceItem = {
        tool: validation.canonicalTool,
        parameters: validation.validatedArgs,
        success: execResult.success,
        blockedByPermission: execResult.blockedByPermission,
        permissionReason: execResult.permissionReason,
        outputSummary: execResult.outputSummary,
        error: execResult.error,
        durationMs,
      };
      toolTrace.push(traceItem);
      params.onProgress?.({ type: 'tool_trace', item: traceItem });

      if (execResult.blockedByPermission) {
        const domain = TOOL_DEFINITIONS[validation.canonicalTool]?.domain || 'system';
        return {
          content: `Authorization required before executing \`${validation.canonicalTool}\` on domain \`${domain}\`.\n\nReason: ${execResult.permissionReason || execResult.outputSummary}`,
          toolTrace,
          capabilityMode: useNativeTools ? 'native_openai_tools' : 'json_fallback',
          pendingApproval: {
            tool: validation.canonicalTool,
            parameters: validation.validatedArgs,
            permissionDomain: domain,
            reason: execResult.permissionReason || execResult.outputSummary,
            toolCallId: tc.id,
            workingMessages: [...workingMessages],
            toolTrace: [...toolTrace],
          },
        };
      }

      workingMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: validation.canonicalTool,
        content: JSON.stringify({
          success: execResult.success,
          outputSummary: execResult.outputSummary,
          error: execResult.error,
          verification: execResult.verification,
          result:
            execResult.result && typeof execResult.result === 'object' && 'data_url' in execResult.result
              ? { ...execResult.result, data_url: '[stored_in_task_artifact]' }
              : execResult.result,
        }),
      });
    }
  }

  return {
    content: toolTrace.length > 0
      ? toolTrace.map(t => `- \`${t.tool}\`: ${t.outputSummary}`).join('\n')
      : 'Reached maximum tool iterations.',
    toolTrace,
    capabilityMode: useNativeTools ? 'native_openai_tools' : 'json_fallback',
  };
}

/**
 * Resumes a previously paused tool loop using exact stored validated parameters without regenerating arguments.
 */
export async function resumeLocalModelToolLoop(params: {
  llamaEndpoint?: string;
  modelName: string;
  modelInfo?: Partial<GGUFModelInfo> | null;
  toolName: string;
  validatedParameters: Record<string, any>;
  toolCallId: string;
  workingMessages: Array<any>;
  priorToolTrace: ToolLoopTraceItem[];
  operationMode: 'copilot' | 'assistant' | 'autonomous';
  permissions: PermissionSettings;
  userApproved: boolean;
  allowSession?: boolean;
  taskId?: string;
  temperature?: number;
  maxTokens?: number;
}): Promise<ToolLoopOutcome> {
  const started = Date.now();
  const validation = validateToolArguments(params.toolName, params.validatedParameters);
  const trace: ToolLoopTraceItem[] = [...(params.priorToolTrace || [])];

  if (!validation.valid) {
    return {
      content: `Cannot resume pending action \`${params.toolName}\`: ${validation.errors.join(' ')}`,
      toolTrace: trace,
    };
  }

  const execResult = await agentOrchestrator.executeTool(
    {
      tool: validation.canonicalTool,
      parameters: validation.validatedArgs,
      taskId: params.taskId,
      userApproved: params.userApproved,
      allowSession: params.allowSession,
      operationMode: params.operationMode,
    },
    params.permissions
  );
  const durationMs = Date.now() - started;

  const resumedItem: ToolLoopTraceItem = {
    tool: validation.canonicalTool,
    parameters: validation.validatedArgs,
    success: execResult.success,
    blockedByPermission: execResult.blockedByPermission,
    permissionReason: execResult.permissionReason,
    outputSummary: execResult.outputSummary,
    error: execResult.error,
    durationMs,
  };

  // Replace trailing blocked pending trace for this tool if present, otherwise append
  const lastIdx = trace.length - 1;
  if (lastIdx >= 0 && trace[lastIdx].tool === validation.canonicalTool && trace[lastIdx].blockedByPermission) {
    trace[lastIdx] = resumedItem;
  } else {
    trace.push(resumedItem);
  }

  if (execResult.blockedByPermission) {
    const domain = TOOL_DEFINITIONS[validation.canonicalTool]?.domain || 'system';
    return {
      content: `Execution still requires authorization for \`${validation.canonicalTool}\`: ${execResult.permissionReason || execResult.outputSummary}`,
      toolTrace: trace,
      pendingApproval: {
        tool: validation.canonicalTool,
        parameters: validation.validatedArgs,
        permissionDomain: domain,
        reason: execResult.permissionReason || execResult.outputSummary,
        toolCallId: params.toolCallId,
        workingMessages: params.workingMessages,
        toolTrace: trace,
      },
    };
  }

  const updatedMessages = [
    ...(params.workingMessages || []),
    {
      role: 'tool',
      tool_call_id: params.toolCallId || `tc_resumed_${Date.now()}`,
      name: validation.canonicalTool,
      content: JSON.stringify({
        success: execResult.success,
        outputSummary: execResult.outputSummary,
        error: execResult.error,
        verification: execResult.verification,
        result:
          execResult.result && typeof execResult.result === 'object' && 'data_url' in execResult.result
            ? { ...execResult.result, data_url: '[stored_in_task_artifact]' }
            : execResult.result,
      }),
    },
  ];

  // If llama-server is offline after executing the approved OS tool, return verified tool result cleanly
  if (!params.llamaEndpoint) {
    return {
      content: `Executed approved action \`${validation.canonicalTool}\`: ${execResult.outputSummary}`,
      toolTrace: trace,
    };
  }

  return runLocalModelToolLoop({
    llamaEndpoint: params.llamaEndpoint,
    modelName: params.modelName,
    modelInfo: params.modelInfo,
    messages: updatedMessages,
    operationMode: params.operationMode,
    permissions: params.permissions,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
    taskId: params.taskId,
    initialToolTrace: trace,
    maxTurns: 4,
  });
}

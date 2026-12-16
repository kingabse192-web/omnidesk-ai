/**
 * OmniDesk AI - Agent Planner & State Machine
 * Decomposes natural language instructions into structured, verifiable task steps.
 */

export type TaskStatus =
  | 'idle'
  | 'planning'
  | 'waiting_approval'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type AgentRole =
  | 'Orchestrator Agent'
  | 'Planner Agent'
  | 'Computer Agent'
  | 'Vision Agent'
  | 'Coding Agent'
  | 'File Agent'
  | 'Browser Agent'
  | 'Terminal Agent'
  | 'Research Agent'
  | 'Verification Agent'
  | 'Security Agent'
  | 'Memory Agent';

export interface PlanStep {
  id: string;
  order: number;
  title: string;
  description: string;
  tool: string;
  parameters: Record<string, unknown>;
  requiresPermission: boolean;
  permissionDomain: 'screen' | 'mouse' | 'keyboard' | 'file_read' | 'file_write' | 'terminal' | 'browser' | 'none';
  assignedAgent?: AgentRole;
  status: 'pending' | 'approved' | 'rejected' | 'running' | 'completed' | 'failed' | 'skipped';
  result?: string;
  error?: string;
  retryCount: number;
}

export interface AgentTask {
  id: string;
  goal: string;
  createdAt: number;
  status: TaskStatus;
  currentStepIndex: number;
  steps: PlanStep[];
  maxRetriesPerStep: number;
  maxExecutionSteps: number;
  completedAt?: number;
  summary?: string;
}

/**
 * Maps a tool to its primary specialized agent role.
 */
export function getAgentForTool(tool: string): AgentRole {
  switch (tool) {
    case 'capture_screen':
    case 'screen_capture':
    case 'capture_selected_window':
    case 'inspect_screen_content':
    case 'analyze_screen':
    case 'get_active_window':
    case 'get_foreground_application':
    case 'get_display_information':
    case 'observe_screen':
      return 'Vision Agent';
    case 'mouse_move':
    case 'mouse_click':
    case 'mouse_double_click':
    case 'mouse_right_click':
    case 'mouse_drag':
    case 'mouse_scroll':
    case 'keyboard_type':
    case 'keyboard_press':
    case 'keyboard_shortcut':
    case 'clipboard_read':
    case 'clipboard_write':
    case 'launch_application':
    case 'launch_app':
    case 'focus_window':
    case 'switch_window':
    case 'minimize_window':
    case 'maximize_window':
    case 'close_window':
    case 'window_action':
      return 'Computer Agent';
    case 'select_project_folder':
    case 'inspect_project':
    case 'list_project_files':
    case 'list_files':
    case 'read_file':
    case 'search_project':
    case 'create_file':
    case 'write_file':
    case 'edit_file':
    case 'apply_patch':
    case 'rename_file':
    case 'create_backup':
    case 'git_status':
    case 'git_diff':
      return 'Coding Agent';
    case 'web_search':
    case 'fetch_page':
    case 'fetch_web_page':
    case 'browser_open':
    case 'summarize_page':
    case 'summarize_research':
    case 'browser_summarize':
      return 'Browser Agent';
    case 'terminal_execute':
    case 'run_project_tests':
      return 'Terminal Agent';
    case 'compare_changes':
    case 'inspect_test_results':
    case 'verify_result':
    case 'report_findings':
      return 'Verification Agent';
    case 'emergency_stop':
      return 'Security Agent';
    case 'plan_step':
      return 'Planner Agent';
    default:
      return 'Orchestrator Agent';
  }
}

/**
 * Creates an initial decomposed task plan from user instructions.
 */
export function createAgentPlan(goal: string, stepsData?: Partial<PlanStep>[]): AgentTask {
  const taskId = `task_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  
  let plannedSteps: PlanStep[] = [];

  if (stepsData && stepsData.length > 0) {
    plannedSteps = stepsData.map((s, index) => {
      const tool = s.tool || 'none';
      return {
        id: s.id || `step_${taskId}_${index + 1}`,
        order: index + 1,
        title: s.title || `Step ${index + 1}`,
        description: s.description || '',
        tool,
        parameters: s.parameters || {},
        requiresPermission: s.requiresPermission ?? false,
        permissionDomain: s.permissionDomain || 'none',
        assignedAgent: s.assignedAgent || getAgentForTool(tool),
        status: 'pending',
        retryCount: 0,
      };
    });
  } else {
    // Intelligent heuristic decomposition based on user intent keywords
    plannedSteps = decomposeGoalHeuristically(taskId, goal);
  }

  return {
    id: taskId,
    goal,
    createdAt: Date.now(),
    status: 'planning',
    currentStepIndex: 0,
    steps: plannedSteps,
    maxRetriesPerStep: 2,
    maxExecutionSteps: 12,
  };
}

/**
 * Heuristically parses common requests into multi-step actions.
 */
export function decomposeGoalHeuristically(taskId: string, goal: string): PlanStep[] {
  const g = goal.toLowerCase();
  const steps: PlanStep[] = [];

  if (g.includes('screen') || g.includes('error on my screen') || g.includes('look at my screen') || g.includes('what is happening')) {
    steps.push({
      id: `step_${taskId}_1`,
      order: 1,
      title: 'Observe Screen State',
      description: 'Capture active workstation display to inspect visual elements and error messages.',
      tool: 'capture_screen',
      parameters: {},
      requiresPermission: true,
      permissionDomain: 'screen',
      status: 'pending',
      retryCount: 0,
    });
    steps.push({
      id: `step_${taskId}_2`,
      order: 2,
      title: 'Analyze Visual Context',
      description: 'Extract text, UI coordinates, and error diagnostics from screen capture.',
      tool: 'inspect_screen_content',
      parameters: { focus: 'error_dialogs_and_active_window' },
      requiresPermission: false,
      permissionDomain: 'none',
      status: 'pending',
      retryCount: 0,
    });
    steps.push({
      id: `step_${taskId}_3`,
      order: 3,
      title: 'Synthesize Diagnostic Report',
      description: 'Explain identified issues, root causes, and recommended solutions.',
      tool: 'report_findings',
      parameters: {},
      requiresPermission: false,
      permissionDomain: 'none',
      status: 'pending',
      retryCount: 0,
    });
  } else if (g.includes('terminal') || g.includes('command') || g.includes('run test') || g.includes('npm')) {
    steps.push({
      id: `step_${taskId}_1`,
      order: 1,
      title: 'Verify Working Directory & Environment',
      description: 'Check active directory and available tools.',
      tool: 'list_project_files',
      parameters: { path: '.' },
      requiresPermission: true,
      permissionDomain: 'file_read',
      status: 'pending',
      retryCount: 0,
    });
    steps.push({
      id: `step_${taskId}_2`,
      order: 2,
      title: 'Execute Terminal Action',
      description: 'Run approved terminal command safely with execution output capture.',
      tool: 'terminal_execute',
      parameters: { command: goal },
      requiresPermission: true,
      permissionDomain: 'terminal',
      status: 'pending',
      retryCount: 0,
    });
    steps.push({
      id: `step_${taskId}_3`,
      order: 3,
      title: 'Verify Execution Output',
      description: 'Verify exit code and analyze stdout/stderr for success.',
      tool: 'verify_result',
      parameters: {},
      requiresPermission: false,
      permissionDomain: 'none',
      status: 'pending',
      retryCount: 0,
    });
  } else if (g.includes('file') || g.includes('read') || g.includes('project') || g.includes('code')) {
    steps.push({
      id: `step_${taskId}_1`,
      order: 1,
      title: 'Locate Target Files',
      description: 'Inspect workspace files matching request parameters.',
      tool: 'list_project_files',
      parameters: { path: '.' },
      requiresPermission: true,
      permissionDomain: 'file_read',
      status: 'pending',
      retryCount: 0,
    });
    steps.push({
      id: `step_${taskId}_2`,
      order: 2,
      title: 'Analyze Code Structure',
      description: 'Read file contents and check for inconsistencies or requirements.',
      tool: 'read_file',
      parameters: {},
      requiresPermission: true,
      permissionDomain: 'file_read',
      status: 'pending',
      retryCount: 0,
    });
    steps.push({
      id: `step_${taskId}_3`,
      order: 3,
      title: 'Summarize / Formulate Solution',
      description: 'Provide explanation and suggest modifications or execution.',
      tool: 'report_findings',
      parameters: {},
      requiresPermission: false,
      permissionDomain: 'none',
      status: 'pending',
      retryCount: 0,
    });
  } else {
    // Default 2-step structured goal
    steps.push({
      id: `step_${taskId}_1`,
      order: 1,
      title: 'Evaluate Request Context',
      description: `Understand "${goal}" and gather necessary inputs.`,
      tool: 'none',
      parameters: {},
      requiresPermission: false,
      permissionDomain: 'none',
      status: 'pending',
      retryCount: 0,
    });
    steps.push({
      id: `step_${taskId}_2`,
      order: 2,
      title: 'Deliver Response & Recommendations',
      description: 'Produce complete guidance and actionable steps.',
      tool: 'report_findings',
      parameters: {},
      requiresPermission: false,
      permissionDomain: 'none',
      status: 'pending',
      retryCount: 0,
    });
  }

  for (const s of steps) {
    if (!s.assignedAgent) {
      s.assignedAgent = getAgentForTool(s.tool);
    }
  }

  return steps;
}

/**
 * Transitions task state forward safely.
 */
export function advanceTaskStep(
  task: AgentTask,
  stepResult: { success: boolean; output?: string; error?: string }
): AgentTask {
  const currentStep = task.steps[task.currentStepIndex];
  if (!currentStep) {
    return { ...task, status: 'completed', completedAt: Date.now() };
  }

  const updatedSteps = [...task.steps];

  if (stepResult.success) {
    updatedSteps[task.currentStepIndex] = {
      ...currentStep,
      status: 'completed',
      result: stepResult.output || 'Step completed successfully',
      error: undefined,
    };

    const nextIndex = task.currentStepIndex + 1;
    if (nextIndex >= task.steps.length) {
      return {
        ...task,
        status: 'completed',
        currentStepIndex: nextIndex,
        steps: updatedSteps,
        completedAt: Date.now(),
        summary: 'All planned steps executed and verified successfully.',
      };
    }

    const nextStep = updatedSteps[nextIndex];
    return {
      ...task,
      status: nextStep.requiresPermission ? 'waiting_approval' : 'running',
      currentStepIndex: nextIndex,
      steps: updatedSteps,
    };
  } else {
    // Failure handling
    const retryCount = currentStep.retryCount + 1;
    if (retryCount <= task.maxRetriesPerStep) {
      updatedSteps[task.currentStepIndex] = {
        ...currentStep,
        retryCount,
        status: 'running',
        error: `Attempt ${retryCount} failed: ${stepResult.error || 'Unknown error'}. Retrying...`,
      };
      return {
        ...task,
        steps: updatedSteps,
        status: 'running',
      };
    } else {
      updatedSteps[task.currentStepIndex] = {
        ...currentStep,
        status: 'failed',
        error: stepResult.error || 'Max retries exceeded',
      };
      return {
        ...task,
        status: 'failed',
        steps: updatedSteps,
        completedAt: Date.now(),
        summary: `Task failed at step ${currentStep.order}: ${stepResult.error || 'Step failure'}`,
      };
    }
  }
}

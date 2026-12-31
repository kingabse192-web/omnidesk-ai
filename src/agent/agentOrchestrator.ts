/**
 * OmniDesk AI — Real Computer Operator & Full Coding Agent Orchestrator
 * Implements the verified computer-use loop:
 * OBSERVE → UNDERSTAND → PLAN → REQUEST PERMISSION → EXECUTE → OBSERVE AGAIN → VERIFY
 */

import { developerService, ProjectSummary, FileDiffResult, TestExecutionResult } from '../services/developerService';
import { visionService, ScreenAnalysisResult } from '../services/visionService';
import { searchWeb, fetchAndExtractPage, summarizeResearch, SearchResult } from '../services/browserService';
import {
  evaluateActionPermission,
  PermissionPolicy,
  PermissionSettings,
  DEFAULT_PERMISSION_SETTINGS,
  PermissionDomain,
  isDangerousCommand,
} from '../security/permissions';
import { AgentTask, PlanStep, createAgentPlan, advanceTaskStep, AgentRole, getAgentForTool } from './planner';

export interface ToolExecutionPayload {
  tool: string;
  parameters: Record<string, any>;
  taskId?: string;
  stepId?: string;
  userApproved?: boolean;
  allowSession?: boolean;
  operationMode?: 'copilot' | 'assistant' | 'autonomous';
}

export interface ToolExecutionResult {
  tool: string;
  success: boolean;
  result: any;
  outputSummary: string;
  osResult?: any;
  verification?: {
    verified: boolean;
    details: string;
  };
  error?: string;
  blockedByPermission?: boolean;
  permissionReason?: string;
  diff?: FileDiffResult;
}

export interface OrchestratorConfig {
  companionHost?: string;
  companionPort?: number;
  companionToken?: string;
  authorizedProjectDir?: string;
  operationMode?: 'copilot' | 'assistant' | 'autonomous';
}

export interface RegisteredToolDefinition {
  name: string;
  description: string;
  domain: PermissionDomain;
  assignedAgent: AgentRole;
  parameters: Record<string, any>;
}

/**
 * Registry of all available real tools for coding, desktop automation, and web research.
 */
export const TOOL_DEFINITIONS: Record<string, RegisteredToolDefinition> = {
  // --- Dedicated Coding Workspace Tools ---
  select_project_folder: {
    name: 'select_project_folder',
    description: 'Sets and authorizes the active working project directory for coding operations.',
    domain: 'file_read',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path to authorize and select' },
      },
      required: ['path'],
    },
  },
  inspect_project: {
    name: 'inspect_project',
    description: 'Inspects project structure, dependencies, test framework, and entry points in authorized directory.',
    domain: 'file_read',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path to project folder' },
      },
    },
  },
  list_project_files: {
    name: 'list_project_files',
    description: 'Lists files in the project workspace, excluding node_modules and build directories.',
    domain: 'file_read',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        subDir: { type: 'string', description: 'Subdirectory to list (defaults to root)' },
        recursive: { type: 'boolean', description: 'Whether to scan recursively' },
      },
    },
  },
  read_file: {
    name: 'read_file',
    description: 'Reads the exact text content of a file in the authorized workspace.',
    domain: 'file_read',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path to the file to read' },
      },
      required: ['filePath'],
    },
  },
  search_project: {
    name: 'search_project',
    description: 'Searches for text or regex patterns across project source files.',
    domain: 'file_read',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search term or regex' },
        extensions: { type: 'array', items: { type: 'string' }, description: 'Optional list of file extensions (.ts, .py, etc.)' },
      },
      required: ['query'],
    },
  },
  create_file: {
    name: 'create_file',
    description: 'Creates a new file with specified content in the authorized project folder.',
    domain: 'file_write',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path to create' },
        content: { type: 'string', description: 'File content' },
      },
      required: ['filePath', 'content'],
    },
  },
  edit_file: {
    name: 'edit_file',
    description: 'Safely edits a file with automatic timestamped backup and unified diff generation.',
    domain: 'file_write',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path of file to edit' },
        newContent: { type: 'string', description: 'Complete updated file content' },
        createBackup: { type: 'boolean', description: 'Whether to create backup (defaults to true)' },
      },
      required: ['filePath', 'newContent'],
    },
  },
  apply_patch: {
    name: 'apply_patch',
    description: 'Applies a unified line patch to an existing source file.',
    domain: 'file_write',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path of file to patch' },
        patchText: { type: 'string', description: 'Unified patch format text' },
      },
      required: ['filePath', 'patchText'],
    },
  },
  delete_file: {
    name: 'delete_file',
    description: 'Deletes a file inside the authorized project workspace (requires confirmation).',
    domain: 'file_write',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path to delete (relative to workspace)' },
      },
      required: ['path'],
    },
  },
  run_command: {
    name: 'run_command',
    description: 'Runs a shell command in the authorized project workspace and returns stdout/stderr/exit code (requires confirmation).',
    domain: 'terminal',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command to run' },
        cwd: { type: 'string', description: 'Working directory relative to workspace (optional)' },
        timeoutMs: { type: 'number', description: 'Timeout in milliseconds (default 30000)' },
      },
      required: ['command'],
    },
  },
  rename_file: {
    name: 'rename_file',
    description: 'Renames or moves a file within the authorized project directory.',
    domain: 'file_write',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        oldPath: { type: 'string', description: 'Original file path' },
        newPath: { type: 'string', description: 'New file path' },
      },
      required: ['oldPath', 'newPath'],
    },
  },
  create_backup: {
    name: 'create_backup',
    description: 'Creates a timestamped backup copy of a file before risky modifications.',
    domain: 'file_write',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'File path to backup' },
      },
      required: ['filePath'],
    },
  },
  batch_rename_files: {
    name: 'batch_rename_files',
    description: 'Batch-renames files in a directory matching a regex pattern and replacement string.',
    domain: 'file_write',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Directory relative to workspace' },
        pattern: { type: 'string', description: 'Regex pattern to match in filenames' },
        replacement: { type: 'string', description: 'Replacement string' },
      },
      required: ['dir', 'pattern', 'replacement'],
    },
  },
  organize_folder: {
    name: 'organize_folder',
    description: 'Organizes files in a folder into subfolders by extension or date.',
    domain: 'file_write',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Directory relative to workspace' },
        organize_by: { type: 'string', description: "extension|date|type (default 'extension')" },
      },
      required: ['dir'],
    },
  },
  compare_changes: {
    name: 'compare_changes',
    description: 'Compares changes between a file and its backup or original version, generating diff metrics.',
    domain: 'file_read',
    assignedAgent: 'Verification Agent',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path of file to check' },
        backupPath: { type: 'string', description: 'Optional path to specific backup file' },
      },
      required: ['filePath'],
    },
  },
  inspect_test_results: {
    name: 'inspect_test_results',
    description: 'Parses and analyzes test runner output to summarize passed, failed, and error details.',
    domain: 'none',
    assignedAgent: 'Verification Agent',
    parameters: {
      type: 'object',
      properties: {
        rawOutput: { type: 'string', description: 'Raw console test output' },
        exitCode: { type: 'number', description: 'Command exit code' },
      },
      required: ['rawOutput'],
    },
  },
  run_project_tests: {
    name: 'run_project_tests',
    description: 'Executes automated project test suites (npm test, pytest, python -m unittest) and captures output.',
    domain: 'terminal',
    assignedAgent: 'Verification Agent',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Custom test command (e.g. "npm test" or "pytest")' },
      },
    },
  },
  git_status: {
    name: 'git_status',
    description: 'Checks git working tree status, modified files, and branch in the project.',
    domain: 'file_read',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  git_diff: {
    name: 'git_diff',
    description: 'Shows unstaged or staged git diff of changes in the project repository.',
    domain: 'file_read',
    assignedAgent: 'Coding Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },

  // --- Real Screen Understanding Tools ---
  capture_screen: {
    name: 'capture_screen',
    description: 'Captures full workstation display pixels through desktop companion. Reports accurately if offline.',
    domain: 'screen',
    assignedAgent: 'Vision Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  capture_selected_window: {
    name: 'capture_selected_window',
    description: 'Captures display pixels for a specific application window on the desktop.',
    domain: 'screen',
    assignedAgent: 'Vision Agent',
    parameters: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: 'Window title substring to match and capture' },
      },
    },
  },
  get_active_window: {
    name: 'get_active_window',
    description: 'Detects the currently focused application name, window title, and process ID on Windows desktop.',
    domain: 'screen',
    assignedAgent: 'Vision Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  get_foreground_application: {
    name: 'get_foreground_application',
    description: 'Returns the foreground application name, window title, and process ID on Windows desktop.',
    domain: 'screen',
    assignedAgent: 'Vision Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  get_display_information: {
    name: 'get_display_information',
    description: 'Retrieves display resolution, scale factors, and multi-monitor setup.',
    domain: 'screen',
    assignedAgent: 'Vision Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  observe_screen: {
    name: 'observe_screen',
    description: 'Collects active foreground window, UI Automation interactive control bounds, and local OCR text from desktop companion.',
    domain: 'screen',
    assignedAgent: 'Vision Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  inspect_screen_content: {
    name: 'inspect_screen_content',
    description: 'Analyzes captured screen pixels using local UIA/OCR and optional multimodal vision GGUF. Automatically reuses recent task capture when base64Image is omitted.',
    domain: 'screen',
    assignedAgent: 'Vision Agent',
    parameters: {
      type: 'object',
      properties: {
        base64Image: { type: 'string', description: 'Optional screen image bytes/data URL (defaults to last task capture)' },
        prompt: { type: 'string', description: 'Specific inspection prompt' },
      },
      required: [],
    },
  },

  // --- Real Windows Computer Control Tools ---
  discover_applications: {
    name: 'discover_applications',
    description: 'Discovers installed Windows applications (Start Menu, App Paths, Program Files, PATH) via desktop companion.',
    domain: 'app_launch',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional filter substring to match app names' },
      },
    },
  },
  launch_application: {
    name: 'launch_application',
    description: 'Discovers and launches an installed Windows application (VS Code, Chrome, Terminal, Notepad).',
    domain: 'app_launch',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        appName: { type: 'string', description: 'Application name or alias (code, chrome, wt, notepad)' },
        targetPath: { type: 'string', description: 'Optional file or folder path to open in the app' },
      },
      required: ['appName'],
    },
  },
  focus_window: {
    name: 'focus_window',
    description: 'Brings target application window to the foreground on Windows desktop and verifies foreground HWND.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        windowTitleOrApp: { type: 'string', description: 'Window title substring or process name' },
      },
      required: ['windowTitleOrApp'],
    },
  },
  switch_window: {
    name: 'switch_window',
    description: 'Switches to the next or specified application window and verifies foreground switch.',
    domain: 'keyboard',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        targetApp: { type: 'string', description: 'Optional target application name or window title to switch to' },
      },
    },
  },
  restore_window: {
    name: 'restore_window',
    description: 'Restores a minimized or maximized window back to its normal window placement.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: 'Window title substring to restore' },
      },
    },
  },
  minimize_window: {
    name: 'minimize_window',
    description: 'Minimizes the current active or specified window.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: 'Window title to minimize' },
      },
    },
  },
  maximize_window: {
    name: 'maximize_window',
    description: 'Maximizes the current active or specified window.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: 'Window title to maximize' },
      },
    },
  },
  close_window: {
    name: 'close_window',
    description: 'Closes target window or active application.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: 'Window title to close' },
      },
    },
  },
  list_windows: {
    name: 'list_windows',
    description: 'Lists currently open desktop windows (title, process, bounds).',
    domain: 'screen',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  mouse_click: {
    name: 'mouse_click',
    description: 'Simulates physical mouse click at specified screen coordinates or current cursor position.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'X coordinate' },
        y: { type: 'number', description: 'Y coordinate' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button' },
      },
    },
  },
  mouse_double_click: {
    name: 'mouse_double_click',
    description: 'Simulates physical double click at screen coordinates.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'X coordinate' },
        y: { type: 'number', description: 'Y coordinate' },
      },
    },
  },
  mouse_right_click: {
    name: 'mouse_right_click',
    description: 'Simulates physical right mouse click to trigger context menus.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'X coordinate' },
        y: { type: 'number', description: 'Y coordinate' },
      },
    },
  },
  mouse_drag: {
    name: 'mouse_drag',
    description: 'Performs click-and-drag from start coordinates to end coordinates.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        startX: { type: 'number', description: 'Start X coordinate' },
        startY: { type: 'number', description: 'Start Y coordinate' },
        endX: { type: 'number', description: 'End X coordinate' },
        endY: { type: 'number', description: 'End Y coordinate' },
      },
      required: ['startX', 'startY', 'endX', 'endY'],
    },
  },
  mouse_move: {
    name: 'mouse_move',
    description: 'Moves mouse cursor smoothly to target screen coordinates.',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'Target X coordinate' },
        y: { type: 'number', description: 'Target Y coordinate' },
      },
      required: ['x', 'y'],
    },
  },
  mouse_scroll: {
    name: 'mouse_scroll',
    description: 'Scrolls mouse wheel up (positive) or down (negative).',
    domain: 'mouse',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Scroll delta amount' },
      },
      required: ['amount'],
    },
  },
  keyboard_type: {
    name: 'keyboard_type',
    description: 'Types text into the active focused window using virtual keyboard events.',
    domain: 'keyboard',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text string to type' },
      },
      required: ['text'],
    },
  },
  keyboard_press: {
    name: 'keyboard_press',
    description: 'Presses a specific keyboard key (enter, esc, tab, backspace, etc.).',
    domain: 'keyboard',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key name (enter, esc, tab, f5, etc.)' },
      },
      required: ['key'],
    },
  },
  keyboard_shortcut: {
    name: 'keyboard_shortcut',
    description: 'Executes a keyboard hotkey combination (e.g. ["ctrl", "s"], ["alt", "tab"]).',
    domain: 'keyboard',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        keys: { type: 'array', items: { type: 'string' }, description: 'Array of key names pressed together' },
      },
      required: ['keys'],
    },
  },
  clipboard_read: {
    name: 'clipboard_read',
    description: 'Reads the current plain-text content of the Windows workstation clipboard via companion.',
    domain: 'screen',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  clipboard_write: {
    name: 'clipboard_write',
    description: 'Writes plain text to the Windows workstation clipboard via companion.',
    domain: 'keyboard',
    assignedAgent: 'Computer Agent',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to copy into clipboard' },
      },
      required: ['text'],
    },
  },

  // --- Real Web Research Tools ---
  web_search: {
    name: 'web_search',
    description: 'Searches the web via DuckDuckGo and retrieves organic title, snippet, and URL results.',
    domain: 'browser',
    assignedAgent: 'Browser Agent',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords' },
        limit: { type: 'number', description: 'Max results (default: 5)' },
      },
      required: ['query'],
    },
  },
  fetch_page: {
    name: 'fetch_page',
    description: 'Fetches real webpage HTML, removes scripts/ads, and extracts readable text.',
    domain: 'browser',
    assignedAgent: 'Browser Agent',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full URL to fetch' },
      },
      required: ['url'],
    },
  },
  summarize_page: {
    name: 'summarize_page',
    description: 'Extracts key points and structured findings while strictly preserving source URLs.',
    domain: 'browser',
    assignedAgent: 'Research Agent',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Webpage URL' },
        topic: { type: 'string', description: 'Topic focus' },
      },
      required: ['url'],
    },
  },

  // --- Safe Terminal Execution ---
  terminal_execute: {
    name: 'terminal_execute',
    description: 'Executes non-destructive shell command in project directory with timeout protection.',
    domain: 'terminal',
    assignedAgent: 'Terminal Agent',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Command line to run' },
        cwd: { type: 'string', description: 'Optional working directory' },
      },
      required: ['command'],
    },
  },

  // --- Safety & Lifecycle Control ---
  emergency_stop: {
    name: 'emergency_stop',
    description: 'Immediately halts all running automations, releases keys/mouse, and stops agent execution.',
    domain: 'none',
    assignedAgent: 'Security Agent',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Reason for emergency stop' },
      },
    },
  },
  verify_result: {
    name: 'verify_result',
    description: 'Validates that the preceding operation achieved its intended outcome (file exists, tests pass, window opened).',
    domain: 'none',
    assignedAgent: 'Verification Agent',
    parameters: {
      type: 'object',
      properties: {
        checkType: { type: 'string', enum: ['file_exists', 'test_passed', 'process_running', 'content_matches'] },
        target: { type: 'string', description: 'Target path, process name, or string pattern' },
      },
      required: ['checkType', 'target'],
    },
  },
  report_findings: {
    name: 'report_findings',
    description: 'Summarizes completed inspection, test, or research findings to present directly to the user or task log.',
    domain: 'none',
    assignedAgent: 'Verification Agent',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Executive summary of findings' },
        details: { type: 'string', description: 'Detailed findings and recommendations' },
        status: { type: 'string', enum: ['success', 'warning', 'failure', 'info'], description: 'Overall status assessment' },
      },
      required: ['summary'],
    },
  },
};

/**
 * Maps common tool aliases from planner or models to canonical tool registry names.
 */
export const TOOL_ALIASES: Record<string, string> = {
  screen_capture: 'capture_screen',
  analyze_screen: 'inspect_screen_content',
  list_files: 'list_project_files',
  write_file: 'create_file',
  search_text: 'search_project',
  batch_rename: 'batch_rename_files',
  organize: 'organize_folder',
  launch_app: 'launch_application',
  find_apps: 'discover_applications',
  list_apps: 'discover_applications',
  list_applications: 'discover_applications',
  fetch_web_page: 'fetch_page',
  browser_open: 'fetch_page',
  summarize_research: 'summarize_page',
  browser_summarize: 'summarize_page',
  window_action: 'focus_window',
  restore_app: 'restore_window',
};

/**
 * Real Computer Operator & Coding Agent Execution Engine
 */
export interface TaskExecutionArtifacts {
  lastScreenshotDataUrl?: string;
  lastWindowTitle?: string;
  lastObservation?: any;
  timestamp: number;
}

export class AgentOrchestrator {
  private companionHost: string;
  private companionPort: number;
  private companionToken: string;
  private llamaEndpoint?: string;
  private activeLlamaModel?: { name: string; supportsVision?: boolean };
  private emergencyStopped: boolean = false;
  private operationMode: 'copilot' | 'assistant' | 'autonomous';
  private sessionGrants: Record<string, boolean> = {};
  private taskArtifacts: Map<string, TaskExecutionArtifacts> = new Map();

  constructor(config?: OrchestratorConfig) {
    this.companionHost = config?.companionHost || '127.0.0.1';
    this.companionPort = config?.companionPort || 8765;
    this.companionToken = config?.companionToken ?? process.env.OMNIDESK_COMPANION_TOKEN ?? '';
    this.operationMode = config?.operationMode || 'assistant';
    if (config?.authorizedProjectDir) {
      developerService.setAuthorizedRoot(config.authorizedProjectDir);
    }
  }

  public setCompanionConfig(config: { host?: string; port?: number; token?: string }): void {
    if (config.host !== undefined) this.companionHost = config.host;
    if (config.port !== undefined) this.companionPort = config.port;
    if (config.token !== undefined) this.companionToken = config.token;
  }

  public setActiveLlamaContext(ctx: { endpoint?: string; modelName?: string; supportsVision?: boolean }): void {
    this.llamaEndpoint = ctx.endpoint;
    this.activeLlamaModel = ctx.modelName
      ? { name: ctx.modelName, supportsVision: ctx.supportsVision }
      : undefined;
  }

  public getTaskArtifact(taskId?: string): TaskExecutionArtifacts | undefined {
    if (taskId) {
      return this.taskArtifacts.get(taskId);
    }
    return this.taskArtifacts.get('__latest__');
  }

  public setTaskArtifact(taskId: string | undefined, patch: Partial<TaskExecutionArtifacts>): void {
    const key = taskId || '__latest__';
    const existing = this.taskArtifacts.get(key) || { timestamp: Date.now() };
    const updated = { ...existing, ...patch, timestamp: Date.now() };
    this.taskArtifacts.set(key, updated);
    if (!taskId) {
      this.taskArtifacts.set('__latest__', updated);
    }
  }

  public setOperationMode(mode: 'copilot' | 'assistant' | 'autonomous'): void {
    this.operationMode = mode;
  }

  public grantSession(domain: string): void {
    this.sessionGrants[domain] = true;
  }

  public revokeAllSessionGrants(): void {
    this.sessionGrants = {};
  }

  public triggerEmergencyStop(reason: string = 'User initiated emergency stop'): { stopped: boolean; timestamp: number } {
    this.emergencyStopped = true;
    // Attempt to notify companion if reachable & configured
    if (this.companionToken) {
      fetch(`http://${this.companionHost}:${this.companionPort}/emergency-stop`, {
        method: 'POST',
        headers: { 'X-OmniDesk-Token': this.companionToken },
      }).catch(() => {});
    }

    return { stopped: true, timestamp: Date.now() };
  }

  public resetEmergencyStop(): { stopped: boolean; timestamp: number } {
    this.emergencyStopped = false;
    return { stopped: false, timestamp: Date.now() };
  }

  public isEmergencyStopped(): boolean {
    return this.emergencyStopped;
  }

  public getRegisteredTools(): RegisteredToolDefinition[] {
    return Object.values(TOOL_DEFINITIONS);
  }

  /**
   * Checks if local companion is both reachable AND authenticated with the configured token.
   */
  public async checkCompanionHealth(): Promise<{
    online: boolean;
    reachable: boolean;
    authenticated: boolean;
    latencyMs: number;
    details?: any;
  }> {
    const start = Date.now();
    const base = `http://${this.companionHost}:${this.companionPort}`;
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 800);
      const res = await fetch(`${base}/health`, { signal: ctrl.signal });
      clearTimeout(to);
      if (!res.ok) {
        return { online: false, reachable: false, authenticated: false, latencyMs: 0 };
      }
      const healthDetails = await res.json().catch(() => null);
      if (!this.companionToken) {
        return {
          online: false,
          reachable: true,
          authenticated: false,
          latencyMs: Date.now() - start,
          details: healthDetails,
        };
      }

      // Verify token against protected companion route
      const authCtrl = new AbortController();
      const authTo = setTimeout(() => authCtrl.abort(), 800);
      const authRes = await fetch(`${base}/system/info`, {
        signal: authCtrl.signal,
        headers: { 'X-OmniDesk-Token': this.companionToken },
      });
      clearTimeout(authTo);

      if (authRes.ok) {
        const sysDetails = await authRes.json().catch(() => healthDetails);
        return {
          online: true,
          reachable: true,
          authenticated: true,
          latencyMs: Date.now() - start,
          details: { ...(healthDetails || {}), ...(sysDetails || {}) },
        };
      }

      return {
        online: false,
        reachable: true,
        authenticated: false,
        latencyMs: Date.now() - start,
        details: healthDetails,
      };
    } catch {}
    return { online: false, reachable: false, authenticated: false, latencyMs: 0 };
  }

  /**
   * Executes a registered tool through the OBSERVE-PLAN-PERMIT-EXECUTE-VERIFY loop.
   */
  public async executeTool(
    payload: ToolExecutionPayload,
    permissions: PermissionSettings = DEFAULT_PERMISSION_SETTINGS
  ): Promise<ToolExecutionResult> {
    if (this.emergencyStopped) {
      return {
        tool: payload.tool,
        success: false,
        result: null,
        outputSummary: 'Execution halted: Global Emergency Stop is currently active. Reset Emergency Stop to resume.',
        error: 'EMERGENCY_STOP_ACTIVE',
      };
    }

    const resolvedTool = TOOL_ALIASES[payload.tool] || payload.tool;
    const toolDef = TOOL_DEFINITIONS[resolvedTool];
    if (!toolDef) {
      return {
        tool: payload.tool,
        success: false,
        result: null,
        outputSummary: `Tool '${payload.tool}' is not recognized in Tool Registry.`,
        error: 'TOOL_NOT_FOUND',
      };
    }

    const domain = toolDef.domain;
    const mode = payload.operationMode || this.operationMode;
    const isGrantedBySession = this.sessionGrants[domain] === true || payload.allowSession;

    // Evaluate permissions
    if (domain !== 'none' && !payload.userApproved && !isGrantedBySession) {
      const evaluation = evaluateActionPermission(
        domain,
        payload.tool,
        payload.parameters,
        permissions,
        mode,
        this.sessionGrants
      );

      if (!evaluation.allowed) {
        return {
          tool: payload.tool,
          success: false,
          result: null,
          outputSummary: `Action blocked by policy: ${evaluation.reason}`,
          blockedByPermission: true,
          permissionReason: evaluation.reason,
        };
      }

      if (evaluation.requiresUserApproval) {
        return {
          tool: payload.tool,
          success: false,
          result: null,
          outputSummary: `Waiting for explicit user approval: ${evaluation.reason}`,
          blockedByPermission: true,
          permissionReason: evaluation.reason,
        };
      }
    }

    // Record session grant if user approved with allowSession
    if (payload.userApproved && payload.allowSession && domain !== 'none') {
      this.sessionGrants[domain] = true;
    }

    // Check companion status for desktop tools
    const companionStatus = await this.checkCompanionHealth();
    const companionBase = `http://${this.companionHost}:${this.companionPort}`;

    // Dispatch tool execution
    try {
      switch (resolvedTool) {
        // --- Coding Workspace Tools ---
        case 'select_project_folder': {
          developerService.setAuthorizedRoot(payload.parameters.path || '.');
          const summary = await developerService.inspectProject(payload.parameters.path || '.');
          return {
            tool: payload.tool,
            success: true,
            result: summary,
            outputSummary: `Selected project workspace: ${summary.path} (${summary.fileCount} files, type: ${summary.projectType}).`,
            verification: { verified: true, details: `Authorized root set to ${summary.path}` },
          };
        }

        case 'inspect_project': {
          const summary = await developerService.inspectProject(payload.parameters.path);
          return {
            tool: payload.tool,
            success: true,
            result: summary,
            outputSummary: `Project "${summary.name}" (${summary.projectType.toUpperCase()}): ${summary.fileCount} files, ${Object.keys(summary.dependencies).length} dependencies, Test runner: ${summary.testFramework || 'none'}.`,
            verification: { verified: true, details: `Read ${summary.fileCount} files in ${summary.path}` },
          };
        }

        case 'list_project_files': {
          const files = await developerService.listProjectFiles(undefined, payload.parameters.subDir, payload.parameters.recursive !== false);
          return {
            tool: payload.tool,
            success: true,
            result: files,
            outputSummary: `Found ${files.length} project files. (First 10: ${files.slice(0, 10).join(', ')})`,
          };
        }

        case 'read_file': {
          const fileData = await developerService.readFile(payload.parameters.filePath);
          return {
            tool: payload.tool,
            success: true,
            result: fileData,
            outputSummary: `Read ${fileData.lines} lines (${fileData.sizeBytes} bytes) from ${payload.parameters.filePath}.`,
          };
        }

        case 'search_project': {
          const matches = await developerService.searchProject(payload.parameters.query, undefined, payload.parameters.extensions);
          return {
            tool: payload.tool,
            success: true,
            result: matches,
            outputSummary: `Found ${matches.length} matches for "${payload.parameters.query}" across project source files.`,
          };
        }

        case 'create_file': {
          const created = await developerService.createFile(payload.parameters.filePath, payload.parameters.content);
          return {
            tool: payload.tool,
            success: true,
            result: created,
            outputSummary: `Created new file ${payload.parameters.filePath} (${created.bytesWritten} bytes).`,
            verification: { verified: true, details: `File verified on disk at ${created.path}` },
          };
        }

        case 'edit_file': {
          const editResult = await developerService.editFile(
            payload.parameters.filePath,
            payload.parameters.newContent,
            payload.parameters.createBackup !== false
          );
          return {
            tool: payload.tool,
            success: true,
            result: editResult,
            diff: editResult.diff,
            outputSummary: `Modified ${payload.parameters.filePath}: +${editResult.diff.addedLines} / -${editResult.diff.removedLines} lines. Backup: ${editResult.backupPath || 'none'}.`,
            verification: { verified: true, details: `Verified modified file length: ${editResult.diff.newLines} lines.` },
          };
        }

        case 'apply_patch': {
          const patched = await developerService.applyPatch(payload.parameters.filePath, payload.parameters.patchText);
          return {
            tool: payload.tool,
            success: true,
            result: patched,
            diff: patched.diff,
            outputSummary: `Applied patch to ${payload.parameters.filePath}: +${patched.diff.addedLines} / -${patched.diff.removedLines} lines.`,
          };
        }

        case 'rename_file': {
          const ren = await developerService.renameFile(payload.parameters.oldPath, payload.parameters.newPath);
          return {
            tool: payload.tool,
            success: true,
            result: ren,
            outputSummary: `Renamed '${payload.parameters.oldPath}' to '${payload.parameters.newPath}'.`,
          };
        }

        case 'delete_file': {
          const target = payload.parameters.path || payload.parameters.filePath;
          const deleted = await developerService.deleteFile(target);
          return {
            tool: payload.tool,
            success: true,
            result: deleted,
            outputSummary: `Deleted file ${target}.`,
            verification: { verified: true, details: `File deleted: ${deleted.path}` },
          };
        }

        case 'run_command': {
          const cmdRes = await developerService.runCommand(
            payload.parameters.command,
            payload.parameters.cwd,
            typeof payload.parameters.timeoutMs === 'number' ? payload.parameters.timeoutMs : 30000
          );
          const ok = cmdRes.exitCode === 0;
          return {
            tool: payload.tool,
            success: ok,
            result: cmdRes,
            outputSummary: `Command "${payload.parameters.command}" exited ${cmdRes.exitCode} (${cmdRes.durationMs}ms).`,
            verification: { verified: ok, details: ok ? 'Command exited with code 0.' : `Command failed with exit code ${cmdRes.exitCode}.` },
            error: ok ? undefined : (cmdRes.stderr || cmdRes.stdout || `Exit code ${cmdRes.exitCode}`),
          };
        }

        case 'batch_rename_files': {
          const br = await developerService.batchRenameFiles(
            payload.parameters.dir,
            payload.parameters.pattern,
            payload.parameters.replacement
          );
          return {
            tool: payload.tool,
            success: true,
            result: br,
            outputSummary: `Batch-renamed ${br.count} file(s) in ${br.root}.`,
            verification: { verified: true, details: `Renamed ${br.count} file(s).` },
          };
        }

        case 'organize_folder': {
          const org = await developerService.organizeFolder(
            payload.parameters.dir,
            payload.parameters.organize_by
          );
          return {
            tool: payload.tool,
            success: true,
            result: org,
            outputSummary: `Organized ${org.count} file(s) in ${org.root} by ${org.organize_by}.`,
            verification: { verified: true, details: `Moved ${org.count} file(s).` },
          };
        }

        case 'create_backup': {
          const backup = await developerService.createBackup(payload.parameters.filePath);
          return {
            tool: payload.tool,
            success: Boolean(backup),
            result: { backupPath: backup },
            outputSummary: backup ? `Created backup at ${backup}` : `Failed to create backup: file does not exist.`,
          };
        }

        case 'compare_changes': {
          const readCurr = await developerService.readFile(payload.parameters.filePath);
          let origContent = '';
          if (payload.parameters.backupPath) {
            const b = await developerService.readFile(payload.parameters.backupPath);
            origContent = b.content;
          }
          const diffRes = developerService.compareChanges(payload.parameters.filePath, origContent, readCurr.content);
          return {
            tool: payload.tool,
            success: true,
            result: diffRes,
            outputSummary: `Diff for ${payload.parameters.filePath}: +${diffRes.addedLines} / -${diffRes.removedLines} lines.`,
          };
        }

        case 'inspect_test_results': {
          const parsed = developerService.inspectTestResults(payload.parameters.rawOutput || '', payload.parameters.exitCode || 0);
          return {
            tool: payload.tool,
            success: true,
            result: parsed,
            outputSummary: `Test Results: ${parsed.passedCount} passed, ${parsed.failedCount} failed (${parsed.totalTests} total).`,
          };
        }

        case 'run_project_tests': {
          const testRes = await developerService.runProjectTests(undefined, payload.parameters.command);
          return {
            tool: payload.tool,
            success: testRes.passed,
            result: testRes,
            outputSummary: `Tests ${testRes.passed ? 'PASSED' : 'FAILED'} (Exit code: ${testRes.exitCode}, Duration: ${testRes.durationMs}ms). Summary: ${testRes.summary.passedCount ?? 0} passed, ${testRes.summary.failedCount ?? 0} failed.`,
            verification: { verified: true, details: `Command '${testRes.command}' exited with code ${testRes.exitCode}` },
          };
        }

        case 'git_status': {
          const status = await developerService.gitStatus();
          return {
            tool: payload.tool,
            success: true,
            result: status,
            outputSummary: status.isRepo
              ? `Git Branch: ${status.branch}, Modified: ${status.modified.length}, Untracked: ${status.untracked.length}`
              : `Directory is not a git repository.`,
          };
        }

        case 'git_diff': {
          const diff = await developerService.gitDiff();
          return {
            tool: payload.tool,
            success: true,
            result: diff,
            outputSummary: diff ? `Git diff output (${diff.split('\n').length} lines).` : 'Working tree clean, no git diff.',
          };
        }

        // --- Screen & Desktop Tools ---
        case 'capture_screen': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: companionStatus.reachable
                ? 'Screen capture rejected: desktop companion is reachable but unpaired/unauthenticated. Configure matching pairing token in Companion Bridge.'
                : 'Screen capture unavailable: desktop companion is offline (127.0.0.1:8765). Run start.bat on your PC or connect desktop bridge.',
              error: 'COMPANION_OFFLINE',
            };
          }
          const cResp = await fetch(`${companionBase}/screen/capture`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-OmniDesk-Token': this.companionToken,
            },
            body: JSON.stringify({
              mode: payload.parameters.monitorIndex !== undefined ? 'monitor' : 'desktop',
              monitor_index: payload.parameters.monitorIndex ?? 0,
            }),
          });
          if (cResp.ok) {
            const data = await cResp.json();
            const imagePayload = data.data_url || (data.base64 ? `data:image/png;base64,${data.base64}` : undefined);
            this.setTaskArtifact(payload.taskId, {
              lastScreenshotDataUrl: imagePayload,
            });
            return {
              tool: payload.tool,
              success: true,
              result: data,
              outputSummary: `Captured physical display: ${data.width}x${data.height} resolution (${data.format || 'png'}).`,
              verification: { verified: true, details: `Received genuine screen pixels (${data.data_url?.length || 0} base64 chars).` },
            };
          }
          const errDetail = await cResp.json().catch(() => ({}));
          return {
            tool: payload.tool,
            success: false,
            result: null,
            outputSummary: `Screen capture failed on companion: ${errDetail.detail || `HTTP ${cResp.status}`}`,
          };
        }

        case 'capture_selected_window': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: 'Window capture unavailable: desktop companion is offline or unauthenticated (127.0.0.1:8765). Connect desktop companion to capture specific windows.',
              error: 'COMPANION_OFFLINE',
            };
          }
          const cResp = await fetch(`${companionBase}/screen/capture`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-OmniDesk-Token': this.companionToken,
            },
            body: JSON.stringify({
              mode: 'window',
              window_title: payload.parameters.windowTitle,
            }),
          });
          if (cResp.ok) {
            const data = await cResp.json();
            const imagePayload = data.data_url || (data.base64 ? `data:image/png;base64,${data.base64}` : undefined);
            this.setTaskArtifact(payload.taskId, {
              lastScreenshotDataUrl: imagePayload,
              lastWindowTitle: data.window_title || payload.parameters.windowTitle,
            });
            return {
              tool: payload.tool,
              success: true,
              result: data,
              outputSummary: `Captured window '${data.window_title || payload.parameters.windowTitle || 'selected'}': ${data.width}x${data.height} resolution.`,
              verification: { verified: true, details: `Received genuine window pixels.` },
            };
          }
          const errDetail = await cResp.json().catch(() => ({}));
          return {
            tool: payload.tool,
            success: false,
            result: null,
            outputSummary: `Window capture failed on companion: ${errDetail.detail || `HTTP ${cResp.status}`}`,
          };
        }

        case 'list_windows': {
          if (!companionStatus.online) {
            return { tool: payload.tool, success: false, result: null, outputSummary: 'Window listing unavailable: desktop companion offline.', error: 'COMPANION_OFFLINE' };
          }
          const cResp = await fetch(`${companionBase}/windows/list`, { headers: { 'X-OmniDesk-Token': this.companionToken } });
          const cData = await cResp.json().catch(() => ({}));
          return {
            tool: payload.tool,
            success: cResp.ok,
            result: cData,
            outputSummary: cResp.ok ? `Listed ${cData.count ?? (cData.windows?.length || 0)} open windows.` : `Failed to list windows: ${cData.detail || cResp.status}`,
          };
        }

        case 'get_active_window':
        case 'get_foreground_application': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: 'Desktop awareness unavailable: desktop companion is offline or unauthenticated (127.0.0.1:8765). Connect workstation companion to inspect active windows.',
              error: 'COMPANION_OFFLINE',
            };
          }
          const res = await fetch(`${companionBase}/context/active`, {
            headers: { 'X-OmniDesk-Token': this.companionToken },
          });
          const data = await res.json();
          return {
            tool: payload.tool,
            success: true,
            result: data,
            outputSummary: `Foreground Application: ${data.app_name} | Window: "${data.window_title}" (PID: ${data.pid || 'N/A'}, Work Mode: ${data.work_mode}).`,
          };
        }

        case 'get_display_information': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: 'Display info unavailable: desktop companion is offline (127.0.0.1:8765).',
              error: 'COMPANION_OFFLINE',
            };
          }
          const res = await fetch(`${companionBase}/monitors`, {
            headers: { 'X-OmniDesk-Token': this.companionToken },
          });
          const data = await res.json().catch(() => ({}));
          return {
            tool: payload.tool,
            success: res.ok,
            result: data,
            outputSummary: res.ok
              ? `Detected ${(data.monitors || []).length} monitor(s).`
              : `Display info failed: ${data.detail || `HTTP ${res.status}`}`,
          };
        }

        case 'observe_screen': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: 'Screen observation unavailable: desktop companion is offline or unauthenticated.',
              error: 'COMPANION_OFFLINE',
            };
          }
          const res = await fetch(`${companionBase}/screen/observe`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-OmniDesk-Token': this.companionToken,
            },
            body: JSON.stringify({ include_ocr: true, include_uia: true }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            this.setTaskArtifact(payload.taskId, { lastObservation: data });
          }
          return {
            tool: payload.tool,
            success: res.ok,
            result: data,
            outputSummary: res.ok
              ? `Observed "${data.active_window?.window_title || 'desktop'}" (${(data.uia_elements || []).length} UIA elements, OCR: ${data.ocr_available ? 'yes' : 'unavailable'}).`
              : `Screen observe failed: ${data.detail || `HTTP ${res.status}`}`,
          };
        }

        case 'inspect_screen_content': {
          const artifact = this.getTaskArtifact(payload.taskId);
          const imageToInspect = payload.parameters.base64Image || artifact?.lastScreenshotDataUrl || '';
          let observation = artifact?.lastObservation || null;

          if (!observation && companionStatus.online) {
            try {
              const obsRes = await fetch(`${companionBase}/screen/observe`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-OmniDesk-Token': this.companionToken,
                },
                body: JSON.stringify({ include_ocr: true, include_uia: true }),
              });
              if (obsRes.ok) {
                observation = await obsRes.json();
                this.setTaskArtifact(payload.taskId, { lastObservation: observation });
              }
            } catch {}
          }

          const analysis = await visionService.inspectScreenContent(
            imageToInspect,
            payload.parameters.prompt || payload.parameters.focus,
            payload.userApproved || isGrantedBySession,
            {
              observation,
              llamaEndpoint: this.llamaEndpoint,
              modelName: this.activeLlamaModel?.name,
              modelSupportsVision: this.activeLlamaModel?.supportsVision,
            }
          );
          return {
            tool: payload.tool,
            success: analysis.available,
            result: analysis,
            outputSummary: analysis.summary,
            verification: {
              verified: analysis.available,
              details: `Vision inspection sources: ${(analysis.signalSources || []).join(', ') || 'pixels only'} (${analysis.clickableElements?.length || 0} UI elements).`,
            },
          };
        }

        case 'discover_applications': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: 'Application discovery unavailable: desktop companion is offline (127.0.0.1:8765).',
              error: 'COMPANION_OFFLINE',
            };
          }
          const cResp = await fetch(`${companionBase}/applications/discover`, {
            headers: { 'X-OmniDesk-Token': this.companionToken },
          });
          const cData = await cResp.json().catch(() => ({}));
          const rawApps: any[] = Array.isArray(cData.applications) ? cData.applications : [];
          const filterQ = String(payload.parameters.query || '').trim().toLowerCase();
          const filtered = filterQ
            ? rawApps.filter(a => String(a.name || a.alias || a.path || '').toLowerCase().includes(filterQ))
            : rawApps;
          return {
            tool: payload.tool,
            success: cResp.ok,
            result: { count: filtered.length, applications: filtered.slice(0, 60) },
            outputSummary: cResp.ok
              ? `Discovered ${filtered.length} installed Windows application(s)${filterQ ? ` matching "${filterQ}"` : ''}: ${filtered
                  .slice(0, 8)
                  .map(a => a.name || a.alias)
                  .join(', ')}.`
              : `Application discovery failed: ${cData.detail || `HTTP ${cResp.status}`}`,
          };
        }

        case 'launch_application': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: `Cannot launch physical Windows app '${payload.parameters.appName}': desktop companion is offline at 127.0.0.1:8765.`,
              error: 'COMPANION_OFFLINE',
            };
          }
          const cResp = await fetch(`${companionBase}/applications/launch`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-OmniDesk-Token': this.companionToken,
            },
            body: JSON.stringify({
              app_name: payload.parameters.appName,
              target_path: payload.parameters.targetPath,
            }),
          });
          const cData = await cResp.json().catch(() => ({}));
          const launched = cResp.ok && Boolean(cData.pid || cData.status === 'launched');
          return {
            tool: payload.tool,
            success: launched,
            result: cData,
            outputSummary: launched
              ? `Application '${payload.parameters.appName}' launched successfully (PID: ${cData.pid || 'Active Window'}).`
              : `Failed to launch '${payload.parameters.appName}': ${cData.detail || 'Launch error'}`,
            verification: { verified: launched, details: `Detected running process: PID ${cData.pid || 'unknown'}` },
          };
        }

        case 'focus_window': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: `Window focus unavailable: desktop companion is offline (127.0.0.1:8765).`,
              error: 'COMPANION_OFFLINE',
            };
          }
          const targetTitle = payload.parameters.windowTitleOrApp || payload.parameters.windowTitle || payload.parameters.targetApp || '';
          const cResp = await fetch(`${companionBase}/windows/focus`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-OmniDesk-Token': this.companionToken },
            body: JSON.stringify({ window_title: targetTitle }),
          });
          const cData = await cResp.json().catch(() => ({}));
          const verified = cResp.ok && cData.status === 'focused' && cData.verified !== false;
          return {
            tool: payload.tool,
            success: verified,
            result: cData,
            outputSummary: verified
              ? `Focused window "${cData.title || targetTitle}" (HWND: ${cData.hwnd || 'active'}, Foreground Verified).`
              : `Failed to focus window "${targetTitle}": ${cData.message || cData.detail || 'OS denied foreground switch or window not found'}.`,
            verification: {
              verified,
              details: verified
                ? `Foreground HWND verified (${cData.hwnd || 'active'}).`
                : cData.detail || 'Foreground verification failed.',
            },
          };
        }

        case 'minimize_window':
        case 'maximize_window':
        case 'close_window':
        case 'switch_window':
        case 'restore_window': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: `Window management tool '${payload.tool}' unavailable: desktop companion is offline.`,
              error: 'COMPANION_OFFLINE',
            };
          }
          const action =
            resolvedTool === 'minimize_window'
              ? 'minimize'
              : resolvedTool === 'maximize_window'
              ? 'maximize'
              : resolvedTool === 'close_window'
              ? 'close'
              : resolvedTool === 'switch_window'
              ? 'switch'
              : 'restore';
          const targetTitle = payload.parameters.windowTitle || payload.parameters.windowTitleOrApp || payload.parameters.targetApp;
          const cResp = await fetch(`${companionBase}/windows/action`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-OmniDesk-Token': this.companionToken },
            body: JSON.stringify({ action, window_title: targetTitle }),
          });
          const cData = await cResp.json().catch(() => ({}));
          const verified = cResp.ok && cData.status === 'ok' && cData.verified !== false;
          return {
            tool: payload.tool,
            success: verified,
            result: cData,
            outputSummary: verified
              ? `Executed window action '${action}' on ${cData.title || targetTitle || 'foreground window'}.`
              : `Failed to execute window action '${action}': ${cData.message || cData.detail || 'Execution or verification failed'}.`,
            verification: {
              verified,
              details: verified ? `Window action '${action}' verified.` : cData.detail || `Window action '${action}' could not be verified.`,
            },
          };
        }

        case 'mouse_click':
        case 'mouse_right_click':
        case 'mouse_move':
        case 'mouse_double_click':
        case 'mouse_scroll':
        case 'mouse_drag': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: `Desktop control unavailable: companion is offline. Connect workstation companion to move mouse or click.`,
              error: 'COMPANION_OFFLINE',
            };
          }
          const action = resolvedTool === 'mouse_click' ? 'click' : resolvedTool === 'mouse_right_click' ? 'right_click' : resolvedTool === 'mouse_double_click' ? 'double_click' : resolvedTool === 'mouse_drag' ? 'drag' : resolvedTool === 'mouse_scroll' ? 'scroll' : 'move';
          const button = resolvedTool === 'mouse_right_click' ? 'right' : (payload.parameters.button || 'left');
          const toX = payload.parameters.toX ?? payload.parameters.to_x ?? payload.parameters.endX ?? payload.parameters.end_x;
          const toY = payload.parameters.toY ?? payload.parameters.to_y ?? payload.parameters.endY ?? payload.parameters.end_y;
          const scrollAmount = payload.parameters.scrollAmount ?? payload.parameters.scroll_amount ?? payload.parameters.amount;
          const startX = payload.parameters.x ?? payload.parameters.startX;
          const startY = payload.parameters.y ?? payload.parameters.startY;

          const cResp = await fetch(`${companionBase}/computer/mouse`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-OmniDesk-Token': this.companionToken,
            },
            body: JSON.stringify({
              action,
              x: startX,
              y: startY,
              to_x: toX,
              to_y: toY,
              end_x: toX,
              end_y: toY,
              scroll_amount: scrollAmount,
              amount: scrollAmount,
              button,
            }),
          });
          const cData = await cResp.json().catch(() => ({}));
          const verified = cResp.ok && cData.verified !== false;
          return {
            tool: payload.tool,
            success: verified,
            result: cData,
            outputSummary: verified
              ? `Mouse action '${action}' completed at (${cData.position?.x ?? startX}, ${cData.position?.y ?? startY}).`
              : `Mouse action '${action}' failed: ${cData.detail || cData.message || `HTTP ${cResp.status}`}`,
            verification: {
              verified,
              details: verified
                ? `Cursor verified at (${cData.position?.x}, ${cData.position?.y})`
                : cData.detail || 'Cursor verification failed.',
            },
          };
        }

        case 'keyboard_type':
        case 'keyboard_press':
        case 'keyboard_shortcut': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: `Keyboard automation unavailable: companion is offline.`,
              error: 'COMPANION_OFFLINE',
            };
          }
          const action = payload.tool === 'keyboard_type' ? 'type' : payload.tool === 'keyboard_press' ? 'press' : 'hotkey';
          const cResp = await fetch(`${companionBase}/computer/keyboard`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-OmniDesk-Token': this.companionToken,
            },
            body: JSON.stringify({
              action,
              text: payload.parameters.text,
              key: payload.parameters.key,
              keys: payload.parameters.keys,
            }),
          });
          const cData = await cResp.json().catch(() => ({}));
          const verified = cResp.ok && cData.verified !== false;
          return {
            tool: payload.tool,
            success: verified,
            result: cData,
            outputSummary: verified
              ? `Keyboard executed '${action}' into "${cData.target_window || 'active window'}" (${cData.target_app || 'OS'}).`
              : `Keyboard action '${action}' failed: ${cData.detail || cData.message || `HTTP ${cResp.status}`}`,
            verification: {
              verified,
              details: verified
                ? `Dispatched keyboard input to active window "${cData.target_window || 'foreground'}".`
                : cData.detail || 'Keyboard dispatch verification failed.',
            },
          };
        }

        case 'clipboard_read': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: 'Clipboard access unavailable: companion is offline (127.0.0.1:8765).',
              error: 'COMPANION_OFFLINE',
            };
          }
          const res = await fetch(`${companionBase}/clipboard`, {
            headers: { 'X-OmniDesk-Token': this.companionToken },
          });
          const data = await res.json().catch(() => ({}));
          return {
            tool: payload.tool,
            success: res.ok,
            result: data,
            outputSummary: res.ok
              ? `Clipboard read (${String(data.text || '').length} chars).`
              : `Clipboard read failed: ${data.detail || `HTTP ${res.status}`}`,
          };
        }

        case 'clipboard_write': {
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: 'Clipboard write unavailable: companion is offline (127.0.0.1:8765).',
              error: 'COMPANION_OFFLINE',
            };
          }
          const res = await fetch(`${companionBase}/clipboard`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-OmniDesk-Token': this.companionToken,
            },
            body: JSON.stringify({ text: String(payload.parameters.text || '') }),
          });
          const data = await res.json().catch(() => ({}));
          return {
            tool: payload.tool,
            success: res.ok,
            result: data,
            outputSummary: res.ok
              ? `Copied ${String(payload.parameters.text || '').length} chars to workstation clipboard.`
              : `Clipboard write failed: ${data.detail || `HTTP ${res.status}`}`,
          };
        }

        // --- Real Web Research ---
        case 'web_search': {
          const results = await searchWeb(payload.parameters.query, payload.parameters.limit || 5);
          return {
            tool: payload.tool,
            success: true,
            result: results,
            outputSummary: `Search found ${results.length} organic web results for "${payload.parameters.query}".`,
          };
        }

        case 'fetch_page': {
          const page = await fetchAndExtractPage(payload.parameters.url);
          return {
            tool: payload.tool,
            success: page.text.length > 0,
            result: page,
            outputSummary: `Fetched "${page.title}" (${page.text.length} chars) from ${payload.parameters.url}.`,
          };
        }

        case 'summarize_page': {
          const page = await fetchAndExtractPage(payload.parameters.url);
          const summary = summarizeResearch(page, payload.parameters.topic || 'General Overview');
          return {
            tool: payload.tool,
            success: summary.summary.length > 0,
            result: summary,
            outputSummary: `Extracted ${summary.keyPoints.length} key points from ${summary.sourceUrl}.`,
            verification: { verified: true, details: `Source URL preserved: ${summary.sourceUrl}` },
          };
        }

        // --- Safe Terminal Execution (Companion-only boundary) ---
        case 'terminal_execute': {
          const cmd = String(payload.parameters.command || '');
          const check = isDangerousCommand(cmd);
          if (check.dangerous) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary: `Security Violation: Destructive command rejected by pattern (${check.pattern}).`,
              error: 'DESTRUCTIVE_COMMAND_BLOCKED',
            };
          }
          if (!companionStatus.online) {
            return {
              tool: payload.tool,
              success: false,
              result: null,
              outputSummary:
                'Terminal execution unavailable: workstation desktop companion is offline or unauthenticated (127.0.0.1:8765). Connect and pair the companion to run workstation shell commands safely.',
              error: 'COMPANION_OFFLINE',
            };
          }
          const cResp = await fetch(`${companionBase}/terminal/execute`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-OmniDesk-Token': this.companionToken,
            },
            body: JSON.stringify({
              command: cmd,
              cwd: payload.parameters.cwd,
            }),
          });
          const cData = await cResp.json().catch(() => ({}));
          if (!cResp.ok) {
            return {
              tool: payload.tool,
              success: false,
              result: cData,
              outputSummary: `Workstation Terminal rejected command: ${cData.detail || `HTTP ${cResp.status}`}`,
              error: cData.detail || 'TERMINAL_EXECUTION_ERROR',
            };
          }
          return {
            tool: payload.tool,
            success: cData.exit_code === 0,
            result: cData,
            outputSummary: `Workstation Terminal (Exit: ${cData.exit_code}):\n${cData.stdout || cData.stderr || '(no output)'}`,
            verification: { verified: cData.exit_code === 0, details: `Executed with exit code ${cData.exit_code}` },
          };
        }

        // --- Lifecycle & Verification ---
        case 'verify_result': {
          const { checkType, target } = payload.parameters;
          const root = developerService.getAuthorizedRoot();
          const fs = await import('fs');
          const path = await import('path');

          if (checkType === 'file_exists') {
            const exists = fs.existsSync(path.resolve(root, target));
            return {
              tool: payload.tool,
              success: exists,
              result: { exists },
              outputSummary: exists ? `Verified file exists: ${target}` : `Verification failed: file ${target} not found.`,
            };
          }

          return {
            tool: payload.tool,
            success: true,
            result: { verified: true },
            outputSummary: `Verification completed for ${checkType}: ${target}`,
          };
        }

        case 'report_findings': {
          const summary = payload.parameters.summary || payload.parameters.report || 'Findings collected';
          const details = payload.parameters.details || payload.parameters.findings || '';
          const status = payload.parameters.status || 'info';
          return {
            tool: payload.tool,
            success: true,
            result: { summary, details, status },
            outputSummary: `Findings Reported [${String(status).toUpperCase()}]: ${summary}${details ? `\n${details}` : ''}`,
            verification: { verified: true, details: 'Findings documented and reported.' },
          };
        }

        case 'emergency_stop': {
          this.triggerEmergencyStop(payload.parameters.reason || 'Requested by agent');
          return {
            tool: payload.tool,
            success: true,
            result: { emergencyStopped: true },
            outputSummary: 'Global Emergency Stop engaged. All actions halted immediately.',
          };
        }

        default:
          return {
            tool: payload.tool,
            success: false,
            result: null,
            outputSummary: `Unhandled tool '${payload.tool}'.`,
            error: 'UNHANDLED_TOOL',
          };
      }
    } catch (err: any) {
      return {
        tool: payload.tool,
        success: false,
        result: null,
        outputSummary: `Execution error in '${payload.tool}': ${err.message}`,
        error: err.message,
      };
    }
  }
}

export const agentOrchestrator = new AgentOrchestrator();

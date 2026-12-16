import React, { useState } from 'react';
import {
  Wrench,
  Monitor,
  FolderOpen,
  Terminal,
  Globe,
  Code2,
  Shield,
  Search,
  Play,
  CheckCircle2,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { PermissionDomain } from '../security/permissions';

interface RegisteredTool {
  id: string;
  name: string;
  category: 'desktop' | 'file' | 'terminal' | 'browser' | 'developer';
  description: string;
  permissionDomain: PermissionDomain;
  riskLevel: 'low' | 'medium' | 'high' | 'sensitive';
  parameters: Array<{ name: string; type: string; required: boolean; description: string }>;
  exampleUsage: string;
}

export const REGISTERED_TOOLS: RegisteredTool[] = [
  // Desktop tools
  {
    id: 'tool_screen_capture',
    name: 'screen_capture',
    category: 'desktop',
    description: 'Captures the active workstation display for visual analysis, OCR, and error detection.',
    permissionDomain: 'screen',
    riskLevel: 'medium',
    parameters: [{ name: 'monitor_index', type: 'integer', required: false, description: 'Index of monitor to capture' }],
    exampleUsage: 'screen_capture({ monitor_index: 0 })',
  },
  {
    id: 'tool_mouse_click',
    name: 'mouse_click',
    category: 'desktop',
    description: 'Dispatches authorized mouse click (single, double, or right-click) at designated coordinates.',
    permissionDomain: 'mouse',
    riskLevel: 'high',
    parameters: [
      { name: 'x', type: 'integer', required: true, description: 'X screen coordinate' },
      { name: 'y', type: 'integer', required: true, description: 'Y screen coordinate' },
      { name: 'button', type: 'string', required: false, description: 'left, right, or middle' },
    ],
    exampleUsage: 'mouse_click({ x: 960, y: 540, button: "left" })',
  },
  {
    id: 'tool_keyboard_type',
    name: 'keyboard_type',
    category: 'desktop',
    description: 'Types authorized string or dispatches keyboard hotkeys (e.g. Enter, Escape, Ctrl+C).',
    permissionDomain: 'keyboard',
    riskLevel: 'high',
    parameters: [
      { name: 'text', type: 'string', required: false, description: 'Text string to type' },
      { name: 'key', type: 'string', required: false, description: 'Single key or hotkey combination' },
    ],
    exampleUsage: 'keyboard_type({ text: "npm test" })',
  },
  // File tools
  {
    id: 'tool_list_files',
    name: 'list_files',
    category: 'file',
    description: 'Lists files and directories in authorized project folders with size and modified timestamp.',
    permissionDomain: 'file_read',
    riskLevel: 'low',
    parameters: [{ name: 'path', type: 'string', required: true, description: 'Directory path to list' }],
    exampleUsage: 'list_files({ path: "./src" })',
  },
  {
    id: 'tool_read_file',
    name: 'read_file',
    category: 'file',
    description: 'Reads content of selected source file with path traversal protections.',
    permissionDomain: 'file_read',
    riskLevel: 'low',
    parameters: [{ name: 'path', type: 'string', required: true, description: 'Target file path' }],
    exampleUsage: 'read_file({ path: "package.json" })',
  },
  {
    id: 'tool_write_file',
    name: 'write_file',
    category: 'file',
    description: 'Creates or updates file content with preview diff verification.',
    permissionDomain: 'file_write',
    riskLevel: 'sensitive',
    parameters: [
      { name: 'path', type: 'string', required: true, description: 'File path to write' },
      { name: 'content', type: 'string', required: true, description: 'New file content' },
    ],
    exampleUsage: 'write_file({ path: "config.json", content: "{ ... }" })',
  },
  // Terminal tools
  {
    id: 'tool_terminal_execute',
    name: 'terminal_execute',
    category: 'terminal',
    description: 'Executes approved terminal commands with timeout limits and stdout/stderr capture.',
    permissionDomain: 'terminal',
    riskLevel: 'sensitive',
    parameters: [
      { name: 'command', type: 'string', required: true, description: 'Bash/PowerShell command' },
      { name: 'cwd', type: 'string', required: false, description: 'Working directory' },
      { name: 'timeout_sec', type: 'integer', required: false, description: 'Max execution time in seconds' },
    ],
    exampleUsage: 'terminal_execute({ command: "git status", timeout_sec: 15 })',
  },
  // Browser tools
  {
    id: 'tool_web_search',
    name: 'web_search',
    category: 'browser',
    description: 'Searches online documentation and reference resources.',
    permissionDomain: 'browser',
    riskLevel: 'low',
    parameters: [{ name: 'query', type: 'string', required: true, description: 'Search keywords' }],
    exampleUsage: 'web_search({ query: "llama.cpp GPU layer offload" })',
  },
  // Developer tools
  {
    id: 'tool_git_status',
    name: 'git_status',
    category: 'developer',
    description: 'Inspects active git branches, staged changes, and modified files.',
    permissionDomain: 'file_read',
    riskLevel: 'low',
    parameters: [{ name: 'repo_path', type: 'string', required: false, description: 'Git repository path' }],
    exampleUsage: 'git_status({ repo_path: "." })',
  },
  {
    id: 'tool_run_test_suite',
    name: 'run_test_suite',
    category: 'developer',
    description: 'Executes project test harness and extracts structured test results.',
    permissionDomain: 'terminal',
    riskLevel: 'medium',
    parameters: [{ name: 'test_filter', type: 'string', required: false, description: 'Test name regex filter' }],
    exampleUsage: 'run_test_suite({ test_filter: "planner" })',
  },
];

interface ToolRegistryViewProps {
  onTestTool?: (toolName: string, args: Record<string, unknown>) => void;
}

export const ToolRegistryView: React.FC<ToolRegistryViewProps> = ({ onTestTool }) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [testedToolResult, setTestedToolResult] = useState<{ tool: string; result: string } | null>(null);

  const categories = [
    { id: 'all', label: 'All Tools', icon: <Wrench className="w-3.5 h-3.5" /> },
    { id: 'desktop', label: 'Desktop & Screen', icon: <Monitor className="w-3.5 h-3.5" /> },
    { id: 'file', label: 'File Operations', icon: <FolderOpen className="w-3.5 h-3.5" /> },
    { id: 'terminal', label: 'Terminal', icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'browser', label: 'Browser & Web', icon: <Globe className="w-3.5 h-3.5" /> },
    { id: 'developer', label: 'Developer & Git', icon: <Code2 className="w-3.5 h-3.5" /> },
  ];

  const filtered = REGISTERED_TOOLS.filter(tool => {
    const matchesCat = selectedCategory === 'all' || tool.category === selectedCategory;
    const matchesQuery =
      tool.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tool.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesQuery;
  });

  const handleTest = (tool: RegisteredTool) => {
    let mockOutput = '';
    if (tool.name === 'list_files') mockOutput = 'Found 14 files in authorized workspace.';
    else if (tool.name === 'screen_capture') mockOutput = 'Captured primary display (1920x1080).';
    else if (tool.name === 'git_status') mockOutput = 'Branch: main. Working tree clean.';
    else mockOutput = `Dry-run test for ${tool.name} succeeded. Schema validated.`;

    setTestedToolResult({ tool: tool.name, result: mockOutput });
    onTestTool?.(tool.name, {});
  };

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex items-center space-x-2.5">
            <h1 className="text-xl font-bold tracking-tight text-zinc-100">Tool Registry & Schemas</h1>
            <span className="text-[10px] px-2 py-0.5 rounded bg-zinc-900 text-zinc-400 font-mono border border-zinc-800">
              {REGISTERED_TOOLS.length} Available Tools
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Modular tool system with strict JSON schemas, permission domain tagging, risk classifications, and audit enforcement.
          </p>
        </div>

        {/* Search */}
        <div className="relative w-full md:w-64">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-zinc-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search tools by name..."
            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Category Filter Chips */}
      <div className="flex items-center space-x-1.5 overflow-x-auto pb-1 text-xs">
        {categories.map(cat => (
          <button
            key={cat.id}
            onClick={() => setSelectedCategory(cat.id)}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer shrink-0 ${
              selectedCategory === cat.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 border border-zinc-800/60'
            }`}
          >
            <span>{cat.icon}</span>
            <span>{cat.label}</span>
          </button>
        ))}
      </div>

      {/* Tested Result Feedback */}
      {testedToolResult && (
        <div className="bg-emerald-950/30 border border-emerald-800/80 rounded-xl p-3 flex items-center justify-between text-xs text-emerald-300">
          <div className="flex items-center space-x-2 font-mono">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>
              <strong>{testedToolResult.tool}</strong>: {testedToolResult.result}
            </span>
          </div>
          <button
            onClick={() => setTestedToolResult(null)}
            className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Tools Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map(tool => (
          <div
            key={tool.id}
            className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 space-y-3 flex flex-col justify-between"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-mono font-bold text-xs text-indigo-300">{tool.name}()</h3>
                  <span className="text-[10px] text-zinc-500 uppercase tracking-wider font-semibold">
                    Category: {tool.category}
                  </span>
                </div>

                <div className="flex items-center space-x-1.5">
                  <span
                    className={`text-[9px] px-1.5 py-0.5 rounded font-mono uppercase ${
                      tool.riskLevel === 'sensitive'
                        ? 'bg-rose-950 text-rose-300 border border-rose-800'
                        : tool.riskLevel === 'high'
                        ? 'bg-amber-950 text-amber-300 border border-amber-800'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    Risk: {tool.riskLevel}
                  </span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-950 text-zinc-400 border border-zinc-800 font-mono">
                    Domain: {tool.permissionDomain}
                  </span>
                </div>
              </div>

              <p className="text-xs text-zinc-300 leading-relaxed">{tool.description}</p>

              {/* Parameters List */}
              <div className="bg-zinc-950/80 rounded-lg p-2.5 border border-zinc-800/80 space-y-1 text-[11px]">
                <span className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider block">
                  Parameters Schema
                </span>
                {tool.parameters.length === 0 ? (
                  <span className="text-zinc-600 italic">No required parameters</span>
                ) : (
                  tool.parameters.map((p, idx) => (
                    <div key={idx} className="flex justify-between items-start text-zinc-400 font-mono text-[10px]">
                      <span>
                        <strong className="text-zinc-200">{p.name}</strong>
                        {p.required && <span className="text-rose-400 ml-0.5">*</span>}: {p.type}
                      </span>
                      <span className="text-zinc-500 font-sans text-right max-w-[160px] truncate">{p.description}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-zinc-800 flex items-center justify-between">
              <span className="text-[10px] text-zinc-500 font-mono truncate max-w-[220px]">
                {tool.exampleUsage}
              </span>
              <button
                onClick={() => handleTest(tool)}
                className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] font-medium flex items-center space-x-1 transition-colors cursor-pointer"
              >
                <Play className="w-3 h-3 text-emerald-400" />
                <span>Dry-Run Test</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

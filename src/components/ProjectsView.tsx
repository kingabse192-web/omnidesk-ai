import React, { useState, useEffect } from 'react';
import {
  FolderKanban,
  Plus,
  FolderOpen,
  CheckCircle2,
  FileCode,
  FileText,
  Clock,
  ArrowUpRight,
  Play,
  Terminal,
  GitBranch,
  RefreshCw,
  Save,
  AlertTriangle,
  ShieldCheck,
  Bug,
  Code2,
  Sparkles,
  File,
} from 'lucide-react';
import { ProjectWorkspace } from '../types';

interface ProjectsViewProps {
  projects: ProjectWorkspace[];
  onSelectProject: (id: string) => void;
  onCreateProject: (project: { name: string; description: string; directoryPath: string; notes: string }) => void;
}

interface ProjectInspection {
  directory: string;
  detectedFrameworks: string[];
  testCommand: string;
  gitBranch: string;
  gitStatus: string;
  files: Array<{ name: string; isDir: boolean; size: number; ext: string }>;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  onSelectProject,
  onCreateProject,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [dirPath, setDirPath] = useState('.');
  const [notes, setNotes] = useState('');

  // Active Project Developer Workspace State
  const activeProj = projects.find(p => p.active) || projects[0] || null;
  const [inspection, setInspection] = useState<ProjectInspection | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [originalContent, setOriginalContent] = useState<string>('');
  const [fileLoading, setFileLoading] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [lastBackupPath, setLastBackupPath] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [diffPreviewModal, setDiffPreviewModal] = useState<{
    filePath: string;
    exists: boolean;
    diff: {
      filePath: string;
      originalLines: number;
      newLines: number;
      addedLines: number;
      removedLines: number;
      diffText: string;
    };
  } | null>(null);
  const [isConfirmingWrite, setIsConfirmingWrite] = useState(false);

  // Test Runner State
  const [testCmd, setTestCmd] = useState('npm test');
  const [isRunningTests, setIsRunningTests] = useState(false);
  const [testResults, setTestResults] = useState<{
    exitCode: number;
    success: boolean;
    stdout: string;
    stderr: string;
    durationMs: number;
  } | null>(null);

  // AI Code Review / Diagnosis
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  // Load project inspection data when active workspace changes
  useEffect(() => {
    if (activeProj) {
      loadInspection(activeProj.directoryPath);
    }
  }, [activeProj?.id]);

  const loadInspection = async (dir: string) => {
    setIsInspecting(true);
    setWorkspaceError(null);
    try {
      const res = await fetch('/api/developer/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directoryPath: dir }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setInspection(data);
        if (data.testCommand) setTestCmd(data.testCommand);
      } else {
        setWorkspaceError(data.error || `Inspection blocked (HTTP ${res.status})`);
      }
    } catch (err: any) {
      setWorkspaceError(err?.message || 'Project inspection error');
    } finally {
      setIsInspecting(false);
    }
  };

  const handleSelectFile = async (fileName: string) => {
    setSelectedFile(fileName);
    setFileLoading(true);
    setSaveStatus(null);
    setLastBackupPath(null);
    setWorkspaceError(null);
    try {
      const res = await fetch('/api/developer/read-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: fileName,
          directoryPath: activeProj?.directoryPath || '.',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFileContent(data.content);
        setOriginalContent(data.content);
      } else {
        setWorkspaceError(data.error || `Cannot read file (HTTP ${res.status})`);
      }
    } catch (err: any) {
      setWorkspaceError(err?.message || 'File read error');
    } finally {
      setFileLoading(false);
    }
  };

  const handleRequestDiffPreview = async () => {
    if (!selectedFile) return;
    setSaveStatus('previewing');
    setWorkspaceError(null);
    try {
      const res = await fetch('/api/developer/diff-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: selectedFile,
          content: fileContent,
          directoryPath: activeProj?.directoryPath || '.',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.diff) {
        setDiffPreviewModal(data);
        setSaveStatus(null);
      } else {
        setWorkspaceError(data.error || `Diff preview failed (HTTP ${res.status})`);
        setSaveStatus('error');
      }
    } catch (err: any) {
      setWorkspaceError(err?.message || 'Diff preview failed');
      setSaveStatus('error');
    }
  };

  const handleConfirmWriteFile = async () => {
    if (!selectedFile) return;
    setIsConfirmingWrite(true);
    setSaveStatus('saving');
    setWorkspaceError(null);
    try {
      const res = await fetch('/api/developer/write-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: selectedFile,
          content: fileContent,
          directoryPath: activeProj?.directoryPath || '.',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setOriginalContent(fileContent);
        setLastBackupPath(data.backupPath || null);
        setDiffPreviewModal(null);
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus(null), 5000);
      } else {
        setWorkspaceError(data.error || `Write blocked (HTTP ${res.status})`);
        setSaveStatus('error');
      }
    } catch (err: any) {
      setWorkspaceError(err?.message || 'File write failed');
      setSaveStatus('error');
    } finally {
      setIsConfirmingWrite(false);
    }
  };

  const handleRunTests = async () => {
    setIsRunningTests(true);
    setTestResults(null);
    try {
      const res = await fetch('/api/developer/run-tests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command: testCmd,
          directoryPath: activeProj?.directoryPath || '.',
        }),
      });
      const data = await res.json();
      setTestResults(data);
    } catch (err: any) {
      setTestResults({
        exitCode: 1,
        success: false,
        stdout: '',
        stderr: err.message || 'Execution error',
        durationMs: 0,
      });
    } finally {
      setIsRunningTests(false);
    }
  };

  const handleAiReview = async () => {
    if (!fileContent && !inspection) return;
    setIsAnalyzing(true);
    setAiAnalysis(null);
    try {
      const prompt = `You are OmniDesk AI acting as a senior principal software engineer.
Inspect the following code file from project "${activeProj?.name}" (${selectedFile || 'Workspace Architecture'}):

\`\`\`
${fileContent.slice(0, 3500)}
\`\`\`

Perform a comprehensive code review:
1. Identify any bugs, syntax errors, or runtime edge-case vulnerabilities.
2. Check architecture, typing, and best practices.
3. Provide concrete, copy-pasteable refactored code fixes.
4. Suggest unit test assertions.`;

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setAiAnalysis(data.content);
      }
    } catch (err: any) {
      setAiAnalysis(`Review failed: ${err.message}`);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onCreateProject({
      name: name.trim(),
      description: description.trim(),
      directoryPath: dirPath.trim(),
      notes: notes.trim(),
    });
    setName('');
    setDescription('');
    setNotes('');
    setShowModal(false);
  };

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex items-center space-x-2.5">
            <h1 className="text-xl font-bold tracking-tight text-zinc-100">Developer Assistant & Workspaces</h1>
            <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-950 text-indigo-400 font-mono border border-indigo-800">
              Active Studio
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Inspect source code, edit files with backup & diff verification, execute tests, review syntax, and deploy automations.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={() => loadInspection(activeProj?.directoryPath || '.')}
            disabled={isInspecting}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium border border-zinc-700 transition-all cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isInspecting ? 'animate-spin' : ''}`} />
            <span>Rescan Project</span>
          </button>

          <button
            onClick={() => setShowModal(true)}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white text-xs font-medium shadow-sm transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Workspace</span>
          </button>
        </div>
      </div>

      {/* Workspaces Pills */}
      <div className="flex items-center space-x-2 overflow-x-auto pb-2 border-b border-zinc-800/60">
        {projects.map(proj => (
          <button
            key={proj.id}
            onClick={() => onSelectProject(proj.id)}
            className={`flex items-center space-x-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
              proj.id === activeProj?.id
                ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-950/50'
                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
            }`}
          >
            <FolderKanban className="w-3.5 h-3.5" />
            <span>{proj.name}</span>
            {proj.id === activeProj?.id && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            )}
          </button>
        ))}
      </div>

      {workspaceError && (
        <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/80 text-rose-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{workspaceError}</span>
          </div>
          <button
            onClick={() => setWorkspaceError(null)}
            className="px-2 py-0.5 rounded bg-zinc-900 text-zinc-300 text-[11px] cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Developer Assistant Main Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1 min-h-[550px]">
        {/* Left Column: Architecture & File Tree (3 cols) */}
        <div className="lg:col-span-3 bg-zinc-900/40 border border-zinc-800 rounded-xl p-4 flex flex-col space-y-4">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
            <div className="flex items-center space-x-2 text-zinc-200 text-xs font-semibold">
              <FolderOpen className="w-4 h-4 text-indigo-400" />
              <span>Project Files</span>
            </div>
            <span className="text-[10px] text-zinc-500 font-mono">
              {inspection?.files.length || 0} entries
            </span>
          </div>

          {/* Architecture Badges */}
          {inspection && (
            <div className="space-y-2 text-[11px] bg-zinc-950/60 p-2.5 rounded-lg border border-zinc-800/80">
              <div className="text-zinc-500 text-[10px] uppercase font-mono">Stack & Environment</div>
              <div className="flex flex-wrap gap-1">
                {inspection.detectedFrameworks.map(f => (
                  <span key={f} className="px-1.5 py-0.5 rounded bg-zinc-900 text-indigo-300 border border-zinc-700/60 text-[10px] font-mono">
                    {f}
                  </span>
                ))}
              </div>
              <div className="flex items-center space-x-1.5 text-zinc-400 pt-1 text-[10px] font-mono">
                <GitBranch className="w-3 h-3 text-zinc-500" />
                <span>Branch: <span className="text-zinc-200">{inspection.gitBranch}</span></span>
              </div>
            </div>
          )}

          {/* Files List */}
          <div className="flex-1 overflow-y-auto space-y-1 pr-1 max-h-[380px]">
            {inspection?.files.map(f => (
              <button
                key={f.name}
                onClick={() => handleSelectFile(f.name)}
                className={`w-full text-left px-2.5 py-1.5 rounded flex items-center justify-between text-xs transition-colors cursor-pointer ${
                  selectedFile === f.name
                    ? 'bg-indigo-950/80 text-indigo-200 border border-indigo-800'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center space-x-2 truncate">
                  {f.isDir ? (
                    <FolderOpen className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  ) : f.ext === '.ts' || f.ext === '.tsx' || f.ext === '.js' || f.ext === '.py' ? (
                    <FileCode className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <File className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  )}
                  <span className="truncate font-mono text-[11px]">{f.name}</span>
                </div>
                {!f.isDir && (
                  <span className="text-[10px] text-zinc-600 font-mono shrink-0">
                    {Math.round(f.size / 1024)}K
                  </span>
                )}
              </button>
            ))}
            {(!inspection?.files || inspection.files.length === 0) && (
              <div className="text-center py-6 px-2 space-y-2">
                <p className="text-[11px] text-zinc-500">Directory has no scanned files.</p>
                <button
                  onClick={() => loadInspection('.')}
                  className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] rounded border border-zinc-700 cursor-pointer"
                >
                  Browse Workspace Root (.)
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Center Column: Code Editor & Diff Verification (5 cols) */}
        <div className="lg:col-span-5 bg-zinc-900/40 border border-zinc-800 rounded-xl p-4 flex flex-col space-y-3">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
            <div className="flex items-center space-x-2 text-zinc-200 text-xs font-semibold">
              <Code2 className="w-4 h-4 text-emerald-400" />
              <span className="font-mono">{selectedFile || 'Select a file to inspect'}</span>
            </div>

            <div className="flex items-center space-x-2">
              {saveStatus === 'saved' && (
                <span
                  title={lastBackupPath ? `Backup created: ${lastBackupPath}` : 'Backup created before write'}
                  className="text-[10px] text-emerald-400 flex items-center space-x-1 font-mono"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  <span>{lastBackupPath ? `Backed up & saved` : 'Backup created & saved'}</span>
                </span>
              )}
              {selectedFile && (
                <button
                  onClick={handleRequestDiffPreview}
                  disabled={fileLoading || fileContent === originalContent || saveStatus === 'previewing'}
                  className={`flex items-center space-x-1 px-2.5 py-1 rounded text-xs font-medium transition-all cursor-pointer ${
                    fileContent !== originalContent
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
                      : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                  }`}
                >
                  <Save className="w-3 h-3" />
                  <span>{saveStatus === 'previewing' ? 'Preparing Diff...' : 'Review Diff & Save'}</span>
                </button>
              )}
            </div>
          </div>

          {selectedFile ? (
            <div className="flex-1 flex flex-col space-y-2">
              <div className="flex items-center justify-between text-[10px] text-zinc-500 font-mono">
                <span>{fileContent.split('\n').length} lines</span>
                <span>{new Blob([fileContent]).size} bytes</span>
              </div>
              <textarea
                value={fileContent}
                onChange={e => setFileContent(e.target.value)}
                rows={18}
                className="flex-1 w-full bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-zinc-200 font-mono text-xs leading-relaxed focus:outline-none focus:border-indigo-500 resize-none"
              />
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-zinc-600 space-y-2 p-8">
              <FileCode className="w-10 h-10 stroke-[1.2]" />
              <p className="text-xs">Click any file on the left to inspect, edit, or diagnose.</p>
            </div>
          )}
        </div>

        {/* Right Column: Test Execution & AI Diagnostics (4 cols) */}
        <div className="lg:col-span-4 bg-zinc-900/40 border border-zinc-800 rounded-xl p-4 flex flex-col space-y-4">
          {/* Test Runner */}
          <div className="space-y-2.5 border-b border-zinc-800 pb-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2 text-zinc-200 text-xs font-semibold">
                <Terminal className="w-4 h-4 text-amber-400" />
                <span>Test Execution Engine</span>
              </div>
              {testResults && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono uppercase ${
                    testResults.success
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                      : 'bg-rose-950 text-rose-300 border border-rose-800'
                  }`}
                >
                  Exit: {testResults.exitCode}
                </span>
              )}
            </div>

            <div className="flex items-center space-x-2">
              <input
                type="text"
                value={testCmd}
                onChange={e => setTestCmd(e.target.value)}
                placeholder="npm test, pytest, cargo test..."
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2.5 py-1 text-xs text-zinc-200 font-mono focus:outline-none focus:border-indigo-500"
              />
              <button
                onClick={handleRunTests}
                disabled={isRunningTests}
                className="flex items-center space-x-1 px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 active:bg-amber-700 text-white text-xs font-medium shadow-sm transition-all cursor-pointer shrink-0"
              >
                <Play className={`w-3 h-3 ${isRunningTests ? 'animate-spin' : ''}`} />
                <span>{isRunningTests ? 'Running...' : 'Run'}</span>
              </button>
            </div>

            {testResults && (
              <div className="bg-zinc-950 p-2.5 rounded-lg border border-zinc-800 text-[11px] font-mono space-y-1 max-h-36 overflow-y-auto">
                <div className="text-zinc-500 text-[10px]">Duration: {testResults.durationMs}ms</div>
                <pre className="text-zinc-300 whitespace-pre-wrap">
                  {testResults.stdout || testResults.stderr || 'No output'}
                </pre>
              </div>
            )}
          </div>

          {/* AI Code Review & Debug Assistant */}
          <div className="space-y-2.5 flex-1 flex flex-col">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2 text-zinc-200 text-xs font-semibold">
                <Sparkles className="w-4 h-4 text-indigo-400" />
                <span>AI Diagnostics & Review</span>
              </div>
              <button
                onClick={handleAiReview}
                disabled={isAnalyzing || (!fileContent && !inspection)}
                className="flex items-center space-x-1 px-2.5 py-1 rounded bg-indigo-600/30 hover:bg-indigo-600 border border-indigo-500/50 text-indigo-300 hover:text-white text-[11px] font-medium transition-colors cursor-pointer"
              >
                <Bug className="w-3 h-3" />
                <span>{isAnalyzing ? 'Analyzing...' : 'Analyze Code'}</span>
              </button>
            </div>

            <div className="flex-1 bg-zinc-950 p-3 rounded-lg border border-zinc-800 text-xs text-zinc-300 overflow-y-auto max-h-[220px]">
              {aiAnalysis ? (
                <div className="whitespace-pre-wrap leading-relaxed font-sans text-[11px]">
                  {aiAnalysis}
                </div>
              ) : (
                <div className="text-zinc-500 text-[11px] leading-relaxed">
                  Select a file and click "Analyze Code" to request error diagnosis, architecture review, and refactoring from the active AI model.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* New Project Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="font-bold text-sm text-zinc-100">Create Project Workspace</h3>
              <button
                onClick={() => setShowModal(false)}
                className="text-zinc-400 hover:text-zinc-200 text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block text-zinc-400 mb-1 font-medium">Workspace Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="e.g. Cybersecurity Analysis Lab"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-3 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-zinc-400 mb-1 font-medium">Root Directory Path</label>
                <input
                  type="text"
                  required
                  value={dirPath}
                  onChange={e => setDirPath(e.target.value)}
                  placeholder="."
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-3 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-zinc-400 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Purpose of this workspace..."
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-3 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500 resize-none"
                />
              </div>

              <div>
                <label className="block text-zinc-400 mb-1">Initial Notes & Context</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="Key instructions or rules for this project..."
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-3 py-1.5 text-zinc-200 focus:outline-none focus:border-indigo-500 resize-none font-mono text-[11px]"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium shadow-sm cursor-pointer"
                >
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Diff Preview & Mandatory Backup Confirmation Modal */}
      {diffPreviewModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl max-w-2xl w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div className="flex items-center space-x-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <h3 className="font-bold text-sm text-zinc-100">Pre-Write Diff Preview & Backup Confirmation</h3>
              </div>
              <button
                onClick={() => setDiffPreviewModal(null)}
                className="text-zinc-400 hover:text-zinc-200 text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-[11px] font-mono space-y-1">
              <div className="text-zinc-300 truncate" title={diffPreviewModal.filePath}>
                Target: <span className="text-indigo-300">{diffPreviewModal.filePath}</span>
              </div>
              <div className="flex items-center space-x-4 text-zinc-400">
                <span className="text-emerald-400">+{diffPreviewModal.diff.addedLines} added</span>
                <span className="text-rose-400">-{diffPreviewModal.diff.removedLines} removed</span>
                <span>
                  Lines: {diffPreviewModal.diff.originalLines} → {diffPreviewModal.diff.newLines}
                </span>
              </div>
            </div>

            <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 max-h-72 overflow-y-auto font-mono text-[11px] leading-relaxed">
              {(diffPreviewModal.diff.diffText || 'No textual line changes detected.').split('\n').map((line, i) => {
                const isAdd = line.startsWith('+') && !line.startsWith('+++');
                const isRem = line.startsWith('-') && !line.startsWith('---');
                return (
                  <div
                    key={i}
                    className={
                      isAdd
                        ? 'text-emerald-300 bg-emerald-950/30 px-1'
                        : isRem
                        ? 'text-rose-300 bg-rose-950/30 px-1'
                        : 'text-zinc-400 px-1'
                    }
                  >
                    {line || ' '}
                  </div>
                );
              })}
            </div>

            <div className="p-2.5 rounded-lg bg-emerald-950/30 border border-emerald-800/50 text-[11px] text-emerald-200">
              {diffPreviewModal.exists
                ? 'A timestamped backup of the original file will be created inside the workspace .omnidesk_backups directory before writing.'
                : 'New file will be created safely within the authorized project workspace.'}
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-zinc-800">
              <button
                type="button"
                onClick={() => setDiffPreviewModal(null)}
                disabled={isConfirmingWrite}
                className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmWriteFile}
                disabled={isConfirmingWrite}
                className="px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium shadow-sm cursor-pointer"
              >
                {isConfirmingWrite ? 'Writing Backup & File...' : 'Confirm Backup & Write'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export class PathEscapeError extends Error {
  public readonly code = 'PATH_OUTSIDE_WORKSPACE';
  constructor(message: string) {
    super(message);
    this.name = 'PathEscapeError';
  }
}

export interface ProjectSummary {
  path: string;
  name: string;
  projectType: 'nodejs' | 'python' | 'rust' | 'generic';
  hasGit: boolean;
  fileCount: number;
  entryPoints: string[];
  testFramework?: string;
  dependencies: Record<string, string>;
  directories: string[];
}

export interface FileDiffResult {
  filePath: string;
  originalLines: number;
  newLines: number;
  addedLines: number;
  removedLines: number;
  diffText: string;
}

export interface TestExecutionResult {
  command: string;
  exitCode: number;
  passed: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
  summary: {
    totalTests?: number;
    passedCount?: number;
    failedCount?: number;
    errorDetails?: string[];
  };
}

/**
 * Developer Workspace Service
 * Provides direct, authenticated filesystem and testing operations for OmniDesk AI coding agent.
 */
export class DeveloperService {
  private authorizedRoot: string;
  private backupDir: string;

  constructor(workspaceRoot?: string) {
    this.authorizedRoot = path.resolve(workspaceRoot || process.cwd());
    this.backupDir = path.join(this.authorizedRoot, '.omnidesk', 'backups');
    if (!fs.existsSync(this.backupDir)) {
      try {
        fs.mkdirSync(this.backupDir, { recursive: true });
      } catch {}
    }
  }

  public setAuthorizedRoot(newRoot: string): void {
    this.authorizedRoot = path.resolve(newRoot);
    this.backupDir = path.join(this.authorizedRoot, '.omnidesk', 'backups');
    if (!fs.existsSync(this.backupDir)) {
      try {
        fs.mkdirSync(this.backupDir, { recursive: true });
      } catch {}
    }
  }

  public getAuthorizedRoot(): string {
    return this.authorizedRoot;
  }

  private isInsideRoot(candidatePath: string, rootPath: string): boolean {
    const normRoot = process.platform === 'win32' ? rootPath.toLowerCase() : rootPath;
    const normCand = process.platform === 'win32' ? candidatePath.toLowerCase() : candidatePath;
    return normCand === normRoot || normCand.startsWith(normRoot + path.sep);
  }

  private resolveSafe(relPath: string): string {
    const rootReal = fs.existsSync(this.authorizedRoot)
      ? fs.realpathSync(this.authorizedRoot)
      : path.resolve(this.authorizedRoot);

    const trimmed = String(relPath || '.').trim() || '.';
    const candidate = path.resolve(rootReal, trimmed);

    if (!this.isInsideRoot(candidate, rootReal)) {
      throw new PathEscapeError(
        `Access denied: path "${trimmed}" resolves outside authorized project root "${rootReal}".`
      );
    }

    // If the target or its closest existing parent is a symlink pointing outside, reject that too
    let checkTarget = candidate;
    while (!fs.existsSync(checkTarget)) {
      const parent = path.dirname(checkTarget);
      if (parent === checkTarget) break;
      checkTarget = parent;
    }
    if (fs.existsSync(checkTarget)) {
      const realExisting = fs.realpathSync(checkTarget);
      if (!this.isInsideRoot(realExisting, rootReal)) {
        throw new PathEscapeError(
          `Access denied: symlink target "${realExisting}" escapes authorized project root "${rootReal}".`
        );
      }
    }

    return candidate;
  }

  public resolveWithinRoot(relPath: string): string {
    return this.resolveSafe(relPath);
  }

  /**
   * Inspects a project folder and determines architecture, language, dependencies, and test setup.
   */
  public async inspectProject(projectDir?: string): Promise<ProjectSummary> {
    const targetDir = this.resolveSafe(projectDir || '.');
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      throw new Error(`Target directory does not exist: ${targetDir}`);
    }

    const hasGit = fs.existsSync(path.join(targetDir, '.git'));
    const entries = fs.readdirSync(targetDir, { withFileTypes: true });

    let projectType: 'nodejs' | 'python' | 'rust' | 'generic' = 'generic';
    let testFramework: string | undefined;
    const dependencies: Record<string, string> = {};
    const entryPoints: string[] = [];
    const directories: string[] = [];

    // Detect Node.js
    const pkgPath = path.join(targetDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      projectType = 'nodejs';
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        Object.assign(dependencies, pkg.dependencies || {}, pkg.devDependencies || {});
        if (pkg.scripts?.test) testFramework = `npm test (${pkg.scripts.test})`;
        if (pkg.main) entryPoints.push(pkg.main);
      } catch {}
    }

    // Detect Python
    const reqPath = path.join(targetDir, 'requirements.txt');
    const pyprojectPath = path.join(targetDir, 'pyproject.toml');
    if (fs.existsSync(reqPath) || fs.existsSync(pyprojectPath) || entries.some(e => e.name.endsWith('.py'))) {
      if (projectType === 'generic') projectType = 'python';
      if (fs.existsSync(reqPath)) {
        try {
          const reqs = fs.readFileSync(reqPath, 'utf-8').split('\n');
          reqs.forEach(r => {
            const trimmed = r.trim();
            if (trimmed && !trimmed.startsWith('#')) {
              const [pkg, ver] = trimmed.split('==');
              dependencies[pkg] = ver || 'latest';
            }
          });
        } catch {}
      }
      testFramework = testFramework || 'pytest / unittest';
    }

    // Detect Rust
    if (fs.existsSync(path.join(targetDir, 'Cargo.toml'))) {
      projectType = 'rust';
      testFramework = 'cargo test';
    }

    // Inspect files & entry points
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && e.name !== 'node_modules') {
          directories.push(e.name);
        }
      } else {
        if (/^(index|main|app|server)\.(ts|js|py|rs)$/i.test(e.name)) {
          if (!entryPoints.includes(e.name)) entryPoints.push(e.name);
        }
      }
    }

    const files = await this.listProjectFiles(targetDir, '', false);

    return {
      path: targetDir,
      name: path.basename(targetDir),
      projectType,
      hasGit,
      fileCount: files.length,
      entryPoints,
      testFramework,
      dependencies,
      directories,
    };
  }

  /**
   * Lists files in the project directory, skipping node_modules, .git, and build artifacts.
   */
  public async listProjectFiles(baseDir?: string, subDir: string = '', recursive: boolean = true): Promise<string[]> {
    const root = this.resolveSafe(baseDir || '.');
    const target = path.join(root, subDir);
    if (!fs.existsSync(target)) return [];

    const results: string[] = [];
    const ignored = new Set(['node_modules', '.git', 'dist', 'build', '.aistudio', '__pycache__', '.omnidesk']);

    const scan = (dir: string, prefix: string) => {
      const items = fs.readdirSync(dir, { withFileTypes: true });
      for (const item of items) {
        if (ignored.has(item.name)) continue;
        const rel = prefix ? `${prefix}/${item.name}` : item.name;
        if (item.isDirectory()) {
          if (recursive) {
            scan(path.join(dir, item.name), rel);
          } else {
            results.push(`${rel}/`);
          }
        } else {
          results.push(rel);
        }
      }
    };

    scan(target, subDir);
    return results;
  }

  /**
   * Reads a file with size limits.
   */
  public async readFile(filePath: string): Promise<{ content: string; sizeBytes: number; lines: number }> {
    const fullPath = this.resolveSafe(filePath);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new Error(`File does not exist: ${filePath}`);
    }

    const stat = fs.statSync(fullPath);
    if (stat.size > 2 * 1024 * 1024) {
      throw new Error(`File exceeds 2MB limit: ${filePath} (${(stat.size / 1024 / 1024).toFixed(1)}MB)`);
    }

    const content = fs.readFileSync(fullPath, 'utf-8');
    const lines = content.split('\n').length;
    return { content, sizeBytes: stat.size, lines };
  }

  /**
   * Creates a timestamped backup before modifying a file.
   */
  public async createBackup(filePath: string): Promise<string> {
    const fullPath = this.resolveSafe(filePath);
    if (!fs.existsSync(fullPath)) {
      return '';
    }

    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }

    const base = path.basename(filePath);
    const ts = Date.now();
    const backupName = `${base}_${ts}.bak`;
    const backupPath = path.join(this.backupDir, backupName);

    fs.copyFileSync(fullPath, backupPath);
    return backupPath;
  }

  /**
   * Computes unified line-by-line diff between original and new contents.
   */
  public compareChanges(filePath: string, originalContent: string, newContent: string): FileDiffResult {
    const origLines = originalContent.split('\n');
    const newLines = newContent.split('\n');

    let addedLines = 0;
    let removedLines = 0;
    const diffParts: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];

    // Simple line diff visualization
    const max = Math.max(origLines.length, newLines.length);
    for (let i = 0; i < max; i++) {
      const orig = origLines[i];
      const nw = newLines[i];
      if (orig === undefined) {
        addedLines++;
        diffParts.push(`+ ${nw}`);
      } else if (nw === undefined) {
        removedLines++;
        diffParts.push(`- ${orig}`);
      } else if (orig !== nw) {
        removedLines++;
        addedLines++;
        diffParts.push(`- ${orig}`);
        diffParts.push(`+ ${nw}`);
      } else {
        if (i < 5 || i > max - 5) {
          diffParts.push(`  ${orig}`);
        }
      }
    }

    return {
      filePath,
      originalLines: origLines.length,
      newLines: newLines.length,
      addedLines,
      removedLines,
      diffText: diffParts.join('\n'),
    };
  }

  /**
   * Computes a non-destructive diff preview before writing a file.
   */
  public async diffPreview(
    filePath: string,
    newContent: string
  ): Promise<{ filePath: string; exists: boolean; diff: FileDiffResult }> {
    const fullPath = this.resolveSafe(filePath);
    const exists = fs.existsSync(fullPath);
    const original = exists ? fs.readFileSync(fullPath, 'utf-8') : '';
    const diff = this.compareChanges(filePath, original, newContent);
    return { filePath: fullPath, exists, diff };
  }

  /**
   * Edits a file safely, creating a backup and returning diff stats.
   */
  public async editFile(
    filePath: string,
    newContent: string,
    requireBackup: boolean = true
  ): Promise<{ success: boolean; backupPath?: string; diff: FileDiffResult }> {
    const fullPath = this.resolveSafe(filePath);
    let original = '';
    let backupPath: string | undefined;

    if (fs.existsSync(fullPath)) {
      original = fs.readFileSync(fullPath, 'utf-8');
      if (requireBackup) {
        backupPath = await this.createBackup(filePath);
      }
    } else {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    }

    const diff = this.compareChanges(filePath, original, newContent);
    fs.writeFileSync(fullPath, newContent, 'utf-8');

    return {
      success: true,
      backupPath,
      diff,
    };
  }

  /**
   * Creates a new file.
   */
  public async createFile(filePath: string, content: string): Promise<{ success: boolean; path: string; bytesWritten: number }> {
    const fullPath = this.resolveSafe(filePath);
    if (fs.existsSync(fullPath)) {
      throw new Error(`File already exists: ${filePath}. Use editFile to overwrite.`);
    }

    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf-8');
    const bytesWritten = Buffer.byteLength(content, 'utf-8');
    return { success: true, path: fullPath, bytesWritten };
  }

  /**
   * Renames or moves a file safely within authorized boundaries.
   */
  public async renameFile(oldPath: string, newPath: string): Promise<{ success: boolean; oldPath: string; newPath: string }> {
    const src = this.resolveSafe(oldPath);
    const dest = this.resolveSafe(newPath);
    if (!fs.existsSync(src)) {
      throw new Error(`Source file does not exist: ${oldPath}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(src, dest);
    return { success: true, oldPath: src, newPath: dest };
  }

  /**
   * Applies unified patch string to a file.
   */
  public async applyPatch(filePath: string, patchText: string): Promise<{ success: boolean; diff: FileDiffResult }> {
    const fullPath = this.resolveSafe(filePath);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Cannot patch non-existent file: ${filePath}`);
    }

    await this.createBackup(filePath);
    const original = fs.readFileSync(fullPath, 'utf-8');

    // Parse simple line replacements or additions
    const lines = original.split('\n');
    const patchLines = patchText.split('\n');
    const resultLines: string[] = [];

    let i = 0;
    while (i < patchLines.length) {
      const pl = patchLines[i];
      if (pl.startsWith('+ ') && !pl.startsWith('+++')) {
        resultLines.push(pl.substring(2));
      } else if (!pl.startsWith('- ') && !pl.startsWith('---') && !pl.startsWith('@@')) {
        resultLines.push(pl.startsWith('  ') ? pl.substring(2) : pl);
      }
      i++;
    }

    const newContent = resultLines.length > 0 ? resultLines.join('\n') : patchText;
    fs.writeFileSync(fullPath, newContent, 'utf-8');
    const diff = this.compareChanges(filePath, original, newContent);

    return { success: true, diff };
  }

  /**
   * Searches project files for keyword or regex pattern.
   */
  public async searchProject(query: string, searchDir?: string, fileExtensions?: string[]): Promise<Array<{ file: string; line: number; text: string }>> {
    const files = await this.listProjectFiles(searchDir, '', true);
    const matches: Array<{ file: string; line: number; text: string }> = [];
    const regex = new RegExp(query, 'i');

    for (const file of files) {
      if (fileExtensions && fileExtensions.length > 0) {
        const ext = path.extname(file);
        if (!fileExtensions.includes(ext)) continue;
      }

      try {
        const root = this.resolveSafe(searchDir || '.');
        const full = path.resolve(root, file);
        if (fs.statSync(full).size > 1024 * 1024) continue; // Skip large files
        const content = fs.readFileSync(full, 'utf-8');
        const lines = content.split('\n');
        lines.forEach((l, idx) => {
          if (regex.test(l)) {
            matches.push({
              file,
              line: idx + 1,
              text: l.trim().slice(0, 160),
            });
          }
        });
      } catch {}
    }

    return matches.slice(0, 50);
  }

  /**
   * Deletes a file inside the authorized workspace (sandboxed).
   */
  public async deleteFile(relPath: string): Promise<{ path: string; deleted: boolean }> {
    const filePath = this.resolveSafe(relPath);
    if (!fs.existsSync(filePath)) throw new Error(`File not found: ${relPath}`);
    const st = fs.statSync(filePath);
    if (st.isDirectory()) throw new Error(`Refusing to delete directory with delete_file: ${relPath}`);
    fs.unlinkSync(filePath);
    return { path: filePath, deleted: true };
  }

  /**
   * Runs a shell command inside the authorized workspace with timeout.
   */
  public async runCommand(command: string, cwdRel?: string, timeoutMs: number = 30000): Promise<{ command: string; cwd: string; stdout: string; stderr: string; exitCode: number; durationMs: number; timedOut: boolean }> {
    const cwd = this.resolveSafe(cwdRel || '.');
    const start = Date.now();
    try {
      const { stdout, stderr } = await execAsync(command, { cwd, timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true });
      return { command, cwd, stdout, stderr, exitCode: 0, durationMs: Date.now() - start, timedOut: false };
    } catch (err: any) {
      const stdout = err.stdout || '';
      const stderr = err.stderr || err.message || '';
      const exitCode = typeof err.code === 'number' ? err.code : 1;
      const timedOut = Boolean(err.killed || err.signal === 'SIGTERM' || /timed? ?out/i.test(String(err.message || '')));
      return { command, cwd, stdout, stderr, exitCode, durationMs: Date.now() - start, timedOut };
    }
  }

  /**
   * Batch-renames files in a directory matching a regex pattern -> replacement.
   */
  public async batchRenameFiles(dirRel: string, pattern: string, replacement: string): Promise<{ root: string; renamed: Array<{ from: string; to: string }>; count: number }> {
    const root = this.resolveSafe(dirRel || '.');
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Directory not found: ${dirRel}`);
    const rx = new RegExp(pattern);
    const renamed: Array<{ from: string; to: string }> = [];
    for (const entry of fs.readdirSync(root)) {
      const full = path.join(root, entry);
      if (!fs.statSync(full).isFile()) continue;
      const newName = entry.replace(rx, replacement);
      if (newName === entry) continue;
      const dest = path.join(root, newName);
      if (!this.isInsideRoot(dest, this.authorizedRoot)) continue;
      if (fs.existsSync(dest)) continue;
      fs.renameSync(full, dest);
      renamed.push({ from: entry, to: newName });
    }
    return { root: path.relative(this.authorizedRoot, root), renamed, count: renamed.length };
  }

  /**
   * Organizes files in a directory into subfolders by extension or date.
   */
  public async organizeFolder(dirRel: string, organizeBy: string = "extension"): Promise<{ root: string; organize_by: string; moved: Array<{ from: string; to: string }>; count: number }> {
    const root = this.resolveSafe(dirRel || '.');
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Directory not found: ${dirRel}`);
    const by = (organizeBy || "extension").toLowerCase();
    const moved: Array<{ from: string; to: string }> = [];
    for (const entry of fs.readdirSync(root)) {
      const full = path.join(root, entry);
      const st = fs.statSync(full);
      if (!st.isFile() || entry.startsWith(".")) continue;
      let folder: string;
      if (by === "extension") folder = path.extname(entry).toLowerCase().slice(1) || "no_extension";
      else if (by === "date") {
        try { folder = new Date(st.mtimeMs).toISOString().slice(0, 7); } catch { folder = "undated"; }
      } else folder = "by_type";
      const destDir = path.join(root, folder);
      fs.mkdirSync(destDir, { recursive: true });
      let dest = path.join(destDir, entry);
      if (fs.existsSync(dest)) dest = path.join(destDir, `${path.parse(entry).name}_${Date.now()}${path.extname(entry)}`);
      if (!this.isInsideRoot(dest, this.authorizedRoot)) continue;
      fs.renameSync(full, dest);
      moved.push({ from: entry, to: path.join(folder, path.basename(dest)) });
    }
    return { root: path.relative(this.authorizedRoot, root), organize_by: by, moved, count: moved.length };
  }

  /**
   * Runs project tests safely with timeout and output capture.
   */
  public async runProjectTests(projectDir?: string, customCommand?: string): Promise<TestExecutionResult> {
    const cwd = this.resolveSafe(projectDir || '.');
    let cmd = customCommand;

    if (!cmd) {
      if (fs.existsSync(path.join(cwd, 'package.json'))) {
        cmd = 'npm test';
      } else if (fs.existsSync(path.join(cwd, 'pytest.ini')) || fs.existsSync(path.join(cwd, 'tests'))) {
        cmd = 'python -m unittest discover -s tests';
      } else {
        cmd = 'python -m unittest';
      }
    }

    const start = Date.now();
    try {
      const { stdout, stderr } = await execAsync(cmd, { cwd, timeout: 30000, maxBuffer: 1024 * 1024 });
      const durationMs = Date.now() - start;
      const summary = this.inspectTestResults(stdout + '\n' + stderr, 0);

      return {
        command: cmd,
        exitCode: 0,
        passed: true,
        stdout,
        stderr,
        durationMs,
        summary,
      };
    } catch (err: any) {
      const durationMs = Date.now() - start;
      const stdout = err.stdout || '';
      const stderr = err.stderr || err.message || '';
      const exitCode = typeof err.code === 'number' ? err.code : 1;
      const summary = this.inspectTestResults(stdout + '\n' + stderr, exitCode);

      return {
        command: cmd,
        exitCode,
        passed: false,
        stdout,
        stderr,
        durationMs,
        summary,
      };
    }
  }

  /**
   * Parses test runner stdout/stderr for test counts and failed test names.
   */
  public inspectTestResults(output: string, exitCode: number): {
    totalTests?: number;
    passedCount?: number;
    failedCount?: number;
    errorDetails?: string[];
  } {
    let totalTests = 0;
    let passedCount = 0;
    let failedCount = 0;
    const errorDetails: string[] = [];

    // TAP style output (# tests 30 # pass 30 # fail 0)
    const tapMatch = output.match(/# tests (\d+)\s+# suites \d+\s+# pass (\d+)\s+# fail (\d+)/i);
    if (tapMatch) {
      totalTests = parseInt(tapMatch[1], 10);
      passedCount = parseInt(tapMatch[2], 10);
      failedCount = parseInt(tapMatch[3], 10);
    } else {
      // Python unittest style ("Ran 5 tests in 0.002s\n\nOK" or "FAILED (failures=1)")
      const pyMatch = output.match(/Ran (\d+) tests?/i);
      if (pyMatch) {
        totalTests = parseInt(pyMatch[1], 10);
        if (output.includes('OK')) {
          passedCount = totalTests;
          failedCount = 0;
        } else {
          const failMatch = output.match(/failures=(\d+)|errors=(\d+)/i);
          failedCount = parseInt(failMatch?.[1] || failMatch?.[2] || '1', 10);
          passedCount = Math.max(0, totalTests - failedCount);
        }
      } else {
        // Fallback by exit code
        if (exitCode === 0) {
          passedCount = 1;
          totalTests = 1;
        } else {
          failedCount = 1;
          totalTests = 1;
        }
      }
    }

    // Extract first 5 failure lines
    const lines = output.split('\n');
    for (const l of lines) {
      if (/fail|error|assertionerror|traceback/i.test(l) && !l.startsWith('#')) {
        errorDetails.push(l.trim().slice(0, 140));
        if (errorDetails.length >= 5) break;
      }
    }

    return { totalTests, passedCount, failedCount, errorDetails };
  }

  /**
   * Queries git status.
   */
  public async gitStatus(projectDir?: string): Promise<{ isRepo: boolean; branch?: string; modified: string[]; untracked: string[] }> {
    const cwd = this.resolveSafe(projectDir || '.');
    try {
      const { stdout } = await execAsync('git status --porcelain -b', { cwd, timeout: 5000 });
      const lines = stdout.split('\n').filter(Boolean);
      let branch = 'main';
      const modified: string[] = [];
      const untracked: string[] = [];

      for (const line of lines) {
        if (line.startsWith('##')) {
          branch = line.replace('##', '').trim();
        } else if (line.startsWith('??')) {
          untracked.push(line.substring(3).trim());
        } else {
          modified.push(line.substring(3).trim());
        }
      }

      return { isRepo: true, branch, modified, untracked };
    } catch {
      return { isRepo: false, modified: [], untracked: [] };
    }
  }

  /**
   * Queries git diff.
   */
  public async gitDiff(projectDir?: string): Promise<string> {
    const cwd = this.resolveSafe(projectDir || '.');
    try {
      const { stdout } = await execAsync('git diff', { cwd, timeout: 5000 });
      return stdout;
    } catch (err: any) {
      return `Git diff unavailable: ${err.message}`;
    }
  }
}

export const developerService = new DeveloperService();

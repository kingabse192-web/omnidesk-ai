import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron';
import path from 'path';
import os from 'os';
import fs from 'fs';
import net from 'net';
import crypto from 'crypto';
import { spawn, execFileSync, ChildProcess } from 'child_process';

const currentDir = typeof __dirname !== 'undefined' ? __dirname : process.cwd();

function resolveUserDataDir(): string {
  if (process.env.OMNIDESK_DATA_DIR?.trim()) {
    return process.env.OMNIDESK_DATA_DIR.trim();
  }
  // On Windows, honor Electron's native app.getPath('userData') (%APPDATA%\OmniDesk AI).
  if (process.platform === 'win32' || app.isPackaged) {
    return app.getPath('userData');
  }
  // In Linux/macOS workspace development, store data cleanly under ./data.
  return path.resolve(process.cwd(), 'data');
}

const DATA_DIR = resolveUserDataDir();

function readConfiguredLlamaPort(): number {
  // Check SQLite kv_settings first (primary persistent store)
  try {
    const dbPath = path.join(DATA_DIR, 'omnidesk.db');
    if (fs.existsSync(dbPath)) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const sqlite = require('node:sqlite');
      const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
      const row = db.prepare(`SELECT value_json FROM kv_settings WHERE key = 'core_settings'`).get() as
        | { value_json?: string }
        | undefined;
      db.close();
      if (row?.value_json) {
        const parsed = JSON.parse(row.value_json);
        const port = Number(parsed?.llamaServerPort);
        if (Number.isInteger(port) && port >= 1024 && port <= 65535) return port;
      }
    }
  } catch {}
  // Fallback to legacy JSON store if not yet migrated
  try {
    const storePath = path.join(DATA_DIR, 'omnidesk_store.json');
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf-8'));
      const port = Number(parsed?.llamaServerPort);
      if (Number.isInteger(port) && port >= 1024 && port <= 65535) return port;
    }
  } catch {}
  return Number(process.env.LLAMA_SERVER_PORT) || 8089;
}

let mainWindow: BrowserWindow | null = null;
let companionProcess: ChildProcess | null = null;
let serverProcess: ChildProcess | null = null;
let activeBackendUrl: string | null = null;
let isQuitting = false;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function resolveOrCreateSharedToken(): string {
  if (process.env.OMNIDESK_COMPANION_TOKEN?.trim()) {
    return process.env.OMNIDESK_COMPANION_TOKEN.trim();
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const secretPath = path.join(DATA_DIR, 'companion.secret');
  if (fs.existsSync(secretPath)) {
    const existing = fs.readFileSync(secretPath, 'utf-8').trim();
    if (existing) return existing;
  }
  const generated = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(secretPath, generated, { encoding: 'utf-8', mode: 0o600 });
  return generated;
}

function findAvailableLoopbackPort(preferred: number): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => {
      const fallback = net.createServer();
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3001;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferred, '127.0.0.1', () => {
      server.close(() => resolve(preferred));
    });
  });
}

async function waitForHttpReady(url: string, timeoutMs: number = 15000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/environment/capabilities`, { signal: AbortSignal.timeout(800) });
      if (res.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

let backendStderrRing: string[] = [];
let companionStderrRing: string[] = [];
let companionRestartCount = 0;

function appendRing(ring: string[], chunk: Buffer | string) {
  const text = chunk.toString().trim();
  if (!text) return;
  for (const line of text.split(/\r?\n/)) {
    ring.push(`[${new Date().toISOString()}] ${line}`);
    if (ring.length > 80) ring.shift();
  }
}

async function isCompanionHealthy(token?: string): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:8765/health', { signal: AbortSignal.timeout(700) });
    if (!res.ok) return false;
    if (token) {
      const auth = await fetch('http://127.0.0.1:8765/auth/verify', {
        headers: { 'X-OmniDesk-Token': token },
        signal: AbortSignal.timeout(700),
      });
      return auth.ok;
    }
    return true;
  } catch {
    return false;
  }
}

async function ensureBackendServer(sharedToken: string): Promise<string> {
  const isDev = process.env.NODE_ENV !== 'production' && !app.isPackaged;
  if (process.env.ELECTRON_START_URL) {
    return process.env.ELECTRON_START_URL;
  }

  if (isDev) {
    // Reuse running dev server on 3000 if active
    const devUrl = 'http://127.0.0.1:3000';
    if (await waitForHttpReady(devUrl, 1200)) {
      return devUrl;
    }
  }

  // Locate compiled server.js in packaged app or local repo build
  const candidates = [
    path.join(app.getAppPath(), 'server.js'),
    path.join(currentDir, '..', 'server.js'),
    path.join(process.cwd(), 'server.js'),
  ];
  const serverEntry = candidates.find(p => fs.existsSync(p));
  if (!serverEntry) {
    dialog.showErrorBox(
      'OmniDesk AI — Backend Bundle Missing',
      'Compiled server.js was not found. Rebuild with npm run build:server before launching Electron.'
    );
    app.exit(1);
    return 'http://127.0.0.1:3000';
  }

  const port = await findAvailableLoopbackPort(3000);
  const url = `http://127.0.0.1:${port}`;
  const llamaPort = readConfiguredLlamaPort();
  backendStderrRing = [];

  const serverCwd = (() => {
    const dir = path.dirname(serverEntry);
    // When packaged into asar, the script path is inside app.asar (not a real directory).
    if (dir.includes('.asar')) {
      return fs.existsSync(process.resourcesPath) ? process.resourcesPath : process.cwd();
    }
    return dir;
  })();

  serverProcess = spawn(process.execPath, [serverEntry], {
    cwd: serverCwd,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: String(port),
      HOST: '127.0.0.1',
      LLAMA_SERVER_PORT: String(llamaPort),
      OMNIDESK_DATA_DIR: DATA_DIR,
      OMNIDESK_COMPANION_TOKEN: sharedToken,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverProcess.stdout?.on('data', d => console.log('[Backend]', d.toString().trim()));
  serverProcess.stderr?.on('data', d => {
    appendRing(backendStderrRing, d);
    console.error('[Backend Error]', d.toString().trim());
  });

  const ready = await waitForHttpReady(url, 15000);
  if (!ready) {
    const tail = backendStderrRing.slice(-15).join('\n') || 'No stderr output captured.';
    dialog.showErrorBox(
      'OmniDesk AI — Backend Startup Failed',
      `Local OmniDesk backend failed to respond on ${url} within 15 seconds.\n\nRecent logs:\n${tail}`
    );
    killProcessTree(serverProcess);
    serverProcess = null;
    app.exit(1);
  }
  return url;
}

async function startCompanionIfAvailable(sharedToken: string) {
  if (process.env.OMNIDESK_EXTERNAL_COMPANION === '1') {
    console.log('[Companion] Managed externally via OMNIDESK_EXTERNAL_COMPANION=1.');
    return;
  }
  if (await isCompanionHealthy()) {
    console.log('[Companion] Reusing already running companion on 127.0.0.1:8765.');
    return;
  }

  const candidateAgentDirs = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'local-agent'),
    path.join(process.resourcesPath || '', 'local-agent'),
    path.join(app.getAppPath(), 'local-agent'),
    path.join(currentDir, '..', 'local-agent'),
    path.join(process.cwd(), 'local-agent'),
  ];
  const agentDir = candidateAgentDirs.find(d => d && fs.existsSync(path.join(d, 'main.py')));
  if (!agentDir) return;

  const venvPython = process.platform === 'win32'
    ? path.join(agentDir, 'venv', 'Scripts', 'python.exe')
    : path.join(agentDir, 'venv', 'bin', 'python');

  let pythonBin = fs.existsSync(venvPython) ? venvPython : 'python';

  // Auto-bootstrap isolated venv under DATA_DIR/companion-venv on Windows if repo venv missing
  const userVenvDir = path.join(DATA_DIR, 'companion-venv');
  const userVenvPython = process.platform === 'win32'
    ? path.join(userVenvDir, 'Scripts', 'python.exe')
    : path.join(userVenvDir, 'bin', 'python');
  if (!fs.existsSync(venvPython) && process.platform === 'win32') {
    if (fs.existsSync(userVenvPython)) {
      pythonBin = userVenvPython;
    } else {
      try {
        execFileSync('python', ['-m', 'venv', userVenvDir], { stdio: 'ignore', timeout: 30000 });
        const reqFile = path.join(agentDir, 'requirements.txt');
        if (fs.existsSync(reqFile) && fs.existsSync(userVenvPython)) {
          execFileSync(userVenvPython, ['-m', 'pip', 'install', '--quiet', '-r', reqFile], {
            stdio: 'ignore',
            timeout: 120000,
          });
          pythonBin = userVenvPython;
        }
      } catch (bootstrapErr) {
        console.warn('[Companion] Auto-venv bootstrap fallback to system python:', bootstrapErr);
      }
    }
  }

  const spawnCompanion = () => {
    try {
      companionStderrRing = [];
      companionProcess = spawn(
        pythonBin,
        ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8765'],
        {
          cwd: agentDir,
          env: {
            ...process.env,
            OMNIDESK_DATA_DIR: DATA_DIR,
            OMNIDESK_COMPANION_TOKEN: sharedToken,
            LLAMA_SERVER_PORT: String(readConfiguredLlamaPort()),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      companionProcess.stdout?.on('data', d => appendRing(companionStderrRing, d));
      companionProcess.stderr?.on('data', d => {
        appendRing(companionStderrRing, d);
        console.warn('[Companion]', d.toString().trim());
      });
      companionProcess.on('exit', (code) => {
        companionProcess = null;
        if (!isQuitting && code !== 0 && companionRestartCount < 2) {
          companionRestartCount++;
          console.warn(`[Companion] Exited unexpectedly (code ${code}), restarting attempt ${companionRestartCount}/2...`);
          setTimeout(() => {
            if (!isQuitting) spawnCompanion();
          }, 1500);
        }
      });
    } catch (err) {
      console.warn('Auto-spawn companion skipped:', err);
    }
  };

  spawnCompanion();

  // Wait briefly for companion health & token verification
  for (let i = 0; i < 10; i++) {
    if (await isCompanionHealthy(sharedToken)) {
      console.log('[Companion] Verified online and authenticated on 127.0.0.1:8765.');
      break;
    }
    await new Promise(r => setTimeout(r, 350));
  }
}

async function createWindow(startUrl: string) {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#09090b',
    title: 'OmniDesk AI — Intelligent Computer Operator',
    webPreferences: {
      preload: fs.existsSync(path.join(currentDir, 'preload.cjs'))
        ? path.join(currentDir, 'preload.cjs')
        : path.join(currentDir, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
    show: false,
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  await mainWindow.loadURL(startUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ----------------- IPC Dialog Handlers -----------------

ipcMain.handle('dialog:openFile', async (_event, options) => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: options?.title || 'Select GGUF Model File',
    defaultPath: options?.defaultPath,
    properties: ['openFile'],
    filters: options?.filters || [
      { name: 'GGUF Models', extensions: ['gguf'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
});

ipcMain.handle('dialog:openDirectory', async (_event, options) => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: options?.title || 'Select Project Directory',
    defaultPath: options?.defaultPath || os.homedir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
});

ipcMain.handle('system:getSpecs', async () => {
  const cpus = os.cpus();
  return {
    platform: process.platform,
    release: os.release(),
    arch: os.arch(),
    cpuModel: cpus[0]?.model || 'Generic CPU',
    cpuCores: cpus.length,
    totalRamGb: Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10,
    freeRamGb: Math.round((os.freemem() / (1024 ** 3)) * 10) / 10,
    homedir: os.homedir(),
    dataDir: DATA_DIR,
  };
});

ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.unmaximize();
  else mainWindow?.maximize();
});
ipcMain.on('window:close', () => mainWindow?.close());
ipcMain.on('shell:openExternal', (_event, url) => {
  if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
    shell.openExternal(url);
  }
});

app.whenReady().then(async () => {
  const sharedToken = resolveOrCreateSharedToken();
  await startCompanionIfAvailable(sharedToken);
  activeBackendUrl = await ensureBackendServer(sharedToken);
  await createWindow(activeBackendUrl);
});

function killProcessTree(proc: ChildProcess | null) {
  if (!proc || proc.killed || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    try {
      proc.kill('SIGKILL');
    } catch {}
  }
}

app.on('before-quit', async (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;

  if (activeBackendUrl) {
    try {
      await fetch(`${activeBackendUrl}/api/shutdown`, {
        method: 'POST',
        signal: AbortSignal.timeout(1200),
      });
    } catch {}
  }

  killProcessTree(companionProcess);
  companionProcess = null;

  killProcessTree(serverProcess);
  serverProcess = null;

  app.exit(0);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', async () => {
  if (BrowserWindow.getAllWindows().length === 0 && activeBackendUrl) {
    await createWindow(activeBackendUrl);
  }
});

/**
 * OmniDesk AI - Persistent AppData Storage & Secret Hygiene
 * Uses atomic writes (temp file + rename), corrupt-JSON backup recovery,
 * and strict separation of internal companion secrets from public client APIs.
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

export const LEGACY_INSECURE_TOKENS = new Set([
  'omnidesk-local-token-secure',
  'changeme',
  'default',
]);

export function resolveAppDataDir(workspaceDir: string = process.cwd()): string {
  const envDir = process.env.OMNIDESK_DATA_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }

  // On Windows packaged or native runs, persist user config/models in %APPDATA%\OmniDesk AI
  // so Program Files remains read-only safe and upgrades never wipe user data.
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'OmniDesk AI');
  }

  // In Linux/macOS workspace development or tests, honor ./data if it exists or is inside workspace.
  return path.resolve(workspaceDir, 'data');
}

export function ensureDirExists(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function atomicWriteFileSync(filePath: string, content: string): void {
  ensureDirExists(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

export function atomicWriteJsonSync(filePath: string, data: unknown): void {
  atomicWriteFileSync(filePath, JSON.stringify(data, null, 2));
}

export interface StoreReadResult<T> {
  data: T;
  recoveredFromCorruption: boolean;
  backupPath?: string;
}

export function readJsonWithRecovery<T>(filePath: string, fallback: T): StoreReadResult<T> {
  if (!fs.existsSync(filePath)) {
    return { data: structuredClone(fallback), recoveredFromCorruption: false };
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      data: { ...structuredClone(fallback), ...parsed },
      recoveredFromCorruption: false,
    };
  } catch (err) {
    const corruptBackup = `${filePath}.corrupt.${Date.now()}.bak`;
    try {
      fs.copyFileSync(filePath, corruptBackup);
    } catch {}
    console.warn(`[AppDataStore] Corrupt JSON backed up to ${corruptBackup}:`, err);
    return {
      data: structuredClone(fallback),
      recoveredFromCorruption: true,
      backupPath: corruptBackup,
    };
  }
}

export function generateSecureCompanionToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function resolveCompanionToken(dataDir?: string, storedToken?: string): string {
  const envToken = process.env.OMNIDESK_COMPANION_TOKEN?.trim();
  if (envToken && !LEGACY_INSECURE_TOKENS.has(envToken)) {
    return envToken;
  }

  if (dataDir) {
    const secretPath = path.join(dataDir, 'companion.secret');
    try {
      if (fs.existsSync(secretPath)) {
        const fileToken = fs.readFileSync(secretPath, 'utf-8').trim();
        if (fileToken && !LEGACY_INSECURE_TOKENS.has(fileToken)) {
          return fileToken;
        }
      }
    } catch {
      // Ignore read errors and fall through safely
    }
  }

  const candidate = storedToken?.trim();
  if (candidate && !LEGACY_INSECURE_TOKENS.has(candidate) && candidate.length >= 16) {
    return candidate;
  }

  return '';
}

export function maskSecretToken(token?: string | null): string {
  if (!token) return 'Not configured';
  if (token.length <= 8) return '********';
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

export function isLegacyDefaultToken(token?: string | null): boolean {
  if (!token) return true;
  return LEGACY_INSECURE_TOKENS.has(token.trim());
}

/**
 * First-run companion token bootstrap: returns any valid configured token/secret,
 * or generates a fresh 48-char cryptographic random secret in companion.secret (unless explicitly revoked).
 */
export function ensureOrCreateCompanionSecret(
  dataDir: string,
  storedToken?: string,
  explicitRevoked: boolean = false
): { token: string; generated: boolean } {
  const existing = resolveCompanionToken(dataDir, storedToken);
  if (existing) {
    // Ensure secret file is synchronized on disk if loaded from storedToken/env
    const secretPath = path.join(dataDir, 'companion.secret');
    try {
      if (!fs.existsSync(secretPath) || fs.readFileSync(secretPath, 'utf-8').trim() !== existing) {
        ensureDirExists(dataDir);
        fs.writeFileSync(secretPath, existing, { encoding: 'utf-8', mode: 0o600 });
      }
    } catch {}
    return { token: existing, generated: false };
  }

  if (explicitRevoked) {
    return { token: '', generated: false };
  }

  const generated = generateSecureCompanionToken();
  const secretPath = path.join(dataDir, 'companion.secret');
  try {
    ensureDirExists(dataDir);
    fs.writeFileSync(secretPath, generated, { encoding: 'utf-8', mode: 0o600 });
  } catch (err) {
    console.warn('[AppDataStore] Could not write companion.secret:', err);
  }
  return { token: generated, generated: true };
}

export function normalizeLlamaPort(rawPort: unknown, fallback = 8089): number {
  const num = Number(rawPort);
  if (!Number.isInteger(num) || num < 1024 || num > 65535) {
    return fallback;
  }
  return num;
}

export function validateSearxngUrl(rawUrl?: string | null): {
  valid: boolean;
  normalizedUrl: string;
  reason?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: true, normalizedUrl: '' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: '', reason: 'Enter a valid http:// or https:// SearXNG URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, normalizedUrl: '', reason: 'SearXNG URL must use http:// or https://.' };
  }
  return { valid: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
}

export function isCompatibleBinaryForPlatform(filePath: string, plat: NodeJS.Platform = process.platform): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 64) return false;
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(4);
    fs.readSync(fd, hdr, 0, 4, 0);
    fs.closeSync(fd);
    if (plat === 'win32') {
      // PE executable starts with 'MZ' (0x4D 0x5A)
      return hdr[0] === 0x4d && hdr[1] === 0x5a;
    }
    if (plat === 'linux') {
      // ELF binary starts with 0x7F 'E' 'L' 'F'
      return hdr[0] === 0x7f && hdr[1] === 0x45 && hdr[2] === 0x4c && hdr[3] === 0x46;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Discovers the local llama-server executable for the current operating system without
 * requiring manual env vars or Windows binaries inside a Linux sandbox.
 */
export function discoverLlamaBinaryOnHost(options?: {
  customPath?: string;
  appRoot?: string;
  platform?: NodeJS.Platform;
}): string | null {
  const plat = options?.platform || process.platform;
  const custom = options?.customPath?.trim();
  if (custom && isCompatibleBinaryForPlatform(custom, plat)) {
    return path.resolve(custom);
  }

  const envPath = process.env.LLAMA_SERVER_PATH?.trim();
  if (envPath && isCompatibleBinaryForPlatform(envPath, plat)) {
    return path.resolve(envPath);
  }

  const isWindows = plat === 'win32';
  const root = options?.appRoot || process.cwd();
  const binaryNames = isWindows ? ['llama-server.exe', 'server.exe'] : ['llama-server', 'server'];

  const windowsCommonDirs = isWindows
    ? [
        path.join(root, 'bin'),
        path.join(root),
        path.join(process.env.LOCALAPPDATA || '', 'llama.cpp'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'llama.cpp'),
        path.join(os.homedir(), 'llama.cpp'),
        path.join(os.homedir(), 'Desktop'),
        path.join(os.homedir(), 'Downloads'),
        path.join(os.homedir(), 'Desktop', 'llama.cpp'),
        path.join(os.homedir(), 'Downloads', 'llama.cpp'),
        'C:\\llama.cpp',
        'C:\\llama.cpp\\build\\bin\\Release',
        'C:\\Program Files\\llama.cpp',
      ]
    : ['/usr/local/bin', '/usr/bin', '/opt/llama.cpp', '/usr/local/llama.cpp'];

  const searchDirs = [
    path.join(root, 'bin', 'llama-b12125'),
    path.join(root, 'bin'),
    ...windowsCommonDirs,
    ...(process.env.PATH || '').split(path.delimiter),
    root,
  ].filter(Boolean);

  for (const dir of searchDirs) {
    for (const bin of binaryNames) {
      const fullPath = path.resolve(dir, bin);
      if (isCompatibleBinaryForPlatform(fullPath, plat)) {
        return fullPath;
      }
    }
  }
  return null;
}

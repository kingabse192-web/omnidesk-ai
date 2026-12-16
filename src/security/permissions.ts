/**
 * OmniDesk AI - Permissions & Security Engine
 * Enforces zero-trust execution policies, granular tool approvals, and audit logging.
 */

export type PermissionDomain =
  | 'screen'
  | 'mouse'
  | 'keyboard'
  | 'file_read'
  | 'file_write'
  | 'terminal'
  | 'browser'
  | 'clipboard'
  | 'app_launch'
  | 'none';

export type PermissionPolicy = 'ask_every_time' | 'allow_session' | 'deny';

export interface PermissionSettings {
  screen: PermissionPolicy;
  mouse: PermissionPolicy;
  keyboard: PermissionPolicy;
  file_read: PermissionPolicy;
  file_write: PermissionPolicy;
  terminal: PermissionPolicy;
  browser: PermissionPolicy;
  clipboard: PermissionPolicy;
  app_launch: PermissionPolicy;
}

export const DEFAULT_PERMISSION_SETTINGS: PermissionSettings = {
  screen: 'ask_every_time',
  mouse: 'ask_every_time',
  keyboard: 'ask_every_time',
  file_read: 'allow_session', // Safe read-only within workspace
  file_write: 'ask_every_time',
  terminal: 'ask_every_time',
  browser: 'allow_session',
  clipboard: 'ask_every_time',
  app_launch: 'ask_every_time',
};

export interface SecurityEvaluation {
  allowed: boolean;
  requiresUserApproval: boolean;
  isSensitive: boolean;
  reason: string;
}

const DANGEROUS_COMMAND_PATTERNS = [
  /\brm\s+-[rf]{1,2}\s+[\/~]/i,
  /\bformat\s+[a-z]:/i,
  /\bmkfs/i,
  /\bdd\s+if=/i,
  /\bchmod\s+(-R\s+)?777/i,
  /\bchown\s+-R/i,
  /:()\s*\{\s*:\|:&\s*\};:/, // fork bomb
  />\s*\/dev\/sd[a-z]/,
  /\bpowershell.*-encodedcommand/i,
  /\bcurl.*\|\s*(bash|sh)/i,
  /\bwget.*\|\s*(bash|sh)/i,
];

const PROTECTED_SYSTEM_PATHS = [
  /^\/etc(\/|$)/i,
  /^\/usr(\/|$)/i,
  /^\/bin(\/|$)/i,
  /^\/sbin(\/|$)/i,
  /^\/boot(\/|$)/i,
  /^[a-z]:\/windows(\/|$)/i,
  /^[a-z]:\/program files(\/|$)/i,
  /^[a-z]:\/system32(\/|$)/i,
  /^[a-z]:\/windows\/system32(\/|$)/i,
];

/**
 * Validates whether a command contains dangerous destructive patterns.
 */
export function isDangerousCommand(cmd: string): { dangerous: boolean; pattern?: string } {
  for (const pattern of DANGEROUS_COMMAND_PATTERNS) {
    if (pattern.test(cmd)) {
      return { dangerous: true, pattern: pattern.toString() };
    }
  }
  return { dangerous: false };
}

/**
 * Validates whether a file path touches protected system locations.
 */
export function isProtectedPath(pathStr: string): boolean {
  const normalized = pathStr.trim().replace(/\\/g, '/');
  for (const pattern of PROTECTED_SYSTEM_PATHS) {
    if (pattern.test(normalized)) {
      return true;
    }
  }
  return false;
}

export type OperationMode = 'copilot' | 'assistant' | 'autonomous';

/**
 * Evaluates whether a requested action can execute automatically, needs user approval, or is denied.
 */
export function evaluateActionPermission(
  domain: PermissionDomain,
  toolName: string,
  parameters: Record<string, unknown>,
  settings: PermissionSettings = DEFAULT_PERMISSION_SETTINGS,
  operationMode: OperationMode = 'assistant',
  sessionGrants: Record<string, boolean> = {}
): SecurityEvaluation {
  if (domain === 'none') {
    return {
      allowed: true,
      requiresUserApproval: false,
      isSensitive: false,
      reason: 'Lifecycle or informational action requires no special system permission.',
    };
  }

  // If session permission was explicitly granted by the user for this domain
  const hasSessionGrant = Boolean(sessionGrants[domain]);

  // Mode-based policy overrides:
  // 1. Copilot mode: Strict 100% human-in-the-loop. Every action requires approval.
  if (operationMode === 'copilot') {
    // Dangerous commands are still outright blocked
    if (domain === 'terminal' || toolName.includes('terminal')) {
      const cmd = String(parameters.command || '');
      const check = isDangerousCommand(cmd);
      if (check.dangerous) {
        return {
          allowed: false,
          requiresUserApproval: false,
          isSensitive: true,
          reason: `Blocked potentially destructive terminal pattern (${check.pattern}).`,
        };
      }
    }
    return {
      allowed: true,
      requiresUserApproval: true,
      isSensitive: true,
      reason: '[Copilot Mode] Operator manual confirmation required before executing step.',
    };
  }

  const policy = settings[domain as keyof PermissionSettings] || 'ask_every_time';

  // 1. Explicit denial by policy
  if (policy === 'deny') {
    return {
      allowed: false,
      requiresUserApproval: false,
      isSensitive: false,
      reason: `Execution blocked: Domain '${domain}' is set to Deny in security settings.`,
    };
  }

  // Check if session permission was previously authorized by the user for this domain
  if (hasSessionGrant) {
    // Dangerous terminal commands and protected paths still block even with session grant
    if (domain === 'terminal' || toolName.includes('terminal')) {
      const cmd = String(parameters.command || '');
      const check = isDangerousCommand(cmd);
      if (check.dangerous) {
        return {
          allowed: false,
          requiresUserApproval: false,
          isSensitive: true,
          reason: `Blocked potentially destructive terminal pattern (${check.pattern}).`,
        };
      }
    }
    if (domain === 'file_write' || toolName.includes('write') || toolName.includes('delete')) {
      const targetPath = String(parameters.path || '');
      if (isProtectedPath(targetPath)) {
        return {
          allowed: false,
          requiresUserApproval: false,
          isSensitive: true,
          reason: `Access denied: Path '${targetPath}' is a protected operating system location.`,
        };
      }
    }
    return {
      allowed: true,
      requiresUserApproval: false,
      isSensitive: false,
      reason: `Authorized under active session grant for domain '${domain}'.`,
    };
  }

  // 2. Sensitive checks for Terminal commands
  if (domain === 'terminal' || toolName.includes('terminal')) {
    const cmd = String(parameters.command || '');
    const check = isDangerousCommand(cmd);
    if (check.dangerous) {
      return {
        allowed: false,
        requiresUserApproval: false,
        isSensitive: true,
        reason: `Blocked potentially destructive terminal pattern (${check.pattern}).`,
      };
    }
    // Terminal always requires user approval unless user explicitly overrides
    if (policy === 'ask_every_time' && operationMode !== 'autonomous') {
      return {
        allowed: true,
        requiresUserApproval: true,
        isSensitive: true,
        reason: 'Terminal commands require explicit operator authorization.',
      };
    }
  }

  // 3. Sensitive checks for File Operations
  if (domain === 'file_write' || toolName.includes('write') || toolName.includes('delete')) {
    const targetPath = String(parameters.path || '');
    if (isProtectedPath(targetPath)) {
      return {
        allowed: false,
        requiresUserApproval: false,
        isSensitive: true,
        reason: `Access denied: Path '${targetPath}' is a protected operating system location.`,
      };
    }
    if (toolName.includes('delete') && operationMode !== 'autonomous') {
      return {
        allowed: true,
        requiresUserApproval: true,
        isSensitive: true,
        reason: 'File deletion is a high-impact operation requiring explicit confirmation.',
      };
    }
  }

  // 4. Autonomous Mode: Continuous execution of authorized plan for non-dangerous operations
  if (operationMode === 'autonomous') {
    return {
      allowed: true,
      requiresUserApproval: false,
      isSensitive: false,
      reason: '[Autonomous Mode] Continuous execution active under authorized plan.',
    };
  }

  // 4. Screen observation
  if (domain === 'screen') {
    if (policy === 'ask_every_time') {
      return {
        allowed: true,
        requiresUserApproval: true,
        isSensitive: true,
        reason: 'Workstation screen observation requires user permission.',
      };
    }
  }

  // 5. Mouse & Keyboard Interaction
  if (domain === 'mouse' || domain === 'keyboard') {
    if (policy === 'ask_every_time') {
      return {
        allowed: true,
        requiresUserApproval: true,
        isSensitive: true,
        reason: 'Physical desktop interaction (mouse/keyboard) requires authorization.',
      };
    }
  }


  // Session allowed
  if (policy === 'allow_session') {
    return {
      allowed: true,
      requiresUserApproval: false,
      isSensitive: false,
      reason: 'Allowed for active session under current permission profile.',
    };
  }

  return {
    allowed: true,
    requiresUserApproval: true,
    isSensitive: false,
    reason: 'Requires operator confirmation.',
  };
}

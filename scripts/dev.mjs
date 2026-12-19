#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IS_WINDOWS = process.platform === 'win32';
const CLEANUP_ONLY = process.argv.includes('--cleanup-only');
const TURBO_ARGS = ['run', 'dev', '--concurrency=24'];
const SHUTDOWN_GRACE_MS = 3_000;

// Commands that belong to this repository's dev watchers or servers. We only
// terminate processes whose command line points into this workspace, so
// unrelated Node processes on the machine are left alone.
const DEV_PATTERNS = [
  /\bturbo(?:\.exe)?\b.*\brun\s+dev\b/i,
  /\bnest(?:\.js)?\b.*\bstart\b.*--watch\b/i,
  /typescript[\\/]bin[\\/]tsc\b.*--watch\b/i,
  /\btsx\b.*\bwatch\b/i,
  /\bnext\b.*\bdev\b/i,
  /\bnext-server\b/i,
  /[\\/]next[\\/]dist[\\/]server[\\/]lib[\\/]start-server\.js\b/i,
  /[\\/]apps[\\/]api[\\/]dist[\\/]main(?:\.js)?\b/i,
  /[\\/]apps[\\/][^\\/]+[\\/]src[\\/]main\.ts\b/i,
  /\bsrc[\\/]main\.ts\b/i,
  /\btsx[\\/]dist[\\/]preflight\.cjs\b/i,
  /\btsx[\\/]dist[\\/]loader\.mjs\b/i,
];

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function listWindowsProcesses() {
  const command = [
    '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false);',
    '$items = @(Get-CimInstance Win32_Process | ForEach-Object {',
    '[pscustomobject]@{ ProcessId = [int]$_.ProcessId; ParentProcessId = [int]$_.ParentProcessId; Name = [string]$_.Name; CommandLine = [string]$_.CommandLine }',
    '});',
    'ConvertTo-Json -InputObject $items -Compress -Depth 3',
  ].join(' ');

  const output = execFileSync(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
  );
  const parsed = JSON.parse(output || '[]');
  return Array.isArray(parsed) ? parsed : [parsed];
}

function killProcessTree(pid) {
  try {
    execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

function samePath(value) {
  return value.replace(/\//g, '\\').toLowerCase();
}

function isWorkspaceDevProcess(proc, rootPath) {
  if (!proc.CommandLine) return false;
  const commandLine = samePath(proc.CommandLine);
  if (!commandLine.includes(rootPath)) return false;
  return DEV_PATTERNS.some((pattern) => pattern.test(proc.CommandLine));
}

function cleanupStaleDevProcesses({ quiet = false } = {}) {
  if (!IS_WINDOWS) return 0;

  const processes = listWindowsProcesses();
  const byId = new Map(processes.map((proc) => [proc.ProcessId, proc]));
  const rootPath = samePath(ROOT);
  const protectedIds = new Set();

  // Never touch this launcher or its parent chain (pnpm, shell, terminal).
  let current = process.pid;
  while (current && !protectedIds.has(current)) {
    protectedIds.add(current);
    current = byId.get(current)?.ParentProcessId ?? 0;
  }

  const candidates = new Map();
  for (const proc of processes) {
    if (protectedIds.has(proc.ProcessId)) continue;
    if (isWorkspaceDevProcess(proc, rootPath)) candidates.set(proc.ProcessId, proc);
  }

  const roots = [...candidates.values()].filter((proc) => !candidates.has(proc.ParentProcessId));
  if (roots.length === 0) {
    if (!quiet && CLEANUP_ONLY) console.log('[dev] No stale Mintiny dev processes found.');
    return 0;
  }

  let killed = 0;
  for (const proc of roots) {
    if (killProcessTree(proc.ProcessId)) killed += 1;
  }

  if (killed > 0) {
    sleepSync(250);
    if (!quiet) {
      console.log(
        `[dev] Cleaned up ${killed} stale Mintiny dev process tree${killed === 1 ? '' : 's'}.`,
      );
    }
  }
  return killed;
}

function resolveTurbo() {
  const rootRequire = createRequire(import.meta.url);
  const turboRequire = createRequire(rootRequire.resolve('turbo/package.json'));
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const arch = process.arch === 'x64' ? '64' : process.arch;
  const extension = process.platform === 'win32' ? '.exe' : '';
  const binaryCandidates = [
    `@turbo/${platform}-${arch}/bin/turbo${extension}`,
    `turbo-${platform}-${arch}/bin/turbo${extension}`,
  ];

  for (const candidate of binaryCandidates) {
    try {
      return { command: turboRequire.resolve(candidate), args: [] };
    } catch {
      // Try the next install layout.
    }
  }

  return {
    command: process.execPath,
    args: [rootRequire.resolve('turbo/bin/turbo')],
  };
}

function runDev() {
  cleanupStaleDevProcesses();
  if (CLEANUP_ONLY) return;

  const turbo = resolveTurbo();
  const child = spawn(turbo.command, [...turbo.args, ...TURBO_ARGS], {
    cwd: ROOT,
    env: process.env,
    stdio: 'inherit',
    windowsHide: false,
  });

  let receivedSignal = null;
  let shutdownTimer = null;
  let childExited = false;

  const killEverything = () => {
    if (!childExited && child.pid) killProcessTree(child.pid);
    cleanupStaleDevProcesses({ quiet: true });
  };

  const forceStop = () => {
    if (shutdownTimer) {
      clearTimeout(shutdownTimer);
      shutdownTimer = null;
    }
    killEverything();
    process.exit(receivedSignal === 'SIGTERM' ? 143 : 130);
  };

  const handleSignal = (signal) => {
    if (receivedSignal) {
      forceStop();
      return;
    }
    receivedSignal = signal;
    // Native turbo sees the same Ctrl+C and stops its tasks. If anything
    // survives the grace period, tear the entire tree down ourselves.
    shutdownTimer = setTimeout(forceStop, SHUTDOWN_GRACE_MS);
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));

  process.on('exit', () => {
    if (shutdownTimer) clearTimeout(shutdownTimer);
    if (!childExited && child.pid) killProcessTree(child.pid);
  });

  child.on('error', (error) => {
    console.error('[dev] Failed to start Turborepo:', error.message);
    cleanupStaleDevProcesses({ quiet: true });
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    childExited = true;
    if (shutdownTimer) {
      clearTimeout(shutdownTimer);
      shutdownTimer = null;
    }
    // Watchers spawned below turbo can outlive their parent on Windows.
    cleanupStaleDevProcesses({ quiet: true });
    if (receivedSignal) {
      process.exit(receivedSignal === 'SIGTERM' ? 143 : 130);
    }
    process.exit(signal ? 1 : (code ?? 0));
  });
}

runDev();

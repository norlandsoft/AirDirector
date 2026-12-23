import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type {
  AgentCliProbeResult,
  AgentCliProfile,
  AgentCliProvider,
  AgentCliRunResult,
} from '@airdirector/shared';

const MAX_OUTPUT_BYTES = 1024 * 1024; // 1 MiB per stream
const PROBE_TIMEOUT_MS = 5000;

const FALLBACK_EXECUTABLES: Record<AgentCliProvider, string[]> = {
  dsh: ['dsh'],
  antigravity: ['agy', 'antigravity'],
  gemini: ['gemini'],
  codex: ['codex'],
};

function buildAugmentedPath(envPath?: string): string {
  const home = os.homedir();
  const extraDirs = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.asdf', 'shims'),
    path.join(home, '.bun', 'bin'),
  ];
  const existing = (envPath ?? '').split(path.delimiter).filter(Boolean);
  const merged = [...existing];
  for (const dir of extraDirs) {
    if (!merged.includes(dir)) {
      merged.push(dir);
    }
  }
  return merged.join(path.delimiter);
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveCliExecutable(
  executable: string,
  provider?: AgentCliProvider,
  envPath: string | undefined = process.env.PATH
): string | null {
  const trimmed = executable.trim();
  if (!trimmed) return null;

  // Explicit path (absolute or relative with path separator)
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    const expanded = trimmed.startsWith('~/')
      ? path.join(os.homedir(), trimmed.slice(2))
      : trimmed;
    const resolved = path.resolve(expanded);
    return isExecutableFile(resolved) ? resolved : null;
  }

  const searchDirs = buildAugmentedPath(envPath).split(path.delimiter).filter(Boolean);
  const candidates = [trimmed];
  if (provider) {
    for (const alt of FALLBACK_EXECUTABLES[provider]) {
      if (!candidates.includes(alt)) {
        candidates.push(alt);
      }
    }
  }

  for (const candidate of candidates) {
    for (const dir of searchDirs) {
      const full = path.join(dir, candidate);
      if (isExecutableFile(full)) {
        return full;
      }
    }
  }
  return null;
}

export function buildCliInvocation(
  profile: AgentCliProfile,
  prompt: string
): { args: string[]; stdinText: string | null } {
  const rawArgs = profile.args.filter((arg) => arg.length > 0);
  if (profile.promptMode === 'stdin') {
    return {
      args: rawArgs,
      stdinText: prompt,
    };
  }

  let replaced = false;
  const args = rawArgs.map((arg) => {
    if (arg.includes('{{prompt}}')) {
      replaced = true;
      return arg.replaceAll('{{prompt}}', prompt);
    }
    return arg;
  });
  if (!replaced) {
    args.push(prompt);
  }
  return { args, stdinText: null };
}

function formatCommandPreview(executable: string, args: string[], promptMode: 'stdin' | 'arg'): string {
  const safeArgs = args.map((a) => {
    if (a.length > 80) {
      return `"${a.slice(0, 77)}..."`;
    }
    return /\s/.test(a) ? `"${a}"` : a;
  });
  const base = [executable, ...safeArgs].join(' ');
  return promptMode === 'stdin' ? `${base} < stdin` : base;
}

function appendBounded(current: string, chunk: Buffer, limitBytes: number): string {
  if (Buffer.byteLength(current, 'utf8') >= limitBytes) {
    return current;
  }
  const text = chunk.toString('utf8');
  const next = current + text;
  if (Buffer.byteLength(next, 'utf8') <= limitBytes) {
    return next;
  }
  return `${next.slice(0, Math.max(0, limitBytes - 64))}\n...[output truncated]`;
}

export class AgentCliRunner {
  private readonly activeRuns = new Map<string, { child: ChildProcess; cancelled: boolean }>();

  async probe(profile: AgentCliProfile): Promise<AgentCliProbeResult> {
    const started = Date.now();
    const checkedAt = new Date().toISOString();
    const resolvedPath = resolveCliExecutable(profile.executable, profile.id);

    if (!resolvedPath) {
      return {
        agentId: profile.id,
        available: false,
        resolvedPath: null,
        version: null,
        latencyMs: Date.now() - started,
        message: `未在系统 PATH 中找到可执行命令 "${profile.executable}"`,
        checkedAt,
      };
    }

    return new Promise<AgentCliProbeResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (available: boolean, version: string | null, message: string): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          agentId: profile.id,
          available,
          resolvedPath,
          version,
          latencyMs: Date.now() - started,
          message,
          checkedAt,
        });
      };

      const env = {
        ...process.env,
        PATH: buildAugmentedPath(process.env.PATH),
      };

      let child: ChildProcess;
      try {
        child = spawn(resolvedPath, ['--version'], {
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env,
        });
      } catch (err) {
        finish(false, null, err instanceof Error ? err.message : String(err));
        return;
      }

      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        finish(true, null, '已找到可执行文件（--version 探测超时）');
      }, PROBE_TIMEOUT_MS);

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout = appendBounded(stdout, chunk, 16 * 1024);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = appendBounded(stderr, chunk, 16 * 1024);
      });
      child.on('error', (err) => {
        finish(false, null, err.message);
      });
      child.on('close', (code) => {
        const firstLine = (stdout.trim() || stderr.trim()).split(/\r?\n/)[0]?.trim() || null;
        if (code === 0) {
          finish(true, firstLine, firstLine ? `已就绪 (${firstLine})` : '已就绪');
        } else {
          finish(true, firstLine, '已找到可执行文件，但 --version 返回非零退出码');
        }
      });
    });
  }

  async run(
    profile: AgentCliProfile,
    options: {
      runId?: string;
      prompt: string;
      cwd: string;
      timeoutSec?: number;
    }
  ): Promise<AgentCliRunResult> {
    const runId = options.runId?.trim() || `cli-${crypto.randomUUID().slice(0, 8)}`;
    const started = Date.now();
    const resolvedCwd = path.resolve(options.cwd);
    const { args, stdinText } = buildCliInvocation(profile, options.prompt);
    const commandPreview = formatCommandPreview(profile.executable, args, profile.promptMode);

    if (!profile.enabled) {
      return {
        runId,
        agentId: profile.id,
        ok: false,
        cancelled: false,
        timedOut: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        durationMs: Date.now() - started,
        cwd: resolvedCwd,
        commandPreview,
        error: `${profile.name} 当前已禁用，请先在智能体设置中启用。`,
      };
    }

    if (!fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
      return {
        runId,
        agentId: profile.id,
        ok: false,
        cancelled: false,
        timedOut: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        durationMs: Date.now() - started,
        cwd: resolvedCwd,
        commandPreview,
        error: `工作目录不存在: ${resolvedCwd}`,
      };
    }

    const resolvedBin = resolveCliExecutable(profile.executable, profile.id);
    if (!resolvedBin) {
      return {
        runId,
        agentId: profile.id,
        ok: false,
        cancelled: false,
        timedOut: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        durationMs: Date.now() - started,
        cwd: resolvedCwd,
        commandPreview,
        error: `未找到可执行命令 "${profile.executable}"，请检查安装状态或在设置中填写完整路径。`,
      };
    }

    const timeoutMs = Math.max(5, options.timeoutSec ?? profile.timeoutSec) * 1000;

    return new Promise<AgentCliRunResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const env = {
        ...process.env,
        PATH: buildAugmentedPath(process.env.PATH),
      };

      let child: ChildProcess;
      try {
        child = spawn(resolvedBin, args, {
          shell: false,
          cwd: resolvedCwd,
          stdio: ['pipe', 'pipe', 'pipe'],
          env,
        });
      } catch (err) {
        resolve({
          runId,
          agentId: profile.id,
          ok: false,
          cancelled: false,
          timedOut: false,
          exitCode: null,
          stdout: '',
          stderr: '',
          durationMs: Date.now() - started,
          cwd: resolvedCwd,
          commandPreview,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }

      const entry = { child, cancelled: false };
      this.activeRuns.set(runId, entry);

      const finish = (exitCode: number | null, error?: string): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeRuns.delete(runId);
        const cancelled = entry.cancelled;
        const ok = !cancelled && !timedOut && exitCode === 0 && !error;
        resolve({
          runId,
          agentId: profile.id,
          ok,
          cancelled,
          timedOut,
          exitCode,
          stdout,
          stderr,
          durationMs: Date.now() - started,
          cwd: resolvedCwd,
          commandPreview,
          ...(error ? { error } : {}),
        });
      };

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGTERM');
          setTimeout(() => {
            if (!settled) {
              try {
                child.kill('SIGKILL');
              } catch {
                // ignore
              }
            }
          }, 2000);
        } catch {
          // ignore
        }
      }, timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout = appendBounded(stdout, chunk, MAX_OUTPUT_BYTES);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = appendBounded(stderr, chunk, MAX_OUTPUT_BYTES);
      });

      child.on('error', (err) => {
        finish(null, err.message);
      });

      child.on('close', (code) => {
        if (entry.cancelled) {
          finish(code, '任务已手动中断');
        } else if (timedOut) {
          finish(code, `执行超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`);
        } else if (code !== 0) {
          finish(code, `进程异常退出（exit code ${code ?? 'unknown'}）`);
        } else {
          finish(code);
        }
      });

      if (child.stdin) {
        child.stdin.on('error', () => {
          // Ignore EPIPE when child exits before consuming stdin
        });
        if (stdinText !== null) {
          child.stdin.write(stdinText);
        }
        child.stdin.end();
      }
    });
  }

  cancel(runId: string): boolean {
    const entry = this.activeRuns.get(runId);
    if (!entry) return false;
    entry.cancelled = true;
    try {
      entry.child.kill('SIGTERM');
    } catch {
      return false;
    }
    return true;
  }

  cancelAll(): void {
    for (const runId of this.activeRuns.keys()) {
      this.cancel(runId);
    }
  }
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  PRESET_AGENT_CLI_MODELS,
  extractModelIdEffortSuffix,
  type AgentCliInstallResult,
  type AgentCliModelOption,
  type AgentCliModelsResult,
  type AgentCliProbeResult,
  type AgentCliProfile,
  type AgentCliProvider,
  type AgentCliReasoningEffort,
  type AgentCliRunResult,
} from '@airdirector/shared';

const MAX_OUTPUT_BYTES = 1024 * 1024; // 1 MiB per stream
const PROBE_TIMEOUT_MS = 5000;
const LIST_MODELS_TIMEOUT_MS = 15_000;
const INSTALL_TIMEOUT_MS = 600_000; // 10 min for large CLI packages (~110MB)

function resolveMacSystemProxyEnv(baseEnv: NodeJS.ProcessEnv): Record<string, string> {
  if (process.platform !== 'darwin') return {};
  const hasHttp = Boolean(baseEnv.http_proxy || baseEnv.HTTP_PROXY);
  const hasHttps = Boolean(baseEnv.https_proxy || baseEnv.HTTPS_PROXY);
  const hasAll = Boolean(baseEnv.all_proxy || baseEnv.ALL_PROXY);
  if (hasHttp && hasHttps) return {};

  try {
    const out = execFileSync('/usr/sbin/scutil', ['--proxy'], {
      encoding: 'utf8',
      timeout: 2000,
    });
    const getVal = (key: string): string | null => {
      const m = out.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'm'));
      return m ? m[1].trim() : null;
    };

    const injected: Record<string, string> = {};
    if (!hasHttp && getVal('HTTPEnable') === '1') {
      const host = getVal('HTTPProxy');
      const port = getVal('HTTPPort');
      if (host && port) {
        const url = `http://${host}:${port}`;
        injected.http_proxy = url;
        injected.HTTP_PROXY = url;
      }
    }
    if (!hasHttps && getVal('HTTPSEnable') === '1') {
      const host = getVal('HTTPSProxy');
      const port = getVal('HTTPSPort');
      if (host && port) {
        const url = `http://${host}:${port}`;
        injected.https_proxy = url;
        injected.HTTPS_PROXY = url;
      }
    }
    if (!hasAll && getVal('SOCKSEnable') === '1') {
      const host = getVal('SOCKSProxy');
      const port = getVal('SOCKSPort');
      if (host && port) {
        const url = `socks5://${host}:${port}`;
        injected.all_proxy = url;
        injected.ALL_PROXY = url;
      }
    }
    return injected;
  } catch {
    return {};
  }
}

const FALLBACK_EXECUTABLES: Record<AgentCliProvider, string[]> = {
  dsh: ['dsh'],
  antigravity: ['agy', 'antigravity'],
  codex: ['codex'],
};

function getOfficialStandardPaths(provider: AgentCliProvider): string[] {
  const home = os.homedir();
  switch (provider) {
    case 'dsh':
      return [
        '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
        path.join(home, 'Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'),
        '/usr/local/bin/dsh',
        '/opt/homebrew/bin/dsh',
      ];
    case 'antigravity':
      return [
        path.join(home, '.antigravity/bin/agy'),
        path.join(home, '.local/bin/agy'),
        '/opt/homebrew/bin/agy',
        '/usr/local/bin/agy',
        path.join(home, '.gemini/antigravity/bin/agy'),
      ];
    case 'codex':
      return [
        '/opt/homebrew/bin/codex',
        '/usr/local/bin/codex',
        path.join(home, '.npm-global/bin/codex'),
        path.join(home, 'Library/pnpm/codex'),
        path.join(home, '.local/share/pnpm/codex'),
        path.join(home, '.volta/bin/codex'),
        path.join(home, '.local/bin/codex'),
      ];
  }
}

function collectVersionManagerBinDirs(): string[] {
  const home = os.homedir();
  const dirs: string[] = [];

  // nvm: ~/.nvm/versions/node/<ver>/bin (newest first)
  const nvmDir = path.join(home, '.nvm/versions/node');
  try {
    if (fs.existsSync(nvmDir)) {
      const entries = fs
        .readdirSync(nvmDir)
        .filter((name) => name.startsWith('v'))
        .sort()
        .reverse();
      for (const ver of entries) {
        dirs.push(path.join(nvmDir, ver, 'bin'));
      }
    }
  } catch {
    // ignore
  }

  // fnm: ~/.local/share/fnm/node-versions/<ver>/installation/bin or ~/.fnm/node-versions
  for (const base of [
    path.join(home, '.local/share/fnm/node-versions'),
    path.join(home, '.fnm/node-versions'),
  ]) {
    try {
      if (fs.existsSync(base)) {
        const entries = fs.readdirSync(base).sort().reverse();
        for (const ver of entries) {
          dirs.push(path.join(base, ver, 'installation/bin'));
        }
      }
    } catch {
      // ignore
    }
  }

  return dirs;
}

function buildAugmentedPath(envPath?: string): string {
  const home = os.homedir();
  const extraDirs = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    path.join(home, '.antigravity/bin'),
    path.join(home, '.local/bin'),
    path.join(home, '.npm-global/bin'),
    path.join(home, 'Library/pnpm'),
    path.join(home, '.local/share/pnpm'),
    path.join(home, '.volta/bin'),
    path.join(home, '.asdf/shims'),
    path.join(home, '.bun/bin'),
    ...collectVersionManagerBinDirs(),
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

  // Probe official standard installation paths (e.g. macOS .app bundles, ~/.antigravity/bin)
  if (provider) {
    for (const stdPath of getOfficialStandardPaths(provider)) {
      if (isExecutableFile(stdPath)) {
        return stdPath;
      }
    }
  }

  return null;
}

function hasCliFlag(args: string[], names: string[]): boolean {
  return args.some((arg) =>
    names.some((name) => arg === name || arg.startsWith(`${name}=`))
  );
}

export function buildDshRuntimePatchYaml(
  profile: Pick<AgentCliProfile, 'authMode' | 'defaultModel' | 'reasoningEffort'>
): string | null {
  const defaultModel = (profile.defaultModel ?? '').trim();
  const effort = (profile.reasoningEffort ?? '').trim();
  const isDesktopAccount = profile.authMode === 'desktop_account';

  if (!isDesktopAccount && !defaultModel && !effort) {
    return null;
  }

  const lines: string[] = [
    '# Auto-generated by AirDirector for DeepSeek (dsh) runtime configuration.',
  ];

  if (isDesktopAccount) {
    lines.push(
      '- id: credentials',
      '  disabled: false',
      '- id: authorization',
      '  disabled: false',
      '- id: deepseek-account',
      '  disabled: false'
    );
  }

  const provider = isDesktopAccount ? 'deepseek-account' : 'deepseek-official';
  const model = defaultModel || 'deepseek-flash';
  lines.push(
    '- id: agent-default-model',
    '  config:',
    `    provider: ${JSON.stringify(provider)}`,
    `    model: ${JSON.stringify(model)}`
  );

  if (effort === 'none') {
    lines.push('    reasoningEffort: null');
  } else if (effort) {
    const normalized = effort === 'max' ? 'xhigh' : effort;
    lines.push(`    reasoningEffort: ${JSON.stringify(normalized)}`);
  }

  lines.push('');
  return lines.join('\n');
}

const CANONICAL_EFFORT_ORDER: readonly AgentCliReasoningEffort[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

const LABEL_EFFORT_SUFFIX_RE = /\s*\((none|minimal|low|medium|high|xhigh|max)\)\s*$/i;

export function parseAgyModelsOutput(raw: string): AgentCliModelOption[] {
  const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
  const seenIds = new Set<string>();
  const rawEntries: Array<{ id: string; label: string }> = [];

  for (const rawLine of raw.split('\n')) {
    // Strip terminal spinner segments separated by carriage returns
    const afterCr = rawLine.includes('\r')
      ? rawLine.slice(rawLine.lastIndexOf('\r') + 1)
      : rawLine;
    const line = stripAnsi(afterCr).trim();
    if (!line) continue;
    if (/fetching available models/i.test(line)) continue;

    const match = line.match(/^([a-zA-Z0-9][a-zA-Z0-9._:/-]*)(?:\t+| {2,})(.+)$/);
    if (!match) continue;
    const id = match[1].trim();
    const label = match[2].trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    rawEntries.push({ id, label: label || id });
  }

  // Group effort-suffixed variants (e.g. `gemini-4-neon-high` / `Gemini Neon (High)`)
  // into a single base model option with `effortVariants`, avoiding duplication with the
  // thinking-effort selector in Settings.
  const groupedOrder: string[] = [];
  const groupedMap = new Map<
    string,
    {
      id: string;
      label: string;
      effortVariants?: Partial<Record<AgentCliReasoningEffort, string>>;
    }
  >();

  for (const entry of rawEntries) {
    const idEffort = extractModelIdEffortSuffix(entry.id);
    const labelMatch = entry.label.match(LABEL_EFFORT_SUFFIX_RE);
    const labelEffort = labelMatch
      ? (labelMatch[1].toLowerCase() as AgentCliReasoningEffort)
      : null;

    if (idEffort && labelEffort && idEffort === labelEffort) {
      const baseId = entry.id.slice(0, -(idEffort.length + 1));
      const baseLabel = entry.label.replace(LABEL_EFFORT_SUFFIX_RE, '').trim() || baseId;
      let group = groupedMap.get(baseId);
      if (!group) {
        group = { id: baseId, label: baseLabel, effortVariants: {} };
        groupedMap.set(baseId, group);
        groupedOrder.push(baseId);
      }
      if (!group.effortVariants) {
        group.effortVariants = {};
      }
      group.effortVariants[idEffort] = entry.id;
    } else {
      if (!groupedMap.has(entry.id)) {
        groupedMap.set(entry.id, { id: entry.id, label: entry.label });
        groupedOrder.push(entry.id);
      }
    }
  }

  return groupedOrder.map((key) => {
    const item = groupedMap.get(key)!;
    if (!item.effortVariants) {
      return { id: item.id, label: item.label };
    }
    const orderedVariants: Partial<Record<AgentCliReasoningEffort, string>> = {};
    for (const effort of CANONICAL_EFFORT_ORDER) {
      const variantId = item.effortVariants[effort];
      if (variantId) {
        orderedVariants[effort] = variantId;
      }
    }
    return {
      id: item.id,
      label: item.label,
      effortVariants: orderedVariants,
    };
  });
}

export function buildCliInvocation(
  profile: AgentCliProfile,
  prompt: string
): { args: string[]; stdinText: string | null } {
  const baseArgs = profile.args.filter((arg) => arg.length > 0);
  const defaultModel = (profile.defaultModel ?? '').trim();
  const effort = (profile.reasoningEffort ?? '').trim();

  let rawArgs = [...baseArgs];
  if (profile.id === 'antigravity') {
    const injected: string[] = [];
    if (defaultModel && !hasCliFlag(baseArgs, ['--model', '-m'])) {
      injected.push('--model', defaultModel);
    }
    // Avoid passing a duplicate/conflicting --effort when the chosen model ID
    // already encodes an effort suffix (e.g. `gemini-4-neon-medium`).
    const modelEncodesEffort = Boolean(defaultModel && extractModelIdEffortSuffix(defaultModel));
    if (effort && !modelEncodesEffort && !hasCliFlag(baseArgs, ['--effort'])) {
      const normalized = effort === 'minimal' ? 'low' : effort;
      injected.push('--effort', normalized);
    }
    if (injected.length > 0) {
      rawArgs = [...injected, ...baseArgs];
    }
  } else if (profile.id === 'codex') {
    const injected: string[] = [];
    if (defaultModel && !hasCliFlag(baseArgs, ['-m', '--model'])) {
      injected.push('-m', defaultModel);
    }
    const hasEffortOverride = baseArgs.some((arg) =>
      arg.includes('model_reasoning_effort')
    );
    if (effort && !hasEffortOverride) {
      const normalized = effort === 'max' ? 'xhigh' : effort;
      injected.push('-c', `model_reasoning_effort=${JSON.stringify(normalized)}`);
    }
    if (injected.length > 0) {
      if (baseArgs[0] === 'exec') {
        rawArgs = ['exec', ...injected, ...baseArgs.slice(1)];
      } else {
        rawArgs = [...injected, ...baseArgs];
      }
    }
  }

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

      const env: NodeJS.ProcessEnv = {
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

  async listModels(profile: AgentCliProfile): Promise<AgentCliModelsResult> {
    if (profile.id === 'antigravity') {
      const resolvedBin = resolveCliExecutable(profile.executable, 'antigravity');
      if (!resolvedBin) {
        return {
          agentId: 'antigravity',
          models: [...PRESET_AGENT_CLI_MODELS.antigravity],
          source: 'preset',
          message: `未检测到 ${profile.executable}，无法获取可用模型列表`,
        };
      }
      const res = await this.execSimple(resolvedBin, ['models'], LIST_MODELS_TIMEOUT_MS);
      const parsed = parseAgyModelsOutput(res.stdout);
      if (parsed.length > 0) {
        return {
          agentId: 'antigravity',
          models: parsed,
          source: 'cli',
        };
      }
      const errDetail = (res.stderr || res.stdout).trim().split(/\r?\n/)[0] || '';
      return {
        agentId: 'antigravity',
        models: [...PRESET_AGENT_CLI_MODELS.antigravity],
        source: 'preset',
        message: errDetail
          ? `未能从 agy 获取模型列表 (${errDetail})`
          : '未能从 agy 获取模型列表，可手动输入模型 ID',
      };
    }

    return {
      agentId: profile.id,
      models: [...PRESET_AGENT_CLI_MODELS[profile.id]],
      source: 'preset',
    };
  }

  async run(
    profile: AgentCliProfile,
    options: {
      runId?: string;
      prompt: string;
      cwd: string;
      timeoutSec?: number;
      extraEnv?: Record<string, string>;
      extraLeadingArgs?: string[];
    }
  ): Promise<AgentCliRunResult> {
    const runId = options.runId?.trim() || `cli-${crypto.randomUUID().slice(0, 8)}`;
    const started = Date.now();
    const resolvedCwd = path.resolve(options.cwd);
    const inv = buildCliInvocation(profile, options.prompt);
    const args = [...(options.extraLeadingArgs ?? []), ...inv.args];
    const stdinText = inv.stdinText;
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

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ...resolveMacSystemProxyEnv(process.env),
        ...(options.extraEnv ?? {}),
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

  async install(profile: AgentCliProfile): Promise<AgentCliInstallResult> {
    if (profile.id === 'dsh') {
      const existing = await this.probe(profile);
      if (existing.available) {
        return {
          agentId: 'dsh',
          ok: true,
          installedPath: existing.resolvedPath,
          version: existing.version,
          commandPreview: 'probe /Applications/DeepSeek Harness.app',
          stdout: '',
          stderr: '',
          message: `已检测到 DeepSeek (${existing.resolvedPath})`,
        };
      }
      return {
        agentId: 'dsh',
        ok: false,
        installedPath: null,
        version: null,
        commandPreview: '',
        stdout: '',
        stderr: '',
        message:
          'DeepSeek 智能体随 DeepSeek Harness 桌面端分发，未检测到 /Applications/DeepSeek Harness.app，请先安装 DeepSeek Harness 桌面端后点击「检测」。',
      };
    }

    if (profile.id === 'antigravity') {
      const curlBin = resolveCliExecutable('curl');
      const bashBin = resolveCliExecutable('bash');
      const commandPreview = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
      if (!curlBin || !bashBin) {
        return {
          agentId: 'antigravity',
          ok: false,
          installedPath: null,
          version: null,
          commandPreview,
          stdout: '',
          stderr: '',
          message: '系统缺少 curl 或 bash，无法执行官方安装脚本。',
        };
      }

      const tmpScript = path.join(
        os.tmpdir(),
        `airdirector-install-agy-${crypto.randomUUID().slice(0, 8)}.sh`
      );
      try {
        const dl = await this.execSimple(
          curlBin,
          ['-fsSL', '--connect-timeout', '20', '-o', tmpScript, 'https://antigravity.google/cli/install.sh'],
          60_000
        );
        if (dl.exitCode !== 0) {
          return {
            agentId: 'antigravity',
            ok: false,
            installedPath: null,
            version: null,
            commandPreview,
            stdout: dl.stdout,
            stderr: dl.stderr,
            message: `下载 Antigravity 官方安装脚本失败 (exit ${dl.exitCode ?? 'null'})`,
          };
        }

        const run = await this.execSimple(bashBin, [tmpScript], INSTALL_TIMEOUT_MS);
        const probed = await this.probe(profile);
        if (run.exitCode === 0 && probed.available) {
          return {
            agentId: 'antigravity',
            ok: true,
            installedPath: probed.resolvedPath,
            version: probed.version,
            commandPreview,
            stdout: run.stdout,
            stderr: run.stderr,
            message: probed.version
              ? `Antigravity 安装成功 (${probed.version})`
              : 'Antigravity 安装成功',
          };
        }
        return {
          agentId: 'antigravity',
          ok: false,
          installedPath: probed.resolvedPath,
          version: probed.version,
          commandPreview,
          stdout: run.stdout,
          stderr: run.stderr,
          message:
            run.exitCode !== 0
              ? `Antigravity 安装失败 (exit ${run.exitCode ?? 'null'})`
              : '安装脚本已执行，但未在标准目录检测到 agy 命令，请检查安装日志或手动填写路径。',
        };
      } finally {
        try {
          fs.rmSync(tmpScript, { force: true });
        } catch {
          // ignore
        }
      }
    }

    // codex: npm install -g @openai/codex (fallback to pnpm add -g @openai/codex)
    const npmBin = resolveCliExecutable('npm');
    const pnpmBin = npmBin ? null : resolveCliExecutable('pnpm');
    if (!npmBin && !pnpmBin) {
      return {
        agentId: 'codex',
        ok: false,
        installedPath: null,
        version: null,
        commandPreview: 'npm install -g @openai/codex',
        stdout: '',
        stderr: '',
        message: '未检测到 npm 或 pnpm，请先安装 Node.js 后重试一键安装。',
      };
    }

    const bin = npmBin ?? pnpmBin!;
    const args = npmBin
      ? ['install', '-g', '@openai/codex']
      : ['add', '-g', '@openai/codex'];
    const commandPreview = `${npmBin ? 'npm' : 'pnpm'} ${args.join(' ')}`;

    const run = await this.execSimple(bin, args, INSTALL_TIMEOUT_MS);
    const probed = await this.probe(profile);
    if (run.exitCode === 0 && probed.available) {
      return {
        agentId: 'codex',
        ok: true,
        installedPath: probed.resolvedPath,
        version: probed.version,
        commandPreview,
        stdout: run.stdout,
        stderr: run.stderr,
        message: probed.version ? `Codex 安装成功 (${probed.version})` : 'Codex 安装成功',
      };
    }
    return {
      agentId: 'codex',
      ok: false,
      installedPath: probed.resolvedPath,
      version: probed.version,
      commandPreview,
      stdout: run.stdout,
      stderr: run.stderr,
      message:
        run.exitCode !== 0
          ? `Codex 安装失败 (exit ${run.exitCode ?? 'null'})`
          : '安装命令已返回成功，但未在标准目录检测到 codex 命令，请检查 npm 全局 bin 目录。',
    };
  }

  private execSimple(
    executable: string,
    args: string[],
    timeoutMs: number
  ): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (exitCode: number | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ exitCode, stdout, stderr });
      };

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ...resolveMacSystemProxyEnv(process.env),
        PATH: buildAugmentedPath(process.env.PATH),
      };

      let child: ChildProcess;
      try {
        child = spawn(executable, args, {
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env,
        });
      } catch (err) {
        stderr = err instanceof Error ? err.message : String(err);
        finish(null);
        return;
      }

      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        stderr = `${stderr}\n[timed out after ${Math.round(timeoutMs / 1000)}s]`.trim();
        finish(null);
      }, timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout = appendBounded(stdout, chunk, MAX_OUTPUT_BYTES);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = appendBounded(stderr, chunk, MAX_OUTPUT_BYTES);
      });
      child.on('error', (err) => {
        stderr = `${stderr}\n${err.message}`.trim();
        finish(null);
      });
      child.on('close', (code) => {
        finish(code);
      });
    });
  }
}

import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Loader2,
  Play,
  PlugZap,
  RotateCcw,
  Square,
  Star,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  AGENT_CLI_PROVIDERS,
  DEFAULT_AGENT_CLI_PROFILES,
  createDefaultAgentCliSettings,
  type AgentCliProbeResult,
  type AgentCliProfile,
  type AgentCliPromptMode,
  type AgentCliProvider,
  type AgentCliRunResult,
  type AgentCliSettings,
} from '@airdirector/shared';
import { useAppStore } from '../stores/useAppStore';
import { SelectMenu } from './SelectMenu';

interface ProfileDraft {
  executable: string;
  argsText: string;
  promptMode: AgentCliPromptMode;
  timeoutSec: string;
  enabled: boolean;
}

const PROVIDER_DESCRIPTIONS: Record<AgentCliProvider, { zh: string; en: string }> = {
  dsh: {
    zh: 'DeepSeek Harness 本地 Headless CLI，适合脚本分析、代码与批量编排任务。',
    en: 'DeepSeek Harness headless CLI for scripting, review, and batch automation.',
  },
  antigravity: {
    zh: 'Antigravity CLI（agy），已与 Gemini CLI 合并，用于执行复杂创作、剧本分析与工程任务。',
    en: 'Antigravity CLI (agy, merged with Gemini CLI) for creative, script, and engineering workflows.',
  },
  codex: {
    zh: 'OpenAI Codex CLI，通过 exec 模式非交互执行代码、脚本与自动化任务。',
    en: 'OpenAI Codex CLI in non-interactive exec mode for automation tasks.',
  },
};

function parseArgsText(text: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function formatArgsText(args: string[]): string {
  return args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
}

function toDraft(profile: AgentCliProfile): ProfileDraft {
  return {
    executable: profile.executable,
    argsText: formatArgsText(profile.args),
    promptMode: profile.promptMode,
    timeoutSec: String(profile.timeoutSec),
    enabled: profile.enabled,
  };
}

export function AgentsSection(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const zh = language === 'zh';

  const [settings, setSettings] = useState<AgentCliSettings>(() =>
    createDefaultAgentCliSettings()
  );
  const [loading, setLoading] = useState(true);
  const [probes, setProbes] = useState<Partial<Record<AgentCliProvider, AgentCliProbeResult>>>({});
  const [probingId, setProbingId] = useState<AgentCliProvider | 'all' | null>(null);
  const [installingId, setInstallingId] = useState<AgentCliProvider | null>(null);
  const [expandedId, setExpandedId] = useState<AgentCliProvider | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [savingId, setSavingId] = useState<AgentCliProvider | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Interactive CLI Runner state
  const [selectedAgentId, setSelectedAgentId] = useState<AgentCliProvider>('dsh');
  const [prompt, setPrompt] = useState('');
  const [runningRunId, setRunningRunId] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<AgentCliRunResult | null>(null);
  const [copiedOutput, setCopiedOutput] = useState(false);

  const probeAgents = useCallback(async (agentId?: AgentCliProvider) => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setProbingId(agentId ?? 'all');
    try {
      const results = await bridge.probeAgentCli(agentId);
      setProbes((prev) => {
        const next = { ...prev };
        for (const r of results) {
          next[r.agentId] = r;
        }
        return next;
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setProbingId(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const bridge = window.airDirector;
    if (!bridge) {
      setLoading(false);
      return;
    }
    void bridge
      .getAgentCliSettings()
      .then((loaded) => {
        if (!active) return;
        setSettings(loaded);
        setSelectedAgentId(loaded.defaultAgentId);
        setLoading(false);
        void probeAgents();
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : String(err),
        });
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [probeAgents]);

  const handleSetDefault = async (agentId: AgentCliProvider): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setFeedback(null);
    try {
      const next = await bridge.setAgentCliSettings({ defaultAgentId: agentId });
      setSettings(next);
      setSelectedAgentId(next.defaultAgentId);
      setFeedback({
        type: 'ok',
        text: zh
          ? `已将 ${next.agents[agentId].name} 设为默认智能体。`
          : `Set ${next.agents[agentId].name} as the default CLI agent.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleToggleEnabled = async (agentId: AgentCliProvider, enabled: boolean): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setFeedback(null);
    try {
      const next = await bridge.setAgentCliSettings({
        agents: { [agentId]: { enabled } },
      });
      setSettings(next);
      if (expandedId === agentId && draft) {
        setDraft({ ...draft, enabled });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleToggleExpand = (agentId: AgentCliProvider): void => {
    if (expandedId === agentId) {
      setExpandedId(null);
      setDraft(null);
      return;
    }
    setExpandedId(agentId);
    setDraft(toDraft(settings.agents[agentId]));
  };

  const handleInstallAgent = async (agentId: AgentCliProvider): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setInstallingId(agentId);
    setFeedback(null);
    try {
      const res = await bridge.installAgentCli(agentId);
      if (res.ok) {
        setFeedback({ type: 'ok', text: res.message });
      } else {
        const detail = res.stderr.trim().split(/\r?\n/).slice(-3).join(' | ');
        setFeedback({
          type: 'err',
          text: detail ? `${res.message}: ${detail}` : res.message,
        });
      }
      await probeAgents(agentId);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setInstallingId(null);
    }
  };

  const handleSaveProfile = async (agentId: AgentCliProvider): Promise<void> => {
    if (!draft) return;
    const bridge = window.airDirector;
    if (!bridge) return;
    const executable = draft.executable.trim();
    if (!executable) {
      setFeedback({
        type: 'err',
        text: zh ? '可执行命令或路径不能为空。' : 'Executable command or path is required.',
      });
      return;
    }
    const timeoutNum = Number(draft.timeoutSec);
    const timeoutSec = Number.isFinite(timeoutNum)
      ? Math.max(5, Math.min(1800, Math.round(timeoutNum)))
      : 180;

    setSavingId(agentId);
    setFeedback(null);
    try {
      const next = await bridge.setAgentCliSettings({
        agents: {
          [agentId]: {
            executable,
            args: parseArgsText(draft.argsText),
            promptMode: draft.promptMode,
            timeoutSec,
            enabled: draft.enabled,
          },
        },
      });
      setSettings(next);
      setDraft(toDraft(next.agents[agentId]));
      setFeedback({
        type: 'ok',
        text: zh
          ? `${next.agents[agentId].name} 配置已保存。`
          : `Saved ${next.agents[agentId].name} configuration.`,
      });
      void probeAgents(agentId);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingId(null);
    }
  };

  const handleResetProfile = async (agentId: AgentCliProvider): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const def = DEFAULT_AGENT_CLI_PROFILES[agentId];
    setSavingId(agentId);
    setFeedback(null);
    try {
      const next = await bridge.setAgentCliSettings({
        agents: {
          [agentId]: {
            executable: def.executable,
            args: [...def.args],
            promptMode: def.promptMode,
            timeoutSec: def.timeoutSec,
            enabled: true,
          },
        },
      });
      setSettings(next);
      if (expandedId === agentId) {
        setDraft(toDraft(next.agents[agentId]));
      }
      setFeedback({
        type: 'ok',
        text: zh
          ? `已恢复 ${def.name} 的默认命令与参数。`
          : `Restored defaults for ${def.name}.`,
      });
      void probeAgents(agentId);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingId(null);
    }
  };

  const handleRunTask = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) {
      setFeedback({
        type: 'err',
        text: zh
          ? '当前处于浏览器预览模式，请在 Electron 桌面端调用本地 CLI。'
          : 'CLI execution requires the Electron desktop app.',
      });
      return;
    }
    const trimmed = prompt.trim();
    if (!trimmed) {
      setFeedback({
        type: 'err',
        text: zh ? '请先输入要发送给智能体的任务指令。' : 'Please enter a task prompt first.',
      });
      return;
    }

    const runId = `cli-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setRunningRunId(runId);
    setRunResult(null);
    setFeedback(null);
    try {
      const res = await bridge.runAgentCliTask({
        runId,
        agentId: selectedAgentId,
        prompt: trimmed,
      });
      setRunResult(res);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setRunningRunId(null);
    }
  };

  const handleCancelRun = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !runningRunId) return;
    try {
      await bridge.cancelAgentCliRun(runningRunId);
    } catch {
      // ignore
    }
  };

  const handleCopyOutput = async (): Promise<void> => {
    if (!runResult) return;
    const text = runResult.stdout || runResult.stderr || runResult.error || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedOutput(true);
      window.setTimeout(() => setCopiedOutput(false), 1500);
    } catch {
      // ignore
    }
  };

  if (loading) {
    return (
      <div className="py-8 text-center text-xs text-slate-400">
        {zh ? '正在加载智能体配置...' : 'Loading CLI agent settings...'}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* CLI Agents List */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div className="text-[11px] font-semibold tracking-wider text-slate-400">
            {zh ? '本地 CLI 智能体' : 'LOCAL CLI AGENTS'}
          </div>
          <button
            type="button"
            disabled={probingId !== null}
            onClick={() => void probeAgents()}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38] disabled:opacity-50"
          >
            <PlugZap className="h-3 w-3" />
            {probingId === 'all'
              ? zh
                ? '检测中...'
                : 'Probing...'
              : zh
                ? '全部检测'
                : 'Probe All'}
          </button>
        </div>

        <div className="space-y-2.5">
          {AGENT_CLI_PROVIDERS.map((id) => {
            const profile = settings.agents[id];
            const probe = probes[id];
            const isDefault = settings.defaultAgentId === id;
            const isExpanded = expandedId === id;
            const isProbing = probingId === id || probingId === 'all';
            const desc = PROVIDER_DESCRIPTIONS[id][zh ? 'zh' : 'en'];

            return (
              <div
                key={id}
                className="rounded-xl border transition"
                style={{
                  background: 'var(--bg-card)',
                  borderColor: isDefault ? 'rgba(59, 130, 246, 0.45)' : 'var(--border-subtle)',
                }}
              >
                <div className="p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Bot className="h-4 w-4 shrink-0 text-blue-400" />
                        <span className="text-xs font-semibold text-slate-100">{profile.name}</span>

                        {isDefault && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/35 bg-blue-500/15 px-2 py-0.5 text-[10px] font-medium text-blue-300">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            {zh ? '默认' : 'Default'}
                          </span>
                        )}

                        {!profile.enabled && (
                          <span className="rounded-full border border-slate-500/30 bg-slate-500/15 px-2 py-0.5 text-[10px] text-slate-400">
                            {zh ? '已禁用' : 'Disabled'}
                          </span>
                        )}

                        {probe ? (
                          probe.available ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
                              <CheckCircle2 className="h-2.5 w-2.5" />
                              {probe.version
                                ? probe.version.slice(0, 32)
                                : zh
                                  ? '已就绪'
                                  : 'Ready'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">
                              <XCircle className="h-2.5 w-2.5" />
                              {zh ? '未检测到' : 'Not Found'}
                            </span>
                          )
                        ) : (
                          <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
                            {isProbing
                              ? zh
                                ? '检测中...'
                                : 'Probing...'
                              : zh
                                ? '未检测'
                                : 'Unchecked'}
                          </span>
                        )}
                      </div>

                      <p className="mt-1 text-[11px] text-slate-400">{desc}</p>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
                        <span className="mono text-slate-400">
                          {profile.executable} {formatArgsText(profile.args)}
                        </span>
                        {probe?.resolvedPath && (
                          <span className="mono truncate text-emerald-400/80" title={probe.resolvedPath}>
                            {probe.resolvedPath}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {probe && !probe.available && (
                        <button
                          type="button"
                          disabled={installingId !== null}
                          onClick={() => void handleInstallAgent(id)}
                          className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                        >
                          {installingId === id ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              {zh ? '安装中...' : 'Installing...'}
                            </>
                          ) : (
                            <>
                              <Download className="h-3 w-3" />
                              {zh ? '一键安装' : 'Install'}
                            </>
                          )}
                        </button>
                      )}
                      {!isDefault && (
                        <button
                          type="button"
                          onClick={() => void handleSetDefault(id)}
                          className="rounded-md border border-white/10 bg-[#11141b] px-2 py-1 text-[11px] text-slate-300 hover:border-blue-500/40 hover:text-blue-300"
                        >
                          {zh ? '设为默认' : 'Set Default'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isProbing || installingId === id}
                        onClick={() => void probeAgents(id)}
                        className="rounded-md border border-white/10 bg-[#11141b] px-2 py-1 text-[11px] text-slate-300 hover:bg-white/5 disabled:opacity-50"
                      >
                        {zh ? '检测' : 'Probe'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleExpand(id)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2 py-1 text-[11px] text-slate-300 hover:bg-white/5"
                      >
                        {zh ? '配置' : 'Config'}
                        {isExpanded ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {isExpanded && draft && (
                  <div
                    className="space-y-3 border-t px-3.5 py-3"
                    style={{ borderColor: 'var(--border-subtle)', background: 'rgba(17, 20, 27, 0.55)' }}
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          {zh ? '可执行命令 / 路径' : 'Executable Command / Path'}
                        </label>
                        <input
                          type="text"
                          value={draft.executable}
                          onChange={(e) => setDraft({ ...draft, executable: e.target.value })}
                          placeholder={DEFAULT_AGENT_CLI_PROFILES[id].executable}
                          className="mono w-full rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          {zh ? '指令传递方式' : 'Prompt Passing Mode'}
                        </label>
                        <SelectMenu
                          value={draft.promptMode}
                          onChange={(val) =>
                            setDraft({ ...draft, promptMode: val as AgentCliPromptMode })
                          }
                          ariaLabel={zh ? '指令传递方式' : 'Prompt Passing Mode'}
                          minMenuWidth={200}
                          options={[
                            {
                              value: 'stdin',
                              label: zh ? '标准输入 (stdin)' : 'Standard Input (stdin)',
                            },
                            {
                              value: 'arg',
                              label: zh
                                ? '命令行参数 ({{prompt}})'
                                : 'CLI Argument ({{prompt}})',
                            },
                          ]}
                          triggerClassName="w-full justify-between rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 hover:border-white/20 focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_120px]">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          {zh
                            ? '非交互参数（空格分隔，arg 模式可用 {{prompt}} 占位）'
                            : 'Non-interactive Args (space-separated, {{prompt}} for arg mode)'}
                        </label>
                        <input
                          type="text"
                          value={draft.argsText}
                          onChange={(e) => setDraft({ ...draft, argsText: e.target.value })}
                          className="mono w-full rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-300">
                          {zh ? '超时（秒）' : 'Timeout (sec)'}
                        </label>
                        <input
                          type="number"
                          min={5}
                          max={1800}
                          value={draft.timeoutSec}
                          onChange={(e) => setDraft({ ...draft, timeoutSec: e.target.value })}
                          className="mono w-full rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setDraft({ ...draft, enabled: checked });
                            void handleToggleEnabled(id, checked);
                          }}
                          className="h-3.5 w-3.5 rounded border-white/20 bg-[#11141b] accent-blue-500"
                        />
                        {zh ? '启用该智能体' : 'Enable this CLI agent'}
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={savingId === id}
                          onClick={() => void handleResetProfile(id)}
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-[#242a38] disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {zh ? '恢复默认' : 'Reset'}
                        </button>
                        <button
                          type="button"
                          disabled={savingId === id}
                          onClick={() => void handleSaveProfile(id)}
                          className="rounded-md bg-blue-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                        >
                          {savingId === id
                            ? zh
                              ? '保存中...'
                              : 'Saving...'
                            : zh
                              ? '保存配置'
                              : 'Save'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive CLI Task Runner */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
            <Terminal className="h-3.5 w-3.5" />
            {zh ? '智能任务互动台' : 'INTERACTIVE CLI TASK RUNNER'}
          </div>
          <span className="text-[10px] text-slate-500">
            {activeProject
              ? zh
                ? `工作目录：当前项目 (${activeProject.title})`
                : `CWD: Active Project (${activeProject.title})`
              : zh
                ? '工作目录：平台默认工作区'
                : 'CWD: Platform Workspace'}
          </span>
        </div>

        <div
          className="space-y-3 rounded-xl border p-4"
          style={{
            background: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-300">{zh ? '目标智能体' : 'Target Agent'}</span>
              <SelectMenu
                value={selectedAgentId}
                onChange={(val) => setSelectedAgentId(val as AgentCliProvider)}
                ariaLabel={zh ? '目标智能体' : 'Target Agent'}
                minMenuWidth={180}
                options={AGENT_CLI_PROVIDERS.map((id) => ({
                  value: id,
                  label: settings.agents[id].name,
                }))}
                triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 hover:border-white/20 focus:border-blue-500"
              />
            </div>

            {runningRunId ? (
              <button
                type="button"
                onClick={() => void handleCancelRun()}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25"
              >
                <Square className="h-3 w-3 fill-current" />
                {zh ? '中断任务' : 'Stop Task'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!prompt.trim()}
                onClick={() => void handleRunTask()}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
              >
                <Play className="h-3 w-3 fill-current" />
                {zh ? '执行智能任务' : 'Run Task'}
              </button>
            )}
          </div>

          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !runningRunId) {
                e.preventDefault();
                void handleRunTask();
              }
            }}
            placeholder={
              zh
                ? '输入智能任务指令（例如：检查当前项目分镜节奏并提出 3 条优化建议）。按 ⌘/Ctrl + Enter 快速执行...'
                : 'Enter a task prompt for the selected CLI agent. Press ⌘/Ctrl + Enter to run...'
            }
            className="w-full resize-y rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
          />

          {runningRunId && (
            <div className="flex items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-blue-400" />
              <span>
                {zh
                  ? `正在调用 ${settings.agents[selectedAgentId].name} 执行任务，请稍候...`
                  : `Running task via ${settings.agents[selectedAgentId].name}...`}
              </span>
            </div>
          )}

          {runResult && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#0d1017] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      runResult.ok
                        ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        : 'border border-rose-500/30 bg-rose-500/10 text-rose-300'
                    }`}
                  >
                    {runResult.ok
                      ? zh
                        ? '执行成功'
                        : 'Succeeded'
                      : runResult.cancelled
                        ? zh
                          ? '已中断'
                          : 'Cancelled'
                        : runResult.timedOut
                          ? zh
                            ? '执行超时'
                            : 'Timed Out'
                          : zh
                            ? '执行失败'
                            : 'Failed'}
                  </span>
                  <span className="mono text-slate-400">
                    exit={runResult.exitCode ?? 'null'} · {(runResult.durationMs / 1000).toFixed(2)}s
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => void handleCopyOutput()}
                  className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-white/5"
                >
                  {copiedOutput ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {copiedOutput ? (zh ? '已复制' : 'Copied') : zh ? '复制输出' : 'Copy'}
                </button>
              </div>

              <div className="mono truncate text-[10px] text-slate-500" title={runResult.commandPreview}>
                $ {runResult.commandPreview}
              </div>

              {runResult.error && (
                <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                  {runResult.error}
                </div>
              )}

              {runResult.stdout && (
                <pre className="mono max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-white/10 bg-[#11141b] p-2.5 text-[11px] leading-relaxed text-slate-100">
                  {runResult.stdout}
                </pre>
              )}

              {runResult.stderr && (
                <details className="text-[11px]" open={!runResult.ok && !runResult.stdout}>
                  <summary className="cursor-pointer text-slate-400 hover:text-slate-200">
                    {zh ? '标准错误 / 诊断日志 (stderr)' : 'Diagnostic Output (stderr)'}
                  </summary>
                  <pre className="mono mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-white/10 bg-[#11141b] p-2 text-[10px] text-amber-300/90">
                    {runResult.stderr}
                  </pre>
                </details>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

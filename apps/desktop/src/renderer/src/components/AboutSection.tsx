import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  GitBranch,
  Package,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  AgentStatusInfo,
  AppVersionInfo,
  WorkstationRecord,
} from '@airdirector/shared';
import { useAppStore } from '../stores/useAppStore';
import { FloatingToast } from './FloatingToast';

interface WorkstationProbeState {
  loading: boolean;
  status: AgentStatusInfo | null;
  error?: string;
}

function formatVersionLabel(ver: string | null | undefined): string {
  if (!ver) return '—';
  const clean = ver.trim();
  if (!clean || clean === 'unknown') return '—';
  return clean.startsWith('v') ? clean : `v${clean}`;
}

export function isProbeUpdateAvailable(
  remote: AgentStatusInfo | null | undefined,
  bundledAgentVer: string | undefined,
  bundledBridgeVer: string | undefined
): { needsUpdate: boolean; reason: string } {
  if (!remote || !bundledAgentVer || bundledAgentVer === 'unknown') {
    return { needsUpdate: false, reason: '' };
  }
  const remoteAgent = remote.agentVersion?.trim() || '';
  if (!remoteAgent || remoteAgent !== bundledAgentVer) {
    return {
      needsUpdate: true,
      reason: `Agent ${remoteAgent || 'unknown'} → ${bundledAgentVer}`,
    };
  }
  const remoteBridge = remote.telaBridgeVersion?.trim() || '';
  if (
    bundledBridgeVer &&
    bundledBridgeVer !== 'unknown' &&
    remoteBridge &&
    remoteBridge !== bundledBridgeVer
  ) {
    return {
      needsUpdate: true,
      reason: `Tela Bridge ${remoteBridge} → ${bundledBridgeVer}`,
    };
  }
  return { needsUpdate: false, reason: '' };
}

export function AboutSection(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const zh = language === 'zh';

  const [versionInfo, setVersionInfo] = useState<AppVersionInfo | null>(null);
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [probeMap, setProbeMap] = useState<Record<string, WorkstationProbeState>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const probeWorkstations = useCallback(async (list: WorkstationRecord[]) => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const withAgent = list.filter((ws) => Boolean(ws.agentUrl));
    if (withAgent.length === 0) {
      setProbeMap({});
      return;
    }

    setProbeMap((prev) => {
      const next = { ...prev };
      for (const ws of withAgent) {
        next[ws.id] = { loading: true, status: prev[ws.id]?.status ?? null };
      }
      return next;
    });

    await Promise.all(
      withAgent.map(async (ws) => {
        try {
          const status = await bridge.getWorkstationAgentStatus(ws.id);
          setProbeMap((prev) => ({
            ...prev,
            [ws.id]: { loading: false, status },
          }));
        } catch (err) {
          setProbeMap((prev) => ({
            ...prev,
            [ws.id]: {
              loading: false,
              status: null,
              error: err instanceof Error ? err.message : String(err),
            },
          }));
        }
      })
    );
  }, []);

  const loadAll = useCallback(
    async (isRefresh = false) => {
      const bridge = window.airDirector;
      if (!bridge) {
        setLoading(false);
        return;
      }
      if (isRefresh) setRefreshing(true);
      try {
        const [info, wsList] = await Promise.all([
          bridge.getAppVersionInfo(),
          bridge.listWorkstations(),
        ]);
        setVersionInfo(info);
        setWorkstations(wsList);
        setLoading(false);
        await probeWorkstations(wsList);
      } catch (err) {
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
        setLoading(false);
      } finally {
        setRefreshing(false);
      }
    },
    [probeWorkstations]
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const handleUpdateProbe = async (ws: WorkstationRecord): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setUpdatingId(ws.id);
    setFeedback(null);
    try {
      const res = await bridge.updateWorkstationAgent(ws.id);
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
      if (res.ok) {
        // Wait briefly for Agent & idle Tela bridge to finish restarting, then re-probe
        window.setTimeout(() => {
          void probeWorkstations(workstations);
        }, 3500);
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCopyDiagnostics = async (): Promise<void> => {
    if (!versionInfo) return;
    const lines = [
      `AirDirector: v${versionInfo.appVersion}${versionInfo.gitCommit ? ` (${versionInfo.gitBranch ?? 'HEAD'}@${versionInfo.gitCommit})` : ''}`,
      `Runtime: Electron ${versionInfo.electronVersion || '—'} | Node ${versionInfo.nodeVersion || '—'} | Chromium ${versionInfo.chromeVersion || '—'} | ${versionInfo.platform}/${versionInfo.arch}`,
      `Bundled Probe: Agent ${versionInfo.bundledProbe.agentRaw} | Tela Bridge v${versionInfo.bundledProbe.bridgeVersion}`,
    ];
    for (const ws of workstations) {
      if (!ws.agentUrl) continue;
      const p = probeMap[ws.id];
      const st = p?.status;
      lines.push(
        `Workstation [${ws.name}]: ${
          st
            ? `Agent=${st.agent} | TelaBridge=${formatVersionLabel(st.telaBridgeVersion)} | Tela=${formatVersionLabel(st.telaVersion)}`
            : `offline (${p?.error ?? 'unreachable'})`
        }`
      );
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 1800);
    } catch {
      setFeedback({ type: 'err', text: zh ? '复制失败' : 'Failed to copy diagnostics.' });
    }
  };

  if (loading) {
    return (
      <div className="py-8 text-center text-xs text-slate-400">
        {zh ? '正在读取平台与探针版本信息...' : 'Loading platform & probe version info...'}
      </div>
    );
  }

  const bundledAgentVer = versionInfo?.bundledProbe.agentVersion;
  const bundledBridgeVer = versionInfo?.bundledProbe.bridgeVersion;

  return (
    <div className="space-y-5">
      <FloatingToast
        message={feedback ? { tone: feedback.type, text: feedback.text } : null}
        onDismiss={() => setFeedback(null)}
      />

      {/* Platform Version Card */}
      <div
        className="overflow-hidden rounded-lg border"
        style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/15 text-blue-300">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-100">
                  {versionInfo?.appName ?? 'AirDirector'}
                </span>
                <span className="mono rounded-full border border-blue-500/35 bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-blue-300">
                  {formatVersionLabel(versionInfo?.appVersion ?? '0.1.0')}
                </span>
                {versionInfo?.gitCommit && (
                  <span className="mono inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300">
                    <GitBranch className="h-2.5 w-2.5 text-slate-400" />
                    {versionInfo.gitBranch ? `${versionInfo.gitBranch}@` : ''}
                    {versionInfo.gitCommit}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {zh
                  ? '本地个人导演工作台 · 平台与远端探针版本诊断'
                  : 'Local Personal Director Workbench · Platform & Probe Version Diagnostics'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyDiagnostics()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-[#242a38]"
          >
            {copiedDiag ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-400" />
            )}
            <span>
              {copiedDiag
                ? zh
                  ? '已复制诊断信息'
                  : 'Copied Diagnostics'
                : zh
                  ? '复制诊断信息'
                  : 'Copy Diagnostics'}
            </span>
          </button>
        </div>

        <div
          className="grid grid-cols-2 gap-3 border-t px-4 py-3 sm:grid-cols-4"
          style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Electron</div>
            <div className="mono mt-0.5 text-xs text-slate-200">
              {formatVersionLabel(versionInfo?.electronVersion)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Node.js</div>
            <div className="mono mt-0.5 text-xs text-slate-200">
              {formatVersionLabel(versionInfo?.nodeVersion)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Chromium</div>
            <div className="mono mt-0.5 text-xs text-slate-200">
              {formatVersionLabel(versionInfo?.chromeVersion)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              {zh ? '系统架构' : 'Platform'}
            </div>
            <div className="mono mt-0.5 text-xs text-slate-200">
              {versionInfo ? `${versionInfo.platform} / ${versionInfo.arch}` : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Bundled Probe Version Card */}
      <div>
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
          <Package className="h-3.5 w-3.5" />
          {zh ? '内置算力探针版本' : 'BUNDLED COMPUTE PROBE'}
        </div>

        <div
          className="rounded-lg border p-4"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-2.5">
              <div className="text-[10px] text-slate-400">
                {zh ? 'Agent 探针 (comfy_agent.py)' : 'Agent Probe (comfy_agent.py)'}
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="mono text-sm font-semibold text-emerald-300">
                  {formatVersionLabel(bundledAgentVer)}
                </span>
                {versionInfo?.bundledProbe.agentRaw && (
                  <span className="mono text-[10px] text-slate-500">
                    {versionInfo.bundledProbe.agentRaw}
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-2.5">
              <div className="text-[10px] text-slate-400">
                {zh ? 'Tela Bridge (tela_serve_bridge.py)' : 'Tela Bridge (tela_serve_bridge.py)'}
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="mono text-sm font-semibold text-blue-300">
                  {formatVersionLabel(bundledBridgeVer)}
                </span>
                <span className="text-[10px] text-slate-500">
                  {zh ? '随 Agent 升级包一同下发' : 'Shipped inside Agent bundle'}
                </span>
              </div>
            </div>
          </div>

          {versionInfo && versionInfo.bundledProbe.files.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-slate-500">
                {zh ? '打包组件：' : 'Bundle files:'}
              </span>
              {versionInfo.bundledProbe.files.map((file) => (
                <span
                  key={file}
                  className="mono rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300"
                >
                  {file}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Remote Workstations Probe Version Matrix */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
            <Server className="h-3.5 w-3.5" />
            {zh ? '远端节点探针版本对照' : 'REMOTE NODE PROBE VERSIONS'}
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadAll(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38] disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing
              ? zh
                ? '检测中...'
                : 'Refreshing...'
              : zh
                ? '刷新探针版本'
                : 'Refresh Versions'}
          </button>
        </div>

        {workstations.filter((ws) => Boolean(ws.agentUrl)).length === 0 ? (
          <div
            className="rounded-lg border border-dashed p-5 text-center text-xs text-slate-400"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {zh
              ? '尚未配置带 Agent 地址的远端算力节点。'
              : 'No remote workstations with an Agent URL configured.'}
          </div>
        ) : (
          <div className="space-y-2">
            {workstations
              .filter((ws) => Boolean(ws.agentUrl))
              .map((ws) => {
                const probe = probeMap[ws.id];
                const st = probe?.status ?? null;
                const diff = isProbeUpdateAvailable(st, bundledAgentVer, bundledBridgeVer);

                return (
                  <div
                    key={ws.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3"
                    style={{
                      background: 'var(--bg-card)',
                      borderColor: diff.needsUpdate
                        ? 'rgba(245, 158, 11, 0.4)'
                        : 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-100">{ws.name}</span>
                        {probe?.loading ? (
                          <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
                            {zh ? '检测中...' : 'Checking...'}
                          </span>
                        ) : st ? (
                          diff.needsUpdate ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                              <ShieldAlert className="h-2.5 w-2.5" />
                              {zh ? `可升级 (${diff.reason})` : `Update (${diff.reason})`}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                              <CheckCircle2 className="h-2.5 w-2.5" />
                              {zh ? '版本已同步' : 'Up to date'}
                            </span>
                          )
                        ) : (
                          <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-300">
                            {zh ? '探针离线或不可达' : 'Probe unreachable'}
                          </span>
                        )}
                      </div>

                      {st && (
                        <div className="mono flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Cpu className="h-3 w-3 text-slate-500" />
                            Agent: <span className="text-slate-200">{formatVersionLabel(st.agentVersion ?? st.agent)}</span>
                          </span>
                          <span>
                            Bridge:{' '}
                            <span
                              className={
                                st.telaBridgeVersion && st.telaBridgeVersion !== bundledBridgeVer
                                  ? 'text-amber-300'
                                  : 'text-slate-200'
                              }
                            >
                              {st.telaBridgeVersion
                                ? formatVersionLabel(st.telaBridgeVersion)
                                : st.telaVersion
                                  ? zh
                                    ? '原生直连'
                                    : 'native'
                                  : '—'}
                            </span>
                          </span>
                          {st.telaVersion && (
                            <span>
                              Tela: <span className="text-slate-200">{formatVersionLabel(st.telaVersion)}</span>
                            </span>
                          )}
                          {st.lastUpdateAt && (
                            <span className="text-slate-500">
                              {zh ? '更新于 ' : 'Updated '}
                              {st.lastUpdateAt.slice(0, 19).replace('T', ' ')}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {st && diff.needsUpdate && (
                      <button
                        type="button"
                        disabled={updatingId === ws.id}
                        onClick={() => void handleUpdateProbe(ws)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                      >
                        <ArrowUpCircle className="h-3.5 w-3.5" />
                        {updatingId === ws.id
                          ? zh
                            ? '升级中...'
                            : 'Updating...'
                          : zh
                            ? `升级探针至 ${formatVersionLabel(bundledAgentVer)}`
                            : `Update to ${formatVersionLabel(bundledAgentVer)}`}
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}

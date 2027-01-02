import { useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  FileText,
  HardDrive,
  Laptop,
  Loader2,
  MemoryStick,
  RefreshCw,
  RotateCw,
  Server,
  Thermometer,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  RemoteServiceAction,
  ServerResourcesSnapshot,
  TaskProgress,
  WorkstationProvider,
  WorkstationResourceSnapshot,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { formatTimeShort, formatUptime } from './taskUtils';

export interface TelemetrySample {
  ts: number;
  gpuUtil: number | null;
  vramPct: number | null;
  tempC: number | null;
  memPct: number | null;
}

interface ServerResourcesTabProps {
  snapshot: ServerResourcesSnapshot | null;
  loading: boolean;
  pollIntervalSec: number;
  onChangePollInterval: (sec: number) => void;
  onRefresh: () => Promise<void>;
  historyByNode: Record<string, TelemetrySample[]>;
  activeTasks: TaskProgress[];
  onServiceAction: (
    wsId: string,
    wsName: string,
    action: RemoteServiceAction
  ) => Promise<void>;
  isZh: boolean;
}

const PROVIDER_LABELS: Record<WorkstationProvider, string> = {
  autodl: 'AutoDL',
  runpod: 'RunPod',
  local: 'Local GPU',
  custom: 'Custom',
};

function MiniSparkline({
  values,
  color,
  max = 100,
}: {
  values: Array<number | null>;
  color: string;
  max?: number;
}): React.JSX.Element {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length < 2) {
    return (
      <div className="flex h-7 w-24 items-center justify-end text-[9px] text-slate-600">
        —
      </div>
    );
  }
  const width = 96;
  const height = 28;
  const stepX = width / Math.max(1, valid.length - 1);
  const points = valid
    .map((v, i) => {
      const x = Number((i * stepX).toFixed(1));
      const norm = Math.max(0, Math.min(1, v / max));
      const y = Number((height - 3 - norm * (height - 6)).toFixed(1));
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-7 w-24 shrink-0 overflow-visible">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

function UsageBar({
  percent,
  tone = 'blue',
}: {
  percent: number;
  tone?: 'blue' | 'violet' | 'emerald' | 'amber' | 'rose';
}): React.JSX.Element {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const colorClass =
    clamped >= 90
      ? 'bg-rose-500'
      : clamped >= 75 && tone === 'blue'
        ? 'bg-amber-500'
        : tone === 'violet'
          ? 'bg-violet-500'
          : tone === 'emerald'
            ? 'bg-emerald-500'
            : tone === 'amber'
              ? 'bg-amber-500'
              : tone === 'rose'
                ? 'bg-rose-500'
                : 'bg-blue-500';
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/8">
      <div
        className={`h-full rounded-full transition-all duration-300 ${colorClass}`}
        style={{ width: `${Math.max(clamped > 0 ? 3 : 0, clamped)}%` }}
      />
    </div>
  );
}

function WorkstationResourceCard({
  ws,
  samples,
  assignedTasks,
  onServiceAction,
  onOpenLogs,
  isZh,
}: {
  ws: WorkstationResourceSnapshot;
  samples: TelemetrySample[];
  assignedTasks: TaskProgress[];
  onServiceAction: (
    wsId: string,
    wsName: string,
    action: RemoteServiceAction
  ) => Promise<void>;
  onOpenLogs: (ws: WorkstationResourceSnapshot) => Promise<void>;
  isZh: boolean;
}): React.JSX.Element {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const online = ws.agentOnline || ws.comfyOnline;
  const tel = ws.telemetry;

  const gpus =
    tel?.gpus && tel.gpus.length > 0
      ? tel.gpus
      : tel && (tel.gpuName || typeof tel.vramTotalGb === 'number')
        ? [
            {
              index: 0,
              name: tel.gpuName ?? ws.gpuModel ?? 'GPU 0',
              vramUsedGb: tel.vramUsedGb ?? 0,
              vramTotalGb: tel.vramTotalGb ?? 0,
              utilPercent: tel.gpuUtilPercent ?? 0,
              tempC: tel.gpuTempC ?? 0,
            },
          ]
        : [];

  const memPct =
    typeof tel?.memoryUsedGb === 'number' &&
    typeof tel?.memoryTotalGb === 'number' &&
    tel.memoryTotalGb > 0
      ? Math.round((tel.memoryUsedGb / tel.memoryTotalGb) * 100)
      : null;

  const runAction = async (action: RemoteServiceAction): Promise<void> => {
    setBusyAction(action);
    try {
      await onServiceAction(ws.workstationId, ws.name, action);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className={`space-y-3 rounded-lg border p-3 transition ${
        online ? '' : 'opacity-85'
      }`}
      style={{
        background: 'var(--bg-card)',
        borderColor: online ? 'var(--border-subtle)' : 'rgba(244, 63, 94, 0.25)',
      }}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {online ? (
              <Wifi className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <WifiOff className="h-4 w-4 shrink-0 text-rose-400" />
            )}
            <h3 className="truncate text-sm font-semibold text-slate-100">{ws.name}</h3>
            <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
              {PROVIDER_LABELS[ws.provider]}
            </span>
            {ws.isDefault && (
              <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-medium text-blue-300">
                {isZh ? '默认节点' : 'Default'}
              </span>
            )}
            {!ws.enabled && (
              <span className="rounded bg-slate-500/20 px-1.5 py-0.5 text-[10px] text-slate-400">
                {isZh ? '已禁用' : 'Disabled'}
              </span>
            )}
            {typeof ws.latencyMs === 'number' && online && (
              <span className="mono text-[10px] text-emerald-300">{ws.latencyMs} ms</span>
            )}
          </div>

          {/* Service Status Pills */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${
                ws.agentOnline
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : ws.agentUrl
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-white/6 text-slate-500'
              }`}
            >
              Agent :6006 {ws.agentOnline ? '●' : ws.agentUrl ? '✕' : 'N/A'}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${
                ws.comfyOnline
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-rose-500/15 text-rose-300'
              }`}
            >
              ComfyUI{ws.comfyVersion ? ` v${ws.comfyVersion}` : ''}
              {ws.comfyViaBridge ? (isZh ? ' (桥接)' : ' (Bridge)') : ''}{' '}
              {ws.comfyOnline ? '●' : '✕'}
            </span>
            {(ws.telaInstalled || ws.telaOnline) && (
              <span
                className={`rounded-full px-2 py-0.5 font-medium ${
                  ws.telaOnline
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                Tela{ws.telaVersion ? ` ${ws.telaVersion}` : ''} {ws.telaOnline ? '●' : '○'}
              </span>
            )}
            {ws.comfyQueue && (
              <span className="mono rounded-full bg-blue-500/15 px-2 py-0.5 text-blue-300">
                {isZh ? 'Comfy 队列' : 'Queue'}: {ws.comfyQueue.running}{' '}
                {isZh ? '运行' : 'run'} / {ws.comfyQueue.pending}{' '}
                {isZh ? '等待' : 'pend'}
              </span>
            )}
            {assignedTasks.length > 0 && (
              <span className="mono rounded-full bg-violet-500/15 px-2 py-0.5 text-violet-300">
                {isZh
                  ? `${assignedTasks.length} 个任务正在使用`
                  : `${assignedTasks.length} active jobs`}
              </span>
            )}
          </div>
        </div>

        {/* Quick Ops */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {ws.comfyOnline && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('free_vram')}
              className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10 disabled:opacity-50"
            >
              {busyAction === 'free_vram' ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <MemoryStick className="h-3 w-3 text-violet-400" />
              )}
              <span>{isZh ? '释放显存' : 'Free VRAM'}</span>
            </button>
          )}
          {ws.agentOnline && (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction(ws.telaOnline ? 'tela_restart' : 'tela_start')}
                className="flex items-center gap-1 rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
              >
                {busyAction === 'tela_restart' || busyAction === 'tela_start' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RotateCw className="h-3 w-3 text-cyan-400" />
                )}
                <span>
                  {ws.telaOnline
                    ? isZh
                      ? '重启 Tela'
                      : 'Restart Tela'
                    : isZh
                      ? '启动 Tela'
                      : 'Start Tela'}
                </span>
              </button>
              {ws.telaOnline && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runAction('tela_free_vram')}
                  className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10 disabled:opacity-50"
                >
                  {busyAction === 'tela_free_vram' ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <MemoryStick className="h-3 w-3 text-cyan-400" />
                  )}
                  <span>{isZh ? '释放 Tela 显存' : 'Free Tela VRAM'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction('restart')}
                className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10 disabled:opacity-50"
              >
                {busyAction === 'restart' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RotateCw className="h-3 w-3 text-amber-400" />
                )}
                <span>{isZh ? '重启 ComfyUI' : 'Restart ComfyUI'}</span>
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void onOpenLogs(ws)}
                className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10 disabled:opacity-50"
              >
                <FileText className="h-3 w-3 text-blue-400" />
                <span>{isZh ? '日志' : 'Logs'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Offline Error Banner */}
      {!online && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] px-3 py-2 text-xs text-rose-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {ws.error || (isZh ? '工作站当前离线或无法连接' : 'Workstation is offline or unreachable')}
          </span>
        </div>
      )}

      {/* GPU Telemetry */}
      {gpus.length > 0 && (
        <div className="space-y-2.5">
          {gpus.map((gpu) => {
            const vramPct =
              gpu.vramTotalGb > 0 ? Math.round((gpu.vramUsedGb / gpu.vramTotalGb) * 100) : 0;
            const tempTone =
              gpu.tempC >= 82
                ? 'text-rose-300 bg-rose-500/15'
                : gpu.tempC >= 70
                  ? 'text-amber-300 bg-amber-500/15'
                  : 'text-emerald-300 bg-emerald-500/15';

            return (
              <div
                key={gpu.index}
                className="space-y-3 rounded-lg border border-white/8 bg-[#12161f] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-100">
                    <Cpu className="h-3.5 w-3.5 text-blue-400" />
                    <span>
                      GPU #{gpu.index} · {gpu.name}
                    </span>
                  </div>
                  {gpu.tempC > 0 && (
                    <span
                      className={`mono inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${tempTone}`}
                    >
                      <Thermometer className="h-3 w-3" />
                      <span>{gpu.tempC}°C</span>
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {/* GPU Compute Util */}
                  <div className="space-y-1.5">
                    <div className="flex items-end justify-between gap-2">
                      <div>
                        <div className="text-[10px] text-slate-400">
                          {isZh ? 'GPU 计算利用率' : 'GPU Utilization'}
                        </div>
                        <div className="mono text-sm font-semibold text-slate-100">
                          {ws.agentOnline ? `${gpu.utilPercent}%` : '—'}
                        </div>
                      </div>
                      {gpu.index === 0 && (
                        <MiniSparkline
                          values={samples.map((s) => s.gpuUtil)}
                          color="#3b82f6"
                        />
                      )}
                    </div>
                    <UsageBar percent={ws.agentOnline ? gpu.utilPercent : 0} tone="blue" />
                  </div>

                  {/* VRAM */}
                  <div className="space-y-1.5">
                    <div className="flex items-end justify-between gap-2">
                      <div>
                        <div className="text-[10px] text-slate-400">
                          {isZh ? '显存占用 (VRAM)' : 'VRAM Usage'}
                        </div>
                        <div className="mono text-sm font-semibold text-slate-100">
                          {gpu.vramUsedGb.toFixed(1)} / {gpu.vramTotalGb.toFixed(1)} GB
                          <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                            ({vramPct}%)
                          </span>
                        </div>
                      </div>
                      {gpu.index === 0 && (
                        <MiniSparkline
                          values={samples.map((s) => s.vramPct)}
                          color="#8b5cf6"
                        />
                      )}
                    </div>
                    <UsageBar percent={vramPct} tone="violet" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Host RAM, Load Average & Uptime + Disks */}
      {tel && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {/* Memory + CPU Load + Uptime */}
          {(memPct !== null || tel.loadAvg || typeof tel.uptimeSec === 'number') && (
            <div className="space-y-3 rounded-lg border border-white/8 bg-[#12161f] p-3">
              {memPct !== null && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[11px] text-slate-400">
                      {isZh ? '系统内存 (RAM)' : 'System RAM'}
                    </span>
                    <span className="mono text-[11px] font-medium text-slate-200">
                      {tel.memoryUsedGb?.toFixed(1)} / {tel.memoryTotalGb?.toFixed(1)} GB ({memPct}
                      %)
                    </span>
                  </div>
                  <UsageBar percent={memPct} tone="emerald" />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                {tel.loadAvg && (
                  <div>
                    <span className="text-slate-500">{isZh ? '系统负载 ' : 'Load Avg '}</span>
                    <span className="mono font-medium text-slate-200">
                      {tel.loadAvg.map((v) => v.toFixed(2)).join(' / ')}
                    </span>
                  </div>
                )}
                {typeof tel.uptimeSec === 'number' && (
                  <div>
                    <span className="text-slate-500">{isZh ? '运行时间 ' : 'Uptime '}</span>
                    <span className="mono font-medium text-slate-200">
                      {formatUptime(tel.uptimeSec, isZh)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Disk Partitions */}
          {tel.disks && tel.disks.length > 0 && (
            <div className="space-y-2.5 rounded-lg border border-white/8 bg-[#12161f] p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                <HardDrive className="h-3.5 w-3.5 text-amber-400" />
                <span>{isZh ? '磁盘存储卷' : 'Storage Volumes'}</span>
              </div>
              <div className="space-y-2">
                {tel.disks.map((d) => {
                  const usedGb =
                    typeof d.usedGb === 'number'
                      ? d.usedGb
                      : Number(Math.max(0, d.totalGb - d.freeGb).toFixed(1));
                  const pct = d.totalGb > 0 ? Math.round((usedGb / d.totalGb) * 100) : 0;
                  return (
                    <div key={d.mount} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="mono truncate font-medium text-slate-200">{d.mount}</span>
                        <span className="mono shrink-0 text-slate-400">
                          {isZh ? '剩余 ' : 'Free '}
                          <span className={pct >= 85 ? 'text-rose-300' : 'text-slate-200'}>
                            {d.freeGb.toFixed(1)} GB
                          </span>{' '}
                          / {d.totalGb.toFixed(1)} GB ({pct}%)
                        </span>
                      </div>
                      <UsageBar percent={pct} tone={pct >= 85 ? 'rose' : 'amber'} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ServerResourcesTab({
  snapshot,
  loading,
  pollIntervalSec,
  onChangePollInterval,
  onRefresh,
  historyByNode,
  activeTasks,
  onServiceAction,
  isZh,
}: ServerResourcesTabProps): React.JSX.Element {
  const [logsModal, setLogsModal] = useState<{ title: string; content: string } | null>(null);

  const handleOpenLogs = async (ws: WorkstationResourceSnapshot): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    try {
      const content = await bridge.getWorkstationLogs(ws.workstationId, 200);
      setLogsModal({ title: `${ws.name} · Agent Logs (tail 200)`, content });
    } catch (err) {
      setLogsModal({
        title: `${ws.name} · Agent Logs`,
        content: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const workstations = snapshot?.workstations ?? [];
  const onlineCount = workstations.filter((w) => w.agentOnline || w.comfyOnline).length;
  const local = snapshot?.local ?? null;
  const localMemPct =
    local && local.memoryTotalGb > 0
      ? Math.round((local.memoryUsedGb / local.memoryTotalGb) * 100)
      : 0;

  return (
    <div className="space-y-5">
      {/* Control Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs">
          <Server className="h-4 w-4 text-blue-400" />
          <span className="font-semibold text-slate-100">
            {isZh ? '远程算力服务器监控' : 'Remote Compute Servers'}
          </span>
          <span className="mono rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-slate-300">
            {onlineCount}/{workstations.length} {isZh ? '在线' : 'Online'}
          </span>
          {snapshot?.collectedAt && (
            <span className="mono text-[10px] text-slate-500">
              {isZh ? '最近刷新 ' : 'Updated '}
              {formatTimeShort(snapshot.collectedAt)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-white/10 bg-[#12161f] p-0.5 text-[11px]">
            {(
              [
                [5, '5s'],
                [10, '10s'],
                [30, '30s'],
                [0, isZh ? '暂停轮询' : 'Paused'],
              ] as Array<[number, string]>
            ).map(([sec, label]) => (
              <button
                key={sec}
                type="button"
                onClick={() => onChangePollInterval(sec)}
                className={`rounded-md px-2 py-1 transition ${
                  pollIntervalSec === sec
                    ? 'bg-blue-500/20 font-medium text-blue-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#242a38] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isZh ? '立即刷新' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Remote GPU Workstations */}
      {loading && !snapshot ? (
        <div
          className="flex min-h-[200px] items-center justify-center gap-2 rounded-lg border text-xs text-slate-400"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
          <span>{isZh ? '正在采集服务器实时资源指标…' : 'Collecting server telemetry…'}</span>
        </div>
      ) : workstations.length === 0 ? (
        <div
          className="flex min-h-[140px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center text-xs text-slate-400"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-strong)' }}
        >
          <Server className="h-6 w-6 opacity-50" />
          <div className="font-medium text-slate-200">
            {isZh ? '尚未配置远程算力工作站' : 'No Remote Compute Workstations Configured'}
          </div>
          <p className="max-w-md text-[11px] text-slate-500">
            {isZh
              ? '请前往右上角「系统设置 → 算力工作站」添加 AutoDL / RunPod 或本地 GPU 节点，即可在此实时监控 GPU 利用率、显存、温度与磁盘空间。'
              : 'Add an AutoDL, RunPod, or local GPU workstation in Settings to monitor live GPU, VRAM, thermal, and disk metrics here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {workstations.map((ws) => (
            <WorkstationResourceCard
              key={ws.workstationId}
              ws={ws}
              samples={historyByNode[ws.workstationId] ?? []}
              assignedTasks={activeTasks.filter((t) => t.workstationId === ws.workstationId)}
              onServiceAction={onServiceAction}
              onOpenLogs={handleOpenLogs}
              isZh={isZh}
            />
          ))}
        </div>
      )}

      {/* Local Host Telemetry Card */}
      {local && (
        <div
          className="space-y-2.5 rounded-lg border p-3"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Laptop className="h-4 w-4 text-sky-400" />
              <h3 className="text-xs font-semibold text-slate-100">
                {isZh ? '本机工作台资源（本地宿主）' : 'Local Host Resources'}
              </h3>
              <span className="mono rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-300">
                {local.hostname} · {local.platform}/{local.arch}
              </span>
            </div>
            <span className="mono text-[10px] text-slate-400">
              {isZh ? '已运行 ' : 'Uptime '}
              {formatUptime(local.uptimeSec, isZh)}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-white/8 bg-[#12161f] p-3">
              <div className="text-[10px] text-slate-400">{isZh ? '处理器与负载' : 'CPU & Load'}</div>
              <div className="mt-1 truncate text-xs font-medium text-slate-100" title={local.cpuModel}>
                {local.cpuModel}
              </div>
              <div className="mono mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
                <span>
                  {local.cpuCores} {isZh ? '核心' : 'cores'}
                </span>
                <span>
                  Load {local.loadAvg.map((v) => v.toFixed(2)).join(' / ')}
                </span>
              </div>
            </div>

            <div className="space-y-1.5 rounded-lg border border-white/8 bg-[#12161f] p-3">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-slate-400">{isZh ? '本机系统内存' : 'Host Memory'}</span>
                <span className="mono font-medium text-slate-200">
                  {local.memoryUsedGb.toFixed(1)} / {local.memoryTotalGb.toFixed(1)} GB (
                  {localMemPct}%)
                </span>
              </div>
              <UsageBar percent={localMemPct} tone="emerald" />
              <div className="mono text-[10px] text-slate-500">
                {isZh ? '可用 ' : 'Free '}
                {Math.max(0, local.memoryTotalGb - local.memoryUsedGb).toFixed(1)} GB
              </div>
            </div>

            <div className="rounded-lg border border-white/8 bg-[#12161f] p-3">
              <div className="text-[10px] text-slate-400">
                {isZh ? 'AirDirector 主进程占用' : 'AirDirector Main Process'}
              </div>
              <div className="mono mt-1 text-base font-semibold text-slate-100">
                {local.appRssMb} MB
                <span className="ml-1.5 text-[10px] font-normal text-slate-500">RSS</span>
              </div>
              <div className="mt-1 text-[10px] text-slate-500">
                {isZh ? '含 Electron 主进程与 SQLite 队列' : 'Electron main process & SQLite'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Agent Logs Modal */}
      {logsModal && (
        <ModalDialog
          open
          onClose={() => setLogsModal(null)}
          title={logsModal.title}
          panelClassName="max-w-3xl"
          bodyClassName="p-4"
        >
          <pre className="mono max-h-[60vh] overflow-auto rounded-lg border border-white/10 bg-[#0d1016] p-3 text-[11px] leading-relaxed text-slate-200">
            {logsModal.content || (isZh ? '(暂无日志输出)' : '(Empty log output)')}
          </pre>
        </ModalDialog>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Clapperboard,
  Clock,
  Cpu,
  ExternalLink,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Server,
  Square,
} from 'lucide-react';
import type {
  ProjectSummary,
  TaskKind,
  TaskProgress,
  WorkstationResourceSnapshot,
} from '@airdirector/shared';
import {
  formatDurationClock,
  formatTimeShort,
  getKindLabel,
  getQueueWaitMs,
  getTaskDurationMs,
} from './taskUtils';

interface LiveMonitorTabProps {
  activeTasks: TaskProgress[];
  projects: ProjectSummary[];
  workstationNames: Map<string, string>;
  workstationSnapshots: WorkstationResourceSnapshot[];
  canJumpTask: (task: TaskProgress) => boolean;
  onJumpTask: (task: TaskProgress) => void;
  onCancelTask: (taskId: string) => Promise<void>;
  onSwitchTab: (tab: 'history' | 'resources') => void;
  isZh: boolean;
}

export function TaskKindBadge({ kind, isZh }: { kind: TaskKind; isZh: boolean }): React.JSX.Element {
  if (kind === 'shoot_video') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-blue-500/15 px-2 py-0.5 text-[10px] font-medium text-blue-300">
        <Clapperboard className="h-3 w-3" />
        <span>{getKindLabel(kind, isZh)}</span>
      </span>
    );
  }
  if (kind === 'asset_image') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-300">
        <ImageIcon className="h-3 w-3" />
        <span>{getKindLabel(kind, isZh)}</span>
      </span>
    );
  }
  if (kind === 'workstation_sync') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
        <Server className="h-3 w-3" />
        <span>{getKindLabel(kind, isZh)}</span>
      </span>
    );
  }
  if (kind === 'agent_cli') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
        <Bot className="h-3 w-3" />
        <span>{getKindLabel(kind, isZh)}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-medium text-slate-300">
      <Activity className="h-3 w-3" />
      <span>{getKindLabel(kind, isZh)}</span>
    </span>
  );
}

export function LiveMonitorTab({
  activeTasks,
  projects,
  workstationNames,
  workstationSnapshots,
  canJumpTask,
  onJumpTask,
  onCancelTask,
  onSwitchTab,
  isZh,
}: LiveMonitorTabProps): React.JSX.Element {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [cancellingIds, setCancellingIds] = useState<Set<string>>(() => new Set());
  const [confirmStopAll, setConfirmStopAll] = useState(false);

  useEffect(() => {
    if (activeTasks.length === 0) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeTasks.length]);

  const runningTasks = activeTasks.filter((t) => t.status === 'running');
  const queuedTasks = activeTasks.filter((t) => t.status === 'queued');
  const projectMap = new Map(projects.map((p) => [p.projectId, p.title]));

  const handleStopOne = async (taskId: string): Promise<void> => {
    setCancellingIds((prev) => new Set(prev).add(taskId));
    try {
      await onCancelTask(taskId);
    } finally {
      setCancellingIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
    }
  };

  const handleStopAll = async (): Promise<void> => {
    setConfirmStopAll(false);
    await Promise.all(activeTasks.map((t) => handleStopOne(t.taskId)));
  };

  return (
    <div className="space-y-5">
      {/* Compact Live Node Strip */}
      {workstationSnapshots.length > 0 && (
        <div
          className="rounded-xl border p-3.5"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Cpu className="h-3.5 w-3.5 text-blue-400" />
              <span>{isZh ? '算力节点实时负载' : 'Live Compute Nodes'}</span>
            </div>
            <button
              type="button"
              onClick={() => onSwitchTab('resources')}
              className="flex items-center gap-1 text-[11px] text-blue-300 transition hover:underline"
            >
              <span>{isZh ? '查看完整资源监控' : 'Full Resource Monitor'}</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {workstationSnapshots.map((ws) => {
              const online = ws.agentOnline || ws.comfyOnline;
              const util = ws.telemetry?.gpuUtilPercent;
              const vramUsed = ws.telemetry?.vramUsedGb;
              const vramTotal = ws.telemetry?.vramTotalGb;
              const vramPct =
                typeof vramUsed === 'number' && typeof vramTotal === 'number' && vramTotal > 0
                  ? Math.min(100, Math.round((vramUsed / vramTotal) * 100))
                  : null;
              const assignedCount = activeTasks.filter(
                (t) => t.workstationId === ws.workstationId
              ).length;

              return (
                <div
                  key={ws.workstationId}
                  className="flex flex-col gap-1.5 rounded-lg border border-white/8 bg-[#12161f] px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          online ? 'bg-emerald-400' : 'bg-slate-500'
                        }`}
                      />
                      <span className="truncate text-xs font-medium text-slate-100">
                        {ws.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-[10px]">
                      {assignedCount > 0 && (
                        <span className="mono rounded bg-blue-500/20 px-1.5 py-0.5 text-blue-300">
                          {assignedCount} {isZh ? '任务' : 'jobs'}
                        </span>
                      )}
                      {ws.comfyQueue && (ws.comfyQueue.running > 0 || ws.comfyQueue.pending > 0) && (
                        <span className="mono rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                          Q {ws.comfyQueue.running}/{ws.comfyQueue.pending}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-[10px] text-slate-400">
                    <span className="truncate">{ws.gpuModel || (isZh ? '未探测 GPU' : 'GPU N/A')}</span>
                    <div className="mono flex shrink-0 items-center gap-2">
                      <span>
                        GPU {typeof util === 'number' ? `${util}%` : '—'}
                      </span>
                      <span>
                        VRAM{' '}
                        {vramPct !== null ? `${vramUsed}/${vramTotal}G (${vramPct}%)` : '—'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Queue Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs">
          <span className="font-semibold text-slate-100">
            {isZh ? '当前活动队列' : 'Active Execution Queue'}
          </span>
          <span className="mono rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-300">
            {isZh ? `运行中 ${runningTasks.length}` : `${runningTasks.length} Running`}
          </span>
          <span className="mono rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300">
            {isZh ? `排队中 ${queuedTasks.length}` : `${queuedTasks.length} Queued`}
          </span>
        </div>

        {activeTasks.length > 1 && (
          <div className="flex items-center gap-2">
            {confirmStopAll ? (
              <>
                <span className="text-[11px] text-rose-300">
                  {isZh ? '确认停止全部运行中任务？' : 'Stop all active tasks?'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleStopAll()}
                  className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
                >
                  {isZh ? '确认停止' : 'Confirm'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmStopAll(false)}
                  className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                >
                  {isZh ? '取消' : 'Cancel'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmStopAll(true)}
                className="flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/25"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>{isZh ? '停止全部任务' : 'Stop All'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Active Task Cards or Empty State */}
      {activeTasks.length === 0 ? (
        <div
          className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed p-5 text-center"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-card)' }}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-400">
            <Activity className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <div className="text-sm font-semibold text-slate-100">
              {isZh ? '当前没有正在运行的后台任务' : 'No Active Background Tasks'}
            </div>
            <p className="max-w-md text-xs text-slate-400">
              {isZh
                ? '当您发起镜头拍摄、资产图生图、AI 智能体任务或远程节点同步时，实时进度与耗时将自动在此展示。'
                : 'Shot renders, asset generations, agent CLI runs, and workstation sync jobs will stream live progress here.'}
            </p>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSwitchTab('history')}
              className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10"
            >
              <History className="h-3.5 w-3.5" />
              <span>{isZh ? '查看历史任务' : 'View History'}</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchTab('resources')}
              className="flex items-center gap-1.5 rounded-lg border border-blue-500/35 bg-blue-500/15 px-3 py-1.5 text-xs font-medium text-blue-300 transition hover:bg-blue-500/25"
            >
              <Server className="h-3.5 w-3.5" />
              <span>{isZh ? '监控服务器资源' : 'Server Resources'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {activeTasks.map((task, idx) => {
            const isQueued = task.status === 'queued';
            const elapsedMs = getTaskDurationMs(task, nowMs);
            const waitMs = getQueueWaitMs(task, nowMs);
            const wsName = task.workstationId
              ? workstationNames.get(task.workstationId) ?? task.workstationId
              : null;
            const projectName = task.projectId ? projectMap.get(task.projectId) ?? task.projectId : null;
            const isCancelling = cancellingIds.has(task.taskId);
            const canJump = canJumpTask(task);

            return (
              <div
                key={task.taskId}
                className={`space-y-2.5 rounded-xl border p-3 transition ${
                  isQueued
                    ? 'border-amber-500/30 bg-amber-500/[0.04]'
                    : 'border-blue-500/35 bg-blue-500/[0.06]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mono rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-400">
                        #{idx + 1}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isQueued
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-blue-500/20 text-blue-300'
                        }`}
                      >
                        <Loader2
                          className={`h-3 w-3 ${isQueued ? '' : 'animate-spin'}`}
                        />
                        <span>{isQueued ? (isZh ? '排队等待' : 'Queued') : isZh ? '执行中' : 'Running'}</span>
                      </span>
                      <TaskKindBadge kind={task.kind} isZh={isZh} />
                      <h3 className="truncate text-sm font-semibold text-slate-100">
                        {task.label}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      <span className="mono text-[10px] text-slate-500">ID: {task.taskId}</span>
                      {wsName && (
                        <span className="inline-flex items-center gap-1">
                          <Server className="h-3 w-3 text-slate-500" />
                          <span>{wsName}</span>
                        </span>
                      )}
                      {projectName && (
                        <span className="inline-flex items-center gap-1">
                          <Layers className="h-3 w-3 text-slate-500" />
                          <span>{projectName}</span>
                        </span>
                      )}
                      <span className="mono inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-slate-500" />
                        <span>
                          {isZh ? '发起 ' : 'Created '}
                          {formatTimeShort(task.createdAt)}
                        </span>
                      </span>
                      <span className="mono text-blue-300">
                        {isQueued
                          ? `${isZh ? '已等待 ' : 'Waiting '}${formatDurationClock(waitMs)}`
                          : `${isZh ? '已耗时 ' : 'Elapsed '}${formatDurationClock(elapsedMs)}`}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {canJump && (
                      <button
                        type="button"
                        onClick={() => onJumpTask(task)}
                        className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-blue-300 transition hover:bg-blue-500/20"
                      >
                        {isZh ? '跳转定位' : 'Open'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isCancelling}
                      onClick={() => void handleStopOne(task.taskId)}
                      className="flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/30 disabled:opacity-50"
                    >
                      <Square className="h-3 w-3 fill-current" />
                      <span>
                        {isCancelling
                          ? isZh
                            ? '正在停止…'
                            : 'Stopping…'
                          : isZh
                            ? '停止任务'
                            : 'Stop'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Progress Bar & Step Info */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-slate-300">
                      {task.message ||
                        (isQueued
                          ? isZh
                            ? '等待算力资源释放…'
                            : 'Waiting for available compute slot…'
                          : isZh
                            ? '正在处理中…'
                            : 'Processing…')}
                    </span>
                    <div className="mono flex shrink-0 items-center gap-2 text-xs font-semibold text-blue-300">
                      {typeof task.step === 'number' && typeof task.maxSteps === 'number' && task.maxSteps > 0 && (
                        <span className="text-[11px] font-normal text-slate-400">
                          Step {task.step}/{task.maxSteps}
                        </span>
                      )}
                      <span>{task.percent}%</span>
                    </div>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isQueued ? 'bg-amber-400/80' : 'bg-blue-500'
                      }`}
                      style={{ width: `${Math.max(4, Math.min(100, task.percent))}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

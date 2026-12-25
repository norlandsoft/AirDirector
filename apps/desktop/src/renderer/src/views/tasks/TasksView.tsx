import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clapperboard,
  Image as ImageIcon,
  Loader2,
  Server,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { TaskKind, TaskProgress } from '@airdirector/shared';
import { useAppStore } from '../../stores/useAppStore';

type StatusFilter = 'all' | 'active' | 'completed' | 'failed';

function TaskKindBadge({ kind, isZh }: { kind: TaskKind; isZh: boolean }): React.JSX.Element {
  if (kind === 'shoot_video') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-300">
        <Clapperboard className="h-3 w-3" />
        <span>{isZh ? '视频拍摄' : 'Shoot'}</span>
      </span>
    );
  }
  if (kind === 'asset_image') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
        <ImageIcon className="h-3 w-3" />
        <span>{isZh ? '资产生成' : 'Asset'}</span>
      </span>
    );
  }
  if (kind === 'workstation_sync') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
        <Server className="h-3 w-3" />
        <span>{isZh ? '节点同步' : 'Sync'}</span>
      </span>
    );
  }
  if (kind === 'agent_cli') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
        <Bot className="h-3 w-3" />
        <span>{isZh ? '智能体' : 'Agent'}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
      <Activity className="h-3 w-3" />
      <span>{isZh ? '其他任务' : 'Task'}</span>
    </span>
  );
}

function formatTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function TasksView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const isZh = language === 'zh';
  const tasks = useAppStore((s) => s.tasks);
  const setTasks = useAppStore((s) => s.setTasks);
  const shots = useAppStore((s) => s.shots);
  const activeProject = useAppStore((s) => s.activeProject);
  const previousRoute = useAppStore((s) => s.previousRoute);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [kindFilter, setKindFilter] = useState<TaskKind | 'all'>('all');

  const counts = useMemo(() => {
    let active = 0;
    let completed = 0;
    let failed = 0;
    for (const t of tasks) {
      if (t.status === 'queued' || t.status === 'running') active += 1;
      else if (t.status === 'completed') completed += 1;
      else failed += 1;
    }
    return { all: tasks.length, active, completed, failed };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter === 'active' && t.status !== 'queued' && t.status !== 'running') {
        return false;
      }
      if (statusFilter === 'completed' && t.status !== 'completed') return false;
      if (statusFilter === 'failed' && t.status !== 'failed' && t.status !== 'cancelled') {
        return false;
      }
      if (kindFilter !== 'all' && t.kind !== kindFilter) return false;
      return true;
    });
  }, [tasks, statusFilter, kindFilter]);

  const handleBack = (): void => {
    if (previousRoute && previousRoute !== 'tasks') {
      setActiveRoute(previousRoute);
    } else {
      setActiveRoute(activeProject ? 'shoot' : 'workbench');
    }
  };

  const handleJump = (task: TaskProgress): void => {
    if (task.kind === 'shoot_video' && task.shotId && activeProject) {
      const targetShot = shots.find((s) => s.id === task.shotId);
      if (targetShot) setSelectedChapterId(targetShot.chapterId);
      setSelectedShotId(task.shotId);
      setActiveRoute('shoot');
      return;
    }
    if (task.kind === 'asset_image') {
      if (task.scope === 'project' && activeProject) {
        setActiveRoute('project-assets');
      } else {
        setActiveRoute('asset-pool');
      }
    }
  };

  const handleCancel = async (taskId: string): Promise<void> => {
    await window.airDirector?.cancelTask(taskId);
  };

  const handleClearFinished = async (): Promise<void> => {
    const next = await window.airDirector?.clearFinishedTasks();
    if (next) setTasks(next);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <header
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-5 py-3"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#242a38]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? '返回' : 'Back'}</span>
          </button>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-blue-400" />
            <h1 className="text-sm font-semibold text-slate-100">
              {isZh ? '全部后台任务' : 'All Background Tasks'}
            </h1>
            <span className="mono rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-slate-300">
              {tasks.length}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {counts.completed + counts.failed > 0 && (
            <button
              type="button"
              onClick={() => void handleClearFinished()}
              className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-300 transition hover:bg-[#242a38] hover:text-slate-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{isZh ? '清空已完成记录' : 'Clear Finished'}</span>
            </button>
          )}
        </div>
      </header>

      {/* Filter Bar */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5"
        style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              ['all', isZh ? `全部 (${counts.all})` : `All (${counts.all})`],
              ['active', isZh ? `进行中 (${counts.active})` : `Active (${counts.active})`],
              ['completed', isZh ? `已完成 (${counts.completed})` : `Completed (${counts.completed})`],
              ['failed', isZh ? `失败/取消 (${counts.failed})` : `Failed/Cancelled (${counts.failed})`],
            ] as Array<[StatusFilter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setStatusFilter(id)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                statusFilter === id
                  ? 'border-blue-500/45 bg-blue-500/20 text-blue-200'
                  : 'border-white/8 bg-white/5 text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          {(
            [
              ['all', isZh ? '全部类型' : 'All Types'],
              ['shoot_video', isZh ? '视频拍摄' : 'Shoot'],
              ['asset_image', isZh ? '资产生成' : 'Asset'],
              ['agent_cli', isZh ? '智能体' : 'Agent'],
              ['workstation_sync', isZh ? '节点同步' : 'Sync'],
            ] as Array<[TaskKind | 'all', string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setKindFilter(id)}
              className={`rounded-md px-2 py-1 transition ${
                kindFilter === id
                  ? 'bg-white/12 text-slate-100 font-medium'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Full Task List (FIFO order: earliest initiated at top) */}
      <div className="flex-1 overflow-y-auto p-5">
        {filteredTasks.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/12 text-xs text-slate-500">
            <Activity className="h-6 w-6 opacity-50" />
            <span>
              {tasks.length === 0
                ? isZh
                  ? '当前没有运行中或历史后台任务'
                  : 'No active or recent background tasks'
                : isZh
                  ? '当前筛选条件下没有任务'
                  : 'No tasks match current filters'}
            </span>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-2.5">
            {filteredTasks.map((task, idx) => {
              const isRunning = task.status === 'queued' || task.status === 'running';
              const canJump =
                (task.kind === 'shoot_video' && Boolean(task.shotId) && Boolean(activeProject)) ||
                task.kind === 'asset_image';

              return (
                <div
                  key={task.taskId}
                  className={`space-y-2 rounded-xl border p-3.5 transition ${
                    isRunning
                      ? 'border-blue-500/35 bg-blue-500/[0.06]'
                      : task.status === 'failed'
                        ? 'border-rose-500/30 bg-rose-500/[0.05]'
                        : 'border-white/10 bg-[#12161f]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="mono shrink-0 text-[10px] text-slate-500">
                        #{idx + 1}
                      </span>
                      <TaskKindBadge kind={task.kind} isZh={isZh} />
                      <span className="truncate text-xs font-semibold text-slate-100">
                        {task.label}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="mono text-[10px] text-slate-500">
                        {isZh ? '发起 ' : 'Started '}
                        {formatTime(task.createdAt)}
                        {task.finishedAt
                          ? ` · ${isZh ? '结束 ' : 'Ended '}${formatTime(task.finishedAt)}`
                          : ''}
                      </span>

                      {canJump && (
                        <button
                          type="button"
                          onClick={() => handleJump(task)}
                          className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-blue-300 transition hover:bg-blue-500/20"
                        >
                          {isZh ? '查看' : 'Open'}
                        </button>
                      )}

                      {isRunning && (
                        <button
                          type="button"
                          onClick={() => void handleCancel(task.taskId)}
                          title={isZh ? '停止任务' : 'Stop Task'}
                          className="flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/30"
                        >
                          <Square className="h-2.5 w-2.5 fill-current text-rose-400" />
                          <span>{isZh ? '停止' : 'Stop'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isRunning ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
                          <span className="truncate">
                            {task.message ||
                              (task.status === 'queued'
                                ? isZh
                                  ? '排队等待中…'
                                  : 'Queued…'
                                : isZh
                                  ? '执行中…'
                                  : 'Running…')}
                          </span>
                        </span>
                        <span className="mono shrink-0 text-[11px] font-medium text-blue-300">
                          {task.percent}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/40">
                        <div
                          className="h-full rounded-full bg-blue-500 transition-all duration-300"
                          style={{ width: `${Math.max(4, Math.min(100, task.percent))}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 text-[11px]">
                      {task.status === 'completed' ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : task.status === 'failed' ? (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      )}
                      <span
                        className={`min-w-0 flex-1 break-words ${
                          task.status === 'completed'
                            ? 'text-emerald-300'
                            : task.status === 'failed'
                              ? 'text-rose-300'
                              : 'text-slate-400'
                        }`}
                      >
                        {task.status === 'failed'
                          ? task.error || task.message || (isZh ? '任务失败' : 'Failed')
                          : task.resultSummary || task.message || (isZh ? '已完成' : 'Completed')}
                      </span>
                    </div>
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

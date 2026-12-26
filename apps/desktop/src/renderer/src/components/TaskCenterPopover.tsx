import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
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
import type { TaskProgress } from '@airdirector/shared';
import { useAppStore } from '../stores/useAppStore';

interface TaskCenterPopoverProps {
  pillStyle?: React.CSSProperties;
  pillRounded?: boolean;
}

function TaskKindIcon({ kind }: { kind: TaskProgress['kind'] }): React.JSX.Element {
  if (kind === 'shoot_video') return <Clapperboard className="h-3.5 w-3.5 text-blue-400" />;
  if (kind === 'asset_image') return <ImageIcon className="h-3.5 w-3.5 text-violet-400" />;
  if (kind === 'workstation_sync') return <Server className="h-3.5 w-3.5 text-amber-400" />;
  if (kind === 'agent_cli') return <Bot className="h-3.5 w-3.5 text-emerald-400" />;
  return <Activity className="h-3.5 w-3.5 text-slate-400" />;
}

export function TaskCenterPopover({
  pillStyle,
  pillRounded = false,
}: TaskCenterPopoverProps): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const isZh = language === 'zh';
  const tasks = useAppStore((s) => s.tasks);
  const setTasks = useAppStore((s) => s.setTasks);
  const shots = useAppStore((s) => s.shots);
  const activeProject = useAppStore((s) => s.activeProject);
  const activeRoute = useAppStore((s) => s.activeRoute);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const { activeTasks, finishedTasks, failedCount, visibleTasks } = useMemo(() => {
    const active = tasks.filter((t) => t.status === 'queued' || t.status === 'running');
    const finished = tasks
      .filter((t) => t.status !== 'queued' && t.status !== 'running')
      .sort((a, b) =>
        (b.finishedAt ?? b.updatedAt ?? b.createdAt).localeCompare(
          a.finishedAt ?? a.updatedAt ?? a.createdAt
        )
      );
    const failed = finished.filter((t) => t.status === 'failed').length;
    return {
      activeTasks: active,
      finishedTasks: finished,
      failedCount: failed,
      visibleTasks: [...active, ...finished].slice(0, 5),
    };
  }, [tasks]);

  const primaryActive = activeTasks[0] ?? null;
  const isOnTasksPage = activeRoute === 'tasks';

  const handleJump = (task: TaskProgress): void => {
    if (task.kind === 'shoot_video' && task.shotId && activeProject) {
      const targetShot = shots.find((s) => s.id === task.shotId);
      if (targetShot) {
        setSelectedChapterId(targetShot.chapterId);
      }
      setSelectedShotId(task.shotId);
      setActiveRoute('shoot');
      setOpen(false);
      return;
    }
    if (task.kind === 'asset_image') {
      if (task.scope === 'project' && activeProject) {
        setActiveRoute('project-assets');
      } else {
        setActiveRoute('asset-pool');
      }
      setOpen(false);
    }
  };

  const handleOpenCenter = (): void => {
    setOpen(false);
    setActiveRoute('tasks');
  };

  const handleCancel = async (taskId: string): Promise<void> => {
    await window.airDirector?.cancelTask(taskId);
  };

  const handleClearFinished = async (): Promise<void> => {
    const next = await window.airDirector?.clearFinishedTasks();
    if (next) setTasks(next);
  };

  const triggerRadius = pillRounded ? 'rounded-full' : 'rounded-md';

  return (
    <div ref={containerRef} className="titlebar-no-drag relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={isZh ? '全局后台任务中心' : 'Background Task Center'}
        style={activeTasks.length > 0 || isOnTasksPage ? undefined : pillStyle}
        className={`flex items-center gap-1.5 ${triggerRadius} border px-2.5 py-1 text-[11px] font-medium transition ${
          activeTasks.length > 0
            ? 'border-blue-500/45 bg-blue-500/15 text-blue-200 hover:bg-blue-500/25'
            : isOnTasksPage
              ? 'border-blue-500/45 bg-blue-500/20 text-blue-300'
              : pillRounded
                ? 'shadow-sm backdrop-blur-md hover:brightness-95'
                : 'border-white/10 bg-[#1d222e] text-slate-300 hover:bg-[#242a38]'
        }`}
      >
        {activeTasks.length > 0 ? (
          <>
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
            <span className="max-w-[140px] truncate">
              {activeTasks.length === 1 && primaryActive
                ? `${primaryActive.percent}%`
                : isZh
                  ? `${activeTasks.length} 个任务运行中`
                  : `${activeTasks.length} Running`}
            </span>
          </>
        ) : (
          <>
            <Activity
              className={`h-3.5 w-3.5 shrink-0 ${isOnTasksPage ? 'text-blue-400' : 'text-slate-400'}`}
            />
            {finishedTasks.length > 0 && (
              <span className="mono text-[10px] text-slate-400">{finishedTasks.length}</span>
            )}
          </>
        )}
      </button>

      {open && (
        <div
          className="titlebar-no-drag absolute right-0 top-full z-[90] mt-2 flex w-[370px] max-w-[90vw] flex-col overflow-hidden rounded-xl border shadow-2xl backdrop-blur-xl"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          {/* Popover Header */}
          <div
            className="flex items-center justify-between border-b px-3.5 py-2.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-blue-400" />
              <span className="text-xs font-semibold text-slate-100">
                {isZh ? '后台任务中心' : 'Background Tasks'}
              </span>
              {activeTasks.length > 0 && (
                <span className="mono rounded-full bg-blue-500/20 px-1.5 py-0.5 text-[10px] text-blue-300">
                  {activeTasks.length}
                </span>
              )}
              {failedCount > 0 && (
                <span className="mono rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                  {failedCount} {isZh ? '失败' : 'err'}
                </span>
              )}
            </div>
            {finishedTasks.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearFinished()}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 transition hover:bg-white/10 hover:text-slate-200"
              >
                <Trash2 className="h-3 w-3" />
                <span>{isZh ? '清空已完成' : 'Clear Done'}</span>
              </button>
            )}
          </div>

          {/* Recent Task Preview List */}
          <div className="max-h-[380px] space-y-2 overflow-y-auto p-2.5">
            {tasks.length === 0 ? (
              <div className="py-7 text-center text-xs text-slate-500">
                {isZh ? '当前没有运行中或最近的后台任务' : 'No active or recent background tasks'}
              </div>
            ) : (
              visibleTasks.map((task) => {
                const isRunning = task.status === 'queued' || task.status === 'running';
                const canJump =
                  (task.kind === 'shoot_video' && Boolean(task.shotId) && Boolean(activeProject)) ||
                  task.kind === 'asset_image';

                return (
                  <div
                    key={task.taskId}
                    className={`space-y-1.5 rounded-lg border p-2.5 ${
                      isRunning
                        ? 'border-blue-500/35 bg-blue-500/[0.07]'
                        : task.status === 'failed'
                          ? 'border-rose-500/30 bg-rose-500/[0.06]'
                          : 'border-white/8 bg-white/[0.02]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <TaskKindIcon kind={task.kind} />
                        <span className="truncate text-xs font-medium text-slate-100">
                          {task.label}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {canJump && (
                          <button
                            type="button"
                            onClick={() => handleJump(task)}
                            className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-blue-300 transition hover:bg-blue-500/20"
                          >
                            {isZh ? '查看' : 'Open'}
                          </button>
                        )}
                        {isRunning && (
                          <button
                            type="button"
                            onClick={() => void handleCancel(task.taskId)}
                            title={isZh ? '停止任务' : 'Stop Task'}
                            className="flex h-5 w-5 items-center justify-center rounded border border-rose-500/35 bg-rose-500/15 text-rose-400 transition hover:bg-rose-500/30"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isRunning ? (
                      <>
                        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
                          <span className="truncate">
                            {task.message || (isZh ? '执行中…' : 'Running…')}
                          </span>
                          <span className="mono shrink-0 text-blue-300">{task.percent}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/40">
                          <div
                            className="h-full rounded-full bg-blue-500 transition-all duration-300"
                            style={{ width: `${Math.max(4, Math.min(100, task.percent))}%` }}
                          />
                        </div>
                      </>
                    ) : (
                      <div className="flex items-start gap-1.5 text-[10px]">
                        {task.status === 'completed' ? (
                          <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                        ) : task.status === 'failed' ? (
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-rose-400" />
                        ) : (
                          <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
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
              })
            )}
          </div>

          {/* Permanent Entry Footer to Full Background Task Center */}
          <div
            className="border-t p-2.5"
            style={{
              background: 'var(--bg-strip)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              onClick={handleOpenCenter}
              className="flex w-full items-center justify-between rounded-lg border border-blue-500/35 bg-blue-500/15 px-3 py-2 text-xs font-medium text-blue-200 transition hover:bg-blue-500/25"
            >
              <div className="flex flex-col items-start text-left">
                <span className="leading-tight">
                  {isZh
                    ? `进入后台任务中心${tasks.length > 0 ? `（共 ${tasks.length} 条）` : ''}`
                    : `Open Task Center${tasks.length > 0 ? ` (${tasks.length})` : ''}`}
                </span>
                <span className="mt-0.5 text-[10px] font-normal text-slate-400">
                  {isZh
                    ? '运行监控 · 历史记录 · 执行统计 · 服务器资源'
                    : 'Live Monitor · History · Analytics · Server Resources'}
                </span>
              </div>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-blue-400" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

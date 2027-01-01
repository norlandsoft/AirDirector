import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  History,
  Layers,
  RotateCw,
  Search,
  Server,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { ProjectSummary, TaskKind, TaskProgress } from '@airdirector/shared';
import { TaskKindBadge } from './LiveMonitorTab';
import {
  TASK_KINDS,
  formatDateTime,
  formatDuration,
  getKindLabel,
  getQueueWaitMs,
  getStatusLabel,
  getTaskDurationMs,
} from './taskUtils';

type HistoryStatusFilter = 'all' | 'completed' | 'failed' | 'cancelled';
type HistorySort = 'newest' | 'oldest' | 'longest';

interface TaskHistoryTabProps {
  finishedTasks: TaskProgress[];
  projects: ProjectSummary[];
  workstationNames: Map<string, string>;
  canJumpTask: (task: TaskProgress) => boolean;
  onJumpTask: (task: TaskProgress) => void;
  onDeleteTask: (taskId: string) => Promise<void>;
  onClearFinished: () => Promise<void>;
  isZh: boolean;
}

export function TaskHistoryTab({
  finishedTasks,
  projects,
  workstationNames,
  canJumpTask,
  onJumpTask,
  onDeleteTask,
  onClearFinished,
  isZh,
}: TaskHistoryTabProps): React.JSX.Element {
  const [statusFilter, setStatusFilter] = useState<HistoryStatusFilter>('all');
  const [kindFilter, setKindFilter] = useState<TaskKind | 'all'>('all');
  const [wsFilter, setWsFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<HistorySort>('newest');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.projectId, p.title])),
    [projects]
  );

  const workstationFilterOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const t of finishedTasks) {
      if (t.workstationId) ids.add(t.workstationId);
    }
    return Array.from(ids).map((id) => ({
      id,
      name: workstationNames.get(id) ?? id,
    }));
  }, [finishedTasks, workstationNames]);

  const counts = useMemo(() => {
    let completed = 0;
    let failed = 0;
    let cancelled = 0;
    for (const t of finishedTasks) {
      if (t.status === 'completed') completed += 1;
      else if (t.status === 'failed') failed += 1;
      else cancelled += 1;
    }
    return { all: finishedTasks.length, completed, failed, cancelled };
  }, [finishedTasks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = finishedTasks.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (kindFilter !== 'all' && t.kind !== kindFilter) return false;
      if (wsFilter !== 'all' && (t.workstationId ?? '__local__') !== wsFilter) return false;
      if (q) {
        const wsName = t.workstationId ? (workstationNames.get(t.workstationId) ?? '') : '';
        const haystack = [
          t.taskId,
          t.label,
          t.message ?? '',
          t.error ?? '',
          t.resultSummary ?? '',
          wsName,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'longest') {
        const da = getTaskDurationMs(a) ?? -1;
        const db = getTaskDurationMs(b) ?? -1;
        return db - da;
      }
      const ta = a.finishedAt ?? a.updatedAt ?? a.createdAt;
      const tb = b.finishedAt ?? b.updatedAt ?? b.createdAt;
      return sortBy === 'newest' ? tb.localeCompare(ta) : ta.localeCompare(tb);
    });

    return list;
  }, [finishedTasks, statusFilter, kindFilter, wsFilter, search, sortBy, workstationNames]);

  const handleCopy = async (key: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Ignore clipboard error
    }
  };

  return (
    <div className="space-y-4">
      {/* Search & Filter Toolbar */}
      <div
        className="space-y-3 rounded-lg border p-3.5"
        style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Search box */}
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isZh
                  ? '搜索任务名称、ID、错误信息或节点…'
                  : 'Search task label, ID, error, or node…'
              }
              className="w-full rounded-lg border border-white/10 bg-[#11141b] py-1.5 pl-8 pr-3 text-xs text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sort */}
            <div className="flex items-center rounded-lg border border-white/10 bg-[#11141b] p-0.5 text-[11px]">
              {(
                [
                  ['newest', isZh ? '最新优先' : 'Newest'],
                  ['oldest', isZh ? '最早优先' : 'Oldest'],
                  ['longest', isZh ? '耗时最长' : 'Longest'],
                ] as Array<[HistorySort, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSortBy(id)}
                  className={`rounded-md px-2 py-1 transition ${
                    sortBy === id
                      ? 'bg-blue-500/20 font-medium text-blue-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Clear all finished */}
            {finishedTasks.length > 0 && (
              confirmClear ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClear(false);
                      void onClearFinished();
                    }}
                    className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-rose-500"
                  >
                    {isZh ? '确认清空' : 'Confirm Clear'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
                  >
                    {isZh ? '取消' : 'Cancel'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-300 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{isZh ? '清空全部历史' : 'Clear History'}</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* Status + Kind + Workstation Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `${isZh ? '全部' : 'All'} (${counts.all})`],
                ['completed', `${isZh ? '成功' : 'Completed'} (${counts.completed})`],
                ['failed', `${isZh ? '失败' : 'Failed'} (${counts.failed})`],
                ['cancelled', `${isZh ? '已取消' : 'Cancelled'} (${counts.cancelled})`],
              ] as Array<[HistoryStatusFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setStatusFilter(id)}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  statusFilter === id
                    ? 'border-blue-500/45 bg-blue-500/20 text-blue-200'
                    : 'border-white/8 bg-white/5 text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setKindFilter('all')}
              className={`rounded-md px-2 py-1 transition ${
                kindFilter === 'all'
                  ? 'bg-white/12 font-medium text-slate-100'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {isZh ? '全部类型' : 'All Types'}
            </button>
            {TASK_KINDS.filter((k) => k !== 'other').map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`rounded-md px-2 py-1 transition ${
                  kindFilter === k
                    ? 'bg-white/12 font-medium text-slate-100'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                {getKindLabel(k, isZh)}
              </button>
            ))}

            {workstationFilterOptions.length > 0 && (
              <select
                value={wsFilter}
                onChange={(e) => setWsFilter(e.target.value)}
                aria-label={isZh ? '按节点筛选' : 'Filter by node'}
                className="ml-1 rounded-md border border-white/10 bg-[#11141b] px-2 py-1 text-[11px] text-slate-300 outline-none focus:border-blue-500"
              >
                <option value="all">{isZh ? '全部节点' : 'All Nodes'}</option>
                {workstationFilterOptions.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
                <option value="__local__">{isZh ? '本地 / CLI' : 'Local / CLI'}</option>
              </select>
            )}
          </div>
        </div>
      </div>

      {/* History List */}
      {filtered.length === 0 ? (
        <div
          className="flex min-h-[240px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed text-xs text-slate-500"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-card)' }}
        >
          <History className="h-6 w-6 opacity-50" />
          <span>
            {finishedTasks.length === 0
              ? isZh
                ? '暂无历史任务记录（已完成的后台任务会自动持久化保存）'
                : 'No historical task records yet'
              : isZh
                ? '当前筛选条件下没有匹配的历史任务'
                : 'No historical tasks match current filters'}
          </span>
        </div>
      ) : (
        <div
          className="overflow-hidden rounded-lg border divide-y"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          {filtered.map((task) => {
            const isExpanded = expandedId === task.taskId;
            const durationMs = getTaskDurationMs(task);
            const waitMs = getQueueWaitMs(task);
            const wsName = task.workstationId
              ? workstationNames.get(task.workstationId) ?? task.workstationId
              : null;
            const projectName = task.projectId
              ? projectMap.get(task.projectId) ?? task.projectId
              : null;
            const canJump = canJumpTask(task);

            return (
              <div key={task.taskId} className="transition hover:bg-white/[0.02]">
                {/* Main Row */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setExpandedId(isExpanded ? null : task.taskId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setExpandedId(isExpanded ? null : task.taskId);
                    }
                  }}
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="shrink-0 text-slate-500">
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </span>

                    {task.status === 'completed' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : task.status === 'failed' ? (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-slate-400" />
                    )}

                    <TaskKindBadge kind={task.kind} isZh={isZh} />

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-slate-100">
                        {task.label}
                      </div>
                      <div
                        className={`truncate text-[11px] ${
                          task.status === 'failed'
                            ? 'text-rose-300'
                            : task.status === 'completed'
                              ? 'text-slate-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {task.status === 'failed'
                          ? task.error || task.message || (isZh ? '执行失败' : 'Failed')
                          : task.resultSummary ||
                            task.message ||
                            getStatusLabel(task.status, isZh)}
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-3 text-[11px]"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {wsName && (
                      <span className="hidden items-center gap-1 rounded bg-white/5 px-2 py-0.5 text-[10px] text-slate-400 md:inline-flex">
                        <Server className="h-3 w-3" />
                        <span className="max-w-[110px] truncate">{wsName}</span>
                      </span>
                    )}

                    <span className="mono flex items-center gap-1 text-slate-300">
                      <Clock className="h-3 w-3 text-slate-500" />
                      <span>{formatDuration(durationMs, isZh)}</span>
                    </span>

                    {typeof task.costCny === 'number' && task.costCny > 0 && (
                      <span className="mono rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                        ¥{task.costCny.toFixed(2)}
                      </span>
                    )}

                    <span className="mono hidden text-[10px] text-slate-500 sm:inline">
                      {formatDateTime(task.finishedAt ?? task.createdAt)}
                    </span>

                    {(task.status === 'failed' || task.status === 'cancelled') &&
                      task.kind === 'shoot_video' &&
                      task.shotId && (
                        <button
                          type="button"
                          onClick={() => void window.airDirector?.retryTask(task.taskId)}
                          title={isZh ? '一键重试该拍摄任务' : 'Retry shoot task'}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/15 px-2 py-1 text-[11px] text-amber-200 transition hover:bg-amber-500/25"
                        >
                          <RotateCw className="h-3 w-3" />
                          <span>{isZh ? '重试' : 'Retry'}</span>
                        </button>
                      )}

                    {canJump && (
                      <button
                        type="button"
                        onClick={() => onJumpTask(task)}
                        className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-blue-300 transition hover:bg-blue-500/20"
                      >
                        {isZh ? '查看' : 'Open'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void onDeleteTask(task.taskId)}
                      title={isZh ? '删除该历史记录' : 'Delete record'}
                      className="rounded-md p-1 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Expanded Detail Inspector */}
                {isExpanded && (
                  <div
                    className="border-t px-3.5 py-2.5 text-xs"
                    style={{
                      background: 'var(--bg-strip)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <div className="text-[10px] text-slate-500">
                          {isZh ? '任务 ID' : 'Task ID'}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <span className="mono truncate text-[11px] text-slate-200">
                            {task.taskId}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(`id:${task.taskId}`, task.taskId)}
                            className="text-slate-500 hover:text-slate-200"
                            title={isZh ? '复制任务 ID' : 'Copy Task ID'}
                          >
                            {copiedId === `id:${task.taskId}` ? (
                              <Check className="h-3 w-3 text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] text-slate-500">
                          {isZh ? '执行状态 / 耗时' : 'Status / Duration'}
                        </div>
                        <div className="mono mt-0.5 text-[11px] text-slate-200">
                          {getStatusLabel(task.status, isZh)} · {formatDuration(durationMs, isZh)}
                          {waitMs !== null && waitMs >= 1000
                            ? ` (${isZh ? '排队 ' : 'wait '}${formatDuration(waitMs, isZh)})`
                            : ''}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] text-slate-500">
                          {isZh ? '所属项目 / 节点' : 'Project / Node'}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-200">
                          <span className="inline-flex items-center gap-1">
                            <Layers className="h-3 w-3 text-slate-500" />
                            <span>{projectName || (isZh ? '全局' : 'Global')}</span>
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Server className="h-3 w-3 text-slate-500" />
                            <span>{wsName || (isZh ? '本地' : 'Local')}</span>
                          </span>
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] text-slate-500">
                          {isZh ? '时间线' : 'Timeline'}
                        </div>
                        <div className="mono mt-0.5 space-y-0.5 text-[10px] text-slate-300">
                          <div>
                            {isZh ? '创建：' : 'Created: '}
                            {formatDateTime(task.createdAt)}
                          </div>
                          {task.startedAt && (
                            <div>
                              {isZh ? '开始：' : 'Started: '}
                              {formatDateTime(task.startedAt)}
                            </div>
                          )}
                          <div>
                            {isZh ? '结束：' : 'Ended: '}
                            {formatDateTime(task.finishedAt ?? task.updatedAt)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {(task.error || task.resultSummary || task.message) && (
                      <div className="mt-3 rounded-lg border border-white/8 bg-[#11141b] p-3">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="text-[10px] font-medium text-slate-400">
                            {task.status === 'failed'
                              ? isZh
                                ? '错误详情'
                                : 'Error Details'
                              : isZh
                                ? '执行摘要'
                                : 'Execution Summary'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(
                                `msg:${task.taskId}`,
                                task.error || task.resultSummary || task.message || ''
                              )
                            }
                            className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200"
                          >
                            {copiedId === `msg:${task.taskId}` ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                <span>{isZh ? '已复制' : 'Copied'}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>{isZh ? '复制' : 'Copy'}</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre
                          className={`mono max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed ${
                            task.status === 'failed' ? 'text-rose-300' : 'text-slate-300'
                          }`}
                        >
                          {task.error || task.resultSummary || task.message}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

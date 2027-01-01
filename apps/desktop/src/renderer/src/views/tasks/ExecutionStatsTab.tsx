import { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Clock,
  Server,
  Timer,
  TrendingUp,
} from 'lucide-react';
import type { TaskProgress, WorkstationRecord } from '@airdirector/shared';
import { TaskKindBadge } from './LiveMonitorTab';
import {
  computeTaskAnalytics,
  formatDuration,
  type StatsTimeframe,
} from './taskUtils';

interface ExecutionStatsTabProps {
  tasks: TaskProgress[];
  workstations: Pick<WorkstationRecord, 'id' | 'name'>[];
  isZh: boolean;
}

export function ExecutionStatsTab({
  tasks,
  workstations,
  isZh,
}: ExecutionStatsTabProps): React.JSX.Element {
  const [timeframe, setTimeframe] = useState<StatsTimeframe>('7d');
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  const stats = useMemo(
    () => computeTaskAnalytics(tasks, timeframe, workstations),
    [tasks, timeframe, workstations]
  );

  const totalCostCny = useMemo(
    () =>
      tasks.reduce(
        (sum, t) => sum + (typeof t.costCny === 'number' && Number.isFinite(t.costCny) ? t.costCny : 0),
        0
      ),
    [tasks]
  );

  // Donut chart segments
  const donutRadius = 46;
  const donutCirc = 2 * Math.PI * donutRadius;
  const totalFinished = Math.max(1, stats.finished);
  const completedArc = (stats.completed / totalFinished) * donutCirc;
  const failedArc = (stats.failed / totalFinished) * donutCirc;
  const cancelledArc = (stats.cancelled / totalFinished) * donutCirc;

  const maxDailyTotal = Math.max(1, ...stats.dailyTrend.map((d) => d.total));
  const activeDayPoint =
    stats.dailyTrend.find((d) => d.dateKey === hoveredDay) ??
    stats.dailyTrend[stats.dailyTrend.length - 1] ??
    null;

  return (
    <div className="space-y-5">
      {/* Timeframe Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-blue-400" />
          <h2 className="text-xs font-semibold text-slate-100">
            {isZh ? '任务执行情况统计' : 'Task Execution Analytics'}
          </h2>
          <span className="mono rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-slate-400">
            {isZh ? `样本 ${stats.total} 条` : `${stats.total} tasks`}
          </span>
        </div>

        <div className="flex items-center rounded-lg border border-white/10 bg-[#12161f] p-0.5 text-[11px]">
          {(
            [
              ['24h', isZh ? '近 24 小时' : '24h'],
              ['7d', isZh ? '近 7 天' : '7 Days'],
              ['30d', isZh ? '近 30 天' : '30 Days'],
              ['all', isZh ? '全部' : 'All Time'],
            ] as Array<[StatsTimeframe, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTimeframe(id)}
              className={`rounded-md px-2.5 py-1 transition ${
                timeframe === id
                  ? 'bg-blue-500/20 font-medium text-blue-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div
          className="rounded-lg border p-3.5"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>{isZh ? '总执行次数' : 'Total Runs'}</span>
            <Activity className="h-3.5 w-3.5 text-blue-400" />
          </div>
          <div className="mono mt-2 text-2xl font-bold text-slate-100">{stats.total}</div>
          <div className="mono mt-1 text-[10px] text-slate-500">
            {isZh
              ? `完成 ${stats.completed} · 失败 ${stats.failed} · 取消 ${stats.cancelled}`
              : `${stats.completed} ok · ${stats.failed} err · ${stats.cancelled} cancel`}
          </div>
        </div>

        <div
          className="rounded-lg border p-3.5"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>{isZh ? '执行成功率' : 'Success Rate'}</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div
            className={`mono mt-2 text-2xl font-bold ${
              stats.successRate === null
                ? 'text-slate-400'
                : stats.successRate >= 90
                  ? 'text-emerald-300'
                  : stats.successRate >= 70
                    ? 'text-amber-300'
                    : 'text-rose-300'
            }`}
          >
            {stats.successRate !== null ? `${stats.successRate}%` : '—'}
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            {isZh ? '按成功 / (成功+失败) 计算' : 'Completed / (Completed + Failed)'}
          </div>
        </div>

        <div
          className="rounded-lg border p-3.5"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>{isZh ? '平均耗时' : 'Avg Duration'}</span>
            <Clock className="h-3.5 w-3.5 text-sky-400" />
          </div>
          <div className="mono mt-2 text-2xl font-bold text-slate-100">
            {formatDuration(stats.avgDurationMs, isZh)}
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            {isZh ? '单任务平均执行时间' : 'Mean finished task runtime'}
          </div>
        </div>

        <div
          className="rounded-lg border p-3.5"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>{isZh ? 'P95 / 最长耗时' : 'P95 / Max'}</span>
            <Timer className="h-3.5 w-3.5 text-amber-400" />
          </div>
          <div className="mono mt-2 text-2xl font-bold text-slate-100">
            {formatDuration(stats.p95DurationMs, isZh)}
          </div>
          <div className="mono mt-1 text-[10px] text-slate-500">
            {isZh ? '最长 ' : 'Max '}
            {formatDuration(stats.maxDurationMs, isZh)}
          </div>
        </div>

        <div
          className="col-span-2 rounded-lg border p-3.5 lg:col-span-1"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>{isZh ? '累计时长 / 算力成本' : 'Runtime & Cost'}</span>
            <TrendingUp className="h-3.5 w-3.5 text-violet-400" />
          </div>
          <div className="mono mt-2 text-2xl font-bold text-slate-100">
            {formatDuration(stats.totalDurationMs, isZh)}
          </div>
          <div className="mono mt-1 text-[10px] text-amber-300/90">
            {isZh
              ? `累计估算花费 ¥${totalCostCny.toFixed(2)}`
              : `Est. spend ¥${totalCostCny.toFixed(2)}`}
          </div>
        </div>
      </div>

      {/* Middle Charts Row: Outcome Donut + Daily Execution Trend */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Outcome Distribution Donut */}
        <div
          className="rounded-lg border p-3 lg:col-span-5"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-100">
              {isZh ? '结果状态分布' : 'Outcome Distribution'}
            </h3>
            <span className="mono text-[10px] text-slate-500">
              {isZh ? `已结束 ${stats.finished}` : `${stats.finished} finished`}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-6 py-2">
            <div className="relative flex h-32 w-32 shrink-0 items-center justify-center">
              <svg viewBox="0 0 120 120" className="h-32 w-32 -rotate-90">
                <circle
                  cx="60"
                  cy="60"
                  r={donutRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="12"
                  className="text-white/8"
                />
                {stats.finished > 0 && (
                  <>
                    <circle
                      cx="60"
                      cy="60"
                      r={donutRadius}
                      fill="none"
                      stroke="#22c55e"
                      strokeWidth="12"
                      strokeDasharray={`${completedArc} ${donutCirc}`}
                      strokeDashoffset={0}
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r={donutRadius}
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="12"
                      strokeDasharray={`${failedArc} ${donutCirc}`}
                      strokeDashoffset={-completedArc}
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r={donutRadius}
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="12"
                      strokeDasharray={`${cancelledArc} ${donutCirc}`}
                      strokeDashoffset={-(completedArc + failedArc)}
                    />
                  </>
                )}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="mono text-lg font-bold text-slate-100">
                  {stats.successRate !== null ? `${stats.successRate}%` : '—'}
                </span>
                <span className="text-[10px] text-slate-400">
                  {isZh ? '成功率' : 'Success'}
                </span>
              </div>
            </div>

            <div className="min-w-[150px] flex-1 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                  <span>{isZh ? '执行成功' : 'Completed'}</span>
                </span>
                <span className="mono font-medium text-slate-100">
                  {stats.completed}
                  <span className="ml-1 text-[10px] text-slate-500">
                    ({stats.finished > 0 ? Math.round((stats.completed / stats.finished) * 100) : 0}%)
                  </span>
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />
                  <span>{isZh ? '执行失败' : 'Failed'}</span>
                </span>
                <span className="mono font-medium text-slate-100">
                  {stats.failed}
                  <span className="ml-1 text-[10px] text-slate-500">
                    ({stats.finished > 0 ? Math.round((stats.failed / stats.finished) * 100) : 0}%)
                  </span>
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-slate-500" />
                  <span>{isZh ? '已取消' : 'Cancelled'}</span>
                </span>
                <span className="mono font-medium text-slate-100">
                  {stats.cancelled}
                  <span className="ml-1 text-[10px] text-slate-500">
                    ({stats.finished > 0 ? Math.round((stats.cancelled / stats.finished) * 100) : 0}%)
                  </span>
                </span>
              </div>

              {stats.active > 0 && (
                <div className="flex items-center justify-between gap-2 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <span className="flex items-center gap-2 text-blue-300">
                    <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" />
                    <span>{isZh ? '进行中' : 'Active'}</span>
                  </span>
                  <span className="mono font-medium text-blue-300">{stats.active}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Daily Execution Trend Stacked Bar Chart */}
        <div
          className="flex flex-col rounded-lg border p-3 lg:col-span-7"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-100">
              {isZh
                ? `每日任务执行趋势（近 ${stats.dailyTrend.length} 天）`
                : `Daily Execution Trend (${stats.dailyTrend.length}d)`}
            </h3>
            {activeDayPoint && (
              <div className="mono flex items-center gap-2 text-[10px] text-slate-400">
                <span className="font-semibold text-slate-200">{activeDayPoint.dateKey}</span>
                <span className="text-emerald-300">
                  {isZh ? '成功' : 'OK'} {activeDayPoint.completed}
                </span>
                <span className="text-rose-300">
                  {isZh ? '失败' : 'Err'} {activeDayPoint.failed}
                </span>
                <span className="text-slate-400">
                  {isZh ? '取消' : 'Can'} {activeDayPoint.cancelled}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-1 items-end gap-1.5 pt-4" style={{ minHeight: '148px' }}>
            {stats.dailyTrend.map((day) => {
              const barPct = Math.round((day.total / maxDailyTotal) * 100);
              const okPct = day.total > 0 ? (day.completed / day.total) * 100 : 0;
              const failPct = day.total > 0 ? (day.failed / day.total) * 100 : 0;
              const cancelPct = day.total > 0 ? (day.cancelled / day.total) * 100 : 0;
              const isSelected = hoveredDay === day.dateKey;

              return (
                <div
                  key={day.dateKey}
                  onMouseEnter={() => setHoveredDay(day.dateKey)}
                  onMouseLeave={() => setHoveredDay(null)}
                  className="group flex flex-1 flex-col items-center gap-1.5"
                >
                  <div className="mono h-4 text-[10px] text-slate-400">
                    {day.total > 0 ? day.total : ''}
                  </div>
                  <div className="flex h-24 w-full max-w-[34px] flex-col justify-end overflow-hidden rounded-t-md bg-white/5">
                    {day.total > 0 && (
                      <div
                        className={`flex w-full flex-col-reverse overflow-hidden rounded-t-md transition-all ${
                          isSelected ? 'brightness-115' : ''
                        }`}
                        style={{ height: `${Math.max(8, barPct)}%` }}
                      >
                        {okPct > 0 && (
                          <div className="w-full bg-emerald-500/85" style={{ height: `${okPct}%` }} />
                        )}
                        {failPct > 0 && (
                          <div className="w-full bg-rose-500/85" style={{ height: `${failPct}%` }} />
                        )}
                        {cancelPct > 0 && (
                          <div className="w-full bg-slate-500/75" style={{ height: `${cancelPct}%` }} />
                        )}
                      </div>
                    )}
                  </div>
                  <span className="mono text-[9px] text-slate-500">{day.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Breakdown Row: By Task Type + By Workstation */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* By Kind */}
        <div
          className="rounded-lg border p-3"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <h3 className="mb-3 text-xs font-semibold text-slate-100">
            {isZh ? '按任务类型统计' : 'Breakdown by Task Type'}
          </h3>
          <div className="space-y-3">
            {stats.byKind.map((row) => {
              const share = stats.total > 0 ? Math.round((row.total / stats.total) * 100) : 0;
              return (
                <div key={row.kind} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <TaskKindBadge kind={row.kind} isZh={isZh} />
                      <span className="mono text-[11px] font-medium text-slate-200">
                        {row.total} {isZh ? '次' : 'runs'}
                      </span>
                    </div>
                    <div className="mono flex items-center gap-3 text-[10px] text-slate-400">
                      <span>
                        {isZh ? '成功率 ' : 'OK '}
                        {row.successRate !== null ? `${row.successRate}%` : '—'}
                      </span>
                      <span>
                        {isZh ? '均耗时 ' : 'Avg '}
                        {formatDuration(row.avgDurationMs, isZh)}
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/8">
                    <div
                      className="h-full rounded-full bg-blue-500/80 transition-all"
                      style={{ width: `${share}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* By Workstation */}
        <div
          className="rounded-lg border p-3"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-100">
            <Server className="h-3.5 w-3.5 text-blue-400" />
            <span>{isZh ? '按算力节点统计' : 'Breakdown by Compute Node'}</span>
          </h3>

          {stats.byWorkstation.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {isZh ? '当前统计区间暂无节点执行数据' : 'No node execution records in this range'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {stats.byWorkstation.map((ws) => (
                <div
                  key={ws.workstationId}
                  className="rounded-lg border border-white/8 bg-[#12161f] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-slate-100">
                      {ws.workstationId === '__local__'
                        ? isZh
                          ? '本地主机 / CLI 智能体'
                          : 'Local Host / CLI'
                        : ws.name}
                    </span>
                    <span className="mono shrink-0 text-[11px] font-semibold text-blue-300">
                      {ws.total} {isZh ? '次' : 'runs'}
                    </span>
                  </div>
                  <div className="mono mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                    <span>
                      {isZh ? '成功' : 'OK'} {ws.completed} · {isZh ? '失败' : 'Err'} {ws.failed} ·{' '}
                      {isZh ? '成功率' : 'Rate'}{' '}
                      {ws.successRate !== null ? `${ws.successRate}%` : '—'}
                    </span>
                    <span>
                      {isZh ? '均耗 ' : 'Avg '}
                      {formatDuration(ws.avgDurationMs, isZh)} · {isZh ? '总计 ' : 'Sum '}
                      {formatDuration(ws.totalDurationMs, isZh)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

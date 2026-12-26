import type {
  TaskKind,
  TaskProgress,
  TaskStatus,
  WorkstationRecord,
} from '@airdirector/shared';

export const TASK_KINDS: readonly TaskKind[] = [
  'shoot_video',
  'asset_image',
  'agent_cli',
  'workstation_sync',
  'other',
] as const;

export function isTaskActive(task: TaskProgress): boolean {
  return task.status === 'queued' || task.status === 'running';
}

export function getTaskDurationMs(task: TaskProgress, nowMs = Date.now()): number | null {
  if (typeof task.durationMs === 'number' && Number.isFinite(task.durationMs) && !isTaskActive(task)) {
    return Math.max(0, task.durationMs);
  }
  const startIso = task.startedAt ?? task.createdAt;
  const startMs = Date.parse(startIso);
  if (!Number.isFinite(startMs)) return null;
  if (isTaskActive(task)) {
    return Math.max(0, nowMs - startMs);
  }
  const endMs = Date.parse(task.finishedAt ?? task.updatedAt);
  if (!Number.isFinite(endMs)) return null;
  return Math.max(0, endMs - startMs);
}

export function getQueueWaitMs(task: TaskProgress, nowMs = Date.now()): number | null {
  const createdMs = Date.parse(task.createdAt);
  if (!Number.isFinite(createdMs)) return null;
  if (task.startedAt) {
    const startedMs = Date.parse(task.startedAt);
    if (!Number.isFinite(startedMs)) return null;
    return Math.max(0, startedMs - createdMs);
  }
  if (task.status === 'queued') {
    return Math.max(0, nowMs - createdMs);
  }
  return null;
}

export function formatDuration(ms: number | null | undefined, isZh: boolean): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 1) return `${Math.round(ms)}ms`;
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return isZh ? `${hours}时${mins}分${secs}秒` : `${hours}h ${mins}m ${secs}s`;
  }
  if (mins > 0) {
    return isZh ? `${mins}分${secs}秒` : `${mins}m ${secs}s`;
  }
  return isZh ? `${secs}秒` : `${secs}s`;
}

export function formatDurationClock(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function formatUptime(sec: number | null | undefined, isZh: boolean): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '—';
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return isZh ? `${days}天 ${hours}时` : `${days}d ${hours}h`;
  if (hours > 0) return isZh ? `${hours}时 ${mins}分` : `${hours}h ${mins}m`;
  return isZh ? `${mins}分钟` : `${mins}m`;
}

export function formatTimeShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

export function getKindLabel(kind: TaskKind, isZh: boolean): string {
  switch (kind) {
    case 'shoot_video':
      return isZh ? '视频拍摄' : 'Video Shoot';
    case 'asset_image':
      return isZh ? '资产生成' : 'Asset Gen';
    case 'agent_cli':
      return isZh ? '智能体任务' : 'Agent CLI';
    case 'workstation_sync':
      return isZh ? '节点同步' : 'Node Sync';
    default:
      return isZh ? '其他任务' : 'Other';
  }
}

export function getStatusLabel(status: TaskStatus, isZh: boolean): string {
  switch (status) {
    case 'queued':
      return isZh ? '排队中' : 'Queued';
    case 'running':
      return isZh ? '运行中' : 'Running';
    case 'completed':
      return isZh ? '已完成' : 'Completed';
    case 'failed':
      return isZh ? '失败' : 'Failed';
    case 'cancelled':
      return isZh ? '已取消' : 'Cancelled';
  }
}

export type StatsTimeframe = '24h' | '7d' | '30d' | 'all';

export interface KindStatRow {
  kind: TaskKind;
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  active: number;
  successRate: number | null;
  avgDurationMs: number | null;
}

export interface DailyTrendPoint {
  dateKey: string;
  label: string;
  completed: number;
  failed: number;
  cancelled: number;
  total: number;
}

export interface WorkstationStatRow {
  workstationId: string;
  name: string;
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  successRate: number | null;
  avgDurationMs: number | null;
  totalDurationMs: number;
}

export interface TaskAnalyticsSummary {
  total: number;
  active: number;
  completed: number;
  failed: number;
  cancelled: number;
  finished: number;
  successRate: number | null;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  maxDurationMs: number | null;
  totalDurationMs: number;
  byKind: KindStatRow[];
  dailyTrend: DailyTrendPoint[];
  byWorkstation: WorkstationStatRow[];
}

export function filterTasksByTimeframe(
  tasks: TaskProgress[],
  timeframe: StatsTimeframe,
  nowMs = Date.now()
): TaskProgress[] {
  if (timeframe === 'all') return tasks;
  const windowMs =
    timeframe === '24h'
      ? 24 * 3600 * 1000
      : timeframe === '7d'
        ? 7 * 24 * 3600 * 1000
        : 30 * 24 * 3600 * 1000;
  const cutoff = nowMs - windowMs;
  return tasks.filter((t) => {
    const ts = Date.parse(t.createdAt);
    return Number.isFinite(ts) ? ts >= cutoff : true;
  });
}

function toLocalDateKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function computeTaskAnalytics(
  tasks: TaskProgress[],
  timeframe: StatsTimeframe,
  workstations: Pick<WorkstationRecord, 'id' | 'name'>[],
  nowMs = Date.now()
): TaskAnalyticsSummary {
  const scoped = filterTasksByTimeframe(tasks, timeframe, nowMs);

  let active = 0;
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  const durations: number[] = [];

  for (const t of scoped) {
    if (isTaskActive(t)) {
      active += 1;
    } else if (t.status === 'completed') {
      completed += 1;
    } else if (t.status === 'failed') {
      failed += 1;
    } else {
      cancelled += 1;
    }
    if (!isTaskActive(t)) {
      const dur = getTaskDurationMs(t, nowMs);
      if (dur !== null) durations.push(dur);
    }
  }

  const finished = completed + failed + cancelled;
  const terminalDecided = completed + failed;
  const successRate =
    terminalDecided > 0 ? Math.round((completed / terminalDecided) * 1000) / 10 : null;

  durations.sort((a, b) => a - b);
  const totalDurationMs = durations.reduce((acc, d) => acc + d, 0);
  const avgDurationMs = durations.length > 0 ? Math.round(totalDurationMs / durations.length) : null;
  const maxDurationMs = durations.length > 0 ? durations[durations.length - 1] : null;
  const p95DurationMs =
    durations.length > 0
      ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))]
      : null;

  // By Kind
  const byKind: KindStatRow[] = TASK_KINDS.map((kind) => {
    const group = scoped.filter((t) => t.kind === kind);
    let kCompleted = 0;
    let kFailed = 0;
    let kCancelled = 0;
    let kActive = 0;
    const kDurs: number[] = [];
    for (const t of group) {
      if (isTaskActive(t)) kActive += 1;
      else if (t.status === 'completed') kCompleted += 1;
      else if (t.status === 'failed') kFailed += 1;
      else kCancelled += 1;
      if (!isTaskActive(t)) {
        const d = getTaskDurationMs(t, nowMs);
        if (d !== null) kDurs.push(d);
      }
    }
    const decided = kCompleted + kFailed;
    return {
      kind,
      total: group.length,
      completed: kCompleted,
      failed: kFailed,
      cancelled: kCancelled,
      active: kActive,
      successRate: decided > 0 ? Math.round((kCompleted / decided) * 1000) / 10 : null,
      avgDurationMs:
        kDurs.length > 0
          ? Math.round(kDurs.reduce((a, b) => a + b, 0) / kDurs.length)
          : null,
    };
  });

  // Daily trend (7 days for 24h/7d, 14 days for 30d/all)
  const trendDays = timeframe === '30d' || timeframe === 'all' ? 14 : 7;
  const dayBuckets = new Map<string, DailyTrendPoint>();
  for (let i = trendDays - 1; i >= 0; i -= 1) {
    const d = new Date(nowMs - i * 24 * 3600 * 1000);
    const key = toLocalDateKey(d);
    const label = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
    dayBuckets.set(key, {
      dateKey: key,
      label,
      completed: 0,
      failed: 0,
      cancelled: 0,
      total: 0,
    });
  }
  for (const t of scoped) {
    if (isTaskActive(t)) continue;
    const d = new Date(t.finishedAt ?? t.createdAt);
    if (Number.isNaN(d.getTime())) continue;
    const bucket = dayBuckets.get(toLocalDateKey(d));
    if (!bucket) continue;
    bucket.total += 1;
    if (t.status === 'completed') bucket.completed += 1;
    else if (t.status === 'failed') bucket.failed += 1;
    else bucket.cancelled += 1;
  }

  // Per Workstation
  const wsNameMap = new Map(workstations.map((w) => [w.id, w.name]));
  const wsMap = new Map<
    string,
    {
      name: string;
      total: number;
      completed: number;
      failed: number;
      cancelled: number;
      durations: number[];
    }
  >();

  for (const t of scoped) {
    const key = t.workstationId ?? '__local__';
    const fallbackName = t.workstationId
      ? wsNameMap.get(t.workstationId) ?? t.workstationId
      : 'Local / CLI';
    const entry = wsMap.get(key) ?? {
      name: fallbackName,
      total: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      durations: [],
    };
    entry.total += 1;
    if (t.status === 'completed') entry.completed += 1;
    else if (t.status === 'failed') entry.failed += 1;
    else if (t.status === 'cancelled') entry.cancelled += 1;
    if (!isTaskActive(t)) {
      const dur = getTaskDurationMs(t, nowMs);
      if (dur !== null) entry.durations.push(dur);
    }
    wsMap.set(key, entry);
  }

  const byWorkstation: WorkstationStatRow[] = Array.from(wsMap.entries())
    .map(([workstationId, entry]) => {
      const decided = entry.completed + entry.failed;
      const totalDur = entry.durations.reduce((a, b) => a + b, 0);
      return {
        workstationId,
        name: entry.name,
        total: entry.total,
        completed: entry.completed,
        failed: entry.failed,
        cancelled: entry.cancelled,
        successRate: decided > 0 ? Math.round((entry.completed / decided) * 1000) / 10 : null,
        avgDurationMs:
          entry.durations.length > 0 ? Math.round(totalDur / entry.durations.length) : null,
        totalDurationMs: totalDur,
      };
    })
    .sort((a, b) => b.total - a.total);

  return {
    total: scoped.length,
    active,
    completed,
    failed,
    cancelled,
    finished,
    successRate,
    avgDurationMs,
    p95DurationMs,
    maxDurationMs,
    totalDurationMs,
    byKind,
    dailyTrend: Array.from(dayBuckets.values()),
    byWorkstation,
  };
}

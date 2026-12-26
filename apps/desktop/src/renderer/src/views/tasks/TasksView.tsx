import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  History,
  Loader2,
  RefreshCw,
  Server,
} from 'lucide-react';
import type {
  RemoteServiceAction,
  ServerResourcesSnapshot,
  TaskProgress,
  WorkstationRecord,
} from '@airdirector/shared';
import { FloatingToast, type FloatingToastMessage } from '../../components/FloatingToast';
import { useAppStore } from '../../stores/useAppStore';
import { ExecutionStatsTab } from './ExecutionStatsTab';
import { LiveMonitorTab } from './LiveMonitorTab';
import { ServerResourcesTab, type TelemetrySample } from './ServerResourcesTab';
import { TaskHistoryTab } from './TaskHistoryTab';
import { computeTaskAnalytics, isTaskActive } from './taskUtils';

type TaskCenterTab = 'live' | 'history' | 'stats' | 'resources';

const MAX_SPARKLINE_SAMPLES = 30;

export function TasksView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const isZh = language === 'zh';
  const tasks = useAppStore((s) => s.tasks);
  const setTasks = useAppStore((s) => s.setTasks);
  const projects = useAppStore((s) => s.projects);
  const shots = useAppStore((s) => s.shots);
  const activeProject = useAppStore((s) => s.activeProject);
  const previousRoute = useAppStore((s) => s.previousRoute);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);

  const [activeTab, setActiveTab] = useState<TaskCenterTab>('live');
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [resourceSnapshot, setResourceSnapshot] = useState<ServerResourcesSnapshot | null>(null);
  const [loadingResources, setLoadingResources] = useState(false);
  const [pollIntervalSec, setPollIntervalSec] = useState<number>(10);
  const [telemetryHistory, setTelemetryHistory] = useState<Record<string, TelemetrySample[]>>({});
  const [toast, setToast] = useState<FloatingToastMessage | null>(null);
  const isFetchingRef = useRef(false);

  // Hydrate latest task list & configured workstations on mount
  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;
    void bridge
      .listTasks()
      .then((list) => setTasks(list))
      .catch(() => undefined);
    void bridge
      .listWorkstations()
      .then((list) => setWorkstations(list))
      .catch(() => undefined);
  }, [setTasks]);

  const fetchResources = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge?.getServerResources || isFetchingRef.current) return;
    isFetchingRef.current = true;
    setLoadingResources(true);
    try {
      const snap = await bridge.getServerResources();
      setResourceSnapshot(snap);
      const now = Date.now();
      setTelemetryHistory((prev) => {
        const next: Record<string, TelemetrySample[]> = { ...prev };
        for (const ws of snap.workstations) {
          const tel = ws.telemetry;
          const vramPct =
            typeof tel?.vramUsedGb === 'number' &&
            typeof tel?.vramTotalGb === 'number' &&
            tel.vramTotalGb > 0
              ? Math.round((tel.vramUsedGb / tel.vramTotalGb) * 100)
              : null;
          const memPct =
            typeof tel?.memoryUsedGb === 'number' &&
            typeof tel?.memoryTotalGb === 'number' &&
            tel.memoryTotalGb > 0
              ? Math.round((tel.memoryUsedGb / tel.memoryTotalGb) * 100)
              : null;
          const sample: TelemetrySample = {
            ts: now,
            gpuUtil: typeof tel?.gpuUtilPercent === 'number' ? tel.gpuUtilPercent : null,
            vramPct,
            tempC: typeof tel?.gpuTempC === 'number' ? tel.gpuTempC : null,
            memPct,
          };
          const list = next[ws.workstationId] ?? [];
          next[ws.workstationId] = [...list, sample].slice(-MAX_SPARKLINE_SAMPLES);
        }
        return next;
      });
    } catch (err) {
      setToast({
        tone: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      isFetchingRef.current = false;
      setLoadingResources(false);
    }
  }, []);

  // Initial resource collection + configurable periodic polling
  useEffect(() => {
    void fetchResources();
  }, [fetchResources]);

  useEffect(() => {
    if (pollIntervalSec <= 0) return;
    const timer = window.setInterval(() => {
      void fetchResources();
    }, pollIntervalSec * 1000);
    return () => window.clearInterval(timer);
  }, [pollIntervalSec, fetchResources]);

  const activeTasks = useMemo(() => tasks.filter((t) => isTaskActive(t)), [tasks]);
  const finishedTasks = useMemo(() => tasks.filter((t) => !isTaskActive(t)), [tasks]);

  const workstationNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const ws of workstations) map.set(ws.id, ws.name);
    for (const ws of resourceSnapshot?.workstations ?? []) {
      map.set(ws.workstationId, ws.name);
    }
    return map;
  }, [workstations, resourceSnapshot]);

  const overallStats = useMemo(
    () => computeTaskAnalytics(tasks, 'all', workstations),
    [tasks, workstations]
  );

  const onlineNodes = useMemo(() => {
    const list = resourceSnapshot?.workstations ?? [];
    return {
      online: list.filter((w) => w.agentOnline || w.comfyOnline).length,
      total: list.length || workstations.length,
      primaryGpu: list.find((w) => w.telemetry?.gpuName || typeof w.telemetry?.gpuUtilPercent === 'number'),
    };
  }, [resourceSnapshot, workstations.length]);

  const handleBack = (): void => {
    if (previousRoute && previousRoute !== 'tasks') {
      setActiveRoute(previousRoute);
    } else {
      setActiveRoute(activeProject ? 'shoot' : 'workbench');
    }
  };

  const canJumpTask = useCallback(
    (task: TaskProgress): boolean =>
      (task.kind === 'shoot_video' && Boolean(task.shotId) && Boolean(activeProject)) ||
      task.kind === 'asset_image',
    [activeProject]
  );

  const handleJumpTask = useCallback(
    (task: TaskProgress): void => {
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
    },
    [activeProject, shots, setSelectedChapterId, setSelectedShotId, setActiveRoute]
  );

  const handleCancelTask = async (taskId: string): Promise<void> => {
    const ok = await window.airDirector?.cancelTask(taskId);
    if (ok) {
      setToast({ tone: 'ok', text: isZh ? '已发送停止指令' : 'Cancellation requested' });
    }
  };

  const handleDeleteTask = async (taskId: string): Promise<void> => {
    const next = await window.airDirector?.deleteTask(taskId);
    if (next) setTasks(next);
  };

  const handleClearFinished = async (): Promise<void> => {
    const next = await window.airDirector?.clearFinishedTasks();
    if (next) {
      setTasks(next);
      setToast({ tone: 'ok', text: isZh ? '已清空所有历史任务记录' : 'Cleared finished task history' });
    }
  };

  const handleServiceAction = async (
    wsId: string,
    wsName: string,
    action: RemoteServiceAction
  ): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    try {
      const res = await bridge.workstationServiceAction(wsId, action);
      setToast({
        tone: res.ok ? 'ok' : 'err',
        text: `${wsName}: ${res.message}`,
      });
      void fetchResources();
    } catch (err) {
      setToast({
        tone: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const tabs: Array<{
    id: TaskCenterTab;
    label: string;
    icon: typeof Activity;
    badge?: string | number;
    badgeTone?: 'blue' | 'slate' | 'emerald';
  }> = [
    {
      id: 'live',
      label: isZh ? '运行监控' : 'Live Monitor',
      icon: Activity,
      badge: activeTasks.length > 0 ? activeTasks.length : undefined,
      badgeTone: 'blue',
    },
    {
      id: 'history',
      label: isZh ? '历史任务' : 'Task History',
      icon: History,
      badge: finishedTasks.length > 0 ? finishedTasks.length : undefined,
      badgeTone: 'slate',
    },
    {
      id: 'stats',
      label: isZh ? '执行统计' : 'Analytics',
      icon: BarChart3,
    },
    {
      id: 'resources',
      label: isZh ? '服务器资源' : 'Server Resources',
      icon: Server,
      badge:
        onlineNodes.total > 0 ? `${onlineNodes.online}/${onlineNodes.total}` : undefined,
      badgeTone: onlineNodes.online > 0 ? 'emerald' : 'slate',
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Header */}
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

          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/35 bg-blue-500/15 text-blue-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold leading-tight text-slate-100">
                {isZh ? '后台任务中心' : 'Background Task Center'}
              </h1>
              <p className="text-[11px] text-slate-400">
                {isZh
                  ? '实时监控运行任务、检索历史记录、统计执行表现与服务器算力资源'
                  : 'Monitor live jobs, browse persisted history, analyze throughput & server resources'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loadingResources}
            onClick={() => {
              void window.airDirector?.listTasks().then((list) => setTasks(list));
              void fetchResources();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#242a38] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingResources ? 'animate-spin' : ''}`} />
            <span>{isZh ? '刷新状态' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      {/* Compact Global Summary KPI Strip + Tab Bar */}
      <div
        className="shrink-0 border-b px-5 pt-3.5"
        style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
      >
        {/* 4 Summary Pills */}
        <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => setActiveTab('live')}
            className="flex items-center justify-between rounded-xl border border-white/8 bg-[#141821] px-3.5 py-2.5 text-left transition hover:border-blue-500/35"
          >
            <div>
              <div className="text-[10px] text-slate-400">{isZh ? '运行 / 排队中' : 'Active / Queued'}</div>
              <div className="mono mt-0.5 text-lg font-bold text-slate-100">
                {activeTasks.length}
              </div>
            </div>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400">
              {activeTasks.length > 0 ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Activity className="h-4 w-4" />
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className="flex items-center justify-between rounded-xl border border-white/8 bg-[#141821] px-3.5 py-2.5 text-left transition hover:border-blue-500/35"
          >
            <div>
              <div className="text-[10px] text-slate-400">{isZh ? '历史任务累计' : 'Total History'}</div>
              <div className="mono mt-0.5 text-lg font-bold text-slate-100">
                {finishedTasks.length}
              </div>
            </div>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/8 text-slate-300">
              <History className="h-4 w-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('stats')}
            className="flex items-center justify-between rounded-xl border border-white/8 bg-[#141821] px-3.5 py-2.5 text-left transition hover:border-blue-500/35"
          >
            <div>
              <div className="text-[10px] text-slate-400">{isZh ? '历史成功率' : 'Success Rate'}</div>
              <div className="mono mt-0.5 text-lg font-bold text-emerald-300">
                {overallStats.successRate !== null ? `${overallStats.successRate}%` : '—'}
              </div>
            </div>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('resources')}
            className="flex items-center justify-between rounded-xl border border-white/8 bg-[#141821] px-3.5 py-2.5 text-left transition hover:border-blue-500/35"
          >
            <div className="min-w-0">
              <div className="text-[10px] text-slate-400">{isZh ? '算力节点状态' : 'Compute Nodes'}</div>
              <div className="mono mt-0.5 truncate text-lg font-bold text-slate-100">
                {onlineNodes.online}/{onlineNodes.total}
                {onlineNodes.primaryGpu?.telemetry?.gpuUtilPercent !== undefined && (
                  <span className="ml-2 text-[11px] font-normal text-slate-400">
                    GPU {onlineNodes.primaryGpu.telemetry.gpuUtilPercent}%
                  </span>
                )}
              </div>
            </div>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-400">
              <Server className="h-4 w-4" />
            </div>
          </button>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex items-center gap-1 overflow-x-auto">
          {tabs.map(({ id, label, icon: Icon, badge, badgeTone }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium transition ${
                  active
                    ? 'border-blue-500 text-blue-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                {badge !== undefined && (
                  <span
                    className={`mono rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                      badgeTone === 'blue'
                        ? 'bg-blue-500/20 text-blue-300'
                        : badgeTone === 'emerald'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-6xl">
          {activeTab === 'live' && (
            <LiveMonitorTab
              activeTasks={activeTasks}
              projects={projects}
              workstationNames={workstationNames}
              workstationSnapshots={resourceSnapshot?.workstations ?? []}
              canJumpTask={canJumpTask}
              onJumpTask={handleJumpTask}
              onCancelTask={handleCancelTask}
              onSwitchTab={(tab) => setActiveTab(tab)}
              isZh={isZh}
            />
          )}

          {activeTab === 'history' && (
            <TaskHistoryTab
              finishedTasks={finishedTasks}
              projects={projects}
              workstationNames={workstationNames}
              canJumpTask={canJumpTask}
              onJumpTask={handleJumpTask}
              onDeleteTask={handleDeleteTask}
              onClearFinished={handleClearFinished}
              isZh={isZh}
            />
          )}

          {activeTab === 'stats' && (
            <ExecutionStatsTab
              tasks={tasks}
              workstations={workstations}
              isZh={isZh}
            />
          )}

          {activeTab === 'resources' && (
            <ServerResourcesTab
              snapshot={resourceSnapshot}
              loading={loadingResources}
              pollIntervalSec={pollIntervalSec}
              onChangePollInterval={setPollIntervalSec}
              onRefresh={fetchResources}
              historyByNode={telemetryHistory}
              activeTasks={activeTasks}
              onServiceAction={handleServiceAction}
              isZh={isZh}
            />
          )}
        </div>
      </div>

      <FloatingToast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

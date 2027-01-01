import { useEffect, useState } from 'react';
import { Loader2, Square } from 'lucide-react';
import type { PresetId } from '@airdirector/shared';
import { TopBar } from './components/TopBar';
import { FloatingToast } from './components/FloatingToast';
import { NewProjectModal } from './components/NewProjectModal';
import { ReadinessWizardModal } from './components/ReadinessWizardModal';
import { SettingsModal } from './components/SettingsModal';
import { useAppStore } from './stores/useAppStore';
import { WorkbenchView } from './views/workbench/WorkbenchView';
import { ScriptView } from './views/script/ScriptView';
import { ShotEditorView } from './views/shot-editor/ShotEditorView';
import { ShootView } from './views/shoot/ShootView';
import { ShotStudioView } from './views/shot-studio/ShotStudioView';
import { AssetPoolView } from './views/asset-pool/AssetPoolView';
import { ProjectAssetsView } from './views/asset-pool/ProjectAssetsView';
import { AssemblyView } from './views/assembly/AssemblyView';
import { DeliverView } from './views/deliver/DeliverView';
import { TasksView } from './views/tasks/TasksView';

export function App(): React.JSX.Element {
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectPreset, setNewProjectPreset] = useState<PresetId | undefined>(undefined);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(false);

  const openNewProject = (preset?: PresetId): void => {
    setNewProjectPreset(preset);
    setNewProjectOpen(true);
  };
  const themeMode = useAppStore((s) => s.themeMode);
  const language = useAppStore((s) => s.language);
  const fontFamily = useAppStore((s) => s.fontFamily);
  const fontSize = useAppStore((s) => s.fontSize);
  const activeRoute = useAppStore((s) => s.activeRoute);
  const activeProject = useAppStore((s) => s.activeProject);
  const setProjects = useAppStore((s) => s.setProjects);
  const setActiveProject = useAppStore((s) => s.setActiveProject);
  const setChapters = useAppStore((s) => s.setChapters);
  const setShots = useAppStore((s) => s.setShots);
  const activeAiTask = useAppStore((s) => s.activeAiTask);
  const setActiveAiTask = useAppStore((s) => s.setActiveAiTask);
  const setTasks = useAppStore((s) => s.setTasks);
  const upsertTask = useAppStore((s) => s.upsertTask);
  const globalToast = useAppStore((s) => s.globalToast);
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);
  const hydrateDisplaySettings = useAppStore((s) => s.hydrateDisplaySettings);
  const setPromptSettings = useAppStore((s) => s.setPromptSettings);
  const setDefaultAgentId = useAppStore((s) => s.setDefaultAgentId);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const applyTheme = (): void => {
      const resolved =
        themeMode === 'system' ? (media.matches ? 'light' : 'dark') : themeMode;
      document.documentElement.setAttribute('data-theme', resolved);
    };
    applyTheme();
    if (themeMode === 'system') {
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
    return undefined;
  }, [themeMode]);

  useEffect(() => {
    document.documentElement.setAttribute('lang', language === 'zh' ? 'zh-CN' : 'en');
    document.documentElement.style.setProperty('--font-sans', fontFamily);
    document.documentElement.style.setProperty('--ui-font-size', `${fontSize}px`);
    document.documentElement.style.setProperty('--ui-font-scale', String(fontSize / 13));
  }, [language, fontFamily, fontSize]);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;

    const refresh = async (): Promise<void> => {
      const [projects, active, chapters, shots, displaySettings, promptSettings, agentSettings] =
        await Promise.all([
          bridge.listProjects(),
          bridge.getActiveProject(),
          bridge.listChapters(),
          bridge.listAllShots(),
          bridge.getDisplaySettings(),
          bridge.getPromptSettings(),
          bridge.getAgentCliSettings(),
        ]);
      setProjects(projects);
      setActiveProject(active);
      setChapters(chapters);
      setShots(shots);
      hydrateDisplaySettings(displaySettings);
      setPromptSettings(promptSettings);
      setDefaultAgentId(agentSettings.defaultAgentId);
    };

    void refresh();
    const unsub = bridge.onProjectMutated(() => {
      void refresh();
    });
    return unsub;
  }, [
    setProjects,
    setActiveProject,
    setChapters,
    setShots,
    hydrateDisplaySettings,
    setPromptSettings,
    setDefaultAgentId,
  ]);

  // Global background task hydration & real-time subscription (persists across all routes)
  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;

    void bridge
      .listTasks()
      .then((list) => setTasks(list))
      .catch(() => undefined);

    const unsub = bridge.onTaskProgress((task) => {
      const prev = useAppStore.getState().tasks.find((t) => t.taskId === task.taskId);
      const wasActive = !prev || prev.status === 'queued' || prev.status === 'running';
      upsertTask(task);

      if (
        wasActive &&
        (task.kind === 'shoot_video' || task.kind === 'asset_image') &&
        (task.status === 'completed' || task.status === 'failed')
      ) {
        setGlobalToast({
          tone: task.status === 'completed' ? 'ok' : 'err',
          text:
            task.status === 'completed'
              ? `${task.label} · ${task.resultSummary || '已完成'}`
              : `${task.label} 失败：${task.error || task.message || '未知错误'}`,
        });
      }
    });
    return unsub;
  }, [setTasks, upsertTask, setGlobalToast]);

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      <TopBar
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenReadiness={() => setReadinessOpen(true)}
      />
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeRoute === 'tasks' ? (
          <TasksView />
        ) : activeRoute === 'asset-pool' ? (
          <AssetPoolView />
        ) : !activeProject ? (
          <WorkbenchView onOpenNewProject={openNewProject} />
        ) : activeRoute === 'script' ? (
          <ScriptView />
        ) : activeRoute === 'project-assets' ? (
          <ProjectAssetsView />
        ) : activeRoute === 'shot-editor' ? (
          <ShotEditorView />
        ) : activeRoute === 'shoot' ? (
          <ShootView />
        ) : activeRoute === 'shot-studio' ? (
          <ShotStudioView />
        ) : activeRoute === 'assembly' ? (
          <AssemblyView />
        ) : activeRoute === 'deliver' ? (
          <DeliverView />
        ) : (
          <WorkbenchView onOpenNewProject={openNewProject} />
        )}
      </main>
      <FloatingToast
        message={globalToast}
        onDismiss={() => setGlobalToast(null)}
      />
      {activeAiTask?.scope === 'global' && (
        <div
          className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full border border-blue-500/40 px-4 py-2 text-xs shadow-2xl backdrop-blur-xl"
          style={{
            background: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
          }}
        >
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
          <span className="max-w-[360px] truncate text-slate-200">
            {activeAiTask.label || (language === 'zh' ? '智能体任务执行中...' : 'AI task running...')}
          </span>
          <button
            type="button"
            onClick={() => {
              void window.airDirector?.cancelAgentCliRun(activeAiTask.runId);
              setActiveAiTask(null);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/25"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            <span>{language === 'zh' ? '停止' : 'Stop'}</span>
          </button>
        </div>
      )}
      <NewProjectModal
        open={newProjectOpen}
        initialPreset={newProjectPreset}
        onClose={() => setNewProjectOpen(false)}
        onCreated={(summary) => {
          setActiveProject(summary);
        }}
      />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <ReadinessWizardModal
        open={readinessOpen}
        onClose={() => setReadinessOpen(false)}
        onOpenSettings={() => setSettingsOpen(true)}
      />
    </div>
  );
}

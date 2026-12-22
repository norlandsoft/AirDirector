import { useEffect, useState } from 'react';
import { TopBar } from './components/TopBar';
import { NewProjectModal } from './components/NewProjectModal';
import { SettingsModal } from './components/SettingsModal';
import { useAppStore } from './stores/useAppStore';
import { WorkbenchView } from './views/workbench/WorkbenchView';
import { ShotStudioView } from './views/shot-studio/ShotStudioView';
import { AssetPoolView } from './views/asset-pool/AssetPoolView';
import { AssemblyView } from './views/assembly/AssemblyView';

export function App(): React.JSX.Element {
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const themeMode = useAppStore((s) => s.themeMode);
  const language = useAppStore((s) => s.language);
  const fontFamily = useAppStore((s) => s.fontFamily);
  const fontSize = useAppStore((s) => s.fontSize);
  const activeRoute = useAppStore((s) => s.activeRoute);
  const setProjects = useAppStore((s) => s.setProjects);
  const setActiveProject = useAppStore((s) => s.setActiveProject);
  const setChapters = useAppStore((s) => s.setChapters);
  const setBudget = useAppStore((s) => s.setBudget);
  const hydrateDisplaySettings = useAppStore((s) => s.hydrateDisplaySettings);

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
  }, [language, fontFamily, fontSize]);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;

    const refresh = async (): Promise<void> => {
      const [projects, active, chapters, budget, displaySettings] = await Promise.all([
        bridge.listProjects(),
        bridge.getActiveProject(),
        bridge.listChapters(),
        bridge.getBudgetSummary(),
        bridge.getDisplaySettings(),
      ]);
      setProjects(projects);
      setActiveProject(active);
      setChapters(chapters);
      setBudget(budget);
      hydrateDisplaySettings(displaySettings);
    };

    void refresh();
    const unsub = bridge.onProjectMutated(() => {
      void refresh();
    });
    return unsub;
  }, [setProjects, setActiveProject, setChapters, setBudget, hydrateDisplaySettings]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0f1115] text-[#eef2f7]">
      <TopBar
        onOpenNewProject={() => setNewProjectOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeRoute === 'workbench' && (
          <WorkbenchView onOpenNewProject={() => setNewProjectOpen(true)} />
        )}
        {activeRoute === 'shot-studio' && <ShotStudioView />}
        {activeRoute === 'asset-pool' && <AssetPoolView />}
        {activeRoute === 'assembly' && <AssemblyView />}
      </main>
      <NewProjectModal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        onCreated={(summary) => {
          setActiveProject(summary);
        }}
      />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

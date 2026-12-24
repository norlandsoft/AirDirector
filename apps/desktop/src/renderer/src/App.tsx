import { useEffect, useState } from 'react';
import type { PresetId } from '@airdirector/shared';
import { TopBar } from './components/TopBar';
import { NewProjectModal } from './components/NewProjectModal';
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

export function App(): React.JSX.Element {
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectPreset, setNewProjectPreset] = useState<PresetId | undefined>(undefined);
  const [settingsOpen, setSettingsOpen] = useState(false);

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
    document.documentElement.style.setProperty('--ui-font-scale', String(fontSize / 13));
  }, [language, fontFamily, fontSize]);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;

    const refresh = async (): Promise<void> => {
      const [projects, active, chapters, shots, displaySettings] = await Promise.all([
        bridge.listProjects(),
        bridge.getActiveProject(),
        bridge.listChapters(),
        bridge.listAllShots(),
        bridge.getDisplaySettings(),
      ]);
      setProjects(projects);
      setActiveProject(active);
      setChapters(chapters);
      setShots(shots);
      hydrateDisplaySettings(displaySettings);
    };

    void refresh();
    const unsub = bridge.onProjectMutated(() => {
      void refresh();
    });
    return unsub;
  }, [setProjects, setActiveProject, setChapters, setShots, hydrateDisplaySettings]);

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      <TopBar onOpenSettings={() => setSettingsOpen(true)} />
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeRoute === 'asset-pool' ? (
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
      <NewProjectModal
        open={newProjectOpen}
        initialPreset={newProjectPreset}
        onClose={() => setNewProjectOpen(false)}
        onCreated={(summary) => {
          setActiveProject(summary);
        }}
      />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

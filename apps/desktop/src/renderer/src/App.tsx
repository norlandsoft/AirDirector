import { useEffect } from 'react';
import { TopBar } from './components/TopBar';
import { useAppStore } from './stores/useAppStore';
import { WorkbenchView } from './views/workbench/WorkbenchView';
import { ShotStudioView } from './views/shot-studio/ShotStudioView';
import { AssetPoolView } from './views/asset-pool/AssetPoolView';
import { AssemblyView } from './views/assembly/AssemblyView';

export function App(): React.JSX.Element {
  const activeRoute = useAppStore((s) => s.activeRoute);
  const setProjects = useAppStore((s) => s.setProjects);
  const setActiveProject = useAppStore((s) => s.setActiveProject);
  const setChapters = useAppStore((s) => s.setChapters);
  const setBudget = useAppStore((s) => s.setBudget);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;

    const refresh = async (): Promise<void> => {
      const [projects, active, chapters, budget] = await Promise.all([
        bridge.listProjects(),
        bridge.getActiveProject(),
        bridge.listChapters(),
        bridge.getBudgetSummary(),
      ]);
      setProjects(projects);
      setActiveProject(active);
      setChapters(chapters);
      setBudget(budget);
    };

    void refresh();
    const unsub = bridge.onProjectMutated(() => {
      void refresh();
    });
    return unsub;
  }, [setProjects, setActiveProject, setChapters, setBudget]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0f1115] text-[#eef2f7]">
      <TopBar />
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeRoute === 'workbench' && <WorkbenchView />}
        {activeRoute === 'shot-studio' && <ShotStudioView />}
        {activeRoute === 'asset-pool' && <AssetPoolView />}
        {activeRoute === 'assembly' && <AssemblyView />}
      </main>
    </div>
  );
}

import {
  Archive,
  Film,
  FolderPlus,
  HardDriveDownload,
  Home,
  Layers,
  Library,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { UI_MESSAGES } from '../i18n';
import { useAppStore, type WorkbenchRoute } from '../stores/useAppStore';
import { SelectMenu } from './SelectMenu';

interface TopBarProps {
  onOpenNewProject: () => void;
  onOpenSettings: () => void;
}

export function TopBar({ onOpenNewProject, onOpenSettings }: TopBarProps): React.JSX.Element {
  const activeRoute = useAppStore((s) => s.activeRoute);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const language = useAppStore((s) => s.language);
  const projects = useAppStore((s) => s.projects);
  const activeProject = useAppStore((s) => s.activeProject);
  const resetProjectState = useAppStore((s) => s.resetProjectState);

  const t = UI_MESSAGES[language];

  const handleCloseProject = async (): Promise<void> => {
    await window.airDirector?.closeProject();
    resetProjectState();
    setActiveRoute('workbench');
  };

  // Minimal draggable titlebar on the initial home screen (no project open)
  if (!activeProject) {
    return (
      <header className="titlebar-drag flex h-11 shrink-0 items-center justify-end bg-transparent px-4 pl-24">
        <div className="titlebar-no-drag flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            title={t.topbar.settings}
            aria-label={t.topbar.settings}
            style={{
              background: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            className="flex items-center justify-center rounded-full border p-1.5 shadow-sm backdrop-blur-md transition hover:brightness-95"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>
    );
  }
  const navItems: Array<{ id: WorkbenchRoute; label: string; icon: typeof Layers }> = [
    { id: 'workbench', label: t.nav.storyboard, icon: Layers },
    { id: 'shot-studio', label: t.nav.shotStudio, icon: SlidersHorizontal },
    { id: 'asset-pool', label: t.nav.assetPool, icon: Library },
    { id: 'assembly', label: t.nav.assembly, icon: Film },
  ];

  const handleSelectProject = async (projectId: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !projectId) return;
    await bridge.openProject(projectId);
  };

  const projectOptions = projects.map((p) => ({
    value: p.projectId,
    label: p.title,
    description: p.projectId,
    leading: (
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
          activeProject?.projectId === p.projectId ? 'bg-emerald-400' : 'bg-slate-500'
        }`}
      />
    ),
  }));

  return (
    <header
      className="titlebar-drag flex h-12 shrink-0 items-center justify-between border-b px-4 pl-24"
      style={{
        background: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="titlebar-no-drag flex items-center gap-2">
        <button
          type="button"
          onClick={() => void handleCloseProject()}
          title={language === 'zh' ? '返回项目首页' : 'Back to Home'}
          aria-label={language === 'zh' ? '返回项目首页' : 'Back to Home'}
          className="flex items-center justify-center rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 transition hover:bg-[#242a38]"
        >
          <Home className="h-3.5 w-3.5" />
        </button>
        <nav className="flex items-center gap-1">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = activeRoute === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveRoute(id)}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="titlebar-no-drag flex items-center gap-2">
        <div className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-[#1d222e] py-0.5 pl-2.5 pr-1 text-[11px] text-slate-300 md:flex">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              activeProject ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          <SelectMenu
            value={activeProject?.projectId ?? ''}
            onChange={(id) => void handleSelectProject(id)}
            options={projectOptions}
            placeholder={projects.length === 0 ? t.topbar.noProject : t.topbar.selectProject}
            ariaLabel={t.topbar.selectProject}
            minMenuWidth={200}
            align="right"
            triggerClassName="max-w-40 py-0.5 text-[11px] text-slate-200"
          />
          <button
            type="button"
            onClick={onOpenNewProject}
            title={t.topbar.newProject}
            className="rounded-full p-0.5 text-blue-300 hover:bg-blue-500/20"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
          title={t.topbar.buildProxy}
        >
          <HardDriveDownload className="h-3.5 w-3.5 text-slate-400" />
          <span className="hidden lg:inline">{t.topbar.buildProxy}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveRoute('assembly')}
          className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
        >
          <Archive className="h-3.5 w-3.5 text-slate-400" />
          <span className="hidden lg:inline">{t.topbar.archive}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveRoute('assembly')}
          className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500"
        >
          {t.topbar.export}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title={t.topbar.settings}
          aria-label={t.topbar.settings}
          className="flex items-center justify-center rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38]"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}

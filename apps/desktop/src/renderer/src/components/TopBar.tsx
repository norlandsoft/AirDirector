import { useEffect, useState } from 'react';
import {
  Clapperboard,
  FolderKanban,
  Home,
  Layers,
  Library,
  PanelLeftClose,
  PanelLeftOpen,
  Scissors,
  Send,
  Settings,
} from 'lucide-react';
import { UI_MESSAGES } from '../i18n';
import { useAppStore, type WorkbenchRoute } from '../stores/useAppStore';
import { PRESET_COVERS } from './PresetCard';

interface TopBarProps {
  onOpenSettings: () => void;
}

export function TopBar({ onOpenSettings }: TopBarProps): React.JSX.Element {
  const activeRoute = useAppStore((s) => s.activeRoute);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const resetProjectState = useAppStore((s) => s.resetProjectState);

  const [isFullScreen, setIsFullScreen] = useState(false);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge?.isFullScreen || !bridge?.onFullScreenChange) return;
    let active = true;
    void bridge.isFullScreen().then((fs) => {
      if (active) setIsFullScreen(fs);
    });
    const unsub = bridge.onFullScreenChange((fs) => setIsFullScreen(fs));
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const t = UI_MESSAGES[language];
  const isZh = language === 'zh';

  // 5-step project workflow:
  // 资产库(项目输入) → 分镜(导入) → 拍摄(H3/Tela 核心) → 剪辑 → 交付
  const navItems: Array<{ id: WorkbenchRoute; label: string; icon: typeof Layers }> = [
    { id: 'project-assets', label: t.nav.projectAssets, icon: FolderKanban },
    { id: 'workbench', label: t.nav.storyboard, icon: Layers },
    { id: 'shoot', label: t.nav.shoot, icon: Clapperboard },
    { id: 'assembly', label: t.nav.edit, icon: Scissors },
    { id: 'deliver', label: t.nav.deliver, icon: Send },
  ];

  const handleCloseProject = async (): Promise<void> => {
    await window.airDirector?.closeProject();
    resetProjectState();
    setActiveRoute('workbench');
  };

  const globalPillStyle = {
    background: 'var(--bg-card)',
    borderColor: 'var(--border-subtle)',
    color: 'var(--text-secondary)',
  };

  const activeLibrary = activeRoute === 'asset-pool';

  // Minimal draggable titlebar on the initial home screen (no project open)
  // Exposes ONLY global, project-independent modules: Library + Settings
  if (!activeProject) {
    return (
      <header
        className={`titlebar-drag flex h-11 shrink-0 items-center justify-end bg-transparent px-4 transition-[padding] duration-200 ${
          isFullScreen ? 'pl-4' : 'pl-24'
        }`}
      >
        <div className="titlebar-no-drag flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveRoute(activeLibrary ? 'workbench' : 'asset-pool')}
            style={
              activeLibrary
                ? {
                    background: 'var(--accent-blue-soft)',
                    borderColor: 'var(--border-accent)',
                    color: 'var(--accent-blue)',
                  }
                : globalPillStyle
            }
            className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium shadow-sm backdrop-blur-md transition hover:brightness-95"
          >
            <Library className="h-3.5 w-3.5" />
            <span>{t.nav.assetPool}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title={t.topbar.settings}
            aria-label={t.topbar.settings}
            style={globalPillStyle}
            className="flex items-center justify-center rounded-full border p-1.5 shadow-sm backdrop-blur-md transition hover:brightness-95"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>
    );
  }

  const hasSidebar =
    activeRoute === 'project-assets' ||
    activeRoute === 'asset-pool' ||
    activeRoute === 'shoot' ||
    activeRoute === 'assembly' ||
    (activeRoute === 'workbench' &&
      activeProject.preset !== 'nature' &&
      activeProject.preset !== 'ad');

  const projectCoverUrl = PRESET_COVERS[activeProject.preset];

  return (
    <header
      className={`titlebar-drag flex h-12 shrink-0 items-center justify-between border-b px-4 transition-[padding] duration-200 ${
        isFullScreen ? 'pl-4' : 'pl-24'
      }`}
      style={{
        background: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left: Dynamic Sidebar Toggle + Home + Project Banner + 5-step Project Workflow */}
      <div className="titlebar-no-drag flex items-center gap-2 min-w-0">
        {hasSidebar && (
          <button
            type="button"
            onClick={toggleSidebar}
            title={
              sidebarCollapsed
                ? isZh
                  ? '显示侧边栏'
                  : 'Show Sidebar'
                : isZh
                  ? '折叠侧边栏'
                  : 'Hide Sidebar'
            }
            aria-label={
              sidebarCollapsed
                ? isZh
                  ? '显示侧边栏'
                  : 'Show Sidebar'
                : isZh
                  ? '折叠侧边栏'
                  : 'Hide Sidebar'
            }
            className={`flex items-center justify-center rounded-md border p-1.5 transition ${
              sidebarCollapsed
                ? 'border-blue-500/40 bg-blue-500/15 text-blue-300 hover:bg-blue-500/25'
                : 'border-white/10 bg-[#1d222e] text-slate-300 hover:bg-[#242a38]'
            }`}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleCloseProject()}
          title={isZh ? '返回项目首页' : 'Back to Home'}
          aria-label={isZh ? '返回项目首页' : 'Back to Home'}
          className="flex shrink-0 items-center justify-center rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 transition hover:bg-[#242a38]"
        >
          <Home className="h-3.5 w-3.5" />
        </button>

        {/* Current Project Visual Badge (Cover Image + Title) */}
        <div
          title={`${activeProject.title} (${activeProject.projectId})`}
          className="group relative flex h-7 max-w-48 shrink-0 items-center gap-1.5 overflow-hidden rounded-md border border-white/15 px-2.5 shadow-sm select-none"
        >
          <img
            src={projectCoverUrl}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover opacity-75 transition-transform duration-300 group-hover:scale-110"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0a0d14]/85 via-[#0a0d14]/55 to-[#0a0d14]/75"
          />
          <span className="relative h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
          <span className="relative truncate text-[11px] font-semibold tracking-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
            {activeProject.title}
          </span>
        </div>

        <span
          aria-hidden="true"
          className="mx-0.5 h-4 w-px shrink-0"
          style={{ background: 'var(--border-subtle)' }}
        />

        <nav className="flex items-center gap-1">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active =
              activeRoute === id ||
              (id === 'workbench' && activeRoute === 'shot-editor') ||
              (id === 'shoot' && activeRoute === 'shot-studio');
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveRoute(id)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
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

      {/* Right: Global Modules (Library + Settings) */}
      <div className="titlebar-no-drag flex items-center gap-2">

        <button
          type="button"
          onClick={() => setActiveRoute(activeLibrary ? 'workbench' : 'asset-pool')}
          className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
            activeLibrary
              ? 'border-blue-500/40 bg-blue-500/20 text-blue-300'
              : 'border-white/10 bg-[#1d222e] text-slate-200 hover:bg-[#242a38]'
          }`}
        >
          <Library className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t.nav.assetPool}</span>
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

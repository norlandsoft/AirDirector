import {
  Archive,
  Film,
  FolderPlus,
  HardDriveDownload,
  Layers,
  Library,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import appIcon from '../assets/icon.png';
import { useAppStore, type WorkbenchRoute } from '../stores/useAppStore';

const NAV_ITEMS: Array<{ id: WorkbenchRoute; label: string; icon: typeof Layers }> = [
  { id: 'workbench', label: 'Storyboard', icon: Layers },
  { id: 'shot-studio', label: 'Shot Studio', icon: SlidersHorizontal },
  { id: 'asset-pool', label: 'Asset Pool', icon: Library },
  { id: 'assembly', label: 'Sequence & Export', icon: Film },
];

interface TopBarProps {
  onOpenNewProject: () => void;
  onOpenSettings: () => void;
}

export function TopBar({ onOpenNewProject, onOpenSettings }: TopBarProps): React.JSX.Element {
  const activeRoute = useAppStore((s) => s.activeRoute);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const projects = useAppStore((s) => s.projects);
  const activeProject = useAppStore((s) => s.activeProject);
  const budget = useAppStore((s) => s.budget);

  const todaySpent = budget ? budget.todaySpentCny.toFixed(2) : '0.00';
  const dailyLimit = budget ? budget.dailyLimitCny.toFixed(2) : '50.00';

  const handleSelectProject = async (projectId: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !projectId) return;
    await bridge.openProject(projectId);
  };

  return (
    <header
      className="titlebar-drag flex h-12 shrink-0 items-center justify-between border-b px-4 pl-20"
      style={{
        background: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="titlebar-no-drag flex items-center gap-3">
        <div className="flex items-center gap-2">
          <img
            src={appIcon}
            alt="AirDirector"
            className="h-5 w-5 rounded-[5px] object-contain"
          />
          <span className="text-xs font-semibold tracking-wider text-slate-100">AirDirector</span>
          <span className="mono hidden rounded px-1.5 py-0.5 text-[10px] text-slate-400 sm:inline border border-white/10">
            DIRECTOR WORKBENCH
          </span>
        </div>

        <div className="h-4 w-px bg-white/10" />

        <nav className="flex items-center gap-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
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
        <div className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-[#1d222e] px-2 py-0.5 text-[11px] text-slate-300 md:flex">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              activeProject ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          <select
            value={activeProject?.projectId ?? ''}
            onChange={(e) => void handleSelectProject(e.target.value)}
            className="max-w-36 bg-transparent text-[11px] text-slate-200 outline-none"
          >
            <option value="" className="bg-[#151820]">
              {projects.length === 0 ? 'No Project Open' : 'Select Project...'}
            </option>
            {projects.map((p) => (
              <option key={p.projectId} value={p.projectId} className="bg-[#151820]">
                {p.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onOpenNewProject}
            title="新建独立项目"
            className="rounded p-0.5 text-blue-300 hover:bg-blue-500/20"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mono rounded-full border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-300">
          Today: ¥{todaySpent} / ¥{dailyLimit}
        </div>

        <button
          type="button"
          className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
          title="Build 720p Proxy"
        >
          <HardDriveDownload className="h-3.5 w-3.5 text-slate-400" />
          <span className="hidden lg:inline">Build 720p Proxy</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveRoute('assembly')}
          className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
        >
          <Archive className="h-3.5 w-3.5 text-slate-400" />
          <span className="hidden lg:inline">Archive</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveRoute('assembly')}
          className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500"
        >
          Export (FFmpeg)
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="应用设置"
          aria-label="应用设置"
          className="flex items-center justify-center rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38]"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}

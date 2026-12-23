import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';

interface SidebarCollapseButtonProps {
  onCollapse: () => void;
  isZh: boolean;
}

export function SidebarCollapseButton({
  onCollapse,
  isZh,
}: SidebarCollapseButtonProps): React.JSX.Element {
  const label = isZh ? '折叠侧边栏' : 'Collapse Sidebar';
  return (
    <button
      type="button"
      onClick={onCollapse}
      title={label}
      aria-label={label}
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-transparent text-slate-400 transition hover:border-white/10 hover:bg-white/5 hover:text-slate-100"
    >
      <PanelLeftClose className="h-3.5 w-3.5" />
    </button>
  );
}

interface CollapsedSidebarRailProps {
  onExpand: () => void;
  title: string;
  isZh: boolean;
}

export function CollapsedSidebarRail({
  onExpand,
  title,
  isZh,
}: CollapsedSidebarRailProps): React.JSX.Element {
  const label = isZh ? `展开${title}` : `Expand ${title}`;
  return (
    <aside
      className="hidden w-10 shrink-0 flex-col items-center gap-3 border-r py-2.5 lg:flex"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <button
        type="button"
        onClick={onExpand}
        title={label}
        aria-label={label}
        className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#1d222e] text-slate-300 transition hover:border-blue-500/40 hover:bg-blue-500/15 hover:text-blue-300"
      >
        <PanelLeftOpen className="h-3.5 w-3.5" />
      </button>
      <span
        className="select-none text-[10px] font-medium tracking-widest text-slate-500"
        style={{ writingMode: 'vertical-rl' }}
      >
        {title}
      </span>
    </aside>
  );
}

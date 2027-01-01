import { useEffect, useState } from 'react';
import {
  Activity,
  Clapperboard,
  Feather,
  FolderKanban,
  Home,
  Layers,
  Library,
  Scissors,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { GENRE_WORKFLOW_LABELS, type BudgetSummary } from '@airdirector/shared';
import { UI_MESSAGES } from '../i18n';
import { useAppStore, type WorkbenchRoute } from '../stores/useAppStore';
import { TaskCenterPopover } from './TaskCenterPopover';
import { PRESET_COVERS } from './PresetCard';

interface TopBarProps {
  onOpenSettings: () => void;
  onOpenReadiness: () => void;
}

export function TopBar({ onOpenSettings, onOpenReadiness }: TopBarProps): React.JSX.Element {
  const activeRoute = useAppStore((s) => s.activeRoute);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const language = useAppStore((s) => s.language);
  const uiMode = useAppStore((s) => s.uiMode);
  const setUiMode = useAppStore((s) => s.setUiMode);
  const activeProject = useAppStore((s) => s.activeProject);
  const resetProjectState = useAppStore((s) => s.resetProjectState);

  const [isFullScreen, setIsFullScreen] = useState(false);
  const [budget, setBudget] = useState<BudgetSummary | null>(null);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [dailyLimitDraft, setDailyLimitDraft] = useState('50');
  const [sessionLimitDraft, setSessionLimitDraft] = useState('30');
  const [savingBudget, setSavingBudget] = useState(false);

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

  useEffect(() => {
    const bridge = window.airDirector;
    if (!activeProject || !bridge?.getBudgetSummary) {
      setBudget(null);
      return;
    }
    let active = true;
    const refreshBudget = () => {
      void bridge
        .getBudgetSummary()
        .then((res) => {
          if (!active || !res) return;
          setBudget(res);
          setDailyLimitDraft(String(res.dailyLimitCny));
          setSessionLimitDraft(String(res.sessionLimitCny));
        })
        .catch(() => {});
    };
    refreshBudget();
    const unsub = bridge.onProjectMutated?.(() => refreshBudget());
    return () => {
      active = false;
      unsub?.();
    };
  }, [activeProject?.projectId, activeProject?.updatedAt]);

  const handleSaveBudgetLimits = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge?.updateBudgetLimits) return;
    const daily = Math.max(0, Number(dailyLimitDraft) || 0);
    const session = Math.max(0, Number(sessionLimitDraft) || 0);
    setSavingBudget(true);
    try {
      const updated = await bridge.updateBudgetLimits({
        dailyLimitCny: daily,
        sessionLimitCny: session,
      });
      setBudget(updated);
      setBudgetOpen(false);
    } finally {
      setSavingBudget(false);
    }
  };

  const t = UI_MESSAGES[language];
  const isZh = language === 'zh';

  // 6-step project workflow aligned with true production order & adapted to active project genre:
  // 创作 → 筹备 → 分镜 → 拍摄 → 剪辑 → 交付
  const genreLabels = activeProject ? GENRE_WORKFLOW_LABELS[activeProject.preset] : null;
  const pickLabel = (
    pair: { zh: string; en: string } | undefined,
    fallback: string
  ): string => (pair ? (isZh ? pair.zh : pair.en) : fallback);

  const navItems: Array<{ id: WorkbenchRoute; label: string; icon: typeof Layers }> = [
    { id: 'script', label: pickLabel(genreLabels?.nav.script, t.nav.script), icon: Feather },
    {
      id: 'project-assets',
      label: pickLabel(genreLabels?.nav.projectAssets, t.nav.projectAssets),
      icon: FolderKanban,
    },
    {
      id: 'workbench',
      label: pickLabel(genreLabels?.nav.storyboard, t.nav.storyboard),
      icon: Layers,
    },
    { id: 'shoot', label: pickLabel(genreLabels?.nav.shoot, t.nav.shoot), icon: Clapperboard },
    { id: 'assembly', label: pickLabel(genreLabels?.nav.edit, t.nav.edit), icon: Scissors },
    { id: 'deliver', label: pickLabel(genreLabels?.nav.deliver, t.nav.deliver), icon: Send },
  ];

  const handleCloseProject = async (): Promise<void> => {
    await window.airDirector?.closeProject();
    resetProjectState();
    setActiveRoute('script');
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
            onClick={onOpenReadiness}
            title={isZh ? '工作站环境自检（FFmpeg / 5090 集群 / AI 智能体）' : 'Workstation Readiness Check'}
            style={globalPillStyle}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium shadow-sm backdrop-blur-md transition hover:brightness-95"
          >
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>{isZh ? '环境自检' : 'Readiness'}</span>
          </button>
          <TaskCenterPopover pillStyle={globalPillStyle} pillRounded />
          <button
            type="button"
            onClick={() => setActiveRoute(activeLibrary ? 'script' : 'asset-pool')}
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
      {/* Left: Home + Project Banner + 5-step Project Workflow */}
      <div className="titlebar-no-drag flex items-center gap-2 min-w-0">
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

      {/* Right: Director/Pro Mode + Budget Guardrail + Global Modules */}
      <div className="titlebar-no-drag relative flex items-center gap-2">
        {/* Director Mode vs Pro Mode Toggle */}
        <div
          className="hidden xl:flex items-center rounded-md border border-white/10 bg-[#141822] p-0.5 text-[10px]"
          title={
            isZh
              ? '导演模式：隐藏底层模型代号与工程参数；专业模式：展示全部算力与工作流高级参数'
              : 'Director Mode hides low-level workflow IDs/seeds; Pro Mode exposes all engineering controls'
          }
        >
          <button
            type="button"
            onClick={() => setUiMode('director')}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition ${
              uiMode === 'director'
                ? 'bg-blue-500/25 text-blue-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="h-2.5 w-2.5" />
            <span>{isZh ? '导演' : 'Director'}</span>
          </button>
          <button
            type="button"
            onClick={() => setUiMode('pro')}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition ${
              uiMode === 'pro'
                ? 'bg-indigo-500/25 text-indigo-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sliders className="h-2.5 w-2.5" />
            <span>{isZh ? '专业' : 'Pro'}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenReadiness}
          title={isZh ? '工作站环境自检' : 'Readiness Check'}
          className="hidden lg:flex items-center justify-center rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-emerald-400 hover:bg-[#242a38]"
        >
          <Activity className="h-3.5 w-3.5" />
        </button>

        {budget && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setBudgetOpen((v) => !v)}
              title={
                isZh
                  ? `今日算力花费 ¥${budget.todaySpentCny.toFixed(2)} / 上限 ¥${budget.dailyLimitCny.toFixed(0)}（点击调整预算护栏）`
                  : `Today ¥${budget.todaySpentCny.toFixed(2)} / ¥${budget.dailyLimitCny.toFixed(0)} (click to adjust limits)`
              }
              className={`mono flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                budget.level === 'blocked'
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                  : budget.level === 'warn'
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-white/10 bg-[#1d222e] text-slate-300 hover:bg-[#242a38]'
              }`}
            >
              <Wallet className="h-3 w-3 shrink-0" />
              <span>
                ¥{budget.todaySpentCny.toFixed(2)} / ¥{budget.dailyLimitCny.toFixed(0)}
              </span>
            </button>
            {budgetOpen && (
              <div className="absolute right-0 top-9 z-50 w-64 rounded-lg border border-white/15 bg-[#151924] p-3 shadow-2xl">
                <div className="text-xs font-semibold text-slate-100">
                  {isZh ? '算力机时预算护栏' : 'Compute Budget Guardrails'}
                </div>
                <div className="mono mt-2 space-y-1 text-[11px] text-slate-400">
                  <div className="flex justify-between">
                    <span>{isZh ? '今日已花' : 'Today'}</span>
                    <span className="text-slate-200">¥{budget.todaySpentCny.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{isZh ? '本次会话' : 'Session'}</span>
                    <span className="text-slate-200">¥{budget.sessionSpentCny.toFixed(2)}</span>
                  </div>
                </div>
                <div className="mt-3 space-y-2 border-t border-white/10 pt-2.5 text-[11px]">
                  <label className="flex items-center justify-between gap-2 text-slate-300">
                    <span>{isZh ? '日上限 (¥)' : 'Daily Cap (¥)'}</span>
                    <input
                      type="number"
                      min={0}
                      step={10}
                      value={dailyLimitDraft}
                      onChange={(e) => setDailyLimitDraft(e.target.value)}
                      className="mono w-24 rounded border border-white/15 bg-[#0e1118] px-2 py-1 text-right text-slate-100"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 text-slate-300">
                    <span>{isZh ? '会话上限 (¥)' : 'Session Cap (¥)'}</span>
                    <input
                      type="number"
                      min={0}
                      step={5}
                      value={sessionLimitDraft}
                      onChange={(e) => setSessionLimitDraft(e.target.value)}
                      className="mono w-24 rounded border border-white/15 bg-[#0e1118] px-2 py-1 text-right text-slate-100"
                    />
                  </label>
                  <div className="flex justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setBudgetOpen(false)}
                      className="rounded border border-white/10 px-2 py-1 text-slate-400 hover:text-slate-200"
                    >
                      {isZh ? '取消' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={savingBudget}
                      onClick={() => void handleSaveBudgetLimits()}
                      className="rounded bg-blue-600 px-2.5 py-1 font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                    >
                      {isZh ? '保存上限' : 'Save'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <TaskCenterPopover />

        <button
          type="button"
          onClick={() => setActiveRoute(activeLibrary ? 'script' : 'asset-pool')}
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

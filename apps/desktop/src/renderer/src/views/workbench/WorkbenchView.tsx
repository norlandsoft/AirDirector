import { useState } from 'react';
import {
  ArrowRight,
  Clock,
  LayoutGrid,
  List,
  Sparkles,
} from 'lucide-react';
import { GENRE_PRESETS, type PresetId } from '@airdirector/shared';
import appIcon from '../../assets/icon.png';
import airDark from '../../assets/wordmark-air-dark.svg';
import airLight from '../../assets/wordmark-air-light.svg';
import directorDark from '../../assets/wordmark-director-dark.svg';
import directorLight from '../../assets/wordmark-director-light.svg';
import { PRESET_COVERS, PresetCard } from '../../components/PresetCard';
import { SelectMenu } from '../../components/SelectMenu';
import { UI_MESSAGES } from '../../i18n';
import { useAppStore } from '../../stores/useAppStore';

type ProjectsViewMode = 'grid' | 'list';
const PROJECTS_VIEW_KEY = 'airdirector.homeProjectsView';

function loadProjectsViewMode(): ProjectsViewMode {
  try {
    return window.localStorage.getItem(PROJECTS_VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

interface WorkbenchViewProps {
  onOpenNewProject: (preset?: PresetId) => void;
}

function formatUpdatedAt(iso: string, isZh: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return isZh ? '刚刚更新' : 'Just now';
  if (diffMin < 60) return isZh ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return isZh ? `${diffHr} 小时前` : `${diffHr}h ago`;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function WorkbenchView({ onOpenNewProject }: WorkbenchViewProps): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const isZh = language === 'zh';
  const projects = useAppStore((s) => s.projects);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const selectedChapterId = useAppStore((s) => s.selectedChapterId);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const [selectedTier, setSelectedTier] = useState('h3_draft');
  const [projectsView, setProjectsView] = useState<ProjectsViewMode>(loadProjectsViewMode);
  const t = UI_MESSAGES[language].workbench;

  const switchProjectsView = (mode: ProjectsViewMode): void => {
    setProjectsView(mode);
    try {
      window.localStorage.setItem(PROJECTS_VIEW_KEY, mode);
    } catch {
      // Ignore storage errors.
    }
  };

  const handleOpenProject = async (projectId: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !projectId) return;
    await bridge.openProject(projectId);
  };

  // Initial Home Screen (no project open):
  // Top: AirDirector Hero Title Area | Middle: Create New Project | Bottom: Existing Projects (Grid/List)
  if (!activeProject) {
    return (
      <div className="home-ambient-bg h-full overflow-y-auto px-6 pb-12 pt-4 md:px-10">
        <div className="mx-auto max-w-5xl space-y-10">
          {/* Top: AirDirector Brand Lockup — Air [tilted icon] Director */}
          <header className="flex flex-col items-center py-6 text-center">
            <div className="group flex items-center justify-center gap-1.5 sm:gap-2.5">
              <img
                src={airDark}
                alt="Air"
                className="wordmark-dark h-11 w-auto select-none sm:h-12"
                draggable={false}
              />
              <img
                src={airLight}
                alt="Air"
                className="wordmark-light h-11 w-auto select-none sm:h-12"
                draggable={false}
              />

              <div className="relative mx-0.5 flex h-12 w-12 shrink-0 -rotate-12 items-center justify-center overflow-hidden rounded-[14px] border border-white/20 bg-[#151820]/90 shadow-[0_10px_28px_rgba(37,99,235,0.28)] ring-1 ring-blue-400/25 transition-transform duration-300 ease-out group-hover:-rotate-3 group-hover:scale-105 sm:h-14 sm:w-14 sm:rounded-2xl">
                <img
                  src={appIcon}
                  alt="AirDirector Icon"
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              </div>

              <img
                src={directorDark}
                alt="Director"
                className="wordmark-dark h-11 w-auto select-none sm:h-12"
                draggable={false}
              />
              <img
                src={directorLight}
                alt="Director"
                className="wordmark-light h-11 w-auto select-none sm:h-12"
                draggable={false}
              />
            </div>

            <p className="mt-3 text-xs tracking-wide text-slate-400">
              {isZh
                ? '本地优先 · 独立隔离的 AI 导演创作工作台'
                : 'Local-first, isolated AI director workbench'}
            </p>
          </header>

          {/* Middle: Project Creation */}
          <section className="space-y-4">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-slate-100">
                {isZh ? '新建项目' : 'Create Project'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                {isZh
                  ? '选择一种创作类型，快速初始化规范化的独立项目空间'
                  : 'Choose a studio preset to initialize an isolated project workspace'}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(GENRE_PRESETS) as PresetId[]).map((id) => (
                <PresetCard
                  key={id}
                  id={id}
                  showSpec
                  onClick={() => onOpenNewProject(id)}
                />
              ))}
            </div>
          </section>

          {/* Bottom: Existing Projects (Grid / List Toggle) */}
          {projects.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold tracking-tight text-slate-100">
                    {isZh ? '已有项目' : 'Existing Projects'}
                  </h2>
                  <span
                    className="mono rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      background: 'var(--bg-hover)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {projects.length}
                  </span>
                </div>

                {/* Grid / List Toggle */}
                <div
                  className="inline-flex items-center rounded-full border p-0.5"
                  style={{
                    background: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => switchProjectsView('grid')}
                    title={isZh ? '卡片视图' : 'Card View'}
                    aria-label={isZh ? '卡片视图' : 'Card View'}
                    className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      projectsView === 'grid'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span>{isZh ? '卡片' : 'Cards'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => switchProjectsView('list')}
                    title={isZh ? '列表视图' : 'List View'}
                    aria-label={isZh ? '列表视图' : 'List View'}
                    className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      projectsView === 'list'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                    <span>{isZh ? '列表' : 'List'}</span>
                  </button>
                </div>
              </div>

              {projectsView === 'grid' ? (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {projects.map((project) => {
                    const preset = GENRE_PRESETS[project.preset];
                    const cover = PRESET_COVERS[project.preset];
                    const specLabel = `${project.videoSpec.height >= 2160 ? '4K' : '1080p'} · ${project.videoSpec.fps}fps`;
                    return (
                      <button
                        key={project.projectId}
                        type="button"
                        onClick={() => void handleOpenProject(project.projectId)}
                        className="group flex flex-col overflow-hidden rounded-2xl border text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-blue-500/50"
                        style={{
                          background: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <div className="relative h-28 w-full overflow-hidden">
                          <img
                            src={cover}
                            alt={project.title}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            draggable={false}
                          />
                          <div
                            aria-hidden="true"
                            className="absolute inset-0"
                            style={{
                              background:
                                'linear-gradient(0deg, rgba(8,11,18,0.68) 0%, rgba(8,11,18,0.12) 60%, rgba(8,11,18,0) 100%)',
                            }}
                          />
                          <div className="absolute left-3 right-3 top-2.5 flex items-center justify-between gap-2">
                            <span className="rounded-full border border-white/20 bg-black/45 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
                              {preset.label}
                            </span>
                            <span className="mono rounded-full border border-white/15 bg-black/45 px-2 py-0.5 text-[10px] text-white/90 backdrop-blur-md">
                              {specLabel}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 p-3.5">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-slate-100">
                              {project.title}
                            </div>
                            {project.description && (
                              <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-400">
                                {project.description}
                              </div>
                            )}
                            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                              <Clock className="h-3 w-3 shrink-0" />
                              <span>{formatUpdatedAt(project.updatedAt, isZh)}</span>
                            </div>
                          </div>
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/10 text-slate-400 transition group-hover:border-blue-500/40 group-hover:bg-blue-500/15 group-hover:text-blue-400">
                            <ArrowRight className="h-3.5 w-3.5" />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  className="divide-y overflow-hidden rounded-2xl border"
                  style={{
                    background: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {projects.map((project) => {
                    const preset = GENRE_PRESETS[project.preset];
                    const cover = PRESET_COVERS[project.preset];
                    const specLabel = `${project.videoSpec.height >= 2160 ? '4K' : '1080p'} · ${project.videoSpec.fps}fps`;
                    return (
                      <button
                        key={project.projectId}
                        type="button"
                        onClick={() => void handleOpenProject(project.projectId)}
                        className="group flex w-full items-center gap-4 px-4 py-3 text-left transition hover:bg-white/5"
                      >
                        <div className="h-12 w-20 shrink-0 overflow-hidden rounded-lg">
                          <img
                            src={cover}
                            alt={project.title}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            draggable={false}
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-slate-100">
                              {project.title}
                            </span>
                            <span
                              className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{
                                background: 'var(--accent-blue-soft)',
                                color: 'var(--accent-blue)',
                              }}
                            >
                              {preset.label}
                            </span>
                          </div>
                          {project.description && (
                            <div className="mt-0.5 truncate text-[11px] text-slate-400">
                              {project.description}
                            </div>
                          )}
                        </div>

                        <div className="hidden shrink-0 items-center gap-5 text-[11px] text-slate-400 sm:flex">
                          <span className="mono">{specLabel}</span>
                          <span className="flex min-w-20 items-center justify-end gap-1">
                            <Clock className="h-3 w-3 shrink-0" />
                            <span>{formatUpdatedAt(project.updatedAt, isZh)}</span>
                          </span>
                        </div>

                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/10 text-slate-400 transition group-hover:border-blue-500/40 group-hover:bg-blue-500/15 group-hover:text-blue-400">
                          <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    );
  }

  // Active Project Workbench
  return (
    <div className="flex h-full min-h-0">
      {/* M1.1: Left Chapter Tree, Power Bins & Storage Volume */}
      <aside
        className="flex w-60 shrink-0 flex-col border-r"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between border-b border-white/8 px-3 py-2.5">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400">
            {t.chapterTree}
          </span>
          <span className="mono text-[10px] text-slate-500">{chapters.length} CH</span>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {chapters.length === 0 ? (
            <div className="rounded-md border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
              {t.emptyChapters}
            </div>
          ) : (
            chapters.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => setSelectedChapterId(ch.id)}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition ${
                  selectedChapterId === ch.id
                    ? 'bg-blue-500/15 text-blue-300 border border-blue-500/35'
                    : 'text-slate-300 hover:bg-white/5 border border-transparent'
                }`}
              >
                <span className="truncate">
                  <span className="mono mr-1.5 text-[10px] text-slate-400">{ch.code}</span>
                  {ch.title}
                </span>
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    ch.cacheStatus === 'cached' ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
              </button>
            ))
          )}
        </div>

        <div className="border-t border-white/8 p-3 space-y-2">
          <div className="text-[10px] font-semibold tracking-wider text-slate-400">
            {t.powerBins}
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-300">
            {['角色设定', 'Godot 机位', 'LUT', '音频'].map((tag) => (
              <span
                key={tag}
                className="rounded border border-white/10 bg-[#1d222e] px-2 py-0.5 text-[10px]"
              >
                {tag}
              </span>
            ))}
          </div>
          <div className="mono rounded-md border border-white/8 bg-[#11141b] px-2.5 py-2 text-[10px] text-slate-400">
            Volume: Local SSD · Ready
          </div>
        </div>
      </aside>

      {/* Main Canvas */}
      <section className="relative flex flex-1 flex-col min-w-0">
        {/* M1.2: Voiceover & ASR Script Strip */}
        <div
          className="flex h-20 shrink-0 items-center justify-between border-b px-4"
          style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="text-[11px] font-semibold tracking-wider text-slate-400">
              {t.asrStrip}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {t.asrHint}
            </div>
          </div>
          <div className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1e28] p-0.5 text-[11px]">
            <span className="rounded bg-blue-600/30 px-2 py-0.5 text-blue-200">Grid</span>
            <span className="px-2 py-0.5 text-slate-400">Table</span>
          </div>
        </div>

        {/* M1.3: Storyboard Canvas */}
        <div className="flex-1 overflow-y-auto p-5 pb-28">
          <div className="rounded-lg border border-dashed border-amber-500/35 bg-amber-500/5 p-6 text-center text-xs text-amber-200/90">
            当前项目：<span className="font-semibold">{activeProject.title}</span>（
            <span className="mono">{activeProject.projectId}</span>）— 分镜画布已就绪，待添加镜头槽位。
          </div>
        </div>

        {/* M1.4: Floating Creation Dock */}
        <div
          className="absolute bottom-4 left-1/2 flex w-[min(780px,calc(100%-32px))] -translate-x-1/2 items-center gap-3 rounded-xl border px-3.5 py-2.5 backdrop-blur-md"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-float)',
          }}
        >
          <div className="flex-1 min-w-0">
            <div className="mono mb-1 text-[10px] text-blue-300">
              Target: {activeProject.projectId} · Tier 1–4 Recipe Hash Dedup
            </div>
            <input
              type="text"
              placeholder={t.promptPlaceholder}
              className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 outline-none"
            />
          </div>
          <SelectMenu
            value={selectedTier}
            onChange={setSelectedTier}
            placement="top"
            align="right"
            minMenuWidth={185}
            ariaLabel="Generation tier"
            options={[
              { value: 'godot_previz', label: 'Tier 1: Godot Previz' },
              { value: 'gemini_keyframe', label: 'Tier 2: Gemini Keyframe' },
              { value: 'h3_draft', label: 'Tier 3: H3 Draft' },
              { value: 'h3_master', label: 'Tier 4: H3 Master' },
            ]}
            triggerClassName="rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-white/20"
          />
          <button
            type="button"
            className="flex shrink-0 items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{t.generate}</span>
          </button>
        </div>
      </section>
    </div>
  );
}

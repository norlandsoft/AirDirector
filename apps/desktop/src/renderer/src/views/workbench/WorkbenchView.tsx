import { useState } from 'react';
import {
  ArrowRight,
  Clapperboard,
  Clock,
  FileUp,
  ImagePlus,
  LayoutGrid,
  Library,
  List,
  MapPin,
  UserRound,
} from 'lucide-react';
import { GENRE_PRESETS, type PresetId } from '@airdirector/shared';
import appIcon from '../../assets/icon.png';
import airDark from '../../assets/wordmark-air-dark.svg';
import airLight from '../../assets/wordmark-air-light.svg';
import directorDark from '../../assets/wordmark-director-dark.svg';
import directorLight from '../../assets/wordmark-director-light.svg';
import { PRESET_COVERS, PresetCard } from '../../components/PresetCard';
import { ImportStoryboardModal } from '../../components/ImportStoryboardModal';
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
  const shots = useAppStore((s) => s.shots);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const [projectsView, setProjectsView] = useState<ProjectsViewMode>(loadProjectsViewMode);
  const [importOpen, setImportOpen] = useState(false);
  const t = UI_MESSAGES[language].workbench;

  const chapterShots = selectedChapterId
    ? shots.filter((s) => s.chapterId === selectedChapterId)
    : shots;

  const handleSendToShoot = (shotId: string, chapterId: string): void => {
    setSelectedChapterId(chapterId);
    setSelectedShotId(shotId);
    setActiveRoute('shoot');
  };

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
          <header className="flex flex-col items-center pb-4 pt-12 text-center md:pt-16">
            <div className="group flex items-center justify-center gap-2 sm:gap-3">
              <img
                src={airDark}
                alt="Air"
                className="wordmark-dark h-14 w-auto select-none sm:h-[68px]"
                draggable={false}
              />
              <img
                src={airLight}
                alt="Air"
                className="wordmark-light h-14 w-auto select-none sm:h-[68px]"
                draggable={false}
              />

              <div className="relative mx-1 flex h-16 w-16 shrink-0 -rotate-12 items-center justify-center overflow-hidden rounded-[18px] border border-white/20 bg-[#151820]/90 shadow-[0_14px_34px_rgba(37,99,235,0.32)] ring-1 ring-blue-400/25 transition-transform duration-300 ease-out group-hover:-rotate-3 group-hover:scale-105 sm:h-[74px] sm:w-[74px] sm:rounded-[20px]">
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
                className="wordmark-dark h-14 w-auto select-none sm:h-[68px]"
                draggable={false}
              />
              <img
                src={directorLight}
                alt="Director"
                className="wordmark-light h-14 w-auto select-none sm:h-[68px]"
                draggable={false}
              />
            </div>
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
                        className="group flex flex-col items-stretch overflow-hidden rounded-2xl border text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-blue-500/50"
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

                        <div className="flex w-full items-center justify-between gap-2 p-3.5">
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

        {/* M1.3: Gemini Script/Storyboard Import + Cast/Set Prep -> Send to Shoot */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Import Action Header */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3.5"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div>
              <div className="text-xs font-semibold text-slate-100">
                {activeProject.title}
                <span className="mono ml-2 text-[10px] font-normal text-slate-500">
                  {activeProject.projectId}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {isZh
                  ? '导入 Gemini 生成的剧本与分镜脚本，绑定定妆照/场景图后，直接送往「拍摄」用 H3 / Tela 出片。'
                  : 'Import Gemini-generated script & storyboard, bind cast/set assets, then shoot with H3 / Tela.'}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#242a38]"
              >
                <FileUp className="h-3.5 w-3.5 text-blue-400" />
                <span>{isZh ? '导入剧本 / 分镜' : 'Import Script'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveRoute('shoot')}
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
              >
                <Clapperboard className="h-3.5 w-3.5" />
                <span>{isZh ? '进入拍摄' : 'Go to Shoot'}</span>
              </button>
            </div>
          </div>

          {/* Compact Project Cast & Sets Bar */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div
              className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
              style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400">
                  <UserRound className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">
                    {isZh ? '角色定妆照' : 'Character Sheets'}
                  </div>
                  <div className="truncate text-[10px] text-slate-500">
                    {isZh ? '大头特写 / 三视图 · 0 位角色' : '0 characters bound'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveRoute('project-assets')}
                className="flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[10px] text-slate-300 hover:bg-[#242a38]"
              >
                <Library className="h-3 w-3 text-blue-400" />
                <span>{isZh ? '管理' : 'Manage'}</span>
              </button>
            </div>

            <div
              className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
              style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                  <MapPin className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">
                    {isZh ? '场景基准图' : 'Location Plates'}
                  </div>
                  <div className="truncate text-[10px] text-slate-500">
                    {isZh ? '无人环境光影锚点 · 0 个场景' : '0 locations bound'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveRoute('project-assets')}
                className="flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[10px] text-slate-300 hover:bg-[#242a38]"
              >
                <Library className="h-3 w-3 text-emerald-400" />
                <span>{isZh ? '管理' : 'Manage'}</span>
              </button>
            </div>
          </div>

          {/* Storyboard Shot Sheet Grid (live from project.db) */}
          {chapterShots.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed py-12 text-center"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
            >
              <FileUp className="h-5 w-5 text-slate-500" />
              <div className="text-xs font-medium text-slate-300">
                {isZh ? '当前章节尚无分镜开拍单' : 'No shots in this chapter yet'}
              </div>
              <p className="text-[11px] text-slate-500">
                {isZh ? '点击上方「导入剧本 / 分镜」粘贴 Gemini 生成的 JSON 即可自动建卡。' : 'Import Gemini JSON above to create shot cards.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {chapterShots.map((shot) => {
                const brief = shot.brief;
                const statusLabel =
                  shot.status === 'approved'
                    ? isZh ? '已锁定' : 'Approved'
                    : shot.status === 'reviewing'
                      ? isZh ? '待审' : 'Review'
                      : shot.status === 'keyframe'
                        ? isZh ? '已定帧' : 'Keyframe'
                        : isZh ? '待定帧' : 'Pending';
                const statusTone =
                  shot.status === 'approved'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : shot.status === 'reviewing'
                      ? 'bg-blue-500/15 text-blue-300'
                      : 'bg-amber-500/15 text-amber-300';
                const hasFrames = Boolean(brief?.startFrameRelPath);

                return (
                  <div
                    key={shot.id}
                    className="flex flex-col gap-2.5 rounded-xl border p-4 transition hover:border-blue-500/45"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface)' }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="mono text-[10px] font-semibold text-blue-400">
                            Shot {String(shot.shotNo).padStart(3, '0')}
                          </span>
                          {brief?.framing && (
                            <span className="mono rounded bg-white/5 px-1.5 py-0.5 text-[9px] text-slate-400">
                              {brief.framing}
                            </span>
                          )}
                          {brief?.durationSec && (
                            <span className="mono text-[10px] text-slate-500">
                              {brief.durationSec}s
                            </span>
                          )}
                        </div>
                        <div className="mt-1 truncate text-xs font-semibold text-slate-100">
                          {shot.title ?? `Shot ${shot.shotNo}`}
                        </div>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${statusTone}`}>
                        {statusLabel}
                      </span>
                    </div>

                    {brief?.prompt && (
                      <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                        {brief.prompt}
                      </p>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex h-12 flex-col items-center justify-center rounded-lg border border-dashed border-white/15 bg-black/15 text-[10px] text-slate-500">
                        <ImagePlus className="h-3 w-3 mb-0.5" />
                        <span>{brief?.startFrameRelPath ? (isZh ? '已绑定首帧' : 'Start OK') : (isZh ? '首帧槽' : 'Start')}</span>
                      </div>
                      <div className="flex h-12 flex-col items-center justify-center rounded-lg border border-dashed border-white/15 bg-black/15 text-[10px] text-slate-500">
                        <ImagePlus className="h-3 w-3 mb-0.5" />
                        <span>{brief?.endFrameRelPath ? (isZh ? '已绑定尾帧' : 'End OK') : (isZh ? '尾帧槽' : 'End')}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="truncate text-[10px] text-slate-500">
                        {brief?.characterNames?.length
                          ? brief.characterNames.join(' · ')
                          : brief?.locationName
                            ? brief.locationName
                            : hasFrames
                              ? (isZh ? '首尾帧模式' : 'Frames')
                              : (isZh ? '参考图模式' : 'Ingredients')}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSendToShoot(shot.id, shot.chapterId)}
                        className="shrink-0 text-[11px] font-medium text-blue-400 hover:underline"
                      >
                        {isZh ? '送到拍摄 →' : 'Shoot →'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <ImportStoryboardModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => undefined}
      />
    </div>
  );
}

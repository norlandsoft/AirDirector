import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  AudioWaveform,
  BookOpen,
  Check,
  Clock,
  FileText,
  GripVertical,
  Layers,
  ImagePlus,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  GENRE_PRESETS,
  resolveShotShootMode,
  type ChapterRecord,
  type PresetId,
  type ShotFrameSlot,
} from '@airdirector/shared';
import appIcon from '../../assets/icon.png';
import airDark from '../../assets/wordmark-air-dark.svg';
import airLight from '../../assets/wordmark-air-light.svg';
import directorDark from '../../assets/wordmark-director-dark.svg';
import directorLight from '../../assets/wordmark-director-light.svg';
import { PRESET_COVERS, PresetCard } from '../../components/PresetCard';
import { ModalDialog } from '../../components/ModalDialog';
import { PageHeroHeader } from '../../components/PageHeroHeader';
import { SelectMenu } from '../../components/SelectMenu';
import { CollapsedSidebarRail, SidebarCollapseButton } from '../../components/SidebarToggle';
import { UI_MESSAGES } from '../../i18n';
import { useAppStore } from '../../stores/useAppStore';
import {
  buildResourceAssetMediaUrl,
  buildShotFrameMediaUrl,
} from '../../utils/mediaUrl';
import {
  ShotStagingSidebar,
  type ShotStagingIntent,
} from '../shot-editor/ShotStagingSidebar';
import { SceneStorylinePanel } from './SceneStorylinePanel';

type ProjectsViewMode = 'grid' | 'list';
const PROJECTS_VIEW_KEY = 'airdirector.homeProjectsView';

function formatSceneDisplayTitle(raw: string): string {
  const cleaned = raw
    .replace(/^(?:INT\.?|EXT\.?|内景|外景)\s*[·.\-—/\s]*/i, '')
    .replace(
      /(?:\s*[·•\-—/|]\s*(?:日|夜|清晨|黄昏|傍晚|午夜|黎明|白昼|夜晚|日景|夜景|内|外|内景|外景|室内|室外|DAY|NIGHT|INT\.?|EXT\.?))+\s*$/gi,
      ''
    )
    .replace(
      /\s*[（(]\s*(?:日|夜|内|外|日景|夜景|内景|外景|室内|室外)(?:\s*[·•/,\s]\s*(?:日|夜|内|外|日景|夜景|内景|外景|室内|室外))*\s*[）)]\s*$/gi,
      ''
    )
    .trim();
  return cleaned || raw.trim();
}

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

const FRAMING_OPTIONS: Array<{ value: string; zh: string; en: string }> = [
  { value: 'EWS', zh: '大远景', en: 'Extreme Wide' },
  { value: 'WS', zh: '全景', en: 'Wide Shot' },
  { value: 'MS', zh: '中景', en: 'Medium Shot' },
  { value: 'MCU', zh: '中近景', en: 'Medium Close-Up' },
  { value: 'CU', zh: '特写', en: 'Close-Up' },
  { value: 'ECU', zh: '大特写', en: 'Extreme Close-Up' },
  { value: 'OTS', zh: '过肩镜头', en: 'Over-the-Shoulder' },
];

function formatFramingLabel(raw: string, isZh: boolean): string {
  const upper = raw.trim().toUpperCase();
  const matched = FRAMING_OPTIONS.find((item) => item.value === upper);
  if (!matched) return raw;
  return isZh ? matched.zh : matched.value;
}

function buildShotAssetUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string | null
): string | null {
  return buildResourceAssetMediaUrl(projectId, relPath, source ?? 'local');
}

function formatDisplayGroupCode(index: number, preset: PresetId): string {
  const prefix = preset === 'film' ? 'SC' : preset === 'tutorial' ? 'SEC' : 'SEG';
  return `${prefix}${String(index + 1).padStart(2, '0')}`;
}

function computeNextGroupCode(chapters: ChapterRecord[], preset: PresetId): string {
  const prefix = preset === 'film' ? 'SC' : preset === 'tutorial' ? 'SEC' : 'SEG';
  const used = new Set(chapters.map((c) => c.code.toUpperCase()));
  let maxNum = 0;
  for (const ch of chapters) {
    const match = /(\d+)$/.exec(ch.code.trim());
    if (match) {
      maxNum = Math.max(maxNum, Number(match[1]));
    }
  }
  let nextNum = Math.max(maxNum + 1, chapters.length + 1);
  let candidate = `${prefix}${String(nextNum).padStart(2, '0')}`;
  while (used.has(candidate.toUpperCase())) {
    nextNum += 1;
    candidate = `${prefix}${String(nextNum).padStart(2, '0')}`;
  }
  return candidate;
}

export function WorkbenchView({ onOpenNewProject }: WorkbenchViewProps): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const isZh = language === 'zh';
  const projects = useAppStore((s) => s.projects);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const setChapters = useAppStore((s) => s.setChapters);
  const selectedChapterId = useAppStore((s) => s.selectedChapterId);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const shots = useAppStore((s) => s.shots);
  const setShots = useAppStore((s) => s.setShots);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const rightTab = useAppStore((s) => s.storyboardRightTab);
  const setRightTab = useAppStore((s) => s.setStoryboardRightTab);
  const storylineJobs = useAppStore((s) => s.storylineJobs);
  const globalTasks = useAppStore((s) => s.tasks);
  const [projectsView, setProjectsView] = useState<ProjectsViewMode>(loadProjectsViewMode);
  const [addingChapter, setAddingChapter] = useState(false);
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [creatingChapter, setCreatingChapter] = useState(false);
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [draggingChapterId, setDraggingChapterId] = useState<string | null>(null);
  const [dragOverState, setDragOverState] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const [draggingShotId, setDraggingShotId] = useState<string | null>(null);
  const [shotDragOverState, setShotDragOverState] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const [shotError, setShotError] = useState<string | null>(null);
  const [addingShot, setAddingShot] = useState(false);
  const [newShotTitle, setNewShotTitle] = useState('');
  const [newShotFraming, setNewShotFraming] = useState('');
  const [newShotDuration, setNewShotDuration] = useState('5');
  const [newShotPrompt, setNewShotPrompt] = useState('');
  const [creatingShot, setCreatingShot] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'chapter'; id: string; label: string; shotCount: number }
    | { kind: 'shot'; id: string; label: string }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);
  const [stagingDrawer, setStagingDrawer] = useState<{
    shotId: string;
    slot: ShotFrameSlot;
    intent: ShotStagingIntent;
    nonce: number;
  } | null>(null);
  const t = UI_MESSAGES[language].workbench;

  const preset = activeProject?.preset ?? 'film';
  const showGroupSidebar = preset !== 'nature' && preset !== 'ad';
  const groupLabel =
    preset === 'film'
      ? isZh
        ? '场景列表'
        : 'SCENES'
      : preset === 'tutorial'
        ? isZh
          ? '章节目录'
          : 'SECTIONS'
        : isZh
          ? '段落目录'
          : 'SEGMENTS';
  const groupUnit = preset === 'film' ? 'SC' : preset === 'tutorial' ? 'SEC' : 'SEG';

  const chapterShots =
    showGroupSidebar && selectedChapterId
      ? shots.filter((s) => s.chapterId === selectedChapterId)
      : shots;

  const handleOpenShotEditor = (shotId: string, chapterId: string): void => {
    setSelectedChapterId(chapterId);
    setSelectedShotId(shotId);
    setActiveRoute('shot-editor');
  };

  const handleSendToShoot = (shotId: string, chapterId: string): void => {
    setSelectedChapterId(chapterId);
    setSelectedShotId(shotId);
    setActiveRoute('shoot');
  };

  const handleOpenShotStaging = (
    shotId: string,
    chapterId: string,
    slot: ShotFrameSlot = 'scene_ref',
    intent: ShotStagingIntent = 'create'
  ): void => {
    setSelectedChapterId(chapterId);
    setSelectedShotId(shotId);
    setStagingDrawer((prev) => ({
      shotId,
      slot,
      intent,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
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
    setActiveRoute('script');
  };

  const nextGroupCode = computeNextGroupCode(chapters, preset);

  const handleConfirmDelete = async (): Promise<void> => {
    if (!pendingDelete || deleting) return;
    const bridge = window.airDirector;
    if (!bridge) return;
    setDeleting(true);
    setChapterError(null);
    setShotError(null);
    try {
      if (pendingDelete.kind === 'chapter') {
        await bridge.deleteChapter(pendingDelete.id);
        const [nextChapters, nextShots] = await Promise.all([
          bridge.listChapters(),
          bridge.listAllShots(),
        ]);
        setChapters(nextChapters);
        setShots(nextShots);
        if (selectedChapterId === pendingDelete.id) {
          setSelectedChapterId(nextChapters[0]?.id ?? null);
        }
      } else {
        await bridge.deleteShot(pendingDelete.id);
        const nextShots = await bridge.listAllShots();
        setShots(nextShots);
      }
      setPendingDelete(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (pendingDelete.kind === 'chapter') {
        setChapterError(msg);
      } else {
        setShotError(msg);
      }
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleCreateChapter = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || creatingChapter) return;
    const title =
      newChapterTitle.trim() ||
      (preset === 'film'
        ? isZh
          ? `未命名场景 ${chapters.length + 1}`
          : `Untitled Scene ${chapters.length + 1}`
        : isZh
          ? `未命名章节 ${chapters.length + 1}`
          : `Untitled Section ${chapters.length + 1}`);
    setCreatingChapter(true);
    setChapterError(null);
    try {
      const created = await bridge.createChapter(nextGroupCode, title);
      setAddingChapter(false);
      setNewChapterTitle('');
      setSelectedChapterId(created.id);
    } catch (err) {
      setChapterError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingChapter(false);
    }
  };

  const handleDropChapter = async (
    targetId: string,
    position: 'before' | 'after',
    droppedSourceId?: string
  ): Promise<void> => {
    const sourceId = draggingChapterId || droppedSourceId || null;
    setDraggingChapterId(null);
    setDragOverState(null);
    if (!sourceId || sourceId === targetId) return;

    const fromIndex = chapters.findIndex((c) => c.id === sourceId);
    const toIndex = chapters.findIndex((c) => c.id === targetId);
    if (fromIndex === -1 || toIndex === -1) return;

    const reordered = [...chapters];
    const [moved] = reordered.splice(fromIndex, 1);
    let insertIndex = reordered.findIndex((c) => c.id === targetId);
    if (position === 'after') {
      insertIndex += 1;
    }
    reordered.splice(insertIndex, 0, moved);

    const unchanged = reordered.every((c, idx) => c.id === chapters[idx]?.id);
    if (unchanged) return;

    setChapterError(null);
    setChapters(reordered);
    try {
      const bridge = window.airDirector;
      if (!bridge || typeof bridge.reorderChapters !== 'function') {
        throw new Error(
          isZh
            ? '主进程尚未加载排序接口，请重启应用（pnpm dev）。'
            : 'Reorder IPC not loaded in main process. Please restart the app.'
        );
      }
      const persisted = await bridge.reorderChapters(reordered.map((c) => c.id));
      setChapters(persisted);
    } catch (err) {
      setChapters(chapters);
      setChapterError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDropShot = async (
    targetShotId: string,
    position: 'before' | 'after',
    droppedSourceId?: string
  ): Promise<void> => {
    const sourceId = draggingShotId || droppedSourceId || null;
    setDraggingShotId(null);
    setShotDragOverState(null);
    if (!sourceId || sourceId === targetShotId) return;

    const sourceShot = shots.find((s) => s.id === sourceId);
    const targetShot = shots.find((s) => s.id === targetShotId);
    if (!sourceShot || !targetShot || sourceShot.chapterId !== targetShot.chapterId) return;

    const targetChapterId = targetShot.chapterId;
    const sameChapterShots = shots.filter((s) => s.chapterId === targetChapterId);
    const fromIndex = sameChapterShots.findIndex((s) => s.id === sourceId);
    if (fromIndex === -1) return;

    const reorderedGroup = [...sameChapterShots];
    const [moved] = reorderedGroup.splice(fromIndex, 1);
    let insertIndex = reorderedGroup.findIndex((s) => s.id === targetShotId);
    if (position === 'after') {
      insertIndex += 1;
    }
    reorderedGroup.splice(insertIndex, 0, moved);

    const unchanged = reorderedGroup.every((s, idx) => s.id === sameChapterShots[idx]?.id);
    if (unchanged) return;

    const renumberedGroup = reorderedGroup.map((s, idx) => ({
      ...s,
      shotNo: idx + 1,
      sortOrder: idx + 1,
    }));
    let groupCursor = 0;
    const optimisticShots = shots.map((s) =>
      s.chapterId === targetChapterId ? renumberedGroup[groupCursor++] : s
    );

    setShotError(null);
    setShots(optimisticShots);
    try {
      const bridge = window.airDirector;
      if (!bridge || typeof bridge.reorderShots !== 'function') {
        throw new Error(
          isZh
            ? '主进程尚未加载镜头排序接口，请重启应用（pnpm dev）。'
            : 'Shot reorder IPC not loaded in main process. Please restart the app.'
        );
      }
      const persisted = await bridge.reorderShots(
        targetChapterId,
        renumberedGroup.map((s) => s.id)
      );
      setShots(persisted);
    } catch (err) {
      setShots(shots);
      setShotError(err instanceof Error ? err.message : String(err));
    }
  };

  const targetChapterIdForNewShot =
    (showGroupSidebar ? selectedChapterId : chapters[0]?.id) ?? chapters[0]?.id ?? null;

  const resetNewShotForm = (): void => {
    setAddingShot(false);
    setNewShotTitle('');
    setNewShotFraming('');
    setNewShotDuration('5');
    setNewShotPrompt('');
  };

  const handleCreateShot = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || creatingShot) return;

    const title =
      newShotTitle.trim() ||
      (isZh ? `镜头 ${chapterShots.length + 1}` : `Shot ${chapterShots.length + 1}`);
    const parsedDuration = Number(newShotDuration);
    const durationSec = Number.isFinite(parsedDuration)
      ? Math.min(15, Math.max(3, Math.round(parsedDuration)))
      : 5;

    setCreatingShot(true);
    setShotError(null);
    try {
      let chapterId = targetChapterIdForNewShot;
      if (!chapterId) {
        const createdChapter = await bridge.createChapter(
          nextGroupCode,
          isZh ? '场景 1' : 'Scene 1'
        );
        chapterId = createdChapter.id;
        setSelectedChapterId(createdChapter.id);
      }

      if (typeof bridge.createShot !== 'function') {
        throw new Error(
          isZh
            ? '主进程尚未加载创建镜头接口，请重启应用（pnpm dev）。'
            : 'Shot creation IPC not loaded in main process. Please restart the app.'
        );
      }

      const brief = {
        ...(newShotFraming.trim() ? { framing: newShotFraming.trim() } : {}),
        ...(durationSec ? { durationSec } : {}),
        ...(newShotPrompt.trim() ? { prompt: newShotPrompt.trim() } : {}),
      };

      const created = await bridge.createShot({
        chapterId,
        title,
        ...(Object.keys(brief).length > 0 ? { brief } : {}),
      });
      setSelectedShotId(created.id);
      resetNewShotForm();
    } catch (err) {
      setShotError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingShot(false);
    }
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
  const activeChapter =
    chapters.find((c) => c.id === selectedChapterId) ?? chapters[0] ?? null;
  const activeChapterIndex = activeChapter
    ? chapters.findIndex((c) => c.id === activeChapter.id)
    : -1;
  const activeChapterCode =
    activeChapterIndex >= 0
      ? `${groupUnit}${String(activeChapterIndex + 1).padStart(2, '0')}`
      : activeChapter?.code ?? '';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeroHeader
        themeKey="storyboard"
        icon={<Layers className="h-4.5 w-4.5" />}
        title={isZh ? '分镜' : 'Storyboard'}
        subtitle={
          showGroupSidebar && activeChapter
            ? `${activeChapterCode} · ${formatSceneDisplayTitle(activeChapter.title)}`
            : isZh
              ? '全部镜头'
              : 'All Shots'
        }
      />

      {/* Main Split Body: Left Scene Sidebar + Right Storyboard Canvas */}
      <div className="flex flex-1 min-h-0">
      {/* Preset-adaptive group sidebar (hidden for flat reel types: nature / ad) */}
      {showGroupSidebar && sidebarCollapsed && (
        <CollapsedSidebarRail
          onExpand={toggleSidebar}
          title={groupLabel}
          isZh={isZh}
        />
      )}
      {showGroupSidebar && !sidebarCollapsed && (
        <aside
          className="flex w-64 shrink-0 flex-col border-r"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/8 px-3">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400">
              {groupLabel}
            </span>
            <div className="flex items-center gap-1">
              <span className="mono mr-0.5 text-[10px] text-slate-500">
                {chapters.length} {groupUnit}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAddingChapter((prev) => !prev);
                  setNewChapterTitle('');
                  setChapterError(null);
                }}
                title={
                  preset === 'film'
                    ? isZh
                      ? '添加场景'
                      : 'Add Scene'
                    : isZh
                      ? '添加分组'
                      : 'Add Section'
                }
                aria-label={
                  preset === 'film'
                    ? isZh
                      ? '添加场景'
                      : 'Add Scene'
                    : isZh
                      ? '添加分组'
                      : 'Add Section'
                }
                className={`flex h-6 w-6 items-center justify-center rounded-md border transition ${
                  addingChapter
                    ? 'border-blue-500/50 bg-blue-500/20 text-blue-300'
                    : 'border-white/10 text-slate-400 hover:border-blue-500/40 hover:bg-blue-500/15 hover:text-blue-300'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <SidebarCollapseButton onCollapse={toggleSidebar} isZh={isZh} />
            </div>
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto p-2">
            {!addingChapter && chapterError && (
              <div className="mb-1.5 flex items-start justify-between gap-1.5 rounded-md border border-rose-500/35 bg-rose-500/10 px-2 py-1.5 text-[10px] text-rose-300">
                <span>{chapterError}</span>
                <button
                  type="button"
                  onClick={() => setChapterError(null)}
                  className="shrink-0 text-rose-300/70 hover:text-rose-200"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
            {addingChapter && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCreateChapter();
                }}
                className="mb-1.5 space-y-1.5 rounded-md border border-blue-500/35 bg-blue-500/10 p-2"
              >
                <div className="flex items-center gap-1.5">
                  <span className="mono shrink-0 rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-medium text-blue-300">
                    {nextGroupCode}
                  </span>
                  <input
                    type="text"
                    autoFocus
                    value={newChapterTitle}
                    onChange={(e) => setNewChapterTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setAddingChapter(false);
                        setNewChapterTitle('');
                        setChapterError(null);
                      }
                    }}
                    placeholder={
                      preset === 'film'
                        ? isZh
                          ? '输入场景名称...'
                          : 'Scene title...'
                        : isZh
                          ? '输入名称...'
                          : 'Title...'
                    }
                    className="min-w-0 flex-1 rounded border border-white/10 bg-[#12161f] px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                  />
                </div>
                {chapterError && (
                  <div className="text-[10px] text-rose-400">{chapterError}</div>
                )}
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAddingChapter(false);
                      setNewChapterTitle('');
                      setChapterError(null);
                    }}
                    className="flex h-6 items-center gap-0.5 rounded border border-white/10 px-2 text-[10px] text-slate-400 hover:bg-white/5 hover:text-slate-200"
                  >
                    <X className="h-3 w-3" />
                    <span>{isZh ? '取消' : 'Cancel'}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={creatingChapter}
                    className="flex h-6 items-center gap-0.5 rounded bg-blue-600 px-2 text-[10px] font-medium text-white hover:bg-blue-500 disabled:opacity-40"
                  >
                    <Check className="h-3 w-3" />
                    <span>{creatingChapter ? (isZh ? '添加中' : 'Adding') : isZh ? '确定' : 'Add'}</span>
                  </button>
                </div>
              </form>
            )}

            {chapters.length === 0 ? (
              <div className="rounded-md border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
                {t.emptyChapters}
              </div>
            ) : (
              chapters.map((ch, chapterIndex) => {
                const count = shots.filter((s) => s.chapterId === ch.id).length;
                const displayCode = formatDisplayGroupCode(chapterIndex, preset);
                const isDragging = draggingChapterId === ch.id;
                const isDragOverBefore =
                  dragOverState?.id === ch.id && dragOverState.position === 'before';
                const isDragOverAfter =
                  dragOverState?.id === ch.id && dragOverState.position === 'after';

                return (
                  <div
                    key={ch.id}
                    draggable
                    onDragStart={(e) => {
                      setDraggingChapterId(ch.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', ch.id);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!draggingChapterId || draggingChapterId === ch.id) return;
                      e.dataTransfer.dropEffect = 'move';
                      const rect = e.currentTarget.getBoundingClientRect();
                      const position =
                        e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
                      setDragOverState((prev) =>
                        prev?.id === ch.id && prev.position === position
                          ? prev
                          : { id: ch.id, position }
                      );
                    }}
                    onDragLeave={() => {
                      setDragOverState((prev) => (prev?.id === ch.id ? null : prev));
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const droppedId = e.dataTransfer.getData('text/plain') || undefined;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const position =
                        e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
                      void handleDropChapter(ch.id, position, droppedId);
                    }}
                    onDragEnd={() => {
                      setDraggingChapterId(null);
                      setDragOverState(null);
                    }}
                    className={`relative transition ${isDragging ? 'opacity-40' : ''}`}
                  >
                    {isDragOverBefore && (
                      <div className="pointer-events-none absolute -top-0.5 left-1 right-1 h-0.5 rounded-full bg-blue-400" />
                    )}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedChapterId(ch.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedChapterId(ch.id);
                        }
                      }}
                      className={`group flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition ${
                        selectedChapterId === ch.id
                          ? 'border-blue-500/45 bg-blue-500/12 text-blue-200'
                          : 'border-transparent text-slate-200 hover:border-white/10 hover:bg-white/[0.03]'
                      }`}
                    >
                      {/* Row 1: Drag Grip + Scene Code + Delete Action */}
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-600 transition group-hover:text-slate-400 active:cursor-grabbing" />
                          <span className="mono rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-400">
                            {displayCode}
                          </span>
                        </div>
                        <button
                          type="button"
                          title={isZh ? '删除场景' : 'Delete scene'}
                          aria-label={isZh ? '删除场景' : 'Delete scene'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDelete({
                              kind: 'chapter',
                              id: ch.id,
                              label: ch.title,
                              shotCount: count,
                            });
                          }}
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-400 ${
                            selectedChapterId === ch.id
                              ? 'opacity-100'
                              : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                          }`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>

                      {/* Row 2: Full Unwrapped Scene Title */}
                      <div className="pl-5 text-[11px] font-medium leading-relaxed text-slate-200 whitespace-normal break-words">
                        {formatSceneDisplayTitle(ch.title)}
                      </div>

                      {/* Row 3: Linked Script Section */}
                      {ch.sourceUnitTitle && (
                        <div className="mt-0.5 flex items-start gap-1 pl-5 text-[10px] leading-snug text-slate-400">
                          <FileText className="mt-0.5 h-2.5 w-2.5 shrink-0 text-slate-500" />
                          <span className="whitespace-normal break-words">{ch.sourceUnitTitle}</span>
                        </div>
                      )}
                    </div>
                    {isDragOverAfter && (
                      <div className="pointer-events-none absolute -bottom-0.5 left-1 right-1 h-0.5 rounded-full bg-blue-400" />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Main Canvas */}
      <section className="relative flex flex-1 flex-col min-w-0">
        {/* Right-Pane Tab Bar: 故事 (Story) & 镜头 (Shots) */}
        <div
          className="flex h-10 shrink-0 items-center justify-between border-b px-5"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0d1119] p-0.5">
            <button
              type="button"
              onClick={() => setRightTab('story')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                rightTab === 'story'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {activeChapter &&
              (Boolean(storylineJobs[activeChapter.id]) ||
                globalTasks.some(
                  (t) =>
                    t.kind === 'agent_cli' &&
                    (t.status === 'queued' || t.status === 'running') &&
                    t.taskId.startsWith(`storyline::${activeChapter.id}::`)
                )) ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-300" />
              ) : (
                <BookOpen className="h-3.5 w-3.5" />
              )}
              <span>{isZh ? '故事' : 'Story'}</span>
              {activeChapter?.storyline && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setRightTab('shots')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                rightTab === 'shots'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>{isZh ? '镜头' : 'Shots'}</span>
              <span
                className={`mono rounded px-1.5 py-0.2 text-[10px] ${
                  rightTab === 'shots'
                    ? 'bg-white/20 text-white'
                    : 'bg-white/8 text-slate-400'
                }`}
              >
                {chapterShots.length}
              </span>
            </button>
          </div>

          {activeChapter && (
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span className="mono hidden rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-300 sm:inline">
                {activeChapterCode}
              </span>
              <span className="hidden max-w-[220px] truncate text-slate-300 md:inline">
                {formatSceneDisplayTitle(activeChapter.title)}
              </span>
            </div>
          )}
        </div>

        {rightTab === 'story' ? (
          <SceneStorylinePanel
            projectId={activeProject.projectId}
            projectTitle={activeProject.title}
            preset={preset}
            chapter={activeChapter ?? chapters[0] ?? null}
            chapters={chapters}
            displayCode={activeChapterCode}
            displayTitle={
              activeChapter
                ? formatSceneDisplayTitle(activeChapter.title)
                : isZh
                  ? '全部镜头'
                  : 'All Shots'
            }
            shots={chapterShots}
            isZh={isZh}
            onOpenShotEditor={handleOpenShotEditor}
            onChapterUpdated={(updated) => {
              setChapters(chapters.map((c) => (c.id === updated.id ? updated : c)));
            }}
          />
        ) : (
        /* M1.3: Storyboard Shot Sheet Grid + Slide-Out Shot Staging Sidebar */
        <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {shotError && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <span>{shotError}</span>
              <button
                type="button"
                onClick={() => setShotError(null)}
                className="shrink-0 text-rose-300/70 hover:text-rose-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {chapterShots.map((shot, shotIndex) => {
                const brief = shot.brief;
                const refAssets = brief?.referenceAssets ?? [];
                const sceneRefThumbUrl = buildShotFrameMediaUrl(
                  activeProject.projectId,
                  brief?.sceneRefRelPath
                );
                const hasSceneRef = Boolean(sceneRefThumbUrl);
                const hasFrames = Boolean(brief?.startFrameRelPath || brief?.endFrameRelPath);
                const hasRefs = refAssets.length > 0;
                const isIngredientsMode = resolveShotShootMode(brief) === 'ingredients';
                const isPrepared = isIngredientsMode
                  ? hasRefs || hasSceneRef
                  : hasFrames || shot.status === 'keyframe';
                const statusLabel =
                  shot.status === 'approved'
                    ? isZh ? '已锁定' : 'Approved'
                    : shot.status === 'reviewing'
                      ? isZh ? '待审' : 'Review'
                      : isPrepared
                        ? isIngredientsMode
                          ? hasSceneRef
                            ? isZh ? '已布景' : 'Staged'
                            : isZh ? '已配图' : 'Refs OK'
                          : isZh ? '已定帧' : 'Keyframe'
                        : isIngredientsMode
                          ? isZh ? '待布景' : 'Unstaged'
                          : isZh ? '待定帧' : 'Pending';
                const statusTone =
                  shot.status === 'approved'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : shot.status === 'reviewing' || isPrepared
                      ? 'bg-blue-500/15 text-blue-300'
                      : 'bg-amber-500/15 text-amber-300';
                const startThumbUrl = buildShotFrameMediaUrl(
                  activeProject.projectId,
                  brief?.startFrameRelPath
                );
                const endThumbUrl = buildShotFrameMediaUrl(
                  activeProject.projectId,
                  brief?.endFrameRelPath
                );
                const isDraggingShot = draggingShotId === shot.id;
                const isShotDragOverBefore =
                  shotDragOverState?.id === shot.id && shotDragOverState.position === 'before';
                const isShotDragOverAfter =
                  shotDragOverState?.id === shot.id && shotDragOverState.position === 'after';

                return (
                  <div
                    key={shot.id}
                    draggable
                    onDragStart={(e) => {
                      setDraggingShotId(shot.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', shot.id);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!draggingShotId || draggingShotId === shot.id) return;
                      e.dataTransfer.dropEffect = 'move';
                      const rect = e.currentTarget.getBoundingClientRect();
                      const position =
                        e.clientX - rect.left < rect.width / 2 ? 'before' : 'after';
                      setShotDragOverState((prev) =>
                        prev?.id === shot.id && prev.position === position
                          ? prev
                          : { id: shot.id, position }
                      );
                    }}
                    onDragLeave={() => {
                      setShotDragOverState((prev) => (prev?.id === shot.id ? null : prev));
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const droppedId = e.dataTransfer.getData('text/plain') || undefined;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const position =
                        e.clientX - rect.left < rect.width / 2 ? 'before' : 'after';
                      void handleDropShot(shot.id, position, droppedId);
                    }}
                    onDragEnd={() => {
                      setDraggingShotId(null);
                      setShotDragOverState(null);
                    }}
                    onClick={() => handleOpenShotEditor(shot.id, shot.chapterId)}
                    className={`group relative flex cursor-pointer flex-col gap-2.5 rounded-xl border p-4 transition hover:border-blue-500/45 ${
                      isDraggingShot ? 'opacity-40' : ''
                    } ${
                      isShotDragOverBefore || isShotDragOverAfter
                        ? 'border-blue-400/70 ring-1 ring-blue-400/50'
                        : stagingDrawer?.shotId === shot.id
                          ? 'border-blue-500/65 ring-1 ring-blue-500/40'
                          : ''
                    }`}
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface)' }}
                  >
                    {isShotDragOverBefore && (
                      <div className="pointer-events-none absolute bottom-2 top-2 -left-1.5 w-1 rounded-full bg-blue-400" />
                    )}
                    {isShotDragOverAfter && (
                      <div className="pointer-events-none absolute bottom-2 top-2 -right-1.5 w-1 rounded-full bg-blue-400" />
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-600 transition group-hover:text-slate-400 active:cursor-grabbing" />
                          <span className="mono text-[10px] font-semibold text-blue-400">
                            Shot {String(shotIndex + 1).padStart(3, '0')}
                          </span>
                          {brief?.framing && (
                            <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300">
                              {formatFramingLabel(brief.framing, isZh)}
                            </span>
                          )}
                          {brief?.cameraAngle && (
                            <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
                              {brief.cameraAngle}
                            </span>
                          )}
                          {brief?.cameraMove && (
                            <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
                              {brief.cameraMove}
                            </span>
                          )}
                          {brief?.lensMm && (
                            <span className="mono rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
                              {brief.lensMm}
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
                      <div className="flex shrink-0 items-center gap-1">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${statusTone}`}>
                          {statusLabel}
                        </span>
                        <button
                          type="button"
                          title={isZh ? '删除镜头' : 'Delete shot'}
                          aria-label={isZh ? '删除镜头' : 'Delete shot'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDelete({
                              kind: 'shot',
                              id: shot.id,
                              label: shot.title ?? `Shot ${String(shotIndex + 1).padStart(3, '0')}`,
                            });
                          }}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100 focus:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {brief?.prompt && (
                      <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                        {brief.prompt.replace(/@\{\{[^|}]+\|([^}]+)\}\}/g, '@$1')}
                      </p>
                    )}

                    {isIngredientsMode ? (
                      hasSceneRef || hasRefs ? (
                        <div className="flex items-center gap-1.5">
                          {sceneRefThumbUrl ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenShotStaging(shot.id, shot.chapterId, 'scene_ref', 'edit');
                              }}
                              title={isZh ? '点击在侧边栏改图或切换参考场景' : 'Click to edit Scene Ref in sidebar'}
                              className="relative h-16 w-28 shrink-0 overflow-hidden rounded-lg border border-sky-500/40 bg-[#0d1017] text-left transition hover:border-sky-400"
                            >
                              <img
                                src={sceneRefThumbUrl}
                                alt="Scene Ref"
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                              <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] text-sky-200">
                                {isZh ? '参考场景' : 'Scene'}
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenShotStaging(shot.id, shot.chapterId, 'scene_ref', 'create');
                              }}
                              className="flex h-16 w-24 shrink-0 flex-col items-center justify-center rounded-lg border border-dashed border-sky-500/40 bg-sky-500/5 text-[10px] text-sky-300 transition hover:bg-sky-500/15"
                            >
                              <Sparkles className="mb-0.5 h-3 w-3" />
                              <span>{isZh ? '生成场景' : 'Draw Scene'}</span>
                            </button>
                          )}
                          {refAssets.slice(0, 3).map((ref, idx) => {
                            const refUrl = buildShotAssetUrl(
                              ref.relPath,
                              ref.source,
                              activeProject.projectId
                            );
                            const isAud = /\.(wav|mp3|m4a|flac|ogg|aac)$/i.test(ref.relPath);
                            return (
                              <div
                                key={`${ref.sha256}-${idx}`}
                                className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#11141b]"
                              >
                                {refUrl && !isAud ? (
                                  <img
                                    src={refUrl}
                                    alt={ref.title}
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                ) : isAud ? (
                                  <AudioWaveform className="h-4 w-4 text-emerald-400" />
                                ) : (
                                  <FileText className="h-4 w-4 text-slate-400" />
                                )}
                              </div>
                            );
                          })}
                          {refAssets.length > 3 && (
                            <div className="mono flex h-16 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-[11px] text-slate-300">
                              +{refAssets.length - 3}
                            </div>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenShotStaging(shot.id, shot.chapterId, 'scene_ref', 'create');
                          }}
                          className="flex h-16 w-full flex-col items-center justify-center rounded-lg border border-dashed border-white/15 bg-black/15 text-[10px] text-slate-400 transition hover:border-blue-500/50 hover:bg-blue-500/5 hover:text-blue-200"
                        >
                          <Sparkles className="mb-0.5 h-3.5 w-3.5 text-blue-400" />
                          <span>{isZh ? '点击生成参考场景图' : 'Click to generate scene ref'}</span>
                        </button>
                      )
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {startThumbUrl ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenShotStaging(shot.id, shot.chapterId, 'start', 'edit');
                            }}
                            className="relative h-16 overflow-hidden rounded-lg border border-white/10 bg-[#0d1017] text-left transition hover:border-blue-400"
                          >
                            <img
                              src={startThumbUrl}
                              alt="Start Frame"
                              className="h-full w-full object-cover"
                            />
                            <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white">
                              {isZh ? '首帧' : 'Start'}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenShotStaging(shot.id, shot.chapterId, 'start', 'create');
                            }}
                            className="flex h-16 flex-col items-center justify-center rounded-lg border border-dashed border-white/15 bg-black/15 text-[10px] text-slate-400 transition hover:border-blue-500/50 hover:bg-blue-500/5 hover:text-blue-200"
                          >
                            <ImagePlus className="h-3 w-3 mb-0.5" />
                            <span>{isZh ? '生成首帧' : 'Draw Start'}</span>
                          </button>
                        )}
                        {endThumbUrl ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenShotStaging(shot.id, shot.chapterId, 'end', 'edit');
                            }}
                            className="relative h-16 overflow-hidden rounded-lg border border-white/10 bg-[#0d1017] text-left transition hover:border-indigo-400"
                          >
                            <img
                              src={endThumbUrl}
                              alt="End Frame"
                              className="h-full w-full object-cover"
                            />
                            <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white">
                              {isZh ? '尾帧' : 'End'}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenShotStaging(
                                shot.id,
                                shot.chapterId,
                                'end',
                                startThumbUrl ? 'derive_end' : 'create'
                              );
                            }}
                            className="flex h-16 flex-col items-center justify-center rounded-lg border border-dashed border-white/15 bg-black/15 text-[10px] text-slate-400 transition hover:border-indigo-500/50 hover:bg-indigo-500/5 hover:text-indigo-200"
                          >
                            <ImagePlus className="h-3 w-3 mb-0.5" />
                            <span>{isZh ? '生成尾帧' : 'Draw End'}</span>
                          </button>
                        )}
                      </div>
                    )}

                    <div className="mt-auto flex items-center justify-between gap-2 pt-0.5">
                      <span className="truncate text-[10px] text-slate-500">
                        {[
                          isIngredientsMode
                            ? isZh
                              ? `参考图${hasRefs ? ` · ${refAssets.length}项` : ''}`
                              : `Refs${hasRefs ? ` · ${refAssets.length}` : ''}`
                            : isZh
                              ? '首尾帧'
                              : 'Frames',
                          brief?.characterNames?.length
                            ? brief.characterNames.join(' · ')
                            : brief?.locationName || '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenShotStaging(
                              shot.id,
                              shot.chapterId,
                              isIngredientsMode ? 'scene_ref' : 'start',
                              'create'
                            );
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-300 hover:text-indigo-200 hover:underline"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>
                            {isIngredientsMode
                              ? isZh
                                ? '生成参考图'
                                : 'Draw Ref'
                              : isZh
                                ? '生成首尾帧'
                                : 'Draw Frames'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSendToShoot(shot.id, shot.chapterId);
                          }}
                          className="shrink-0 text-[11px] font-medium text-blue-400 hover:underline"
                        >
                          {isZh ? '送到拍摄 →' : 'Shoot →'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

            {/* Add Shot Card (same grid cell size as a shot card) */}
            {addingShot ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCreateShot();
                }}
                className="flex min-h-[196px] flex-col gap-2.5 rounded-xl border border-blue-500/45 bg-blue-500/5 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="mono text-[10px] font-semibold text-blue-400">
                    Shot {String(chapterShots.length + 1).padStart(3, '0')}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <SelectMenu
                      value={newShotFraming}
                      onChange={setNewShotFraming}
                      options={[
                        { value: '', label: isZh ? '不限景别' : 'Any Framing' },
                        ...FRAMING_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: isZh ? opt.zh : opt.en,
                          description: isZh ? opt.value : undefined,
                        })),
                      ]}
                      placeholder={isZh ? '景别' : 'Framing'}
                      ariaLabel={isZh ? '景别' : 'Framing'}
                      align="right"
                      minMenuWidth={156}
                      triggerClassName="rounded border border-white/10 bg-[#12161f] px-2 py-0.5 text-[11px] text-slate-200 hover:border-blue-500/50"
                    />
                    <div className="flex items-center gap-0.5 rounded border border-white/10 bg-[#12161f] px-1.5 py-0.5">
                      <input
                        type="number"
                        min={3}
                        max={15}
                        step={1}
                        value={newShotDuration}
                        onChange={(e) => setNewShotDuration(e.target.value)}
                        aria-label={isZh ? '时长（秒）' : 'Duration (s)'}
                        className="mono w-8 bg-transparent text-right text-[10px] text-slate-200 focus:outline-none"
                      />
                      <span className="mono text-[10px] text-slate-500">s</span>
                    </div>
                  </div>
                </div>

                <input
                  type="text"
                  autoFocus
                  value={newShotTitle}
                  onChange={(e) => setNewShotTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      resetNewShotForm();
                    }
                  }}
                  placeholder={isZh ? '输入镜头名称（如：雨夜街角全景）...' : 'Shot title...'}
                  className="w-full rounded-lg border border-white/10 bg-[#12161f] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />

                <textarea
                  rows={2}
                  value={newShotPrompt}
                  onChange={(e) => setNewShotPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      resetNewShotForm();
                    }
                  }}
                  placeholder={isZh ? '画面描述 / 运镜提示词（可选）...' : 'Visual prompt / camera move (optional)...'}
                  className="w-full flex-1 resize-none rounded-lg border border-white/10 bg-[#12161f] px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-200 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />

                <div className="mt-auto flex items-center justify-end gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={resetNewShotForm}
                    className="flex items-center gap-1 rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-slate-400 hover:bg-white/5 hover:text-slate-200"
                  >
                    <X className="h-3 w-3" />
                    <span>{isZh ? '取消' : 'Cancel'}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={creatingShot}
                    className="flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-40"
                  >
                    <Check className="h-3 w-3" />
                    <span>{creatingShot ? (isZh ? '创建中...' : 'Creating...') : isZh ? '创建镜头' : 'Create Shot'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setShotError(null);
                  setAddingShot(true);
                }}
                className="group flex min-h-[196px] h-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-center transition hover:border-blue-500/60 hover:bg-blue-500/5"
                style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-400 transition group-hover:border-blue-500/40 group-hover:bg-blue-500/15 group-hover:text-blue-300">
                  <Plus className="h-5 w-5" />
                </span>
                <span className="text-xs font-medium text-slate-300 group-hover:text-blue-200">
                  {isZh ? '添加镜头' : 'Add Shot'}
                </span>
                <span className="text-[11px] text-slate-500">
                  {isZh
                    ? `新建 Shot ${String(chapterShots.length + 1).padStart(3, '0')} 分镜卡`
                    : `Create Shot ${String(chapterShots.length + 1).padStart(3, '0')}`}
                </span>
              </button>
            )}
          </div>
        </div>
        {stagingDrawer && (() => {
          const drawerShot = shots.find((s) => s.id === stagingDrawer.shotId) ?? null;
          if (!drawerShot) return null;
          const drawerChapter =
            chapters.find((c) => c.id === drawerShot.chapterId) ?? activeChapter ?? null;
          const drawerChapterIdx = drawerChapter
            ? chapters.findIndex((c) => c.id === drawerChapter.id)
            : -1;
          const drawerCode =
            drawerChapterIdx >= 0
              ? `${groupUnit}${String(drawerChapterIdx + 1).padStart(2, '0')}`
              : activeChapterCode;
          const sameChapter = shots.filter((s) => s.chapterId === drawerShot.chapterId);
          const sIdx = sameChapter.findIndex((s) => s.id === drawerShot.id);
          const prev = sIdx > 0 ? sameChapter[sIdx - 1] ?? null : null;
          return (
            <ShotStagingSidebar
              projectId={activeProject.projectId}
              chapter={drawerChapter}
              displayCode={drawerCode}
              shot={drawerShot}
              prevShot={prev}
              initialSlot={stagingDrawer.slot}
              initialIntent={stagingDrawer.intent}
              triggerNonce={stagingDrawer.nonce}
              isZh={isZh}
              onClose={() => setStagingDrawer(null)}
              onChapterUpdated={(updated) => {
                setChapters(chapters.map((c) => (c.id === updated.id ? updated : c)));
              }}
              onShotUpdated={async () => {
                if (!window.airDirector) return;
                const allShots = await window.airDirector.listAllShots();
                setShots(allShots);
              }}
            />
          );
        })()}
        </div>
        )}
      </section>
      </div>

      <ModalDialog
        open={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        closeDisabled={deleting}
        closeLabel={isZh ? '关闭' : 'Close'}
        panelClassName="max-w-md"
        icon={
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400">
            <AlertTriangle className="h-4 w-4" />
          </span>
        }
        title={
          pendingDelete?.kind === 'chapter'
            ? isZh
              ? '删除场景？'
              : 'Delete Scene?'
            : isZh
              ? '删除镜头？'
              : 'Delete Shot?'
        }
        bodyClassName="p-5"
      >
        {pendingDelete && (
          <>
            <p className="text-xs leading-5 text-slate-400">
              {pendingDelete.kind === 'chapter'
                ? isZh
                  ? `确认删除「${pendingDelete.label}」？${pendingDelete.shotCount > 0 ? `该场景下的 ${pendingDelete.shotCount} 个镜头及其关联记录将一并移除，` : ''}此操作不可撤销。`
                  : `Delete "${pendingDelete.label}"?${pendingDelete.shotCount > 0 ? ` All ${pendingDelete.shotCount} shot(s) inside will also be removed.` : ''} This cannot be undone.`
                : isZh
                  ? `确认删除镜头「${pendingDelete.label}」？该镜头关联的生成记录将一并移除，此操作不可撤销。`
                  : `Delete shot "${pendingDelete.label}" and its associated takes? This cannot be undone.`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setPendingDelete(null)}
                className="rounded-lg border border-white/10 bg-[#171c27] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
              >
                {isZh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                {deleting
                  ? isZh
                    ? '删除中...'
                    : 'Deleting...'
                  : isZh
                    ? '确认删除'
                    : 'Delete'}
              </button>
            </div>
          </>
        )}
      </ModalDialog>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Cpu,
  Download,
  FileText,
  Film,
  FlaskConical,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Repeat,
  Server,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  StepBack,
  StepForward,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  resolveShotShootMode,
  type ShootMode,
  type ShotRecord,
  type TakeRecord,
  type TaskProgress,
  type TelaQualityPreset,
  type V78Variant,
  type WorkstationRecord,
} from '@airdirector/shared';
import {
  HeroActionButton,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { FloatingToast } from '../../components/FloatingToast';
import { ModalDialog } from '../../components/ModalDialog';
import { SelectMenu } from '../../components/SelectMenu';
import { CollapsedSidebarRail, SidebarCollapseButton } from '../../components/SidebarToggle';
import { useAppStore } from '../../stores/useAppStore';
import {
  buildShotFrameMediaUrl,
  toThumbUrl,
} from '../../utils/mediaUrl';
import { SequenceReviewModal } from './SequenceReviewModal';

type QueueFilter = 'all' | 'pending' | 'review' | 'approved';
type ShootEngine = 'comfyui' | 'tela';

const ENGINE_OPTIONS: Array<{
  id: ShootEngine;
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
}> = [
  {
    id: 'comfyui',
    zh: 'ComfyUI',
    en: 'ComfyUI',
    descZh: '节点工作流引擎 · 兼容全链路生态',
    descEn: 'Node-based workflow engine · Full ecosystem',
  },
  {
    id: 'tela',
    zh: 'Tela',
    en: 'Tela',
    descZh: 'C++ 原生推理引擎 · 更快速度、更低显存',
    descEn: 'Native C++ inference engine · Faster & lower VRAM',
  },
];

const TELA_QUALITY_OPTIONS: Array<{
  id: TelaQualityPreset;
  zh: string;
  en: string;
  hintZh: string;
  hintEn: string;
}> = [
  {
    id: 'draft',
    zh: '极速',
    en: 'Fast',
    hintZh: '快速预览',
    hintEn: 'Fast preview',
  },
  {
    id: '1080p',
    zh: '1080p',
    en: '1080p',
    hintZh: '高清成片',
    hintEn: 'HD output',
  },
];

const V78_VARIANT_OPTIONS: Array<{
  id: V78Variant;
  label: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
}> = [
  {
    id: 'V78',
    label: 'V78',
    tagZh: '基线',
    tagEn: 'Base',
    descZh: '官方 8step LoRA + Sol 1.2/0.35（无 Hourglass）',
    descEn: 'Official 8step LoRA + Sol 1.2/0.35 (baseline)',
  },
  {
    id: 'V78-1',
    label: 'V78-1',
    tagZh: '方案A',
    tagEn: 'Plan A',
    descZh: '官方 8step LoRA + Stage 2 Hourglass（6/14 · 自适应 16%）',
    descEn: 'Official 8step LoRA + Stage 2 Hourglass (6/14 adaptive)',
  },
  {
    id: 'V78-2',
    label: 'V78-2',
    tagZh: '方案B',
    tagEn: 'Plan B',
    descZh: 'Pika Flex 8step HD + Sol 1.3/0.2 + Hourglass（4/16 · 人脸 20%）',
    descEn: 'Pika Flex 8step HD + Sol 1.3/0.2 + Hourglass (4/16 face 20%)',
  },
];

function parseTakeRunMeta(take: TakeRecord): { workflowId?: string; elapsedSec?: number } {
  if (!take.paramsJson) return {};
  try {
    const parsed = JSON.parse(take.paramsJson) as {
      workflowId?: unknown;
      elapsedMs?: unknown;
    };
    return {
      workflowId: typeof parsed.workflowId === 'string' ? parsed.workflowId : undefined,
      elapsedSec:
        typeof parsed.elapsedMs === 'number' && Number.isFinite(parsed.elapsedMs) && parsed.elapsedMs > 0
          ? Math.round(parsed.elapsedMs / 1000)
          : undefined,
    };
  } catch {
    return {};
  }
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;
const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|mkv|avi|m4v)$/i;
const AUDIO_EXT_REGEX = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildAssetMediaUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string | null
): string | null {
  if (!relPath) return null;
  if (source === 'global_link') {
    return `airmedia://library/${encodeRelPath(relPath)}`;
  }
  if (!projectId) return null;
  return `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(relPath)}`;
}

function buildAssetThumbUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string | null,
  sha256?: string | null
): string | null {
  return toThumbUrl(buildAssetMediaUrl(relPath, source, projectId), sha256);
}

export function ShootView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const selectedChapterId = useAppStore((s) => s.selectedChapterId);
  const shots = useAppStore((s) => s.shots);
  const setShots = useAppStore((s) => s.setShots);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const tasks = useAppStore((s) => s.tasks);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  const [filter, setFilter] = useState<QueueFilter>('all');
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [savingEngine, setSavingEngine] = useState(false);
  const [v78Variant, setV78Variant] = useState<V78Variant>('V78');
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [loadingWorkstations, setLoadingWorkstations] = useState(false);
  const [selectedWorkstationId, setSelectedWorkstationId] = useState<string>('');

  // Shot video generation & takes state (active progress lives in global useAppStore.tasks)
  const [takes, setTakes] = useState<TakeRecord[]>([]);
  const [selectedTakeId, setSelectedTakeId] = useState<string | null>(null);
  const [loadedTakeId, setLoadedTakeId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [videoTimeSec, setVideoTimeSec] = useState(0);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [videoLoop, setVideoLoop] = useState(false);
  const [videoMuted, setVideoMuted] = useState(false);
  const monitorContainerRef = useRef<HTMLDivElement | null>(null);
  const monitorVideoRef = useRef<HTMLVideoElement | null>(null);
  const pendingAutoPlayRef = useRef(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFsChange = (): void => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);
  const takesStripRef = useRef<HTMLDivElement | null>(null);
  const [takesScrollState, setTakesScrollState] = useState({ canLeft: false, canRight: false });

  const syncTakesScrollState = useCallback(() => {
    const el = takesStripRef.current;
    if (!el) {
      setTakesScrollState({ canLeft: false, canRight: false });
      return;
    }
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setTakesScrollState({
      canLeft: el.scrollLeft > 2,
      canRight: el.scrollLeft < maxScroll - 2,
    });
  }, []);

  useEffect(() => {
    const el = takesStripRef.current;
    if (!el) return;
    syncTakesScrollState();
    const onScroll = (): void => syncTakesScrollState();
    const onWheel = (e: WheelEvent): void => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
        syncTakesScrollState();
      }
    };
    const ro = new ResizeObserver(() => syncTakesScrollState());
    ro.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
    };
  }, [takes.length, syncTakesScrollState]);

  const scrollTakesBy = (deltaPx: number): void => {
    const el = takesStripRef.current;
    if (!el) return;
    el.scrollBy({ left: deltaPx, behavior: 'smooth' });
  };
  const [pendingDeleteTake, setPendingDeleteTake] = useState<TakeRecord | null>(null);
  const [deletingTakeId, setDeletingTakeId] = useState<string | null>(null);
  const [sequenceReviewOpen, setSequenceReviewOpen] = useState(false);
  const [downloadingTake, setDownloadingTake] = useState(false);
  const [downloadToast, setDownloadToast] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [submittingShotIds, setSubmittingShotIds] = useState<string[]>([]);
  const [shootErrorByShotId, setShootErrorByShotId] = useState<Record<string, string>>({});
  const [livePreviewByShotId, setLivePreviewByShotId] = useState<Record<string, string>>({});

  const loadWorkstations = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setLoadingWorkstations(true);
    try {
      const list = (await bridge.listWorkstations()).filter((w) => w.enabled);
      setWorkstations(list);
      setSelectedWorkstationId((prev) => {
        if (prev && list.some((w) => w.id === prev)) return prev;
        const def = list.find((w) => w.isDefault) ?? list[0];
        return def?.id ?? '';
      });
    } catch {
      // ignore
    } finally {
      setLoadingWorkstations(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkstations();
    const onFocus = (): void => {
      void loadWorkstations();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadWorkstations]);

  const preset = activeProject?.preset ?? 'film';
  const groupUnit = preset === 'film' ? 'SC' : preset === 'tutorial' ? 'SEC' : 'SEG';
  const chapterCodeById = useMemo(
    () =>
      new Map(
        chapters.map((c, idx) => [c.id, `${groupUnit}${String(idx + 1).padStart(2, '0')}`])
      ),
    [chapters, groupUnit]
  );

  const filteredShots = useMemo(() => {
    if (filter === 'all') return shots;
    if (filter === 'approved') return shots.filter((s) => s.status === 'approved');
    if (filter === 'review') return shots.filter((s) => s.status === 'reviewing');
    return shots.filter((s) => s.status !== 'approved' && s.status !== 'reviewing');
  }, [shots, filter]);

  const activeShot: ShotRecord | null = useMemo(
    () => shots.find((s) => s.id === selectedShotId) ?? shots[0] ?? null,
    [shots, selectedShotId]
  );

  const loadTakes = useCallback(
    async (
      shotId: string | undefined,
      options?: { preferredTakeId?: string | null; selectLatest?: boolean }
    ) => {
      const bridge = window.airDirector;
      if (!bridge || !shotId) {
        setTakes([]);
        setSelectedTakeId(null);
        return;
      }
      try {
        const list = await bridge.listTakesByShot(shotId);
        // Guard against stale async response if the user switched shots while fetching
        const st = useAppStore.getState();
        const currentActiveId = st.selectedShotId ?? st.shots[0]?.id ?? null;
        if (currentActiveId && currentActiveId !== shotId) return;

        setTakes(list);
        if (options?.selectLatest) {
          const latestId =
            options.preferredTakeId && list.some((t) => t.id === options.preferredTakeId)
              ? options.preferredTakeId
              : (list[0]?.id ?? null);
          setSelectedTakeId(latestId);
          setLoadedTakeId(null);
          requestAnimationFrame(() => {
            takesStripRef.current?.scrollTo({ left: 0, behavior: 'smooth' });
          });
          return;
        }
        setSelectedTakeId((prev) => {
          if (options?.preferredTakeId && list.some((t) => t.id === options.preferredTakeId)) {
            return options.preferredTakeId;
          }
          if (prev && list.some((t) => t.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
      } catch {
        setTakes([]);
      }
    },
    []
  );

  const runningShotTaskByShotId = useMemo(() => {
    const map = new Map<string, TaskProgress>();
    for (const t of tasks) {
      if (
        t.kind === 'shoot_video' &&
        t.shotId &&
        (t.status === 'queued' || t.status === 'running') &&
        !map.has(t.shotId)
      ) {
        map.set(t.shotId, t);
      }
    }
    return map;
  }, [tasks]);

  const activeShotTask: TaskProgress | null = activeShot
    ? runningShotTaskByShotId.get(activeShot.id) ?? null
    : null;

  // Pick the NEWEST completed shoot task for the active shot (tasks.finished is sorted ascending)
  const latestCompletedShotTaskKey = useMemo(() => {
    if (!activeShot) return null;
    let latest: TaskProgress | null = null;
    for (const t of tasks) {
      if (t.kind !== 'shoot_video' || t.shotId !== activeShot.id || t.status !== 'completed') {
        continue;
      }
      const ts = t.updatedAt || t.createdAt;
      const latestTs = latest ? latest.updatedAt || latest.createdAt : '';
      if (!latest || ts >= latestTs) {
        latest = t;
      }
    }
    return latest ? `${latest.taskId}:${latest.updatedAt || latest.createdAt}` : null;
  }, [tasks, activeShot?.id]);

  const activeShotId = activeShot?.id ?? null;
  const shooting =
    Boolean(activeShotTask) ||
    Boolean(activeShotId && submittingShotIds.includes(activeShotId));
  const shootError = activeShotId ? (shootErrorByShotId[activeShotId] ?? null) : null;

  const lastSyncedShotRef = useRef<{ shotId: string | null; completedKey: string | null }>({
    shotId: null,
    completedKey: null,
  });

  useEffect(() => {
    const prev = lastSyncedShotRef.current;
    const shotChanged = prev.shotId !== activeShotId;
    const taskJustCompleted =
      !shotChanged &&
      Boolean(latestCompletedShotTaskKey) &&
      latestCompletedShotTaskKey !== prev.completedKey;

    lastSyncedShotRef.current = {
      shotId: activeShotId,
      completedKey: latestCompletedShotTaskKey,
    };

    if (taskJustCompleted) {
      void loadTakes(activeShot?.id, { selectLatest: true });
      return;
    }
    void loadTakes(activeShot?.id, { preferredTakeId: activeShot?.approvedTakeId ?? null });
  }, [activeShotId, activeShot?.approvedTakeId, latestCompletedShotTaskKey, loadTakes]);

  // Also refresh immediately on direct shoot-completion progress events and capture live previews
  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge || !activeShotId) return;
    return bridge.onShootGenerationProgress((ev) => {
      if (ev.previewDataUrl) {
        setLivePreviewByShotId((prev) => ({ ...prev, [ev.shotId]: ev.previewDataUrl! }));
      }
      if (ev.stage === 'completed' || ev.stage === 'failed' || ev.stage === 'cancelled') {
        setLivePreviewByShotId((prev) => {
          if (!(ev.shotId in prev)) return prev;
          const next = { ...prev };
          delete next[ev.shotId];
          return next;
        });
      }
      if (ev.stage === 'completed' && ev.shotId === activeShotId) {
        void loadTakes(activeShotId, { selectLatest: true });
      }
    });
  }, [activeShotId, loadTakes]);

  const handleShoot = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeShot || shooting) return;

    const targetShotId = activeShot.id;
    const workflowId =
      mode === 'frames' ? 'V80' : engine === 'comfyui' ? v78Variant : 'V78';
    const jobId = `${workflowId.toLowerCase().replace('-', '_')}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setSubmittingShotIds((prev) => (prev.includes(targetShotId) ? prev : [...prev, targetShotId]));
    setShootErrorByShotId((prev) => {
      if (!(targetShotId in prev)) return prev;
      const next = { ...prev };
      delete next[targetShotId];
      return next;
    });

    try {
      const res = await bridge.generateShotVideo({
        jobId,
        shotId: targetShotId,
        workstationId: selectedWorkstationId || undefined,
        engine,
        ...(engine === 'comfyui' && mode === 'ingredients' ? { workflowVariant: v78Variant } : {}),
        ...(engine === 'tela' ? { telaQuality } : {}),
      });
      const st = useAppStore.getState();
      const currentActiveId = st.selectedShotId ?? st.shots[0]?.id ?? null;
      if (currentActiveId === targetShotId) {
        await loadTakes(targetShotId, { preferredTakeId: res.take.id, selectLatest: true });
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const clean = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
      setShootErrorByShotId((prev) => ({ ...prev, [targetShotId]: clean || raw }));
    } finally {
      setSubmittingShotIds((prev) => prev.filter((id) => id !== targetShotId));
    }
  };

  const handleCancelShoot = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeShotTask) return;
    await bridge.cancelTask(activeShotTask.taskId);
  };

  const handleApproveTake = async (takeId: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeShot) return;
    await bridge.approveTake(activeShot.id, takeId);
    setSelectedTakeId(takeId);
  };

  const handleConfirmDeleteTake = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeShot || !pendingDeleteTake) return;
    const target = pendingDeleteTake;
    const shotId = activeShot.id;
    setDeletingTakeId(target.id);
    try {
      await bridge.deleteTake(shotId, target.id);
      setPendingDeleteTake(null);
      await loadTakes(shotId, { preferredTakeId: activeShot.approvedTakeId ?? null });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const clean = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
      setShootErrorByShotId((prev) => ({ ...prev, [shotId]: clean || raw }));
      setPendingDeleteTake(null);
    } finally {
      setDeletingTakeId(null);
    }
  };

  const activeTake = useMemo(
    () => takes.find((t) => t.id === selectedTakeId) ?? takes[0] ?? null,
    [takes, selectedTakeId]
  );

  // Reset player state when active take changes
  useEffect(() => {
    setIsPlaying(false);
    setVideoTimeSec(0);
    setVideoDurationSec(0);
    pendingAutoPlayRef.current = false;
  }, [activeTake?.id]);

  const activeTakeVideoUrl =
    activeTake && activeProject?.projectId
      ? buildAssetMediaUrl(activeTake.fileRelPath, 'local', activeProject.projectId)
      : null;

  const activeTakeLoaded = Boolean(activeTake && loadedTakeId === activeTake.id);

  const handleToggleMonitorPlay = (): void => {
    if (!activeTake || !activeTakeVideoUrl) return;
    if (!activeTakeLoaded) {
      pendingAutoPlayRef.current = true;
      setLoadedTakeId(activeTake.id);
      return;
    }
    const vid = monitorVideoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  };

  const handleMonitorSeek = (targetSec: number): void => {
    if (!activeTake || !activeTakeVideoUrl) return;
    if (!activeTakeLoaded) {
      setLoadedTakeId(activeTake.id);
      return;
    }
    const vid = monitorVideoRef.current;
    if (!vid) return;
    const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : videoDurationSec;
    const clamped = Math.max(0, Math.min(dur || 0, targetSec));
    vid.currentTime = clamped;
    setVideoTimeSec(clamped);
  };

  const handleMonitorFullscreen = (): void => {
    if (!activeTake || !activeTakeVideoUrl) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    const target = monitorContainerRef.current ?? monitorVideoRef.current;
    if (target?.requestFullscreen) {
      void target.requestFullscreen().catch(() => {});
    }
  };

  const handleDownloadActiveTake = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeShot || !activeTake || downloadingTake) return;
    setDownloadingTake(true);
    try {
      const res = await bridge.downloadTake(activeShot.id, activeTake.id);
      if (res.saved) {
        setDownloadToast({
          tone: 'ok',
          text: isZh ? '视频已保存到本地' : 'Video saved locally',
        });
      } else if (res.error) {
        setDownloadToast({ tone: 'err', text: res.error });
      }
    } catch (err) {
      setDownloadToast({
        tone: 'err',
        text: err instanceof Error ? err.message : isZh ? '保存失败' : 'Download failed',
      });
    } finally {
      setDownloadingTake(false);
    }
  };

  const formatSec = (sec: number): string => {
    const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
    const mins = Math.floor(safe / 60);
    const secs = Math.floor(safe % 60);
    const tenths = Math.floor((safe - Math.floor(safe)) * 10);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  };

  const formatFullDateTime = (iso: string): string => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
  };

  const activeIndex = activeShot ? shots.findIndex((s) => s.id === activeShot.id) : -1;
  const prevShot = activeIndex > 0 ? shots[activeIndex - 1] : null;
  const nextShot = activeIndex >= 0 && activeIndex < shots.length - 1 ? shots[activeIndex + 1] : null;

  // Derived read-only storyboard settings from activeShot.brief
  const brief = activeShot?.brief;
  const mode: ShootMode = resolveShotShootMode(brief);
  const durationSec = Math.round(brief?.durationSec ?? 5);
  const prompt = (brief?.prompt ?? '')
    .replace(/@\{\{[^|}]+\|([^}]+)\}\}/g, '[$1]')
    .trim();
  const referenceAssets = brief?.referenceAssets ?? [];
  const sceneRefRelPath = brief?.sceneRefRelPath ?? null;
  const startFrameRelPath = brief?.startFrameRelPath ?? null;
  const endFrameRelPath = brief?.endFrameRelPath ?? null;
  const engine: ShootEngine = brief?.engine === 'tela' ? 'tela' : 'comfyui';
  const telaQuality: TelaQualityPreset = brief?.telaQuality === 'draft' ? 'draft' : '1080p';
  const activeLivePreviewUrl = activeShot ? livePreviewByShotId[activeShot.id] ?? null : null;

  // Keyboard shortcuts: Cmd+[ / Cmd+] to step Prev / Next shot
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === '[' && prevShot) {
        e.preventDefault();
        setSelectedChapterId(prevShot.chapterId);
        setSelectedShotId(prevShot.id);
      } else if (e.key === ']' && nextShot) {
        e.preventDefault();
        setSelectedChapterId(nextShot.chapterId);
        setSelectedShotId(nextShot.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prevShot, nextShot, setSelectedChapterId, setSelectedShotId]);

  const handleEngineChange = async (nextEngine: ShootEngine): Promise<void> => {
    if (!activeShot || !window.airDirector || nextEngine === engine) return;
    const targetShotId = activeShot.id;
    setSavingEngine(true);
    try {
      await window.airDirector.updateShotBrief(targetShotId, { engine: nextEngine });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const clean = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
      setShootErrorByShotId((prev) => ({ ...prev, [targetShotId]: clean || raw }));
    } finally {
      setSavingEngine(false);
    }
  };

  const handleTelaQualityChange = async (nextQuality: TelaQualityPreset): Promise<void> => {
    if (!activeShot || !window.airDirector || nextQuality === telaQuality) return;
    const targetShotId = activeShot.id;
    setSavingEngine(true);
    try {
      await window.airDirector.updateShotBrief(targetShotId, { telaQuality: nextQuality });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const clean = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
      setShootErrorByShotId((prev) => ({ ...prev, [targetShotId]: clean || raw }));
    } finally {
      setSavingEngine(false);
    }
  };

  const approvedCount = shots.filter((s) => s.status === 'approved').length;
  const reviewCount = shots.filter((s) => s.status === 'reviewing').length;
  const pendingCount = shots.length - approvedCount - reviewCount;

  const engineLabelMap: Record<ShootEngine, string> = {
    comfyui: 'ComfyUI',
    tela: 'Tela',
  };
  const activeWorkflowLabel =
    mode === 'ingredients'
      ? isZh
        ? `${engineLabelMap[engine]} · ${engine === 'comfyui' ? `${v78Variant} ` : ''}参考图模式`
        : `${engineLabelMap[engine]} · ${engine === 'comfyui' ? `${v78Variant} ` : ''}Reference`
      : isZh
        ? `${engineLabelMap[engine]} · 首尾帧模式`
        : `${engineLabelMap[engine]} · Frames`;
  const activeChapterCode = activeShot ? chapterCodeById.get(activeShot.chapterId) ?? null : null;

  const selectShot = (shot: ShotRecord): void => {
    setSelectedChapterId(shot.chapterId);
    setSelectedShotId(shot.id);
  };

  const handleEditInStoryboard = (): void => {
    if (!activeShot) return;
    setSelectedChapterId(activeShot.chapterId);
    setSelectedShotId(activeShot.id);
    setActiveRoute('shot-editor');
  };

  const activeShotSubtitle = activeShot
    ? `${activeChapterCode ?? groupUnit} · Shot ${String(activeShot.shotNo).padStart(3, '0')}${activeShot.title ? ` · ${activeShot.title}` : ''}`
    : isZh
      ? '尚未选择镜头'
      : 'No shot selected';

  const sceneRefPreviewUrl = buildShotFrameMediaUrl(
    activeProject?.projectId ?? null,
    sceneRefRelPath
  );
  const startPreviewUrl = buildShotFrameMediaUrl(
    activeProject?.projectId ?? null,
    startFrameRelPath
  );
  const endPreviewUrl = buildShotFrameMediaUrl(
    activeProject?.projectId ?? null,
    endFrameRelPath
  );

  const needsLocalWorkstation = true;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeroHeader
        themeKey="shoot"
        icon={<Clapperboard className="h-4.5 w-4.5" />}
        title={isZh ? '拍摄' : 'Shoot'}
        subtitle={activeShotSubtitle}
        actions={
          <div className="flex items-center gap-2">
            <HeroActionButton onClick={() => setSequenceReviewOpen(true)}>
              <Play className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isZh ? '整场批拍 & 串播审片' : 'Batch Shoot & Review'}</span>
            </HeroActionButton>
            <HeroActionButton onClick={() => setActiveRoute('shot-studio')}>
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-400" />
              <span>{isZh ? '镜头精修对比台' : 'Shot Studio'}</span>
            </HeroActionButton>
          </div>
        }
      />

      <div
        className={`grid flex-1 min-h-0 grid-cols-1 ${
          sidebarCollapsed ? 'lg:grid-cols-[40px_1fr_360px]' : 'lg:grid-cols-[256px_1fr_360px]'
        }`}
      >
        {/* Left: Continuity Shot Queue */}
        {sidebarCollapsed ? (
          <CollapsedSidebarRail
            onExpand={toggleSidebar}
            title={isZh ? '连戏镜头队列' : 'SHOT QUEUE'}
            isZh={isZh}
          />
        ) : (
          <aside
            className="flex flex-col overflow-hidden border-r"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="flex h-10 shrink-0 items-center justify-between border-b px-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="text-[11px] font-semibold tracking-wider text-slate-400">
                {isZh ? '连戏镜头队列' : 'SHOT QUEUE'}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="mono text-[10px] text-slate-500">{shots.length}</span>
                <SidebarCollapseButton onCollapse={toggleSidebar} isZh={isZh} />
              </div>
            </div>

            <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
              {/* Filter pills */}
              <div className="shrink-0 px-3 pt-2.5 pb-2">
                <div className="grid grid-cols-4 gap-1 text-[10px]">
                  {([
                    ['all', isZh ? '全部' : 'All'],
                    ['pending', isZh ? '待拍' : 'Todo'],
                    ['review', isZh ? '待审' : 'Rev'],
                    ['approved', isZh ? '锁定' : 'Done'],
                  ] as Array<[QueueFilter, string]>).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setFilter(id)}
                      className={`rounded-md py-1 font-medium transition ${
                        filter === id
                          ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                          : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 space-y-1 overflow-y-auto px-2.5 pb-2">
                {filteredShots.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-[11px] text-slate-500">
                    {shots.length === 0
                      ? isZh
                        ? '尚未导入分镜，请先在「分镜」导入脚本。'
                        : 'No shots yet. Import in Storyboard.'
                      : isZh
                        ? '当前筛选下无镜头。'
                        : 'No matching shots.'}
                  </div>
                ) : (
                  filteredShots.map((shot) => {
                    const active = shot.id === activeShot?.id;
                    const chCode = chapterCodeById.get(shot.chapterId);
                    const dotClass =
                      shot.status === 'approved'
                        ? 'bg-emerald-400'
                        : shot.status === 'reviewing'
                          ? 'bg-blue-400'
                          : 'bg-amber-400';
                    const sMode = resolveShotShootMode(shot.brief);
                    const sDur = shot.brief?.durationSec ? `${Math.round(shot.brief.durationSec)}s` : null;
                    const refCount = shot.brief?.referenceAssets?.length ?? 0;
                    const shotRunningTask = runningShotTaskByShotId.get(shot.id);
                    return (
                      <button
                        key={shot.id}
                        type="button"
                        onClick={() => selectShot(shot)}
                        className={`flex w-full flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition ${
                          active
                            ? 'border-blue-500/45 bg-blue-500/15 text-blue-200'
                            : 'border-transparent text-slate-300 hover:bg-white/5'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 whitespace-nowrap">
                            {shotRunningTask ? (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-blue-400" />
                            ) : (
                              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                            )}
                            <span className="mono text-[10px] font-medium opacity-80">
                              {chCode ? `${chCode}-` : ''}S{String(shot.shotNo).padStart(2, '0')}
                            </span>
                          </span>
                          <span className="mono shrink-0 text-[9px] text-slate-500">
                            {shotRunningTask ? (
                              <span className="text-blue-300">{shotRunningTask.percent}%</span>
                            ) : (
                              <>
                                {sMode === 'frames' ? (isZh ? '首尾帧' : 'Frames') : (isZh ? '参考图' : 'Refs')}
                                {sDur ? ` · ${sDur}` : ''}
                                {sMode === 'ingredients' && refCount > 0 ? ` · ${refCount}图` : ''}
                              </>
                            )}
                          </span>
                        </div>
                        <div className="pl-3 text-xs font-medium leading-snug break-words">
                          {shot.title ?? `Shot ${shot.shotNo}`}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <div
                className="shrink-0 border-t p-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setActiveRoute('shot-studio')}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] py-2 text-[11px] font-medium text-slate-200 transition hover:bg-[#242a38]"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-blue-400" />
                  <span>{isZh ? '打开镜头精修对比台' : 'Open Shot Studio'}</span>
                </button>
              </div>
            </div>
          </aside>
        )}

        {/* Center: Monitor & Generated Takes Gallery */}
        <section className="flex min-w-0 flex-col gap-2.5 overflow-y-auto px-3 pt-2.5 pb-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Clapperboard className="h-4 w-4 shrink-0 text-blue-400" />
              <h1 className="truncate text-base font-semibold text-slate-100">
                {activeShot
                  ? `${activeChapterCode ? `${activeChapterCode} · ` : ''}Shot ${String(activeShot.shotNo).padStart(3, '0')} · ${activeShot.title ?? ''}`
                  : isZh
                    ? '拍摄与视频生成'
                    : 'Shoot & Generate'}
              </h1>
            </div>

            <div className="flex items-center gap-2">
              {shots.length > 0 && (
                <span className="mono hidden rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[10px] text-slate-300 xl:inline">
                  {approvedCount}/{shots.length} 锁定 · {reviewCount} 待审 · {pendingCount} 待拍
                </span>
              )}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!prevShot}
                  onClick={() => prevShot && selectShot(prevShot)}
                  title={isZh ? '上一镜 (⌘[)' : 'Previous Shot (⌘[)'}
                  className="rounded-md border border-white/10 bg-[#1d222e] p-1 text-slate-300 transition hover:bg-[#242a38] disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!nextShot}
                  onClick={() => nextShot && selectShot(nextShot)}
                  title={isZh ? '下一镜 (⌘])' : 'Next Shot (⌘])'}
                  className="rounded-md border border-white/10 bg-[#1d222e] p-1 text-slate-300 transition hover:bg-[#242a38] disabled:opacity-35"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Generation Viewport (Clean Monitor + Bottom Transport Control Bar) */}
          <div
            ref={monitorContainerRef}
            className="flex min-h-[280px] flex-1 flex-col overflow-hidden rounded-lg border"
            style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
          >
            {activeTakeVideoUrl && activeTake ? (
              <>
                {/* Pure Video / Thumbnail Frame (zero overlay controls) */}
                <div
                  onClick={handleToggleMonitorPlay}
                  className="relative flex min-h-0 flex-1 cursor-pointer items-center justify-center overflow-hidden bg-black"
                >
                  {activeTakeLoaded ? (
                    <video
                      ref={monitorVideoRef}
                      key={activeTakeVideoUrl}
                      src={activeTakeVideoUrl}
                      playsInline
                      loop={videoLoop}
                      muted={videoMuted}
                      onLoadedMetadata={(e) => {
                        const v = e.currentTarget;
                        if (Number.isFinite(v.duration)) {
                          setVideoDurationSec(v.duration);
                        }
                        if (pendingAutoPlayRef.current) {
                          pendingAutoPlayRef.current = false;
                          void v.play().catch(() => {});
                        }
                      }}
                      onTimeUpdate={(e) => setVideoTimeSec(e.currentTarget.currentTime)}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onEnded={() => setIsPlaying(false)}
                      className="absolute inset-0 h-full w-full object-contain"
                    />
                  ) : (
                    <img
                      src={toThumbUrl(activeTakeVideoUrl, activeTake.fileSha256) ?? activeTakeVideoUrl}
                      alt={activeTake.version}
                      className="absolute inset-0 h-full w-full object-contain"
                    />
                  )}
                </div>

                {/* Slim Interactive Scrub Bar */}
                <div
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const dur = videoDurationSec || durationSec;
                    handleMonitorSeek(ratio * dur);
                  }}
                  className="group relative h-1.5 w-full shrink-0 cursor-pointer bg-white/10 transition-all hover:h-2"
                >
                  <div
                    className="h-full bg-blue-500 transition-[width] duration-75"
                    style={{
                      width: `${
                        videoDurationSec > 0
                          ? Math.min(100, (videoTimeSec / videoDurationSec) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>

                {/* Bottom Transport Control Bar (matches Assembly ProgramMonitor) */}
                <div
                  className="grid h-10 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-t px-3"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  {/* Left: Version + Timecode */}
                  <div className="mono flex min-w-0 items-center gap-2 text-[11px] tabular-nums">
                    <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-300">
                      {activeTake.version}
                    </span>
                    <span className="hidden text-[10px] text-slate-400 sm:inline">
                      {activeTake.engine.startsWith('tela')
                        ? 'Tela'
                        : (() => {
                            const meta = parseTakeRunMeta(activeTake);
                            return meta.workflowId ? `ComfyUI · ${meta.workflowId}` : 'ComfyUI';
                          })()}
                    </span>
                    <span className="text-slate-200">{formatSec(videoTimeSec)}</span>
                    <span className="text-slate-500">
                      / {formatSec(videoDurationSec || durationSec)}
                    </span>
                    {activeShot?.approvedTakeId === activeTake.id && (
                      <span className="hidden rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300 lg:inline">
                        {isZh ? '已锁定' : 'Approved'}
                      </span>
                    )}
                  </div>

                  {/* Center: Transport Cluster */}
                  <div className="flex items-center justify-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleMonitorSeek(0)}
                      title={isZh ? '跳至开头' : 'Start'}
                      className="rounded p-1.5 text-slate-300 transition hover:bg-white/5"
                    >
                      <SkipBack className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMonitorSeek(Math.max(0, videoTimeSec - 1 / 24))}
                      title={isZh ? '上一帧' : 'Prev Frame'}
                      className="rounded p-1.5 text-slate-300 transition hover:bg-white/5"
                    >
                      <StepBack className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleMonitorPlay}
                      title={isZh ? '播放 / 暂停' : 'Play / Pause'}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white shadow transition hover:bg-blue-500"
                    >
                      {isPlaying ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5 translate-x-[1px]" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleMonitorSeek(
                          Math.min(videoDurationSec || durationSec, videoTimeSec + 1 / 24)
                        )
                      }
                      title={isZh ? '下一帧' : 'Next Frame'}
                      className="rounded p-1.5 text-slate-300 transition hover:bg-white/5"
                    >
                      <StepForward className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMonitorSeek(videoDurationSec || durationSec)}
                      title={isZh ? '跳至末尾' : 'End'}
                      className="rounded p-1.5 text-slate-300 transition hover:bg-white/5"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setVideoLoop((v) => !v)}
                      title={isZh ? '循环播放' : 'Loop'}
                      className={`rounded p-1.5 transition ${
                        videoLoop ? 'bg-blue-500/15 text-blue-400' : 'text-slate-400 hover:bg-white/5'
                      }`}
                    >
                      <Repeat className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Right: Download + Mute + Fullscreen */}
                  <div className="flex min-w-0 items-center justify-end gap-1">
                    <button
                      type="button"
                      disabled={downloadingTake}
                      onClick={() => void handleDownloadActiveTake()}
                      title={isZh ? '下载视频到本地' : 'Download Video'}
                      className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200 disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setVideoMuted((m) => !m)}
                      title={videoMuted ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute'}
                      className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
                    >
                      {videoMuted ? (
                        <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleMonitorFullscreen}
                      title={
                        isFullscreen
                          ? isZh
                            ? '退出全屏'
                            : 'Exit Fullscreen'
                          : isZh
                            ? '全屏'
                            : 'Fullscreen'
                      }
                      className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
                    >
                      {isFullscreen ? (
                        <Minimize2 className="h-3.5 w-3.5" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-4 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-300">
                  <Play className="h-5 w-5 translate-x-0.5" />
                </div>
                <div className="mt-3 text-xs font-medium text-slate-200">
                  {isZh ? `当前工作流：${activeWorkflowLabel}` : `Active Workflow: ${activeWorkflowLabel}`}
                </div>
                <p className="mt-1 max-w-md text-[11px] leading-relaxed text-slate-500">
                  {mode === 'ingredients'
                    ? isZh
                      ? `已承接分镜设置的参考图模式（${referenceAssets.length} 个素材 · ${durationSec}s），在右侧选择生成引擎后即可开始拍摄。`
                      : `Using Storyboard reference setup (${referenceAssets.length} assets · ${durationSec}s). Pick an engine on the right to shoot.`
                    : isZh
                      ? `已承接分镜设置的首尾帧模式（${durationSec}s），在右侧选择生成引擎后即可开始拍摄。`
                      : `Using Storyboard frames setup (${durationSec}s). Pick an engine on the right to shoot.`}
                </p>
              </div>
            )}
          </div>

          {/* Takes Strip */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold tracking-wider text-slate-400">
                {isZh ? `已拍镜头素材 (${takes.length})` : `GENERATED TAKES (${takes.length})`}
              </span>
              <div className="flex items-center gap-2">
                {savingEngine && (
                  <span className="mono text-[10px] text-slate-500">
                    {isZh ? '正在保存引擎设置...' : 'Saving engine...'}
                  </span>
                )}
                {takes.length > 0 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!takesScrollState.canLeft}
                      onClick={() => scrollTakesBy(-440)}
                      title={isZh ? '向左滚动' : 'Scroll Left'}
                      className="flex h-6 w-6 items-center justify-center rounded-md border border-white/10 bg-[#1d222e] text-slate-300 transition hover:bg-[#242a38] hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!takesScrollState.canRight}
                      onClick={() => scrollTakesBy(440)}
                      title={isZh ? '向右滚动' : 'Scroll Right'}
                      className="flex h-6 w-6 items-center justify-center rounded-md border border-white/10 bg-[#1d222e] text-slate-300 transition hover:bg-[#242a38] hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
            {takes.length === 0 ? (
              <div
                className="flex items-center justify-center gap-2 rounded-lg border border-dashed py-6 text-xs text-slate-500"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <Film className="h-4 w-4 opacity-70" />
                <span>
                  {isZh
                    ? '尚未生成任何视频片段，确认右侧生成引擎后点击「开始拍摄」'
                    : 'No takes generated yet'}
                </span>
              </div>
            ) : (
              <div
                ref={takesStripRef}
                className="flex gap-2 overflow-x-auto pb-1.5 pt-0.5"
              >
                {takes.map((t) => {
                  const selected = activeTake?.id === t.id;
                  const approved = activeShot?.approvedTakeId === t.id;
                  const takeRunMeta = parseTakeRunMeta(t);
                  const takeEngineTag = t.engine.startsWith('tela')
                    ? 'Tela'
                    : takeRunMeta.workflowId
                      ? `${takeRunMeta.workflowId}${takeRunMeta.elapsedSec ? ` · ${takeRunMeta.elapsedSec}s` : ''}`
                      : 'ComfyUI';
                  const takeThumbUrl = activeProject?.projectId
                    ? toThumbUrl(
                        `airmedia://project/${encodeURIComponent(activeProject.projectId)}/${encodeRelPath(t.fileRelPath)}`,
                        t.fileSha256
                      )
                    : null;
                  return (
                    <div
                      key={t.id}
                      onClick={() => {
                        setSelectedTakeId(t.id);
                      }}
                      className={`flex w-52 shrink-0 cursor-pointer flex-col gap-1 rounded-lg border p-1.5 transition ${
                        selected
                          ? 'border-blue-500/60 bg-blue-500/12'
                          : 'border-white/10 bg-[#12161f] hover:border-white/20'
                      }`}
                    >
                      {takeThumbUrl && (
                        <div className="relative h-20 w-full overflow-hidden rounded-lg bg-black/40">
                          <img
                            src={takeThumbUrl}
                            alt={t.version}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                          <span className="mono absolute top-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-white backdrop-blur">
                            {t.version}
                          </span>
                          <span className="mono absolute top-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] text-white backdrop-blur">
                            {takeEngineTag}
                          </span>
                        </div>
                      )}
                      {!takeThumbUrl && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="mono text-xs font-semibold text-slate-100">
                            {t.version}
                          </span>
                          <span className="mono text-[10px] text-slate-400">
                            {takeEngineTag}
                          </span>
                        </div>
                      )}
                      <div className="mono truncate text-[10px] text-slate-400" title={t.fileRelPath}>
                        {t.fileRelPath.split('/').pop()}
                      </div>
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="mono truncate text-[9px] text-slate-500" title={formatFullDateTime(t.createdAt)}>
                          {formatFullDateTime(t.createdAt)}
                        </span>
                        {approved ? (
                          <div className="flex items-center gap-1">
                            <span className="flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>{isZh ? '已锁定' : 'Approved'}</span>
                            </span>
                            <button
                              type="button"
                              disabled
                              title={isZh ? '已锁定的素材不可删除' : 'Approved take cannot be deleted'}
                              className="flex h-5 w-5 cursor-not-allowed items-center justify-center rounded border border-white/10 bg-white/5 text-slate-600 opacity-50"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleApproveTake(t.id);
                              }}
                              className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 transition hover:bg-emerald-600 hover:border-emerald-500 hover:text-white"
                            >
                              {isZh ? '锁定采用' : 'Approve'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingTakeId === t.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                setPendingDeleteTake(t);
                              }}
                              title={isZh ? '删除该版本素材' : 'Delete Take'}
                              className="flex h-5 w-5 items-center justify-center rounded border border-white/15 bg-white/5 text-slate-400 transition hover:border-rose-500/50 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right: Read-only Storyboard Parameters + Engine Selection */}
        <aside
          className="flex flex-col gap-3 overflow-y-auto border-l p-3"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {/* Section 1: Read-only Storyboard Setup */}
          <div
            className="space-y-3 rounded-lg border p-3.5"
            style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
          >
            {/* Mode & Duration Badges + Edit in Storyboard */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-md border border-blue-500/35 bg-blue-500/15 px-2 py-0.5 font-medium text-blue-300">
                  {mode === 'ingredients'
                    ? isZh
                      ? '参考图模式'
                      : 'Reference'
                    : isZh
                      ? '首尾帧模式'
                      : 'Frames'}
                </span>
                <span className="mono rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-slate-200">
                  {isZh ? `时长 ${durationSec}s` : `${durationSec}s`}
                </span>
              </div>
              <button
                type="button"
                disabled={!activeShot}
                onClick={handleEditInStoryboard}
                className="flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-0.5 text-[10px] font-medium text-blue-300 transition hover:bg-[#242a38] disabled:opacity-40"
              >
                <Pencil className="h-2.5 w-2.5" />
                <span>{isZh ? '去分镜修改' : 'Edit in Storyboard'}</span>
              </button>
            </div>

            {/* Read-only Reference Assets or Start/End Frames */}
            {mode === 'ingredients' ? (
              <div className="space-y-2">
                {sceneRefPreviewUrl && (
                  <div className="space-y-1">
                    <div className="text-[10px] text-sky-300">
                      {isZh ? '布景参考场景' : 'Staged Scene Ref'}
                    </div>
                    <div className="overflow-hidden rounded-lg border border-sky-500/35 bg-[#10141c]">
                      <div className="aspect-video w-full overflow-hidden bg-black/40">
                        <img
                          src={sceneRefPreviewUrl}
                          alt="Staged scene reference"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="truncate px-1.5 py-1 text-[9px] text-slate-300">
                        {sceneRefRelPath?.split('/').pop()}
                      </div>
                    </div>
                  </div>
                )}
                <div className="space-y-1.5">
                  <div className="text-[10px] text-slate-400">
                    {isZh
                      ? `参考素材 (${referenceAssets.length})`
                      : `Reference Assets (${referenceAssets.length})`}
                  </div>
                  {referenceAssets.length === 0 && !sceneRefPreviewUrl ? (
                    <div className="rounded-lg border border-dashed border-white/10 px-2.5 py-2 text-[10px] text-slate-500">
                      {isZh ? '未在分镜中绑定参考素材或布景场景' : 'No reference assets or staged scene'}
                    </div>
                  ) : referenceAssets.length > 0 ? (
                    <div className="grid grid-cols-4 gap-1.5">
                    {referenceAssets.map((ref, idx) => {
                      const url = buildAssetThumbUrl(
                        ref.relPath,
                        ref.source,
                        activeProject?.projectId ?? null,
                        ref.sha256
                      );
                      const isImg = IMAGE_EXT_REGEX.test(ref.relPath);
                      const isVid = VIDEO_EXT_REGEX.test(ref.relPath);
                      const isAud = AUDIO_EXT_REGEX.test(ref.relPath);
                      return (
                        <div
                          key={`${ref.assetId}-${ref.relPath}`}
                          title={ref.title}
                          className="relative overflow-hidden rounded-lg border border-white/10 bg-[#10141c]"
                        >
                          <div className="aspect-square w-full overflow-hidden">
                            {isImg && url ? (
                              <img
                                src={url}
                                alt={ref.title}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-slate-400">
                                {isVid ? (
                                  <Film className="h-4 w-4 text-sky-400" />
                                ) : isAud ? (
                                  <AudioWaveform className="h-4 w-4 text-emerald-400" />
                                ) : isImg ? (
                                  <ImageIcon className="h-4 w-4 text-blue-400" />
                                ) : (
                                  <FileText className="h-4 w-4 text-slate-400" />
                                )}
                              </div>
                            )}
                          </div>
                          <span className="absolute top-0.5 left-0.5 rounded bg-black/75 px-1 text-[8px] font-semibold text-white">
                            {isZh ? `图${idx + 1}` : `#${idx + 1}`}
                          </span>
                          <div className="truncate bg-black/70 px-1 py-0.5 text-[8px] text-white">
                            {ref.title}
                          </div>
                        </div>
                      );
                    })}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="text-[10px] text-slate-400">
                  {isZh ? '首尾帧锚点' : 'Start & End Frames'}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="overflow-hidden rounded-lg border border-white/10 bg-[#10141c]">
                    <div className="aspect-video w-full overflow-hidden bg-black/40 flex items-center justify-center">
                      {startPreviewUrl ? (
                        <img
                          src={startPreviewUrl}
                          alt="Start frame"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-500">
                          {isZh ? '未设首帧' : 'No Start'}
                        </span>
                      )}
                    </div>
                    <div className="truncate px-1.5 py-1 text-[9px] text-slate-300">
                      {isZh ? '首帧' : 'Start'}
                      {startFrameRelPath ? ` · ${startFrameRelPath.split('/').pop()}` : ''}
                    </div>
                  </div>
                  <div className="overflow-hidden rounded-lg border border-white/10 bg-[#10141c]">
                    <div className="aspect-video w-full overflow-hidden bg-black/40 flex items-center justify-center">
                      {endPreviewUrl ? (
                        <img
                          src={endPreviewUrl}
                          alt="End frame"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-500">
                          {isZh ? '未设尾帧' : 'No End'}
                        </span>
                      )}
                    </div>
                    <div className="truncate px-1.5 py-1 text-[9px] text-slate-300">
                      {isZh ? '尾帧' : 'End'}
                      {endFrameRelPath ? ` · ${endFrameRelPath.split('/').pop()}` : ''}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Read-only Collapsible Prompt (collapsed by default) */}
            <div className="overflow-hidden rounded-lg border border-white/8 bg-[#0e121a]">
              <button
                type="button"
                onClick={() => setPromptExpanded((v) => !v)}
                aria-expanded={promptExpanded}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-white/[0.03]"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  {promptExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <span className="shrink-0 text-[11px] font-medium text-slate-300">
                    {isZh ? '镜头提示词' : 'Shot Prompt'}
                  </span>
                  {!promptExpanded && prompt && (
                    <span className="truncate text-[10px] text-slate-500">
                      {prompt.replace(/\s+/g, ' ').slice(0, 60)}
                    </span>
                  )}
                </div>
                <span className="shrink-0 text-[10px] text-slate-500">
                  {promptExpanded
                    ? isZh
                      ? '收起'
                      : 'Collapse'
                    : isZh
                      ? '展开'
                      : 'Expand'}
                </span>
              </button>
              {promptExpanded && (
                <div className="min-h-[120px] max-h-64 overflow-y-auto border-t border-white/8 px-3 py-2.5 text-xs leading-relaxed text-slate-200 whitespace-pre-wrap break-words">
                  {prompt || (
                    <span className="text-slate-500">
                      {isZh ? '尚未在分镜中填写提示词' : 'No prompt configured in Storyboard'}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Section 2: Generation Engine (Only Editable Control in Shoot) */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
              <Cpu className="h-3.5 w-3.5 text-blue-400" />
              <span>{isZh ? '生成引擎' : 'Generation Engine'}</span>
            </div>

            <div className="space-y-1.5">
              {ENGINE_OPTIONS.map((opt) => {
                const selected = engine === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!activeShot || savingEngine}
                    onClick={() => void handleEngineChange(opt.id)}
                    className={`flex w-full flex-col rounded-lg border px-3 py-2 text-left transition disabled:opacity-50 ${
                      selected
                        ? 'border-blue-500/60 bg-blue-500/15 text-blue-100'
                        : 'border-white/10 bg-[#11141b] text-slate-300 hover:border-white/20 hover:bg-[#171c27]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">{isZh ? opt.zh : opt.en}</span>
                      {selected && (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-blue-400" />
                      )}
                    </div>
                    <span className="mt-0.5 text-[10px] text-slate-400">
                      {isZh ? opt.descZh : opt.descEn}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Temporary ComfyUI V78 Acceleration Variant Switcher (A/B Verification) */}
            {engine === 'comfyui' && mode === 'ingredients' && (
              <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-2.5">
                <div className="flex items-center justify-between gap-2 text-[10px] font-medium">
                  <span className="flex items-center gap-1 text-amber-200">
                    <FlaskConical className="h-3 w-3 text-amber-400" />
                    <span>{isZh ? 'V78 加速验证入口（临时）' : 'V78 Speed Test (Temp)'}</span>
                  </span>
                  <span className="mono rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] text-amber-300">
                    {v78Variant}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {V78_VARIANT_OPTIONS.map((opt) => {
                    const active = v78Variant === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!activeShot || shooting}
                        onClick={() => setV78Variant(opt.id)}
                        className={`flex flex-col items-center rounded-lg border px-1.5 py-1.5 text-center transition disabled:opacity-50 ${
                          active
                            ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
                            : 'border-white/10 bg-[#0d1017] text-slate-400 hover:border-white/20 hover:text-slate-200'
                        }`}
                      >
                        <span className="mono text-[11px] font-semibold leading-tight">
                          {opt.label}
                        </span>
                        <span className="mt-0.5 text-[9px] opacity-80">
                          {isZh ? opt.tagZh : opt.tagEn}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] leading-relaxed text-slate-300">
                  {isZh
                    ? V78_VARIANT_OPTIONS.find((o) => o.id === v78Variant)?.descZh
                    : V78_VARIANT_OPTIONS.find((o) => o.id === v78Variant)?.descEn}
                </p>
                {v78Variant !== 'V78' && (
                  <p className="text-[9px] leading-relaxed text-amber-300/80">
                    {isZh
                      ? v78Variant === 'V78-1'
                        ? '首次验证前请在「设置 → 算力工作站」同步自定义节点（ComfyUI-H3-Hourglass）与工作流。'
                        : '首次验证前请在「设置 → 算力工作站」同步 Hourglass 节点、工作流并下载 Pika Flex 8step HD LoRA。'
                      : 'Sync custom nodes & workflows (and Pika Flex LoRA for V78-2) in Settings → Workstations before first run.'}
                  </p>
                )}
              </div>
            )}

            {/* Tela 2-Tier Quality Preset (Fast vs 1080p Best Quality) */}
            {engine === 'tela' && (
              <div className="space-y-2 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                <div className="flex items-center justify-between gap-2 text-[10px] font-medium text-slate-300">
                  <span className="shrink-0">{isZh ? '生成档位' : 'Quality Tier'}</span>
                  <span className="truncate text-slate-500">
                    {isZh
                      ? TELA_QUALITY_OPTIONS.find((q) => q.id === telaQuality)?.hintZh
                      : TELA_QUALITY_OPTIONS.find((q) => q.id === telaQuality)?.hintEn}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {TELA_QUALITY_OPTIONS.map((q) => {
                    const active = telaQuality === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        disabled={!activeShot || savingEngine}
                        onClick={() => void handleTelaQualityChange(q.id)}
                        className={`rounded-lg border px-2 py-1.5 text-center text-[11px] font-medium transition disabled:opacity-50 ${
                          active
                            ? 'border-blue-500/60 bg-blue-500/20 text-blue-100'
                            : 'border-white/10 bg-[#0d1017] text-slate-400 hover:border-white/20 hover:text-slate-200'
                        }`}
                      >
                        {isZh ? q.zh : q.en}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Remote Workstation Selector (for ComfyUI / Tela / Auto) */}
            {needsLocalWorkstation && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
                    <Server className="h-3 w-3 text-slate-400" />
                    <span>{isZh ? '远程算力节点' : 'Compute Workstation'}</span>
                  </label>
                  <button
                    type="button"
                    disabled={loadingWorkstations}
                    onClick={() => void loadWorkstations()}
                    className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingWorkstations ? 'animate-spin' : ''}`} />
                    <span>{isZh ? '刷新' : 'Refresh'}</span>
                  </button>
                </div>
                {workstations.length === 0 ? (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[10px] text-amber-200">
                    {isZh
                      ? '暂无已启用的算力节点，请前往「设置 → 算力工作站」配置。'
                      : 'No enabled workstation. Configure one in Settings → Workstations.'}
                  </div>
                ) : (
                  <SelectMenu
                    className="block w-full"
                    value={selectedWorkstationId}
                    onChange={setSelectedWorkstationId}
                    ariaLabel="Workstation"
                    options={workstations.map((w) => ({
                      value: w.id,
                      label: `${w.name}${w.gpuModel ? ` · ${w.gpuModel}` : ''}`,
                    }))}
                    triggerClassName="w-full justify-between rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100"
                  />
                )}
              </div>
            )}
          </div>

          <div className="mt-auto space-y-2 pt-1">
            <FloatingToast
              message={
                downloadToast ?? (shootError ? { tone: 'err', text: shootError } : null)
              }
              onDismiss={() => {
                if (downloadToast) {
                  setDownloadToast(null);
                  return;
                }
                if (!activeShotId) return;
                setShootErrorByShotId((prev) => {
                  const next = { ...prev };
                  delete next[activeShotId];
                  return next;
                });
              }}
            />

            {shooting && (
              <div className="space-y-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-blue-200">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
                    <span className="truncate">
                      {activeShotTask?.message ||
                        (isZh ? '正在准备视频生成任务…' : 'Preparing video generation…')}
                    </span>
                  </span>
                  <span className="mono shrink-0 text-[10px] text-blue-300">
                    {activeShotTask?.percent ?? 4}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/40">
                  <div
                    className="h-full rounded-full bg-blue-500 transition-all duration-300"
                    style={{
                      width: `${Math.max(4, Math.min(100, activeShotTask?.percent ?? 4))}%`,
                    }}
                  />
                </div>
                {activeLivePreviewUrl && (
                  <div className="overflow-hidden rounded-lg border border-white/10 bg-black/50">
                    <img
                      src={activeLivePreviewUrl}
                      alt={isZh ? '实时去噪预览' : 'Live denoising preview'}
                      className="h-24 w-full object-cover"
                    />
                  </div>
                )}
              </div>
            )}

            {shooting ? (
              <button
                type="button"
                onClick={() => void handleCancelShoot()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 py-2.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>{isZh ? '取消拍摄' : 'Cancel'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!activeShot}
                onClick={() => void handleShoot()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isZh ? '开始拍摄' : 'Shoot'}</span>
              </button>
            )}
          </div>
        </aside>
      </div>

      <ModalDialog
        open={Boolean(pendingDeleteTake)}
        onClose={() => {
          if (!deletingTakeId) setPendingDeleteTake(null);
        }}
        closeDisabled={Boolean(deletingTakeId)}
        closeLabel={isZh ? '关闭' : 'Close'}
        panelClassName="max-w-md"
        title={isZh ? '删除已拍素材' : 'Delete Take'}
      >
        {pendingDeleteTake && (
          <div className="space-y-3 p-3.5">
            <p className="text-xs leading-relaxed text-slate-300">
              {isZh
                ? `确认永久删除版本 ${pendingDeleteTake.version} 吗？磁盘中的对应视频文件也将一并移除，此操作不可撤销。`
                : `Permanently delete ${pendingDeleteTake.version}? The video file on disk will also be removed.`}
            </p>
            <div className="mono rounded-lg border border-white/10 bg-[#0d1016] px-3 py-2 text-[11px] text-slate-400 break-all">
              {pendingDeleteTake.fileRelPath}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(deletingTakeId)}
                onClick={() => setPendingDeleteTake(null)}
                className="rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38] disabled:opacity-45"
              >
                {isZh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={Boolean(deletingTakeId)}
                onClick={() => void handleConfirmDeleteTake()}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-45"
              >
                {deletingTakeId
                  ? isZh
                    ? '删除中…'
                    : 'Deleting…'
                  : isZh
                    ? '确认删除'
                    : 'Delete'}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {activeProject && (
        <SequenceReviewModal
          open={sequenceReviewOpen}
          projectId={activeProject.projectId}
          chapter={chapters.find((c) => c.id === (activeShot?.chapterId ?? selectedChapterId)) ?? chapters[0] ?? null}
          shots={
            activeShot?.chapterId || selectedChapterId
              ? shots.filter((s) => s.chapterId === (activeShot?.chapterId ?? selectedChapterId))
              : shots
          }
          workstationId={selectedWorkstationId || undefined}
          isZh={isZh}
          onClose={() => setSequenceReviewOpen(false)}
          onRefresh={async () => {
            if (!window.airDirector) return;
            const allShots = await window.airDirector.listAllShots();
            setShots(allShots);
          }}
          onOpenShotEditor={(shotId) => {
            const target = shots.find((s) => s.id === shotId);
            if (target) {
              setSelectedChapterId(target.chapterId);
              setSelectedShotId(target.id);
              setActiveRoute('shot-editor');
            }
          }}
        />
      )}
    </div>
  );
}

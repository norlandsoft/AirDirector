import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Film,
  PanelLeftOpen,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type {
  ShotRecord,
  TakeRecord,
  TimelineVideoClip,
  VideoTransitionType,
} from '@airdirector/shared';
import {
  HeroActionButton,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { useAppStore } from '../../stores/useAppStore';
import { CompactMasterVuStrip, InspectorMixerPanel } from './InspectorMixerPanel';
import { MediaToolboxPanel } from './MediaToolboxPanel';
import { ProgramMonitor } from './ProgramMonitor';
import { TimelinePanel } from './TimelinePanel';
import {
  buildProjectMediaUrl,
  buildRenderedVideoClips,
  clamp,
  createVideoClipFromShot,
  DEFAULT_LAYOUT_PREFS,
  INITIAL_TRACKS_STATE,
  LAYOUT_LIMITS,
  loadEditLayoutPrefs,
  reorderVideoClips,
  saveEditLayoutPrefs,
  splitVideoClipAtSec,
  trimVideoClipEdge,
  updateVideoClipTransition,
  type EditLayoutPrefs,
  type EditTool,
  type LeftDockTab,
  type RightDockTab,
  type SubtitleCue,
  type TrackId,
  type TracksStateMap,
} from './types';

const MAX_UNDO_STEPS = 50;

export function AssemblyView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const setSidebarCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const shots = useAppStore((s) => s.shots);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);
  const isZh = language === 'zh';

  const fps = activeProject?.videoSpec.fps ?? 30;
  const aspectRatio =
    activeProject && activeProject.videoSpec.height > 0
      ? activeProject.videoSpec.width / activeProject.videoSpec.height
      : 16 / 9;
  const resolutionLabel = activeProject
    ? `${activeProject.videoSpec.width}×${activeProject.videoSpec.height} · ${fps}fps`
    : '1920×1080 · 30fps';

  // Adaptive workspace measurement
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [workspaceSize, setWorkspaceSize] = useState({ width: 1280, height: 720 });
  const [layoutPrefs, setLayoutPrefs] = useState<EditLayoutPrefs>(loadEditLayoutPrefs);
  const [draggingHandle, setDraggingHandle] = useState<'left' | 'right' | 'timeline' | null>(null);

  // Panel tabs
  const [leftTab, setLeftTab] = useState<LeftDockTab>('media');
  const [rightTab, setRightTab] = useState<RightDockTab>('video');

  // Persistent V1 Timeline clips + Undo/Redo stacks
  const [videoClips, setVideoClips] = useState<TimelineVideoClip[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [historyPast, setHistoryPast] = useState<TimelineVideoClip[][]>([]);
  const [historyFuture, setHistoryFuture] = useState<TimelineVideoClip[][]>([]);
  const [timelineHydrated, setTimelineHydrated] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const trimSnapshotRef = useRef<TimelineVideoClip[] | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Transport & Timeline UI state
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [tool, setTool] = useState<EditTool>('select');
  const [snap, setSnap] = useState(true);
  const [linked, setLinked] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [tracksState, setTracksState] = useState<TracksStateMap>(INITIAL_TRACKS_STATE);

  // Cache shot takes for real <video> preview in ProgramMonitor
  const [takesByShot, setTakesByShot] = useState<Record<string, TakeRecord[]>>({});

  useLayoutEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    const update = (): void => {
      const rect = el.getBoundingClientRect();
      setWorkspaceSize({
        width: Math.max(480, Math.floor(rect.width)),
        height: Math.max(360, Math.floor(rect.height)),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    saveEditLayoutPrefs(layoutPrefs);
  }, [layoutPrefs]);

  // Hydrate timeline from `03_edit/timeline.json` (or auto-seed from storyboard shots)
  const projectId = activeProject?.projectId ?? null;
  useEffect(() => {
    let cancelled = false;
    setTimelineHydrated(false);
    setHistoryPast([]);
    setHistoryFuture([]);

    const hydrate = async (): Promise<void> => {
      const bridge = window.airDirector;
      const saved = bridge?.getEditTimeline ? await bridge.getEditTimeline().catch(() => null) : null;
      if (cancelled) return;

      if (saved && saved.videoClips.length > 0) {
        setVideoClips(saved.videoClips);
        setSelectedClipId(saved.videoClips[0]?.id ?? null);
        setTracksState({
          v1: { muted: saved.tracks.v1.muted, solo: saved.tracks.v1.solo, locked: saved.tracks.v1.locked },
          a1: { muted: saved.tracks.a1.muted, solo: saved.tracks.a1.solo, locked: saved.tracks.a1.locked },
          a2: { muted: saved.tracks.a2.muted, solo: saved.tracks.a2.solo, locked: saved.tracks.a2.locked },
          a3: { muted: saved.tracks.a3.muted, solo: saved.tracks.a3.solo, locked: saved.tracks.a3.locked },
          s1: { muted: saved.tracks.s1.muted, solo: saved.tracks.s1.solo, locked: saved.tracks.s1.locked },
        });
      } else {
        const seeded = shots.map((s) => createVideoClipFromShot(s));
        setVideoClips(seeded);
        setSelectedClipId(seeded[0]?.id ?? null);
      }
      setTimelineHydrated(true);
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
    // Only re-hydrate when switching project
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // If project had 0 clips at mount and shots arrive later (e.g. after storyboard import), seed once
  useEffect(() => {
    if (!timelineHydrated || videoClips.length > 0 || shots.length === 0) return;
    const seeded = shots.map((s) => createVideoClipFromShot(s));
    setVideoClips(seeded);
    setSelectedClipId(seeded[0]?.id ?? null);
  }, [timelineHydrated, videoClips.length, shots]);

  // Debounced auto-save to `03_edit/timeline.json`
  const persistTimeline = useCallback(
    (nextClips: TimelineVideoClip[], nextTracks: TracksStateMap) => {
      if (!timelineHydrated || !projectId || !window.airDirector?.saveEditTimeline) return;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      setSaveState('saving');
      saveTimerRef.current = setTimeout(() => {
        void window.airDirector
          .saveEditTimeline({
            schemaVersion: '1.0',
            fps,
            videoClips: nextClips,
            audioClips: [],
            subtitles: [],
            tracks: {
              v1: { ...nextTracks.v1, volume: 1 },
              a1: { ...nextTracks.a1, volume: 1 },
              a2: { ...nextTracks.a2, volume: 0.65 },
              a3: { ...nextTracks.a3, volume: 0.85 },
              s1: { ...nextTracks.s1, volume: 1 },
            },
          })
          .then(() => setSaveState('saved'))
          .catch(() => setSaveState('idle'));
      }, 400);
    },
    [timelineHydrated, projectId, fps]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Commit a clip edit with Undo/Redo support
  const commitClipsChange = useCallback(
    (updater: (prev: TimelineVideoClip[]) => TimelineVideoClip[]) => {
      setVideoClips((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setHistoryPast((past) => [...past.slice(-(MAX_UNDO_STEPS - 1)), prev]);
        setHistoryFuture([]);
        persistTimeline(next, tracksState);
        return next;
      });
    },
    [persistTimeline, tracksState]
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setVideoClips((current) => {
        setHistoryFuture((future) => [current, ...future.slice(0, MAX_UNDO_STEPS - 1)]);
        persistTimeline(previous, tracksState);
        return previous;
      });
      return past.slice(0, -1);
    });
  }, [persistTimeline, tracksState]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setVideoClips((current) => {
        setHistoryPast((past) => [...past.slice(-(MAX_UNDO_STEPS - 1)), current]);
        persistTimeline(next, tracksState);
        return next;
      });
      return future.slice(1);
    });
  }, [persistTimeline, tracksState]);

  const preset = activeProject?.preset ?? 'film';
  const groupUnit = preset === 'film' ? 'SC' : preset === 'tutorial' ? 'SEC' : 'SEG';
  const chapterCodeById = useMemo(
    () =>
      new Map(
        chapters.map((c, idx) => [c.id, `${groupUnit}${String(idx + 1).padStart(2, '0')}`])
      ),
    [chapters, groupUnit]
  );

  const shotById = useMemo(() => new Map(shots.map((s) => [s.id, s])), [shots]);

  const renderedClips = useMemo(
    () => buildRenderedVideoClips(videoClips, shotById, chapterCodeById, groupUnit),
    [videoClips, shotById, chapterCodeById, groupUnit]
  );

  const subtitleCues: SubtitleCue[] = useMemo(
    () =>
      renderedClips
        .filter((item) => Boolean(item.shot?.brief?.dialogue?.trim()))
        .map((item) => ({
          id: `${item.clip.id}-sub`,
          shotId: item.clip.shotId,
          startSec: item.startSec,
          endSec: item.endSec,
          text: item.shot?.brief?.dialogue?.trim() ?? '',
          chapterCode: item.chapterCode,
          shotNo: item.shot?.shotNo ?? null,
        })),
    [renderedClips]
  );

  const totalDurationSec =
    renderedClips.length > 0 ? renderedClips[renderedClips.length - 1].endSec : 30;

  const activeClip = useMemo(() => {
    const atPlayhead = renderedClips.find(
      (c) => playheadSec >= c.startSec && playheadSec < c.endSec
    );
    if (playing && atPlayhead) return atPlayhead;
    if (selectedClipId) {
      const found = renderedClips.find((c) => c.clip.id === selectedClipId);
      if (found) return found;
    }
    return atPlayhead ?? renderedClips[0] ?? null;
  }, [renderedClips, selectedClipId, playheadSec, playing]);

  const activeSubtitle = useMemo(() => {
    const atPlayhead = subtitleCues.find(
      (s) => playheadSec >= s.startSec && playheadSec < s.endSec
    );
    if (atPlayhead) return atPlayhead;
    if (activeClip?.clip.shotId) {
      return subtitleCues.find((s) => s.shotId === activeClip.clip.shotId) ?? null;
    }
    return null;
  }, [subtitleCues, playheadSec, activeClip]);

  // V1 Editing Actions
  const handleSplitClipAtSec = useCallback(
    (clipId: string, timelineSec: number) => {
      if (tracksState.v1.locked) return;
      const result = splitVideoClipAtSec(videoClips, clipId, timelineSec);
      if (!result) return;
      commitClipsChange(() => result.nextClips);
      setSelectedClipId(result.rightClipId);
    },
    [tracksState.v1.locked, videoClips, commitClipsChange]
  );

  const handleSplitAtPlayhead = useCallback(() => {
    if (tracksState.v1.locked) return;
    const target =
      renderedClips.find((c) => playheadSec > c.startSec && playheadSec < c.endSec) ?? activeClip;
    if (!target) return;
    handleSplitClipAtSec(target.clip.id, playheadSec);
  }, [tracksState.v1.locked, renderedClips, playheadSec, activeClip, handleSplitClipAtSec]);

  const handleTrimClipEdgeLive = useCallback(
    (clipId: string, edge: 'in' | 'out', deltaSourceMs: number) => {
      if (tracksState.v1.locked) return;
      setVideoClips((prev) => {
        if (!trimSnapshotRef.current) {
          trimSnapshotRef.current = prev;
        }
        return trimVideoClipEdge(prev, clipId, edge, deltaSourceMs);
      });
    },
    [tracksState.v1.locked]
  );

  const handleTrimClipCommit = useCallback(() => {
    const snapshot = trimSnapshotRef.current;
    trimSnapshotRef.current = null;
    if (!snapshot) return;
    setVideoClips((current) => {
      setHistoryPast((past) => [...past.slice(-(MAX_UNDO_STEPS - 1)), snapshot]);
      setHistoryFuture([]);
      persistTimeline(current, tracksState);
      return current;
    });
  }, [persistTimeline, tracksState]);

  const handleReorderClip = useCallback(
    (clipId: string, targetIndex: number) => {
      if (tracksState.v1.locked) return;
      commitClipsChange((prev) => reorderVideoClips(prev, clipId, targetIndex));
    },
    [tracksState.v1.locked, commitClipsChange]
  );

  const handleDeleteSelectedClip = useCallback(() => {
    if (tracksState.v1.locked || !activeClip) return;
    const targetId = activeClip.clip.id;
    commitClipsChange((prev) => prev.filter((c) => c.id !== targetId));
    setSelectedClipId(null);
  }, [tracksState.v1.locked, activeClip, commitClipsChange]);

  const handleAppendShotToTimeline = useCallback(
    (shot: ShotRecord) => {
      if (tracksState.v1.locked) return;
      const newClip = createVideoClipFromShot(shot, Date.now().toString(36));
      commitClipsChange((prev) => [...prev, newClip]);
      setSelectedClipId(newClip.id);
    },
    [tracksState.v1.locked, commitClipsChange]
  );

  const handleSyncMissingShots = useCallback(() => {
    if (tracksState.v1.locked) return;
    const existingShotIds = new Set(videoClips.map((c) => c.shotId).filter(Boolean));
    const missing = shots.filter((s) => !existingShotIds.has(s.id));
    if (missing.length === 0) {
      setGlobalToast({
        tone: 'ok',
        text: isZh ? '所有分镜均已在时间线中' : 'All storyboard shots are already on timeline',
      });
      return;
    }
    const appended = missing.map((s) => createVideoClipFromShot(s));
    commitClipsChange((prev) => [...prev, ...appended]);
    setGlobalToast({
      tone: 'ok',
      text: isZh
        ? `已同步 ${missing.length} 个新分镜至 V1 轨道`
        : `Appended ${missing.length} new shots to V1`,
    });
  }, [tracksState.v1.locked, videoClips, shots, commitClipsChange, setGlobalToast, isZh]);

  const handleUpdateClip = useCallback(
    (clipId: string, patch: Partial<TimelineVideoClip>) => {
      if (tracksState.v1.locked) return;
      commitClipsChange((prev) =>
        prev.map((c) => (c.id === clipId ? { ...c, ...patch } : c))
      );
    },
    [tracksState.v1.locked, commitClipsChange]
  );

  const handleResetClip = useCallback(
    (clipId: string) => {
      if (tracksState.v1.locked) return;
      commitClipsChange((prev) =>
        prev.map((c) =>
          c.id === clipId
            ? {
                ...c,
                trimInMs: 0,
                trimOutMs: c.sourceDurationMs,
                speed: 1,
                zoom: 1,
                opacity: 1,
                volume: 1,
                transitionIn: { type: 'none', durationMs: 500 },
                transitionOut: { type: 'none', durationMs: 500 },
              }
            : c
        )
      );
    },
    [tracksState.v1.locked, commitClipsChange]
  );

  const handleApplyTransition = useCallback(
    (edge: 'in' | 'out', type: VideoTransitionType, durationMs: number) => {
      if (tracksState.v1.locked || !activeClip) return;
      commitClipsChange((prev) =>
        updateVideoClipTransition(prev, activeClip.clip.id, edge, type, durationMs)
      );
    },
    [tracksState.v1.locked, activeClip, commitClipsChange]
  );

  // Fetch takes for active shot so Monitor can play real proxy/master video if present
  const activeShotId = activeClip?.clip.shotId ?? null;
  useEffect(() => {
    if (!activeShotId || takesByShot[activeShotId]) return;
    const bridge = window.airDirector;
    if (!bridge?.listTakesByShot) return;
    let cancelled = false;
    void bridge
      .listTakesByShot(activeShotId)
      .then((list) => {
        if (!cancelled) {
          setTakesByShot((prev) => ({ ...prev, [activeShotId]: list }));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeShotId, takesByShot]);

  const activeVideoUrl = useMemo(() => {
    if (!activeClip || !activeProject) return null;
    if (activeClip.clip.mediaRelPath) {
      return buildProjectMediaUrl(activeProject.projectId, activeClip.clip.mediaRelPath);
    }
    const shotId = activeClip.clip.shotId;
    if (!shotId) return null;
    const takes = takesByShot[shotId];
    if (!takes || takes.length === 0) return null;
    const approvedTakeId = activeClip.shot?.approvedTakeId;
    const chosen =
      (approvedTakeId
        ? takes.find((t) => t.id === approvedTakeId && !t.isPruned)
        : undefined) ?? takes.find((t) => !t.isPruned);
    if (!chosen) return null;
    return buildProjectMediaUrl(activeProject.projectId, chosen.proxyRelPath || chosen.fileRelPath);
  }, [activeClip, activeProject, takesByShot]);

  // Playhead animation loop
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number): void => {
      const dt = (now - last) / 1000;
      last = now;
      setPlayheadSec((prev) => {
        const next = prev + dt;
        if (next >= totalDurationSec) {
          if (loop) return 0;
          setPlaying(false);
          return totalDurationSec;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, loop, totalDurationSec]);

  // DaVinci-style keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      // Cmd/Ctrl shortcuts
      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && e.shiftKey) {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (key === 'z') {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (key === 'b') {
          e.preventDefault();
          handleSplitAtPlayhead();
          return;
        }
        return;
      }

      if (e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setPlayheadSec((p) => Math.max(0, p - 1 / fps));
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setPlayheadSec((p) => Math.min(totalDurationSec, p + 1 / fps));
      } else if (e.code === 'Home') {
        e.preventDefault();
        setPlayheadSec(0);
      } else if (e.code === 'End') {
        e.preventDefault();
        setPlayheadSec(totalDurationSec);
      } else if (e.code === 'Delete' || e.code === 'Backspace') {
        e.preventDefault();
        handleDeleteSelectedClip();
      } else if (e.key === 'a' || e.key === 'A') {
        setTool('select');
      } else if (e.key === 't' || e.key === 'T') {
        setTool('trim');
      } else if (e.key === 'b' || e.key === 'B') {
        setTool('razor');
      } else if (e.key === 'n' || e.key === 'N') {
        setSnap((s) => !s);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    fps,
    totalDurationSec,
    handleUndo,
    handleRedo,
    handleSplitAtPlayhead,
    handleDeleteSelectedClip,
  ]);

  // Compute adaptive panel dimensions clamped to current window size
  const {
    effectiveLeftCollapsed,
    effectiveLeftWidth,
    effectiveRightOpen,
    effectiveRightWidth,
    showCompactVu,
    timelineHeightPx,
  } = useMemo(() => {
    const W = workspaceSize.width;
    const H = workspaceSize.height;

    const autoCollapseLeft = W < LAYOUT_LIMITS.autoCollapseLeftBreakpoint;
    const leftCollapsed = sidebarCollapsed || autoCollapseLeft;

    const autoHideRight = W < LAYOUT_LIMITS.autoCollapseRightBreakpoint;
    const rightOpen = layoutPrefs.rightOpen && !autoHideRight;
    const showVu = !rightOpen && W >= 720;

    const leftBase = leftCollapsed ? LAYOUT_LIMITS.collapsedRailWidth : layoutPrefs.leftWidth;
    const rightBase = rightOpen
      ? layoutPrefs.rightWidth
      : showVu
        ? LAYOUT_LIMITS.compactVuWidth
        : 0;

    let finalLeftW = leftBase;
    let finalRightW = rightBase;

    const maxSideTotal = Math.max(0, W - LAYOUT_LIMITS.minCenterWidth - 16);
    if (!leftCollapsed && rightOpen && finalLeftW + finalRightW > maxSideTotal) {
      const scale = maxSideTotal / (finalLeftW + finalRightW);
      finalLeftW = Math.max(LAYOUT_LIMITS.minLeftWidth, Math.floor(finalLeftW * scale));
      finalRightW = Math.max(LAYOUT_LIMITS.minRightWidth, Math.floor(finalRightW * scale));
    } else if (!leftCollapsed && !rightOpen && finalLeftW + finalRightW > maxSideTotal) {
      finalLeftW = Math.max(LAYOUT_LIMITS.minLeftWidth, maxSideTotal - finalRightW);
    }

    const splitterH = 5;
    const maxTimelineH = Math.max(
      LAYOUT_LIMITS.minTimelineHeight,
      H - LAYOUT_LIMITS.minTopHeight - splitterH
    );
    const desiredTimelineH = Math.round(H * layoutPrefs.timelineRatio);
    const timelineH = clamp(desiredTimelineH, LAYOUT_LIMITS.minTimelineHeight, maxTimelineH);

    return {
      effectiveLeftCollapsed: leftCollapsed,
      effectiveLeftWidth: finalLeftW,
      effectiveRightOpen: rightOpen,
      effectiveRightWidth: finalRightW,
      showCompactVu: showVu,
      timelineHeightPx: timelineH,
    };
  }, [workspaceSize, sidebarCollapsed, layoutPrefs]);

  // Drag handlers for resizable splitters
  const startDragLeft = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = effectiveLeftWidth;
      setDraggingHandle('left');
      const onMove = (ev: MouseEvent): void => {
        const maxAllowed = Math.min(
          LAYOUT_LIMITS.maxLeftWidth,
          workspaceSize.width -
            LAYOUT_LIMITS.minCenterWidth -
            (effectiveRightOpen
              ? effectiveRightWidth
              : showCompactVu
                ? LAYOUT_LIMITS.compactVuWidth
                : 0) -
            16
        );
        const nextW = clamp(startW + (ev.clientX - startX), LAYOUT_LIMITS.minLeftWidth, maxAllowed);
        setLayoutPrefs((prev) => ({ ...prev, leftWidth: Math.round(nextW) }));
      };
      const onUp = (): void => {
        setDraggingHandle(null);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [effectiveLeftWidth, effectiveRightOpen, effectiveRightWidth, showCompactVu, workspaceSize.width]
  );

  const startDragRight = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = effectiveRightWidth;
      setDraggingHandle('right');
      const onMove = (ev: MouseEvent): void => {
        const maxAllowed = Math.min(
          LAYOUT_LIMITS.maxRightWidth,
          workspaceSize.width - LAYOUT_LIMITS.minCenterWidth - effectiveLeftWidth - 16
        );
        const nextW = clamp(
          startW - (ev.clientX - startX),
          LAYOUT_LIMITS.minRightWidth,
          maxAllowed
        );
        setLayoutPrefs((prev) => ({ ...prev, rightWidth: Math.round(nextW) }));
      };
      const onUp = (): void => {
        setDraggingHandle(null);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [effectiveRightWidth, effectiveLeftWidth, workspaceSize.width]
  );

  const startDragTimeline = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startY = e.clientY;
      const startH = timelineHeightPx;
      setDraggingHandle('timeline');
      const onMove = (ev: MouseEvent): void => {
        const deltaY = startY - ev.clientY;
        const nextH = clamp(
          startH + deltaY,
          LAYOUT_LIMITS.minTimelineHeight,
          Math.max(
            LAYOUT_LIMITS.minTimelineHeight,
            workspaceSize.height - LAYOUT_LIMITS.minTopHeight - 5
          )
        );
        const ratio = clamp(
          nextH / Math.max(1, workspaceSize.height),
          LAYOUT_LIMITS.minTimelineRatio,
          LAYOUT_LIMITS.maxTimelineRatio
        );
        setLayoutPrefs((prev) => ({ ...prev, timelineRatio: Number(ratio.toFixed(4)) }));
      };
      const onUp = (): void => {
        setDraggingHandle(null);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [timelineHeightPx, workspaceSize.height]
  );

  const handleToggleTrackFlag = useCallback(
    (track: TrackId, flag: 'muted' | 'solo' | 'locked') => {
      setTracksState((prev) => {
        const next = {
          ...prev,
          [track]: { ...prev[track], [flag]: !prev[track][flag] },
        };
        persistTimeline(videoClips, next);
        return next;
      });
    },
    [persistTimeline, videoClips]
  );

  const handleResetLayout = useCallback(() => {
    setLayoutPrefs(DEFAULT_LAYOUT_PREFS);
    setSidebarCollapsed(false);
  }, [setSidebarCollapsed]);

  const allAudioMuted = tracksState.a1.muted && tracksState.a2.muted && tracksState.a3.muted;

  return (
    <div
      className={`flex h-full min-h-0 flex-col overflow-hidden ${
        draggingHandle === 'timeline'
          ? 'cursor-row-resize select-none'
          : draggingHandle
            ? 'cursor-col-resize select-none'
            : ''
      }`}
    >
      <PageHeroHeader
        themeKey="assembly"
        icon={<Film className="h-4.5 w-4.5" />}
        title={isZh ? '剪辑' : 'Edit'}
        subtitle={
          activeClip
            ? `${activeClip.chapterCode} · ${
                activeClip.shot
                  ? `Shot ${String(activeClip.shot.shotNo).padStart(3, '0')}`
                  : `#${activeClip.index + 1}`
              } · ${activeClip.clip.title}${
                saveState === 'saving'
                  ? isZh
                    ? ' · 保存中...'
                    : ' · Saving...'
                  : saveState === 'saved'
                    ? isZh
                      ? ' · 已保存'
                      : ' · Saved'
                    : ''
              }`
            : isZh
              ? '全片粗剪、配音配乐与字幕工作台'
              : 'Master Edit, Audio & Subtitle Workspace'
        }
        actions={
          <>
            <HeroActionButton onClick={handleSyncMissingShots}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{isZh ? '同步分镜' : 'Sync Shots'}</span>
            </HeroActionButton>
            <HeroActionButton onClick={handleResetLayout}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{isZh ? '重置布局' : 'Reset Layout'}</span>
            </HeroActionButton>
            {!effectiveRightOpen && (
              <HeroActionButton
                onClick={() => setLayoutPrefs((prev) => ({ ...prev, rightOpen: true }))}
              >
                <PanelRightOpen className="h-3.5 w-3.5" />
                <span>{isZh ? '检查器' : 'Inspector'}</span>
              </HeroActionButton>
            )}
            <HeroActionButton variant="primary" onClick={() => setActiveRoute('deliver')}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{isZh ? '前往交付' : 'Go to Deliver'}</span>
            </HeroActionButton>
          </>
        }
      />

      {/* Adaptive Split-Pane Workspace Container */}
      <div ref={workspaceRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Upper Workspace */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 1. Left Dock */}
          {effectiveLeftCollapsed ? (
            <aside
              className="flex w-10 shrink-0 flex-col items-center gap-3 border-r py-2.5 select-none"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                title={isZh ? '展开媒体与工具箱' : 'Expand Media & Tools'}
                aria-label={isZh ? '展开媒体与工具箱' : 'Expand Media & Tools'}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#1d222e] text-slate-300 transition hover:border-blue-500/40 hover:bg-blue-500/15 hover:text-blue-300"
              >
                <PanelLeftOpen className="h-3.5 w-3.5" />
              </button>
              <span
                className="select-none text-[10px] font-medium tracking-widest text-slate-500"
                style={{ writingMode: 'vertical-rl' }}
              >
                {isZh ? '媒体与工具箱' : 'MEDIA & TOOLS'}
              </span>
            </aside>
          ) : (
            <>
              <MediaToolboxPanel
                isZh={isZh}
                fps={fps}
                widthPx={effectiveLeftWidth}
                activeTab={leftTab}
                onTabChange={setLeftTab}
                onCollapse={toggleSidebar}
                shots={shots}
                clips={renderedClips}
                subtitleCues={subtitleCues}
                activeClip={activeClip}
                chapterCodeById={chapterCodeById}
                onSelectShot={(shotId, jumpToStartSec) => {
                  setSelectedShotId(shotId);
                  const match = renderedClips.find((c) => c.clip.shotId === shotId);
                  if (match) setSelectedClipId(match.clip.id);
                  if (typeof jumpToStartSec === 'number') setPlayheadSec(jumpToStartSec);
                }}
                onAppendShotToTimeline={handleAppendShotToTimeline}
                onApplyTransition={handleApplyTransition}
                onGoToShoot={() => setActiveRoute('shoot')}
                onJumpToTime={(sec) => setPlayheadSec(sec)}
              />
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={isZh ? '调整左侧面板宽度' : 'Resize Left Panel'}
                onMouseDown={startDragLeft}
                onDoubleClick={() =>
                  setLayoutPrefs((prev) => ({ ...prev, leftWidth: DEFAULT_LAYOUT_PREFS.leftWidth }))
                }
                className={`group relative z-10 w-[5px] shrink-0 cursor-col-resize transition-colors ${
                  draggingHandle === 'left'
                    ? 'bg-blue-500/60'
                    : 'bg-transparent hover:bg-blue-500/35'
                }`}
              />
            </>
          )}

          {/* 2. Center Stage */}
          <ProgramMonitor
            isZh={isZh}
            fps={fps}
            aspectRatio={aspectRatio}
            resolutionLabel={resolutionLabel}
            projectTitle={activeProject?.title ?? (isZh ? '时间线预览' : 'Timeline Preview')}
            activeClip={activeClip}
            activeVideoUrl={activeVideoUrl}
            activeSubtitle={activeSubtitle}
            subtitlesMuted={tracksState.s1.muted}
            videoMuted={tracksState.v1.muted}
            playheadSec={playheadSec}
            totalDurationSec={totalDurationSec}
            playing={playing}
            loop={loop}
            volume={volume}
            rightOpen={effectiveRightOpen}
            canUndo={historyPast.length > 0}
            canRedo={historyFuture.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onToggleRight={() =>
              setLayoutPrefs((prev) => ({ ...prev, rightOpen: !prev.rightOpen }))
            }
            onTogglePlay={() => setPlaying((p) => !p)}
            onToggleLoop={() => setLoop((l) => !l)}
            onSeek={(sec) => setPlayheadSec(sec)}
            onVolumeChange={setVolume}
          />

          {/* 3. Right Dock */}
          {effectiveRightOpen ? (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={isZh ? '调整右侧检查器宽度' : 'Resize Right Inspector'}
                onMouseDown={startDragRight}
                onDoubleClick={() =>
                  setLayoutPrefs((prev) => ({
                    ...prev,
                    rightWidth: DEFAULT_LAYOUT_PREFS.rightWidth,
                  }))
                }
                className={`group relative z-10 w-[5px] shrink-0 cursor-col-resize transition-colors ${
                  draggingHandle === 'right'
                    ? 'bg-blue-500/60'
                    : 'bg-transparent hover:bg-blue-500/35'
                }`}
              />
              <InspectorMixerPanel
                isZh={isZh}
                fps={fps}
                widthPx={effectiveRightWidth}
                activeTab={rightTab}
                onTabChange={setRightTab}
                onCollapse={() => setLayoutPrefs((prev) => ({ ...prev, rightOpen: false }))}
                activeClip={activeClip}
                activeSubtitle={activeSubtitle}
                playing={playing}
                playheadSec={playheadSec}
                masterVolume={volume}
                onMasterVolumeChange={setVolume}
                tracksState={tracksState}
                onToggleTrackMute={(track) => handleToggleTrackFlag(track, 'muted')}
                onUpdateClip={handleUpdateClip}
                onResetClip={handleResetClip}
              />
            </>
          ) : (
            showCompactVu && (
              <CompactMasterVuStrip
                playing={playing}
                playheadSec={playheadSec}
                volume={volume}
                muted={allAudioMuted}
              />
            )
          )}
        </div>

        {/* Horizontal Resizer */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={isZh ? '调整时间线高度' : 'Resize Timeline Height'}
          onMouseDown={startDragTimeline}
          onDoubleClick={() =>
            setLayoutPrefs((prev) => ({
              ...prev,
              timelineRatio: DEFAULT_LAYOUT_PREFS.timelineRatio,
            }))
          }
          className={`relative z-10 flex h-[5px] shrink-0 cursor-row-resize items-center justify-center border-y transition-colors ${
            draggingHandle === 'timeline'
              ? 'border-blue-500/70 bg-blue-500/45'
              : 'border-white/8 bg-[#12151c] hover:bg-blue-500/30'
          }`}
        >
          <div className="h-[2px] w-10 rounded-full bg-white/15" />
        </div>

        {/* Lower Workspace: Multi-Track Adaptive Timeline */}
        <TimelinePanel
          isZh={isZh}
          fps={fps}
          heightPx={timelineHeightPx}
          chapters={chapters}
          clips={renderedClips}
          subtitleCues={subtitleCues}
          chapterCodeById={chapterCodeById}
          activeClip={activeClip}
          playheadSec={playheadSec}
          totalDurationSec={totalDurationSec}
          tool={tool}
          snap={snap}
          linked={linked}
          zoom={zoom}
          tracksState={tracksState}
          onToolChange={setTool}
          onToggleSnap={() => setSnap((s) => !s)}
          onToggleLinked={() => setLinked((l) => !l)}
          onZoomChange={setZoom}
          onSeek={(sec) => setPlayheadSec(sec)}
          onSelectClip={(clipId, startSec) => {
            setSelectedClipId(clipId);
            const found = renderedClips.find((c) => c.clip.id === clipId);
            if (found?.clip.shotId) setSelectedShotId(found.clip.shotId);
            setPlayheadSec(startSec);
          }}
          onSplitClipAtSec={handleSplitClipAtSec}
          onSplitAtPlayhead={handleSplitAtPlayhead}
          onTrimClipEdgeLive={handleTrimClipEdgeLive}
          onTrimClipCommit={handleTrimClipCommit}
          onReorderClip={handleReorderClip}
          onDeleteSelectedClip={handleDeleteSelectedClip}
          onToggleTrackFlag={handleToggleTrackFlag}
          onQuickOpenLeftTab={(tab) => {
            setSidebarCollapsed(false);
            setLeftTab(tab);
          }}
        />
      </div>
    </div>
  );
}

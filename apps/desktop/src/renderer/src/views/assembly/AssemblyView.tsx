import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Film, PanelLeftOpen, PanelRightOpen, RotateCcw } from 'lucide-react';
import type { TakeRecord } from '@airdirector/shared';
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
  clamp,
  DEFAULT_LAYOUT_PREFS,
  INITIAL_TRACKS_STATE,
  LAYOUT_LIMITS,
  loadEditLayoutPrefs,
  saveEditLayoutPrefs,
  type EditLayoutPrefs,
  type EditTool,
  type LeftDockTab,
  type RightDockTab,
  type SubtitleCue,
  type TimelineClip,
  type TrackId,
  type TracksStateMap,
} from './types';

export function AssemblyView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const setSidebarCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const shots = useAppStore((s) => s.shots);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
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

  // Transport & Timeline state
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

  // Persist user layout prefs
  useEffect(() => {
    saveEditLayoutPrefs(layoutPrefs);
  }, [layoutPrefs]);

  const preset = activeProject?.preset ?? 'film';
  const groupUnit = preset === 'film' ? 'SC' : preset === 'tutorial' ? 'SEC' : 'SEG';
  const chapterCodeById = useMemo(
    () =>
      new Map(
        chapters.map((c, idx) => [c.id, `${groupUnit}${String(idx + 1).padStart(2, '0')}`])
      ),
    [chapters, groupUnit]
  );

  // Build ordered timeline clips from real shots
  const clips: TimelineClip[] = useMemo(() => {
    let cursor = 0;
    return shots.map((shot) => {
      const chCode = chapterCodeById.get(shot.chapterId);
      const dur = shot.brief?.durationSec ?? 5;
      const clip: TimelineClip = {
        shot,
        startSec: cursor,
        durationSec: dur,
        endSec: cursor + dur,
        chapterCode: chCode ?? groupUnit,
      };
      cursor += dur;
      return clip;
    });
  }, [shots, chapterCodeById, groupUnit]);

  const subtitleCues: SubtitleCue[] = useMemo(
    () =>
      clips
        .filter((c) => Boolean(c.shot.brief?.dialogue?.trim()))
        .map((c) => ({
          id: `${c.shot.id}-sub`,
          shotId: c.shot.id,
          startSec: c.startSec,
          endSec: c.endSec,
          text: c.shot.brief?.dialogue?.trim() ?? '',
          chapterCode: c.chapterCode,
          shotNo: c.shot.shotNo,
        })),
    [clips]
  );

  const totalDurationSec = clips.length > 0 ? clips[clips.length - 1].endSec : 30;

  const activeClip = useMemo(() => {
    const atPlayhead = clips.find((c) => playheadSec >= c.startSec && playheadSec < c.endSec);
    if (playing && atPlayhead) return atPlayhead;
    if (selectedShotId) {
      const found = clips.find((c) => c.shot.id === selectedShotId);
      if (found) return found;
    }
    return atPlayhead ?? clips[0] ?? null;
  }, [clips, selectedShotId, playheadSec, playing]);

  const activeSubtitle = useMemo(() => {
    const atPlayhead = subtitleCues.find(
      (s) => playheadSec >= s.startSec && playheadSec < s.endSec
    );
    if (atPlayhead) return atPlayhead;
    if (activeClip) {
      return subtitleCues.find((s) => s.shotId === activeClip.shot.id) ?? null;
    }
    return null;
  }, [subtitleCues, playheadSec, activeClip]);

  // Fetch takes for active shot so Monitor can play real proxy/master video if present
  const activeShotId = activeClip?.shot.id ?? null;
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
    const takes = takesByShot[activeClip.shot.id];
    if (!takes || takes.length === 0) return null;
    const chosen =
      (activeClip.shot.approvedTakeId
        ? takes.find((t) => t.id === activeClip.shot.approvedTakeId && !t.isPruned)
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
      if (e.metaKey || e.ctrlKey || e.altKey) return;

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
  }, [fps, totalDurationSec]);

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

    // Reserve minimum center width so ProgramMonitor never crushes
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

    // Clamp timeline height proportionally to current window height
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
            (effectiveRightOpen ? effectiveRightWidth : showCompactVu ? LAYOUT_LIMITS.compactVuWidth : 0) -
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
        const nextW = clamp(startW - (ev.clientX - startX), LAYOUT_LIMITS.minRightWidth, maxAllowed);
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
          Math.max(LAYOUT_LIMITS.minTimelineHeight, workspaceSize.height - LAYOUT_LIMITS.minTopHeight - 5)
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
      setTracksState((prev) => ({
        ...prev,
        [track]: { ...prev[track], [flag]: !prev[track][flag] },
      }));
    },
    []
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
            ? `${activeClip.chapterCode} · Shot ${String(activeClip.shot.shotNo).padStart(3, '0')}${activeClip.shot.title ? ` · ${activeClip.shot.title}` : ''}`
            : isZh
              ? '全片粗剪、配音配乐与字幕工作台'
              : 'Master Edit, Audio & Subtitle Workspace'
        }
        actions={
          <>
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
        {/* Upper Workspace: Left Toolbox | Splitter | Center Program Monitor | Splitter | Right Inspector/Mixer */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 1. Left Dock: Media / Audio / Subtitles / Effects */}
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
                clips={clips}
                subtitleCues={subtitleCues}
                activeClip={activeClip}
                chapterCodeById={chapterCodeById}
                onSelectShot={(shotId, jumpToStartSec) => {
                  setSelectedShotId(shotId);
                  if (typeof jumpToStartSec === 'number') setPlayheadSec(jumpToStartSec);
                }}
                onGoToShoot={() => setActiveRoute('shoot')}
                onJumpToTime={(sec) => setPlayheadSec(sec)}
              />
              {/* Vertical Resizer: Left <-> Center */}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={isZh ? '调整左侧面板宽度' : 'Resize Left Panel'}
                onMouseDown={startDragLeft}
                onDoubleClick={() =>
                  setLayoutPrefs((prev) => ({ ...prev, leftWidth: DEFAULT_LAYOUT_PREFS.leftWidth }))
                }
                className={`group relative z-10 w-[5px] shrink-0 cursor-col-resize transition-colors ${
                  draggingHandle === 'left' ? 'bg-blue-500/60' : 'bg-transparent hover:bg-blue-500/35'
                }`}
              />
            </>
          )}

          {/* 2. Center Stage: Adaptive Program Monitor */}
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
            onToggleRight={() =>
              setLayoutPrefs((prev) => ({ ...prev, rightOpen: !prev.rightOpen }))
            }
            onTogglePlay={() => setPlaying((p) => !p)}
            onToggleLoop={() => setLoop((l) => !l)}
            onSeek={(sec) => setPlayheadSec(sec)}
            onVolumeChange={setVolume}
          />

          {/* 3. Right Dock: Inspector / Mixer OR Compact Master VU Strip */}
          {effectiveRightOpen ? (
            <>
              {/* Vertical Resizer: Center <-> Right */}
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

        {/* Horizontal Resizer: Upper Workspace <-> Lower Timeline */}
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
          clips={clips}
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
          onSelectClip={(shotId, startSec) => {
            setSelectedShotId(shotId);
            setPlayheadSec(startSec);
          }}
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

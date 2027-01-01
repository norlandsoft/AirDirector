import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Film,
  PanelLeftOpen,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  DEFAULT_CLIP_COLOR_GRADE,
  type AsrSegmentRecord,
  type AudioTrackKind,
  type ShotRecord,
  type SubtitleStyle,
  type TakeRecord,
  type TimelineAspectRatio,
  type TimelineAudioClip,
  type TimelineOverlayClip,
  type TimelineSubtitleCue,
  type TimelineVideoClip,
  type VideoTransitionType,
} from '@airdirector/shared';
import {
  HeroActionButton,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { PanelSplitter } from '../../components/PanelSplitter';
import { useAppStore } from '../../stores/useAppStore';
import { CompactMasterVuStrip, InspectorMixerPanel } from './InspectorMixerPanel';
import { MediaToolboxPanel, type AudioBinItem, type LocalMediaBinItem } from './MediaToolboxPanel';
import { ProgramMonitor } from './ProgramMonitor';
import { TimelinePanel } from './TimelinePanel';
import {
  buildAudioMediaUrl,
  buildProjectMediaUrl,
  buildRenderedVideoClips,
  clamp,
  computeAudioClipGain,
  createVideoClipFromShot,
  DEFAULT_LAYOUT_PREFS,
  DEFAULT_SUBTITLE_STYLE,
  INITIAL_TRACKS_STATE,
  LAYOUT_LIMITS,
  loadEditLayoutPrefs,
  moveAudioClipMs,
  moveSubtitleCueMs,
  parseSrtText,
  reorderVideoClips,
  saveEditLayoutPrefs,
  serializeSrtText,
  splitAudioClipAtSec,
  splitSubtitleCueAtSec,
  splitVideoClipAtSec,
  trimAudioClipEdgeMs,
  trimSubtitleCueEdgeMs,
  trimVideoClipEdge,
  type EditLayoutPrefs,
  type EditTool,
  type LeftDockTab,
  type RightDockTab,
  type TrackId,
  type TracksStateMap,
} from './types';

interface TimelineHistorySnapshot {
  videoClips: TimelineVideoClip[];
  audioClips: TimelineAudioClip[];
  subtitles: TimelineSubtitleCue[];
}

const MAX_UNDO_STEPS = 50;

export function AssemblyView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const setSidebarCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const shots = useAppStore((s) => s.shots);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);
  const isZh = language === 'zh';

  const fps = activeProject?.videoSpec.fps ?? 24;
  const [timelineAspectRatio, setTimelineAspectRatio] = useState<TimelineAspectRatio>('16:9');
  const [overlayClips, setOverlayClips] = useState<TimelineOverlayClip[]>([]);
  const [lutOptions, setLutOptions] = useState<
    Array<{ label: string; relPath: string; source: 'project' | 'library' }>
  >([]);
  const [autoColorMatching, setAutoColorMatching] = useState(false);
  const [waveformsByKey, setWaveformsByKey] = useState<Record<string, number[]>>({});

  const aspectRatio =
    timelineAspectRatio === '9:16'
      ? 9 / 16
      : timelineAspectRatio === '1:1'
        ? 1
        : activeProject && activeProject.videoSpec.height > 0
          ? activeProject.videoSpec.width / activeProject.videoSpec.height
          : 16 / 9;
  const resolutionLabel =
    timelineAspectRatio === '9:16'
      ? `1080×1920 · ${fps}fps`
      : timelineAspectRatio === '1:1'
        ? `1080×1080 · ${fps}fps`
        : activeProject
          ? `${activeProject.videoSpec.width}×${activeProject.videoSpec.height} · ${fps}fps`
          : `1920×1080 · ${fps}fps`;

  // Adaptive workspace measurement
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [workspaceSize, setWorkspaceSize] = useState({ width: 1280, height: 720 });
  const [layoutPrefs, setLayoutPrefs] = useState<EditLayoutPrefs>(loadEditLayoutPrefs);
  const [draggingHandle, setDraggingHandle] = useState<'left' | 'right' | 'timeline' | null>(null);

  // Panel tabs
  const [leftTab, setLeftTab] = useState<LeftDockTab>('media');
  const [rightTab, setRightTab] = useState<RightDockTab>('video');

  // Persistent V1 Video + A1/A2/A3 Audio + S1 Subtitles + Unified Undo/Redo stacks
  const [videoClips, setVideoClips] = useState<TimelineVideoClip[]>([]);
  const [audioClips, setAudioClips] = useState<TimelineAudioClip[]>([]);
  const [subtitles, setSubtitles] = useState<TimelineSubtitleCue[]>([]);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedTransitionClipId, setSelectedTransitionClipId] = useState<string | null>(null);
  const [selectedAudioClipId, setSelectedAudioClipId] = useState<string | null>(null);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string | null>(null);
  const [scrollToClipSeq, setScrollToClipSeq] = useState(0);
  const [scrollToShotSeq, setScrollToShotSeq] = useState(0);
  const [historyPast, setHistoryPast] = useState<TimelineHistorySnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<TimelineHistorySnapshot[]>([]);
  const [timelineHydrated, setTimelineHydrated] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const trimSnapshotRef = useRef<TimelineHistorySnapshot | null>(null);
  const audioPlayersRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialSeedDoneRef = useRef(false);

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
    initialSeedDoneRef.current = false;
    setTimelineHydrated(false);
    setHistoryPast([]);
    setHistoryFuture([]);

    const hydrate = async (): Promise<void> => {
      const bridge = window.airDirector;
      const saved = bridge?.getEditTimeline ? await bridge.getEditTimeline().catch(() => null) : null;
      if (cancelled) return;

      if (saved) {
        initialSeedDoneRef.current = true;
        setVideoClips(saved.videoClips);
        setOverlayClips(saved.overlayClips ?? []);
        setTimelineAspectRatio(saved.aspectRatio ?? '16:9');
        setAudioClips(saved.audioClips);
        setSubtitles(saved.subtitles);
        setSubtitleStyle(saved.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE);
        setSelectedClipId(saved.videoClips[0]?.id ?? null);
        setSelectedAudioClipId(null);
        setSelectedSubtitleId(null);
        setTracksState({
          v1: { ...saved.tracks.v1 },
          v2: { ...(saved.tracks.v2 ?? INITIAL_TRACKS_STATE.v2) },
          a1: { ...saved.tracks.a1 },
          a2: { ...saved.tracks.a2 },
          a3: { ...saved.tracks.a3 },
          a4: { ...(saved.tracks.a4 ?? INITIAL_TRACKS_STATE.a4) },
          s1: { ...saved.tracks.s1 },
        });
      } else {
        const seeded = shots.map((s) => createVideoClipFromShot(s));
        if (seeded.length > 0) {
          initialSeedDoneRef.current = true;
        }
        let cursorMs = 0;
        const seededSubs: TimelineSubtitleCue[] = [];
        for (const s of shots) {
          const durMs = Math.max(200, Math.round((s.brief?.durationSec ?? 5) * 1000));
          const text = s.brief?.dialogue?.trim();
          if (text) {
            seededSubs.push({
              id: `sub-${s.id}`,
              shotId: s.id,
              startMs: cursorMs,
              endMs: cursorMs + durMs,
              text,
            });
          }
          cursorMs += durMs;
        }
        setVideoClips(seeded);
        setAudioClips([]);
        setSubtitles(seededSubs);
        setSubtitleStyle(DEFAULT_SUBTITLE_STYLE);
        setSelectedClipId(seeded[0]?.id ?? null);
        setSelectedAudioClipId(null);
        setSelectedSubtitleId(null);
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

  // If project had no saved timeline at mount and shots arrive later (e.g. after storyboard import), seed once
  useEffect(() => {
    if (initialSeedDoneRef.current || !timelineHydrated || videoClips.length > 0 || shots.length === 0) {
      return;
    }
    initialSeedDoneRef.current = true;
    const seeded = shots.map((s) => createVideoClipFromShot(s));
    setVideoClips(seeded);
    setSelectedClipId(seeded[0]?.id ?? null);
  }, [timelineHydrated, videoClips.length, shots]);

  // Debounced auto-save to `03_edit/timeline.json`
  const persistTimeline = useCallback(
    (
      nextVideoClips: TimelineVideoClip[],
      nextAudioClips: TimelineAudioClip[],
      nextSubtitles: TimelineSubtitleCue[],
      nextSubtitleStyle: SubtitleStyle,
      nextTracks: TracksStateMap
    ) => {
      if (!timelineHydrated || !projectId || !window.airDirector?.saveEditTimeline) return;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      setSaveState('saving');
      saveTimerRef.current = setTimeout(() => {
        void window.airDirector
          .saveEditTimeline({
            schemaVersion: '1.0',
            fps,
            aspectRatio: timelineAspectRatio,
            videoClips: nextVideoClips,
            overlayClips,
            audioClips: nextAudioClips,
            subtitles: nextSubtitles,
            subtitleStyle: nextSubtitleStyle,
            tracks: nextTracks,
          })
          .then(() => setSaveState('saved'))
          .catch(() => setSaveState('idle'));
      }, 400);
    },
    [timelineHydrated, projectId, fps, timelineAspectRatio, overlayClips]
  );

  // Load available .cube LUT files from global library & project assets
  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge || !projectId) return;
    let active = true;
    void Promise.all([
      bridge.queryGlobalAssets({ category: 'luts' }).catch(() => null),
      bridge.queryProjectAssets({}).catch(() => null),
    ]).then(([glob, proj]) => {
      if (!active) return;
      const list: Array<{ label: string; relPath: string; source: 'project' | 'library' }> = [];
      for (const a of glob?.assets ?? []) {
        if (/\.cube$/i.test(a.relPath)) {
          list.push({ label: `${a.title} (Library)`, relPath: a.relPath, source: 'library' });
        }
      }
      for (const a of proj?.assets ?? []) {
        if (/\.cube$/i.test(a.relPath)) {
          list.push({ label: `${a.title} (Project)`, relPath: a.relPath, source: 'project' });
        }
      }
      setLutOptions(list);
    });
    return () => {
      active = false;
    };
  }, [projectId]);

  // Extract real PCM audio waveform peaks for audio clips on timeline (powers real VU metering)
  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge?.extractAudioWaveform || audioClips.length === 0) return;
    for (const clip of audioClips) {
      const key = `${clip.source}:${clip.relPath}`;
      if (waveformsByKey[key]) continue;
      void bridge
        .extractAudioWaveform({ relPath: clip.relPath, source: clip.source, buckets: 120 })
        .then((peaks) => {
          if (peaks.length > 0) {
            setWaveformsByKey((prev) => (prev[key] ? prev : { ...prev, [key]: peaks }));
          }
        })
        .catch(() => {});
    }
  }, [audioClips, waveformsByKey]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      audioPlayersRef.current.forEach((audio) => {
        audio.pause();
        audio.src = '';
      });
      audioPlayersRef.current.clear();
    };
  }, []);

  // Commit a clip edit with unified Undo/Redo support
  const commitClipsChange = useCallback(
    (updater: (prev: TimelineVideoClip[]) => TimelineVideoClip[]) => {
      initialSeedDoneRef.current = true;
      setVideoClips((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setHistoryPast((past) => [
          ...past.slice(-(MAX_UNDO_STEPS - 1)),
          { videoClips: prev, audioClips, subtitles },
        ]);
        setHistoryFuture([]);
        persistTimeline(next, audioClips, subtitles, subtitleStyle, tracksState);
        return next;
      });
    },
    [audioClips, subtitles, subtitleStyle, persistTimeline, tracksState]
  );

  const commitAudioChange = useCallback(
    (updater: (prev: TimelineAudioClip[]) => TimelineAudioClip[]) => {
      setAudioClips((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setHistoryPast((past) => [
          ...past.slice(-(MAX_UNDO_STEPS - 1)),
          { videoClips, audioClips: prev, subtitles },
        ]);
        setHistoryFuture([]);
        persistTimeline(videoClips, next, subtitles, subtitleStyle, tracksState);
        return next;
      });
    },
    [videoClips, subtitles, subtitleStyle, persistTimeline, tracksState]
  );

  const commitSubtitlesChange = useCallback(
    (updater: (prev: TimelineSubtitleCue[]) => TimelineSubtitleCue[]) => {
      setSubtitles((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setHistoryPast((past) => [
          ...past.slice(-(MAX_UNDO_STEPS - 1)),
          { videoClips, audioClips, subtitles: prev },
        ]);
        setHistoryFuture([]);
        persistTimeline(videoClips, audioClips, next, subtitleStyle, tracksState);
        return next;
      });
    },
    [videoClips, audioClips, subtitleStyle, persistTimeline, tracksState]
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((future) => [
        { videoClips, audioClips, subtitles },
        ...future.slice(0, MAX_UNDO_STEPS - 1),
      ]);
      setVideoClips(previous.videoClips);
      setAudioClips(previous.audioClips);
      setSubtitles(previous.subtitles);
      persistTimeline(
        previous.videoClips,
        previous.audioClips,
        previous.subtitles,
        subtitleStyle,
        tracksState
      );
      return past.slice(0, -1);
    });
  }, [videoClips, audioClips, subtitles, subtitleStyle, persistTimeline, tracksState]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setHistoryPast((past) => [
        ...past.slice(-(MAX_UNDO_STEPS - 1)),
        { videoClips, audioClips, subtitles },
      ]);
      setVideoClips(next.videoClips);
      setAudioClips(next.audioClips);
      setSubtitles(next.subtitles);
      persistTimeline(
        next.videoClips,
        next.audioClips,
        next.subtitles,
        subtitleStyle,
        tracksState
      );
      return future.slice(1);
    });
  }, [videoClips, audioClips, subtitles, subtitleStyle, persistTimeline, tracksState]);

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

  const totalDurationSec = useMemo(() => {
    const videoEnd =
      renderedClips.length > 0 ? renderedClips[renderedClips.length - 1].endSec : 0;
    const audioEnd = audioClips.reduce(
      (max, c) => Math.max(max, (c.startMs + (c.trimOutMs - c.trimInMs)) / 1000),
      0
    );
    const subEnd = subtitles.reduce((max, s) => Math.max(max, s.endMs / 1000), 0);
    return Math.max(videoEnd, audioEnd, subEnd, 30);
  }, [renderedClips, audioClips, subtitles]);

  const activeAudioClip = useMemo(
    () => (selectedAudioClipId ? audioClips.find((c) => c.id === selectedAudioClipId) ?? null : null),
    [audioClips, selectedAudioClipId]
  );

  // Synchronized multi-track HTMLAudio playback engine (Fade In/Out + Auto-Ducking + Mixer)
  useEffect(() => {
    const players = audioPlayersRef.current;
    const activeIds = new Set(audioClips.map((c) => c.id));
    for (const [id, audio] of players.entries()) {
      if (!activeIds.has(id)) {
        audio.pause();
        audio.src = '';
        players.delete(id);
      }
    }

    const timelineMs = Math.round(playheadSec * 1000);
    for (const clip of audioClips) {
      const url = buildAudioMediaUrl(projectId, clip.source, clip.relPath);
      if (!url) continue;
      let audio = players.get(clip.id);
      if (!audio) {
        audio = new Audio(url);
        audio.preload = 'auto';
        players.set(clip.id, audio);
      } else if (audio.src !== url && !audio.src.endsWith(url)) {
        audio.src = url;
      }

      const clipEndMs = clip.startMs + (clip.trimOutMs - clip.trimInMs);
      const inRange = timelineMs >= clip.startMs && timelineMs < clipEndMs;
      const gain = computeAudioClipGain(clip, timelineMs, audioClips, tracksState, volume);
      audio.volume = gain;

      if (playing && inRange && gain > 0.001) {
        const targetSourceSec = (clip.trimInMs + (timelineMs - clip.startMs)) / 1000;
        if (Math.abs(audio.currentTime - targetSourceSec) > 0.3) {
          try {
            audio.currentTime = targetSourceSec;
          } catch {
            // Ignore seek before metadata loaded
          }
        }
        if (audio.paused) {
          void audio.play().catch(() => undefined);
        }
      } else if (!audio.paused) {
        audio.pause();
      }
    }
  }, [audioClips, playheadSec, playing, projectId, tracksState, volume]);

  // Monitor ALWAYS tracks the clip at the current playhead (DaVinci behavior)
  const activeClip = useMemo(() => {
    const atPlayhead = renderedClips.find(
      (c) => playheadSec >= c.startSec && playheadSec < c.endSec
    );
    if (atPlayhead) return atPlayhead;
    if (renderedClips.length === 0) return null;
    if (playheadSec >= renderedClips[renderedClips.length - 1].endSec) {
      return renderedClips[renderedClips.length - 1];
    }
    return renderedClips[0];
  }, [renderedClips, playheadSec]);

  const activeSubtitleForMonitor = useMemo(() => {
    const ms = Math.round(playheadSec * 1000);
    return subtitles.find((s) => ms >= s.startMs && ms < s.endMs) ?? null;
  }, [subtitles, playheadSec]);

  // Strictly selection-driven Inspector targets: only show properties for what is currently selected
  const inspectedVideoClip = useMemo(() => {
    if (!selectedClipId || selectedTransitionClipId) return null;
    return renderedClips.find((c) => c.clip.id === selectedClipId) ?? null;
  }, [renderedClips, selectedClipId, selectedTransitionClipId]);

  const inspectedSubtitle = useMemo(() => {
    if (!selectedSubtitleId) return null;
    return subtitles.find((s) => s.id === selectedSubtitleId) ?? null;
  }, [subtitles, selectedSubtitleId]);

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
          trimSnapshotRef.current = { videoClips: prev, audioClips, subtitles };
        }
        return trimVideoClipEdge(prev, clipId, edge, deltaSourceMs);
      });
    },
    [tracksState.v1.locked, audioClips, subtitles]
  );

  const handleTrimClipCommit = useCallback(() => {
    const snapshot = trimSnapshotRef.current;
    trimSnapshotRef.current = null;
    if (!snapshot) return;
    setHistoryPast((past) => [...past.slice(-(MAX_UNDO_STEPS - 1)), snapshot]);
    setHistoryFuture([]);
    persistTimeline(videoClips, audioClips, subtitles, subtitleStyle, tracksState);
  }, [videoClips, audioClips, subtitles, subtitleStyle, persistTimeline, tracksState]);

  // Audio clip actions (A1 / A2 / A3)
  const handleAddAudioAssetToTimeline = useCallback(
    (item: AudioBinItem, track: AudioTrackKind, durationMs: number) => {
      if (tracksState[track].locked) return;
      const safeDur = Math.max(500, Math.round(durationMs));
      const newClip: TimelineAudioClip = {
        id: `aclip-${track}-${Date.now().toString(36)}`,
        track,
        title: item.title,
        assetSha256: item.sha256,
        source: item.source,
        relPath: item.relPath,
        startMs: Math.round(playheadSec * 1000),
        sourceDurationMs: safeDur,
        trimInMs: 0,
        trimOutMs: safeDur,
        gain: 1,
        fadeInMs: track === 'a2' ? 500 : 0,
        fadeOutMs: track === 'a2' ? 800 : 0,
        autoDuck: track === 'a2',
      };
      commitAudioChange((prev) => [...prev, newClip]);
      setSelectedAudioClipId(newClip.id);
      setRightTab('audio');
    },
    [tracksState, playheadSec, commitAudioChange]
  );

  const handleMoveAudioClipLive = useCallback(
    (clipId: string, newStartMs: number) => {
      setAudioClips((prev) => {
        if (!trimSnapshotRef.current) {
          trimSnapshotRef.current = { videoClips, audioClips: prev, subtitles };
        }
        return moveAudioClipMs(prev, clipId, newStartMs);
      });
    },
    [videoClips, subtitles]
  );

  const handleTrimAudioClipLive = useCallback(
    (clipId: string, edge: 'in' | 'out', deltaMs: number) => {
      setAudioClips((prev) => {
        if (!trimSnapshotRef.current) {
          trimSnapshotRef.current = { videoClips, audioClips: prev, subtitles };
        }
        return trimAudioClipEdgeMs(prev, clipId, edge, deltaMs);
      });
    },
    [videoClips, subtitles]
  );

  const handleSplitAudioClipAtSec = useCallback(
    (clipId: string, timelineSec: number) => {
      const result = splitAudioClipAtSec(audioClips, clipId, timelineSec);
      if (!result) return;
      commitAudioChange(() => result.nextClips);
      setSelectedAudioClipId(result.rightClipId);
    },
    [audioClips, commitAudioChange]
  );

  const handleUpdateAudioClip = useCallback(
    (clipId: string, patch: Partial<TimelineAudioClip>) => {
      commitAudioChange((prev) =>
        prev.map((c) => (c.id === clipId ? { ...c, ...patch } : c))
      );
    },
    [commitAudioChange]
  );

  const handleDeleteAudioClip = useCallback(
    (clipId: string) => {
      commitAudioChange((prev) => prev.filter((c) => c.id !== clipId));
      setSelectedAudioClipId((curr) => (curr === clipId ? null : curr));
    },
    [commitAudioChange]
  );

  // Subtitle actions (S1)
  const handleAddSubtitleAtPlayhead = useCallback(() => {
    if (tracksState.s1.locked) return;
    const startMs = Math.round(playheadSec * 1000);
    const newCue: TimelineSubtitleCue = {
      id: `sub-${Date.now().toString(36)}`,
      shotId: activeClip?.clip.shotId ?? null,
      startMs,
      endMs: startMs + 3000,
      text: isZh ? '新字幕内容' : 'New subtitle',
    };
    commitSubtitlesChange((prev) => [...prev, newCue]);
    setSelectedSubtitleId(newCue.id);
    setSelectedAudioClipId(null);
    setRightTab('subtitle');
  }, [tracksState.s1.locked, playheadSec, activeClip, isZh, commitSubtitlesChange]);

  const handleUpdateSubtitle = useCallback(
    (cueId: string, patch: Partial<TimelineSubtitleCue>) => {
      if (tracksState.s1.locked) return;
      commitSubtitlesChange((prev) =>
        prev.map((c) => (c.id === cueId ? { ...c, ...patch } : c))
      );
    },
    [tracksState.s1.locked, commitSubtitlesChange]
  );

  const handleDeleteSubtitle = useCallback(
    (cueId: string) => {
      if (tracksState.s1.locked) return;
      commitSubtitlesChange((prev) => prev.filter((c) => c.id !== cueId));
      setSelectedSubtitleId((curr) => (curr === cueId ? null : curr));
    },
    [tracksState.s1.locked, commitSubtitlesChange]
  );

  const handleMoveSubtitleLive = useCallback(
    (cueId: string, newStartMs: number) => {
      if (tracksState.s1.locked) return;
      setSubtitles((prev) => {
        if (!trimSnapshotRef.current) {
          trimSnapshotRef.current = { videoClips, audioClips, subtitles: prev };
        }
        return moveSubtitleCueMs(prev, cueId, newStartMs);
      });
    },
    [tracksState.s1.locked, videoClips, audioClips]
  );

  const handleTrimSubtitleLive = useCallback(
    (cueId: string, edge: 'in' | 'out', deltaMs: number) => {
      if (tracksState.s1.locked) return;
      setSubtitles((prev) => {
        if (!trimSnapshotRef.current) {
          trimSnapshotRef.current = { videoClips, audioClips, subtitles: prev };
        }
        return trimSubtitleCueEdgeMs(prev, cueId, edge, deltaMs);
      });
    },
    [tracksState.s1.locked, videoClips, audioClips]
  );

  const handleSplitSubtitleAtSec = useCallback(
    (cueId: string, timelineSec: number) => {
      if (tracksState.s1.locked) return;
      const result = splitSubtitleCueAtSec(subtitles, cueId, timelineSec);
      if (!result) return;
      commitSubtitlesChange(() => result.nextCues);
      setSelectedSubtitleId(result.rightCueId);
    },
    [tracksState.s1.locked, subtitles, commitSubtitlesChange]
  );

  const handleSyncSubtitlesFromDialogue = useCallback(() => {
    if (tracksState.s1.locked) return;
    const synced: TimelineSubtitleCue[] = renderedClips
      .filter((item) => Boolean(item.shot?.brief?.dialogue?.trim()))
      .map((item) => ({
        id: `sub-sync-${item.clip.id}`,
        shotId: item.clip.shotId,
        startMs: Math.round(item.startSec * 1000),
        endMs: Math.round(item.endSec * 1000),
        text: item.shot?.brief?.dialogue?.trim() ?? '',
      }));
    if (synced.length === 0) {
      setGlobalToast({
        tone: 'err',
        text: isZh ? '当前分镜中没有台词内容可同步' : 'No shot dialogue found to sync',
      });
      return;
    }
    commitSubtitlesChange(() => synced);
    setGlobalToast({
      tone: 'ok',
      text: isZh ? `已从分镜同步 ${synced.length} 条字幕` : `Synced ${synced.length} subtitle cues`,
    });
  }, [tracksState.s1.locked, renderedClips, commitSubtitlesChange, setGlobalToast, isZh]);

  const handleImportSrtText = useCallback(
    (srtText: string) => {
      if (tracksState.s1.locked) return;
      const parsed = parseSrtText(srtText);
      if (parsed.length === 0) {
        setGlobalToast({
          tone: 'err',
          text: isZh ? '未解析到有效的 SRT 字幕条目' : 'No valid SRT cues found',
        });
        return;
      }
      commitSubtitlesChange(() => parsed);
      setSelectedSubtitleId(parsed[0].id);
      setGlobalToast({
        tone: 'ok',
        text: isZh ? `已导入 ${parsed.length} 条 SRT 字幕` : `Imported ${parsed.length} SRT cues`,
      });
    },
    [tracksState.s1.locked, commitSubtitlesChange, setGlobalToast, isZh]
  );

  const handleExportSrt = useCallback(() => {
    const content = serializeSrtText(subtitles);
    if (!content) return;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${projectId ?? 'airdirector'}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [subtitles, projectId]);

  const handleUpdateSubtitleStyle = useCallback(
    (patch: Partial<SubtitleStyle>) => {
      setSubtitleStyle((prev) => {
        const next = { ...prev, ...patch };
        persistTimeline(videoClips, audioClips, subtitles, next, tracksState);
        return next;
      });
    },
    [persistTimeline, videoClips, audioClips, subtitles, tracksState]
  );

  const handleReorderClip = useCallback(
    (clipId: string, targetIndex: number) => {
      if (tracksState.v1.locked) return;
      commitClipsChange((prev) => reorderVideoClips(prev, clipId, targetIndex));
    },
    [tracksState.v1.locked, commitClipsChange]
  );

  const handleSetSeamTransition = useCallback(
    (leftClipId: string, type: VideoTransitionType, durationMs = 500) => {
      if (tracksState.v1.locked) return;
      commitClipsChange((prev) => {
        const idx = prev.findIndex((c) => c.id === leftClipId);
        if (idx === -1) return prev;
        return prev.map((c, i) => {
          if (i === idx) {
            return { ...c, transitionOut: { type, durationMs: type === 'none' ? 0 : durationMs } };
          }
          if (i === idx + 1 && c.transitionIn.type !== 'none') {
            return { ...c, transitionIn: { type: 'none', durationMs: 0 } };
          }
          return c;
        });
      });
      if (type === 'none') {
        setSelectedTransitionClipId((curr) => (curr === leftClipId ? null : curr));
      } else {
        setSelectedTransitionClipId(leftClipId);
      }
    },
    [tracksState.v1.locked, commitClipsChange]
  );

  const handleDeleteVideoClip = useCallback(
    (clipId: string) => {
      if (tracksState.v1.locked) return;
      commitClipsChange((prev) => prev.filter((c) => c.id !== clipId));
      setSelectedTransitionClipId((curr) => (curr === clipId ? null : curr));
      setSelectedClipId((curr) => (curr === clipId ? null : curr));
    },
    [tracksState.v1.locked, commitClipsChange]
  );

  const handleDeleteSelectedClip = useCallback(() => {
    if (selectedTransitionClipId && !tracksState.v1.locked) {
      handleSetSeamTransition(selectedTransitionClipId, 'none', 0);
      return;
    }
    if (selectedSubtitleId && !tracksState.s1.locked) {
      handleDeleteSubtitle(selectedSubtitleId);
      return;
    }
    if (selectedAudioClipId) {
      const targetAudio = audioClips.find((c) => c.id === selectedAudioClipId);
      if (targetAudio && !tracksState[targetAudio.track].locked) {
        handleDeleteAudioClip(selectedAudioClipId);
        return;
      }
    }
    if (tracksState.v1.locked || !inspectedVideoClip) return;
    handleDeleteVideoClip(inspectedVideoClip.clip.id);
  }, [
    selectedTransitionClipId,
    handleSetSeamTransition,
    selectedSubtitleId,
    handleDeleteSubtitle,
    selectedAudioClipId,
    audioClips,
    tracksState,
    handleDeleteAudioClip,
    inspectedVideoClip,
    handleDeleteVideoClip,
  ]);

  const handleAppendShotToTimeline = useCallback(
    (shot: ShotRecord) => {
      if (tracksState.v1.locked) return;
      const newClip = createVideoClipFromShot(shot, Date.now().toString(36));
      commitClipsChange((prev) => {
        if (!selectedClipId) return [...prev, newClip];
        const idx = prev.findIndex((c) => c.id === selectedClipId);
        if (idx === -1) return [...prev, newClip];
        const next = [...prev];
        next.splice(idx + 1, 0, newClip);
        return next;
      });
      setSelectedClipId(newClip.id);
      setSelectedTransitionClipId(null);
      setSelectedAudioClipId(null);
      setSelectedSubtitleId(null);
    },
    [tracksState.v1.locked, selectedClipId, commitClipsChange]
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

  const handleResizeSeamTransitionLive = useCallback(
    (leftClipId: string, durationMs: number) => {
      if (tracksState.v1.locked) return;
      setVideoClips((prev) => {
        if (!trimSnapshotRef.current) {
          trimSnapshotRef.current = { videoClips: prev, audioClips, subtitles };
        }
        return prev.map((c) =>
          c.id === leftClipId
            ? { ...c, transitionOut: { ...c.transitionOut, durationMs } }
            : c
        );
      });
    },
    [tracksState.v1.locked, audioClips, subtitles]
  );

  const handleApplyTransitionToSeam = useCallback(
    (type: VideoTransitionType, durationMs: number) => {
      if (tracksState.v1.locked || renderedClips.length < 2) return;
      const target =
        (selectedTransitionClipId
          ? renderedClips.find((c) => c.clip.id === selectedTransitionClipId)
          : undefined) ??
        (activeClip && activeClip.index < renderedClips.length - 1
          ? activeClip
          : renderedClips[0]);
      if (!target || target.index >= renderedClips.length - 1) return;
      handleSetSeamTransition(target.clip.id, type, durationMs);
    },
    [
      tracksState.v1.locked,
      renderedClips,
      selectedTransitionClipId,
      activeClip,
      handleSetSeamTransition,
    ]
  );

  // Batch pre-fetch takes for ALL shots currently on V1 so clip-to-clip cuts never wait on IPC
  const v1ShotIdsKey = useMemo(() => {
    const ids = Array.from(
      new Set(videoClips.map((c) => c.shotId).filter((id): id is string => Boolean(id)))
    ).sort();
    return ids.join(',');
  }, [videoClips]);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge?.listTakesByShot || !v1ShotIdsKey) return;
    const missingIds = v1ShotIdsKey.split(',').filter((id) => !takesByShot[id]);
    if (missingIds.length === 0) return;

    let cancelled = false;
    void Promise.all(
      missingIds.map(async (id) => {
        try {
          const list = await bridge.listTakesByShot(id);
          return [id, list] as const;
        } catch {
          return [id, [] as TakeRecord[]] as const;
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      setTakesByShot((prev) => {
        const next = { ...prev };
        for (const [id, list] of entries) {
          next[id] = list;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [v1ShotIdsKey, takesByShot]);

  const resolveClipVideoUrl = useCallback(
    (item: (typeof renderedClips)[number] | null): string | null => {
      if (!item || !activeProject) return null;
      if (item.clip.mediaRelPath) {
        return buildProjectMediaUrl(activeProject.projectId, item.clip.mediaRelPath);
      }
      const shotId = item.clip.shotId;
      if (!shotId) return null;
      const takes = takesByShot[shotId];
      if (!takes || takes.length === 0) return null;
      const approvedTakeId = item.shot?.approvedTakeId;
      const chosen =
        (approvedTakeId
          ? takes.find((t) => t.id === approvedTakeId && !t.isPruned)
          : undefined) ?? takes.find((t) => !t.isPruned);
      if (!chosen) return null;
      return buildProjectMediaUrl(
        activeProject.projectId,
        chosen.proxyRelPath || chosen.fileRelPath
      );
    },
    [activeProject, takesByShot]
  );

  const activeVideoUrl = useMemo(
    () => resolveClipVideoUrl(activeClip),
    [resolveClipVideoUrl, activeClip]
  );

  const prevClip = useMemo(() => {
    if (!activeClip || activeClip.index <= 0) return null;
    return renderedClips[activeClip.index - 1] ?? null;
  }, [activeClip, renderedClips]);

  const selectedTransitionSeam = useMemo(() => {
    if (!selectedTransitionClipId) return null;
    const idx = renderedClips.findIndex((c) => c.clip.id === selectedTransitionClipId);
    if (idx === -1 || idx >= renderedClips.length - 1) return null;
    const leftClip = renderedClips[idx];
    const rightClip = renderedClips[idx + 1];
    if (leftClip.clip.transitionOut.type === 'none') return null;
    return { leftClip, rightClip };
  }, [selectedTransitionClipId, renderedClips]);

  // Determine the next clip on V1 so ProgramMonitor can pre-buffer its first frame in the standby deck
  const nextClip = useMemo(() => {
    if (!activeClip || renderedClips.length <= 1) return null;
    const nextIdx = activeClip.index + 1;
    if (nextIdx < renderedClips.length) return renderedClips[nextIdx];
    if (loop) return renderedClips[0];
    return null;
  }, [activeClip, renderedClips, loop]);

  const nextVideoUrl = useMemo(
    () => resolveClipVideoUrl(nextClip),
    [resolveClipVideoUrl, nextClip]
  );

  const handleActiveClipMediaEnded = useCallback(() => {
    if (!playing || !activeClip) return;
    // Advance straight to the next clip boundary as soon as the current media file reaches its last frame,
    // preventing any frozen tail gap even if brief.durationSec exceeds actual take duration.
    if (playheadSec >= activeClip.startSec + 0.15) {
      if (activeClip.index + 1 < renderedClips.length) {
        setPlayheadSec(renderedClips[activeClip.index + 1].startSec);
      } else if (loop) {
        setPlayheadSec(0);
      } else {
        setPlaying(false);
        setPlayheadSec(totalDurationSec);
      }
    }
  }, [playing, activeClip, playheadSec, renderedClips, loop, totalDurationSec]);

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

    const splitterH = 1;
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
        persistTimeline(videoClips, audioClips, subtitles, subtitleStyle, next);
        return next;
      });
    },
    [persistTimeline, videoClips, audioClips, subtitles, subtitleStyle]
  );

  const handleTrackVolumeChange = useCallback(
    (track: TrackId, nextVol: number) => {
      setTracksState((prev) => {
        const next = {
          ...prev,
          [track]: { ...prev[track], volume: clamp(nextVol, 0, 1.5) },
        };
        persistTimeline(videoClips, audioClips, subtitles, subtitleStyle, next);
        return next;
      });
    },
    [persistTimeline, videoClips, audioClips, subtitles, subtitleStyle]
  );

  const handleResetLayout = useCallback(() => {
    setLayoutPrefs(DEFAULT_LAYOUT_PREFS);
    setSidebarCollapsed(false);
  }, [setSidebarCollapsed]);

  const allAudioMuted = tracksState.a1.muted && tracksState.a2.muted && tracksState.a3.muted;

  const realMeterLevels = useMemo(() => {
    const perTrack: Partial<Record<AudioTrackKind, number>> = {};
    if (!playing) {
      return { left: 0, right: 0, perTrack };
    }
    const tMs = Math.round(playheadSec * 1000);
    let sumEnergy = 0;
    for (const clip of audioClips) {
      const endMs = clip.startMs + (clip.trimOutMs - clip.trimInMs);
      if (tMs < clip.startMs || tMs >= endMs) continue;
      const gain = computeAudioClipGain(clip, tMs, audioClips, tracksState, volume);
      if (gain <= 0.001) continue;
      const key = `${clip.source}:${clip.relPath}`;
      const peaks = waveformsByKey[key];
      const sourceOffsetMs = clip.trimInMs + (tMs - clip.startMs);
      const frac = clip.sourceDurationMs > 0 ? sourceOffsetMs / clip.sourceDurationMs : 0;
      const idx = peaks ? Math.min(peaks.length - 1, Math.max(0, Math.floor(frac * peaks.length))) : 0;
      const amp = peaks ? (peaks[idx] ?? 0.25) : 0.35;
      const level = Math.min(100, Math.round(amp * gain * 100));
      perTrack[clip.track] = Math.max(perTrack[clip.track] ?? 0, level);
      sumEnergy = Math.max(sumEnergy, level);
    }
    const v1Level =
      !tracksState.v1.muted && activeVideoUrl ? Math.round(36 * tracksState.v1.volume * volume) : 0;
    const masterPeak = Math.min(100, Math.max(sumEnergy, v1Level));
    return {
      left: masterPeak,
      right: Math.max(0, Math.round(masterPeak * 0.96)),
      perTrack,
    };
  }, [playing, playheadSec, audioClips, tracksState, volume, waveformsByKey, activeVideoUrl]);

  const handleAutoColorMatch = useCallback(
    async (clipId: string) => {
      const bridge = window.airDirector;
      if (!bridge?.autoColorMatchClip) return;
      const idx = renderedClips.findIndex((r) => r.clip.id === clipId);
      if (idx <= 0) return;
      const refClip = renderedClips[idx - 1]!;
      const tgtClip = renderedClips[idx]!;
      const refRel = refClip.clip.mediaRelPath;
      const tgtRel = tgtClip.clip.mediaRelPath;
      if (!refRel || !tgtRel) {
        setGlobalToast({
          tone: 'err',
          text: isZh ? '相邻镜头缺少可采样视频文件，无法执行色彩匹配。' : 'Missing media for color match.',
        });
        return;
      }
      setAutoColorMatching(true);
      try {
        const grade = await bridge.autoColorMatchClip({
          referenceRelPath: refRel,
          targetRelPath: tgtRel,
        });
        handleUpdateClip(clipId, {
          colorGrade: { ...DEFAULT_CLIP_COLOR_GRADE, ...grade },
        });
        setGlobalToast({
          tone: 'ok',
          text: isZh ? '已自动匹配上一镜曝光与色温！' : 'Auto-matched color to previous clip.',
        });
      } catch (err) {
        setGlobalToast({
          tone: 'err',
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setAutoColorMatching(false);
      }
    },
    [renderedClips, handleUpdateClip, isZh, setGlobalToast]
  );

  const persistOverlays = useCallback(
    (next: TimelineOverlayClip[]) => {
      void window.airDirector?.saveEditTimeline({
        schemaVersion: '1.0',
        fps,
        aspectRatio: timelineAspectRatio,
        videoClips,
        overlayClips: next,
        audioClips,
        subtitles,
        subtitleStyle,
        tracks: tracksState,
      });
    },
    [fps, timelineAspectRatio, videoClips, audioClips, subtitles, subtitleStyle, tracksState]
  );

  const handleAddV2TitleOverlay = useCallback(() => {
    const startMs = Math.max(0, Math.round(playheadSec * 1000));
    const nextOverlay: TimelineOverlayClip = {
      id: `v2title_${Date.now()}`,
      kind: 'title',
      title: isZh ? 'V2 花字标题' : 'V2 Title',
      relPath: null,
      source: 'project',
      startMs,
      durationMs: 3000,
      x: 0.5,
      y: 0.16,
      scale: 0.6,
      opacity: 1,
      titleText: activeProject?.title || (isZh ? '章节标题' : 'Chapter Title'),
      fontSize: 44,
      textColor: '#ffffff',
      bgOpacity: 0.6,
    };
    setOverlayClips((prev) => {
      const next = [...prev, nextOverlay];
      persistOverlays(next);
      return next;
    });
    setGlobalToast({
      tone: 'ok',
      text: isZh ? '已在当前播放头插入 3 秒 V2 花字标题' : 'Added 3s V2 title overlay at playhead',
    });
  }, [playheadSec, isZh, activeProject?.title, persistOverlays, setGlobalToast]);

  const handleAddPresetOverlay = useCallback(
    (preset: 'cta' | 'chapter') => {
      const startMs = Math.max(0, Math.round(playheadSec * 1000));
      const newOverlay: TimelineOverlayClip =
        preset === 'cta'
          ? {
              id: `ov_cta_${Date.now()}`,
              kind: 'title',
              title: isZh ? '广告 CTA 行动号召' : 'Ad CTA Banner',
              titleText: isZh ? '立即体验 · 限时开启' : 'Shop Now · Limited Offer',
              relPath: null,
              source: 'project',
              startMs,
              durationMs: 4000,
              x: 0.5,
              y: 0.84,
              scale: 0.9,
              opacity: 0.96,
              fontSize: 40,
              textColor: '#fde047',
              bgOpacity: 0.72,
            }
          : {
              id: `ov_chap_${Date.now()}`,
              kind: 'title',
              title: isZh ? '教程章节卡' : 'Tutorial Chapter Card',
              titleText: isZh ? '01 · 核心步骤演示' : '01 · Step-by-Step Walkthrough',
              relPath: null,
              source: 'project',
              startMs,
              durationMs: 3500,
              x: 0.5,
              y: 0.16,
              scale: 0.95,
              opacity: 0.95,
              fontSize: 42,
              textColor: '#bae6fd',
              bgOpacity: 0.65,
            };
      setOverlayClips((prev) => {
        const next = [...prev, newOverlay];
        persistOverlays(next);
        return next;
      });
      setRightTab('video');
      setGlobalToast({
        tone: 'ok',
        text: isZh ? `已添加 V2 ${newOverlay.title}` : `Added V2 ${newOverlay.title}`,
      });
    },
    [playheadSec, isZh, persistOverlays, setGlobalToast]
  );

  const handleUpdateOverlayClip = useCallback(
    (overlayId: string, patch: Partial<TimelineOverlayClip>) => {
      setOverlayClips((prev) => {
        const next = prev.map((ov) => (ov.id === overlayId ? { ...ov, ...patch } : ov));
        persistOverlays(next);
        return next;
      });
    },
    [persistOverlays]
  );

  const handleDeleteOverlayClip = useCallback(
    (overlayId: string) => {
      setOverlayClips((prev) => {
        const next = prev.filter((ov) => ov.id !== overlayId);
        persistOverlays(next);
        return next;
      });
    },
    [persistOverlays]
  );

  const handleAddLocalMediaToV1 = useCallback(
    (item: LocalMediaBinItem) => {
      const newClip: TimelineVideoClip = {
        id: `broll_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        shotId: null,
        chapterId: chapters[0]?.id ?? null,
        title: item.title,
        mediaRelPath: item.relPath,
        sourceDurationMs: 6000,
        trimInMs: 0,
        trimOutMs: 6000,
        speed: 1,
        volume: 1,
        opacity: 1,
        zoom: 1,
        transitionIn: { type: 'none', durationMs: 0 },
        transitionOut: { type: 'none', durationMs: 0 },
      };
      setVideoClips((prev) => {
        const next = [...prev, newClip];
        void window.airDirector?.saveEditTimeline({
          schemaVersion: '1.0',
          fps,
          aspectRatio: timelineAspectRatio,
          videoClips: next,
          overlayClips,
          audioClips,
          subtitles,
          subtitleStyle,
          tracks: tracksState,
        });
        return next;
      });
      setSelectedClipId(newClip.id);
      setGlobalToast({
        tone: 'ok',
        text: isZh ? `已将本地素材「${item.title}」追加至 V1` : `Appended "${item.title}" to V1`,
      });
    },
    [chapters, fps, timelineAspectRatio, overlayClips, audioClips, subtitles, subtitleStyle, tracksState, isZh, setGlobalToast]
  );

  const handleAddLocalMediaToV2 = useCallback(
    (item: LocalMediaBinItem) => {
      const startMs = Math.max(0, Math.round(playheadSec * 1000));
      const newOverlay: TimelineOverlayClip = {
        id: `ov_media_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'media',
        title: item.title,
        titleText: '',
        relPath: item.relPath,
        source: 'project',
        startMs,
        durationMs: 6000,
        x: 0.78,
        y: 0.22,
        scale: 0.34,
        opacity: 1,
        fontSize: 36,
        textColor: '#ffffff',
        bgOpacity: 0,
      };
      setOverlayClips((prev) => {
        const next = [...prev, newOverlay];
        persistOverlays(next);
        return next;
      });
      setRightTab('video');
      setGlobalToast({
        tone: 'ok',
        text: isZh ? `已将「${item.title}」叠加至 V2 画中画` : `Added "${item.title}" to V2 PiP`,
      });
    },
    [playheadSec, persistOverlays, isZh, setGlobalToast]
  );

  const handleApplyAsrSegmentsToSubtitles = useCallback(
    (segments: AsrSegmentRecord[]) => {
      const cues: TimelineSubtitleCue[] = segments.map((s) => ({
        id: `sub_${s.id}`,
        shotId: null,
        startMs: s.startMs,
        endMs: Math.max(s.startMs + 200, s.endMs),
        text: s.speaker ? `${s.speaker}: ${s.text}` : s.text,
      }));
      setSubtitles(cues);
      void window.airDirector?.saveEditTimeline({
        schemaVersion: '1.0',
        fps,
        aspectRatio: timelineAspectRatio,
        videoClips,
        overlayClips,
        audioClips,
        subtitles: cues,
        subtitleStyle,
        tracks: tracksState,
      });
    },
    [fps, timelineAspectRatio, videoClips, overlayClips, audioClips, subtitleStyle, tracksState]
  );

  const handleReplaceAudioClipWithTts = useCallback(
    async (clip: TimelineAudioClip, newText: string) => {
      const res = await window.airDirector.generateVoiceClone({
        refAudioRelPath: clip.relPath,
        refAudioSource: clip.source,
        targetText: newText,
        language: isZh ? 'Chinese' : 'English',
        title: `${clip.title}_rev`,
      });
      handleUpdateAudioClip(clip.id, {
        relPath: res.relPath,
        source: 'project',
        title: res.title,
        sourceDurationMs: res.durationMs,
        trimInMs: 0,
        trimOutMs: res.durationMs,
      });
      setGlobalToast({
        tone: 'ok',
        text: isZh ? `已原地替换本段旁白 (${(res.durationMs / 1000).toFixed(1)}s)` : `Replaced VO clip (${(res.durationMs / 1000).toFixed(1)}s)`,
      });
    },
    [handleUpdateAudioClip, isZh, setGlobalToast]
  );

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
            <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-[#121622] p-0.5 text-[10px]">
              {(['16:9', '9:16', '1:1'] as const).map((ar) => (
                <button
                  key={ar}
                  type="button"
                  onClick={() => {
                    setTimelineAspectRatio(ar);
                    void window.airDirector?.saveEditTimeline({
                      schemaVersion: '1.0',
                      fps,
                      aspectRatio: ar,
                      videoClips,
                      overlayClips,
                      audioClips,
                      subtitles,
                      subtitleStyle,
                      tracks: tracksState,
                    });
                  }}
                  className={`mono rounded px-1.5 py-0.5 transition ${
                    timelineAspectRatio === ar
                      ? 'bg-blue-500/25 text-blue-200 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
            <HeroActionButton onClick={handleAddV2TitleOverlay}>
              <span>{isZh ? '+ V2 花字' : '+ V2 Title'}</span>
            </HeroActionButton>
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
                projectId={projectId}
                widthPx={effectiveLeftWidth}
                activeTab={leftTab}
                onTabChange={setLeftTab}
                onCollapse={toggleSidebar}
                shots={shots}
                clips={renderedClips}
                selectedShotId={selectedShotId}
                scrollToShotSeq={scrollToShotSeq}
                subtitleCues={subtitles}
                selectedSubtitleId={selectedSubtitleId}
                selectedTransitionClipId={selectedTransitionClipId}
                activeClip={activeClip}
                chapterCodeById={chapterCodeById}
                onSelectShot={(shotId) => {
                  setSelectedShotId(shotId);
                  setSelectedTransitionClipId(null);
                  setSelectedAudioClipId(null);
                  setSelectedSubtitleId(null);
                  setRightTab('video');
                  const match = renderedClips.find((c) => c.clip.shotId === shotId);
                  if (match) {
                    setSelectedClipId(match.clip.id);
                    setScrollToClipSeq((s) => s + 1);
                  } else {
                    setSelectedClipId(null);
                  }
                }}
                onAppendShotToTimeline={handleAppendShotToTimeline}
                onAddLocalMediaToV1={handleAddLocalMediaToV1}
                onAddLocalMediaToV2={handleAddLocalMediaToV2}
                onAddAudioAssetToTimeline={handleAddAudioAssetToTimeline}
                onAddSubtitleAtPlayhead={handleAddSubtitleAtPlayhead}
                onSelectSubtitle={(cueId, jumpToSec) => {
                  setSelectedSubtitleId(cueId);
                  setSelectedTransitionClipId(null);
                  setSelectedAudioClipId(null);
                  setRightTab('subtitle');
                  if (typeof jumpToSec === 'number') setPlayheadSec(jumpToSec);
                }}
                onDeleteSubtitle={handleDeleteSubtitle}
                onSyncSubtitlesFromDialogue={handleSyncSubtitlesFromDialogue}
                onImportSrtText={handleImportSrtText}
                onApplyAsrSegmentsToSubtitles={handleApplyAsrSegmentsToSubtitles}
                onSeekToSec={(sec) => setPlayheadSec(sec)}
                onExportSrt={handleExportSrt}
                onApplyTransitionToSeam={handleApplyTransitionToSeam}
                onShootShot={(shot) => {
                  setSelectedChapterId(shot.chapterId);
                  setSelectedShotId(shot.id);
                  setActiveRoute('shoot');
                }}
              />
              <PanelSplitter
                orientation="vertical"
                active={draggingHandle === 'left'}
                ariaLabel={isZh ? '调整左侧面板宽度' : 'Resize Left Panel'}
                title={isZh ? '拖拽调整宽度（双击重置）' : 'Drag to resize (double-click to reset)'}
                onMouseDown={startDragLeft}
                onDoubleClick={() =>
                  setLayoutPrefs((prev) => ({ ...prev, leftWidth: DEFAULT_LAYOUT_PREFS.leftWidth }))
                }
              />
            </>
          )}

          {/* 2. Center Stage */}
          <ProgramMonitor
            isZh={isZh}
            fps={fps}
            aspectRatio={aspectRatio}
            resolutionLabel={resolutionLabel}
            projectId={projectId}
            projectTitle={activeProject?.title ?? (isZh ? '时间线预览' : 'Timeline Preview')}
            prevClip={prevClip}
            activeClip={activeClip}
            activeVideoUrl={activeVideoUrl}
            nextClip={nextClip}
            nextVideoUrl={nextVideoUrl}
            overlayClips={overlayClips}
            onActiveClipMediaEnded={handleActiveClipMediaEnded}
            activeSubtitle={activeSubtitleForMonitor}
            subtitleStyle={subtitleStyle}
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
              <PanelSplitter
                orientation="vertical"
                active={draggingHandle === 'right'}
                ariaLabel={isZh ? '调整右侧检查器宽度' : 'Resize Right Inspector'}
                title={isZh ? '拖拽调整宽度（双击重置）' : 'Drag to resize (double-click to reset)'}
                onMouseDown={startDragRight}
                onDoubleClick={() =>
                  setLayoutPrefs((prev) => ({
                    ...prev,
                    rightWidth: DEFAULT_LAYOUT_PREFS.rightWidth,
                  }))
                }
              />
              <InspectorMixerPanel
                isZh={isZh}
                fps={fps}
                widthPx={effectiveRightWidth}
                activeTab={rightTab}
                onTabChange={setRightTab}
                onCollapse={() => setLayoutPrefs((prev) => ({ ...prev, rightOpen: false }))}
                activeClip={inspectedVideoClip}
                selectedTransitionSeam={selectedTransitionSeam}
                activeAudioClip={activeAudioClip}
                audioClips={audioClips}
                activeSubtitle={inspectedSubtitle}
                subtitleStyle={subtitleStyle}
                playing={playing}
                playheadSec={playheadSec}
                masterVolume={volume}
                onMasterVolumeChange={setVolume}
                tracksState={tracksState}
                onToggleTrackMute={(track) => handleToggleTrackFlag(track, 'muted')}
                onToggleTrackSolo={(track) => handleToggleTrackFlag(track, 'solo')}
                onTrackVolumeChange={handleTrackVolumeChange}
                onUpdateClip={handleUpdateClip}
                onResetClip={handleResetClip}
                onDeleteVideoClip={handleDeleteVideoClip}
                onSetSeamTransition={handleSetSeamTransition}
                onUpdateAudioClip={handleUpdateAudioClip}
                onDeleteAudioClip={handleDeleteAudioClip}
                onUpdateSubtitle={handleUpdateSubtitle}
                onDeleteSubtitle={handleDeleteSubtitle}
                onUpdateSubtitleStyle={handleUpdateSubtitleStyle}
                overlayClips={overlayClips}
                onUpdateOverlayClip={handleUpdateOverlayClip}
                onDeleteOverlayClip={handleDeleteOverlayClip}
                onAddPresetOverlay={handleAddPresetOverlay}
                onReplaceAudioClipWithTts={handleReplaceAudioClipWithTts}
                lutOptions={lutOptions}
                canAutoColorMatch={
                  Boolean(inspectedVideoClip) && (inspectedVideoClip?.index ?? 0) > 0
                }
                autoColorMatching={autoColorMatching}
                onAutoColorMatch={(clipId) => void handleAutoColorMatch(clipId)}
                realMeterLevels={realMeterLevels}
              />
            </>
          ) : (
            showCompactVu && (
              <CompactMasterVuStrip
                playing={playing}
                playheadSec={playheadSec}
                volume={volume}
                muted={allAudioMuted}
                leftLevel={realMeterLevels.left}
                rightLevel={realMeterLevels.right}
              />
            )
          )}
        </div>

        {/* Horizontal Resizer */}
        <PanelSplitter
          orientation="horizontal"
          active={draggingHandle === 'timeline'}
          ariaLabel={isZh ? '调整时间线高度' : 'Resize Timeline Height'}
          title={isZh ? '拖拽调整高度（双击重置）' : 'Drag to resize (double-click to reset)'}
          onMouseDown={startDragTimeline}
          onDoubleClick={() =>
            setLayoutPrefs((prev) => ({
              ...prev,
              timelineRatio: DEFAULT_LAYOUT_PREFS.timelineRatio,
            }))
          }
        />

        {/* Lower Workspace: Multi-Track Adaptive Timeline */}
        <TimelinePanel
          isZh={isZh}
          fps={fps}
          heightPx={timelineHeightPx}
          chapters={chapters}
          clips={renderedClips}
          audioClips={audioClips}
          selectedAudioClipId={selectedAudioClipId}
          subtitleCues={subtitles}
          selectedSubtitleId={selectedSubtitleId}
          selectedTransitionClipId={selectedTransitionClipId}
          selectedVideoClipId={selectedTransitionClipId ? null : selectedClipId}
          scrollToClipSeq={scrollToClipSeq}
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
          onClearSelection={() => {
            setSelectedClipId(null);
            setSelectedTransitionClipId(null);
            setSelectedAudioClipId(null);
            setSelectedSubtitleId(null);
          }}
          onSelectClip={(clipId) => {
            setSelectedClipId(clipId);
            setSelectedTransitionClipId(null);
            setSelectedAudioClipId(null);
            setSelectedSubtitleId(null);
            setRightTab('video');
            const found = renderedClips.find((c) => c.clip.id === clipId);
            if (found?.clip.shotId) {
              setSelectedShotId(found.clip.shotId);
              setScrollToShotSeq((s) => s + 1);
            }
          }}
          onSelectTransitionSeam={(leftClipId) => {
            setSelectedTransitionClipId(leftClipId);
            setSelectedClipId(null);
            setSelectedAudioClipId(null);
            setSelectedSubtitleId(null);
            setRightTab('video');
          }}
          onSetSeamTransition={handleSetSeamTransition}
          onResizeSeamTransitionLive={handleResizeSeamTransitionLive}
          onSelectAudioClip={(clipId) => {
            setSelectedAudioClipId(clipId);
            setSelectedClipId(null);
            setSelectedTransitionClipId(null);
            setSelectedSubtitleId(null);
            setRightTab('audio');
          }}
          onMoveAudioClipLive={handleMoveAudioClipLive}
          onTrimAudioClipLive={handleTrimAudioClipLive}
          onAudioEditCommit={handleTrimClipCommit}
          onSplitAudioClipAtSec={handleSplitAudioClipAtSec}
          onSelectSubtitle={(cueId, startSec) => {
            setSelectedSubtitleId(cueId);
            setSelectedClipId(null);
            setSelectedTransitionClipId(null);
            setSelectedAudioClipId(null);
            setRightTab('subtitle');
            if (typeof startSec === 'number') setPlayheadSec(startSec);
          }}
          onMoveSubtitleLive={handleMoveSubtitleLive}
          onTrimSubtitleLive={handleTrimSubtitleLive}
          onSplitSubtitleAtSec={handleSplitSubtitleAtSec}
          onSplitClipAtSec={handleSplitClipAtSec}
          onSplitAtPlayhead={handleSplitAtPlayhead}
          onTrimClipEdgeLive={handleTrimClipEdgeLive}
          onTrimClipCommit={handleTrimClipCommit}
          onReorderClip={handleReorderClip}
          onDeleteVideoClip={handleDeleteVideoClip}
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

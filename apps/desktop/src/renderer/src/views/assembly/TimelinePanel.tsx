import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  CheckCircle2,
  Link2,
  Lock,
  Magnet,
  Maximize,
  Mic,
  MousePointer2,
  Music,
  RefreshCw,
  Scissors,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AudioTrackKind,
  ChapterRecord,
  TimelineAudioClip,
  TimelineSubtitleCue,
  VideoTransitionType,
} from '@airdirector/shared';
import {
  formatTimecode,
  type EditTool,
  type RenderedVideoClip,
  type TrackId,
  type TracksStateMap,
} from './types';

interface TimelinePanelProps {
  isZh: boolean;
  fps: number;
  heightPx: number;
  chapters: ChapterRecord[];
  clips: RenderedVideoClip[];
  audioClips: TimelineAudioClip[];
  selectedAudioClipId: string | null;
  subtitleCues: TimelineSubtitleCue[];
  selectedSubtitleId: string | null;
  selectedTransitionClipId: string | null;
  selectedVideoClipId: string | null;
  scrollToClipSeq: number;
  chapterCodeById: Map<string, string>;
  activeClip: RenderedVideoClip | null;
  playheadSec: number;
  totalDurationSec: number;
  tool: EditTool;
  snap: boolean;
  linked: boolean;
  zoom: number;
  tracksState: TracksStateMap;
  onToolChange: (tool: EditTool) => void;
  onToggleSnap: () => void;
  onToggleLinked: () => void;
  onZoomChange: (zoom: number) => void;
  onSeek: (sec: number) => void;
  onSelectClip: (clipId: string, startSec: number) => void;
  onClearSelection: () => void;
  onSelectTransitionSeam: (leftClipId: string) => void;
  onSetSeamTransition: (
    leftClipId: string,
    type: VideoTransitionType,
    durationMs?: number
  ) => void;
  onResizeSeamTransitionLive: (leftClipId: string, durationMs: number) => void;
  onSelectAudioClip: (clipId: string) => void;
  onMoveAudioClipLive: (clipId: string, newStartMs: number) => void;
  onTrimAudioClipLive: (clipId: string, edge: 'in' | 'out', deltaMs: number) => void;
  onAudioEditCommit: () => void;
  onSplitAudioClipAtSec: (clipId: string, timelineSec: number) => void;
  onSelectSubtitle: (cueId: string, startSec?: number) => void;
  onMoveSubtitleLive: (cueId: string, newStartMs: number) => void;
  onTrimSubtitleLive: (cueId: string, edge: 'in' | 'out', deltaMs: number) => void;
  onSplitSubtitleAtSec: (cueId: string, timelineSec: number) => void;
  onSplitClipAtSec: (clipId: string, timelineSec: number) => void;
  onSplitAtPlayhead: () => void;
  onTrimClipEdgeLive: (clipId: string, edge: 'in' | 'out', deltaSourceMs: number) => void;
  onTrimClipCommit: () => void;
  onReorderClip: (clipId: string, targetIndex: number) => void;
  onDeleteVideoClip: (clipId: string) => void;
  onDeleteSelectedClip: () => void;
  onToggleTrackFlag: (track: TrackId, flag: 'muted' | 'solo' | 'locked') => void;
  onQuickOpenLeftTab: (tab: 'audio' | 'subtitles') => void;
}

const TRACK_META: Array<{
  id: TrackId;
  badge: string;
  zh: string;
  en: string;
  colorClass: string;
  heightClass: string;
}> = [
  { id: 'v1', badge: 'V1', zh: '视频轨', en: 'Video', colorClass: 'text-blue-300', heightClass: 'h-[72px]' },
  { id: 'a1', badge: 'A1', zh: '旁白配音', en: 'Voiceover', colorClass: 'text-emerald-300', heightClass: 'h-11' },
  { id: 'a2', badge: 'A2', zh: '背景配乐', en: 'BGM', colorClass: 'text-teal-300', heightClass: 'h-10' },
  { id: 'a3', badge: 'A3', zh: '环境音效', en: 'SFX', colorClass: 'text-sky-300', heightClass: 'h-10' },
  { id: 's1', badge: 'S1', zh: '字幕轨', en: 'Subtitles', colorClass: 'text-amber-300', heightClass: 'h-10' },
];

export function TimelinePanel({
  isZh,
  fps,
  heightPx,
  chapters,
  clips,
  audioClips,
  selectedAudioClipId,
  subtitleCues,
  selectedSubtitleId,
  selectedTransitionClipId,
  selectedVideoClipId,
  scrollToClipSeq,
  chapterCodeById,
  activeClip,
  playheadSec,
  totalDurationSec,
  tool,
  snap,
  linked,
  zoom,
  tracksState,
  onToolChange,
  onToggleSnap,
  onToggleLinked,
  onZoomChange,
  onSeek,
  onSelectClip,
  onClearSelection,
  onSelectTransitionSeam,
  onSetSeamTransition,
  onResizeSeamTransitionLive,
  onSelectAudioClip,
  onMoveAudioClipLive,
  onTrimAudioClipLive,
  onAudioEditCommit,
  onSplitAudioClipAtSec,
  onSelectSubtitle,
  onMoveSubtitleLive,
  onTrimSubtitleLive,
  onSplitSubtitleAtSec,
  onSplitClipAtSec,
  onSplitAtPlayhead,
  onTrimClipEdgeLive,
  onTrimClipCommit,
  onReorderClip,
  onDeleteVideoClip,
  onDeleteSelectedClip,
  onToggleTrackFlag,
  onQuickOpenLeftTab,
}: TimelinePanelProps): React.JSX.Element {
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const tracksScrollRef = useRef<HTMLDivElement | null>(null);
  const headersScrollRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(760);

  // Interactive V1 states (Blade hover preview + Drag reorder indicator)
  const [razorHoverSec, setRazorHoverSec] = useState<number | null>(null);
  const [draggingClipId, setDraggingClipId] = useState<string | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = tracksScrollRef.current;
    if (!el) return;
    const update = (): void => setViewportWidth(Math.max(320, Math.floor(el.clientWidth)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pxPerSec = 36 * zoom;
  const trackWidthPx = Math.max(viewportWidth, Math.round(totalDurationSec * pxPerSec) + 96);
  const playheadLeftPx = Math.min(trackWidthPx, Math.round(playheadSec * pxPerSec));
  const v1Locked = tracksState.v1.locked;

  // Scroll V1 track horizontally when a clip is jumped to from the Media Pool
  useEffect(() => {
    if (scrollToClipSeq === 0 || !selectedVideoClipId) return;
    const el = tracksScrollRef.current;
    if (!el) return;
    const target = clips.find((c) => c.clip.id === selectedVideoClipId);
    if (!target) return;
    const clipStartPx = target.startSec * pxPerSec;
    const clipEndPx = target.endSec * pxPerSec;
    const clipCenterPx = (clipStartPx + clipEndPx) / 2;
    const targetScrollLeft = Math.max(0, Math.round(clipCenterPx - el.clientWidth / 2));
    el.scrollTo({ left: targetScrollLeft, behavior: 'smooth' });
  }, [scrollToClipSeq, selectedVideoClipId, clips, pxPerSec]);

  const tickStepSec = zoom >= 1.6 ? 2 : zoom <= 0.65 ? 10 : 5;
  const rulerTicks = useMemo(() => {
    const maxSec = Math.max(totalDurationSec, Math.ceil(trackWidthPx / pxPerSec));
    const ticks: number[] = [];
    for (let s = 0; s <= maxSec; s += tickStepSec) ticks.push(s);
    return ticks;
  }, [totalDurationSec, trackWidthPx, pxPerSec, tickStepSec]);

  const handleRulerSeek = (clientX: number): void => {
    const el = rulerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(trackWidthPx, clientX - rect.left));
    onSeek(Math.min(totalDurationSec, x / pxPerSec));
  };

  const handleFitToView = (): void => {
    const usable = Math.max(240, viewportWidth - 48);
    const idealPxPerSec = usable / Math.max(5, totalDurationSec);
    const nextZoom = Math.min(2.5, Math.max(0.35, Number((idealPxPerSec / 36).toFixed(2))));
    onZoomChange(nextZoom);
  };

  const handleTracksScroll = (): void => {
    if (tracksScrollRef.current && headersScrollRef.current) {
      headersScrollRef.current.scrollTop = tracksScrollRef.current.scrollTop;
    }
  };

  const handleHeadersScroll = (): void => {
    if (tracksScrollRef.current && headersScrollRef.current) {
      tracksScrollRef.current.scrollTop = headersScrollRef.current.scrollTop;
    }
  };

  const startEdgeTrim = (
    e: React.MouseEvent,
    clip: RenderedVideoClip,
    edge: 'in' | 'out'
  ): void => {
    e.stopPropagation();
    e.preventDefault();
    if (v1Locked) return;
    let lastX = e.clientX;
    const speed = clip.clip.speed || 1;
    const onMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - lastX;
      if (Math.abs(dx) < 1) return;
      lastX = ev.clientX;
      const deltaTimelineSec = dx / pxPerSec;
      const deltaSourceMs = deltaTimelineSec * 1000 * speed;
      onTrimClipEdgeLive(clip.clip.id, edge, deltaSourceMs);
    };
    const onUp = (): void => {
      onTrimClipCommit();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startAudioMove = (e: React.MouseEvent, clip: TimelineAudioClip): void => {
    if (tracksState[clip.track].locked || tool !== 'select') return;
    e.stopPropagation();
    const startX = e.clientX;
    const origStartMs = clip.startMs;
    const onMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - startX;
      let nextMs = Math.max(0, Math.round(origStartMs + (dx / pxPerSec) * 1000));
      if (snap && Math.abs((nextMs / 1000 - playheadSec) * pxPerSec) <= 10) {
        nextMs = Math.round(playheadSec * 1000);
      }
      onMoveAudioClipLive(clip.id, nextMs);
    };
    const onUp = (): void => {
      onAudioEditCommit();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startAudioTrim = (
    e: React.MouseEvent,
    clip: TimelineAudioClip,
    edge: 'in' | 'out'
  ): void => {
    if (tracksState[clip.track].locked) return;
    e.stopPropagation();
    e.preventDefault();
    let lastX = e.clientX;
    const onMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - lastX;
      if (Math.abs(dx) < 1) return;
      lastX = ev.clientX;
      onTrimAudioClipLive(clip.id, edge, (dx / pxPerSec) * 1000);
    };
    const onUp = (): void => {
      onAudioEditCommit();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const resolveAudioRazorSec = (clientX: number, clip: TimelineAudioClip): number => {
    const el = rulerRef.current;
    if (!el) return (clip.startMs + (clip.trimOutMs - clip.trimInMs) / 2) / 1000;
    const rect = el.getBoundingClientRect();
    let sec = Math.max(0, (clientX - rect.left) / pxPerSec);
    if (snap && Math.abs((sec - playheadSec) * pxPerSec) <= 10) {
      sec = playheadSec;
    }
    return sec;
  };

  const resolveRazorSec = (clientX: number, clip: RenderedVideoClip): number => {
    const el = rulerRef.current;
    if (!el) return clip.startSec + clip.durationSec / 2;
    const rect = el.getBoundingClientRect();
    let sec = Math.max(0, (clientX - rect.left) / pxPerSec);
    if (snap && Math.abs((sec - playheadSec) * pxPerSec) <= 10) {
      sec = playheadSec;
    }
    return sec;
  };

  const startSubtitleMove = (e: React.MouseEvent, cue: TimelineSubtitleCue): void => {
    if (tracksState.s1.locked || tool !== 'select') return;
    e.stopPropagation();
    const startX = e.clientX;
    const origStartMs = cue.startMs;
    const onMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - startX;
      let nextMs = Math.max(0, Math.round(origStartMs + (dx / pxPerSec) * 1000));
      if (snap && Math.abs((nextMs / 1000 - playheadSec) * pxPerSec) <= 10) {
        nextMs = Math.round(playheadSec * 1000);
      }
      onMoveSubtitleLive(cue.id, nextMs);
    };
    const onUp = (): void => {
      onAudioEditCommit();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startSubtitleTrim = (
    e: React.MouseEvent,
    cue: TimelineSubtitleCue,
    edge: 'in' | 'out'
  ): void => {
    if (tracksState.s1.locked) return;
    e.stopPropagation();
    e.preventDefault();
    let lastX = e.clientX;
    const onMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - lastX;
      if (Math.abs(dx) < 1) return;
      lastX = ev.clientX;
      onTrimSubtitleLive(cue.id, edge, (dx / pxPerSec) * 1000);
    };
    const onUp = (): void => {
      onAudioEditCommit();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startSeamTransitionResize = (
    e: React.MouseEvent,
    leftItem: RenderedVideoClip,
    rightItem: RenderedVideoClip,
    edge: 'left' | 'right'
  ): void => {
    if (v1Locked) return;
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const origDurMs = leftItem.clip.transitionOut.durationMs || 500;
    const maxDurMs = Math.min(
      3000,
      Math.round(Math.min(leftItem.durationSec, rightItem.durationSec) * 1000)
    );
    const onMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - startX;
      // Symmetric centered resize: dragging right edge outward or left edge outward expands duration by 2 * dx
      const signedPx = edge === 'right' ? dx : -dx;
      const deltaMs = Math.round(((signedPx * 2) / pxPerSec) * 1000);
      const nextDurMs = Math.max(150, Math.min(maxDurMs, origDurMs + deltaMs));
      onResizeSeamTransitionLive(leftItem.clip.id, nextDurMs);
    };
    const onUp = (): void => {
      onTrimClipCommit();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const resolveSubtitleRazorSec = (clientX: number, cue: TimelineSubtitleCue): number => {
    const el = rulerRef.current;
    if (!el) return (cue.startMs + cue.endMs) / 2000;
    const rect = el.getBoundingClientRect();
    let sec = Math.max(0, (clientX - rect.left) / pxPerSec);
    if (snap && Math.abs((sec - playheadSec) * pxPerSec) <= 10) {
      sec = playheadSec;
    }
    return sec;
  };

  return (
    <div
      className="flex shrink-0 flex-col min-h-0"
      style={{
        height: `${heightPx}px`,
        background: 'var(--bg-surface)',
      }}
    >
      {/* Timeline Action Toolbar */}
      <div
        className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {/* Left: DaVinci Edit Tools */}
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onToolChange('select')}
            title={isZh ? '选择 / 拖拽排序工具 (A)' : 'Selection / Reorder Mode (A)'}
            className={`rounded p-1.5 transition ${
              tool === 'select' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:bg-white/5'
            }`}
          >
            <MousePointer2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onToolChange('trim')}
            title={isZh ? '边缘裁剪工具 (T)' : 'Trim Edit Mode (T)'}
            className={`rounded p-1.5 transition ${
              tool === 'trim' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:bg-white/5'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onToolChange('razor')}
            title={isZh ? '刀片切分工具 (B)' : 'Blade Edit Mode (B)'}
            className={`rounded p-1.5 transition ${
              tool === 'razor' ? 'bg-red-500/20 text-red-300' : 'text-slate-400 hover:bg-white/5'
            }`}
          >
            <Scissors className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={v1Locked || !activeClip}
            onClick={onSplitAtPlayhead}
            title={isZh ? '在播放头处切分当前片段 (⌘B)' : 'Split at Playhead (⌘B)'}
            className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200 disabled:opacity-35"
          >
            <SplitSquareHorizontal className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-white/10" />

          <button
            type="button"
            onClick={onToggleSnap}
            title={isZh ? '磁吸对齐 (N)' : 'Snapping (N)'}
            className={`rounded p-1.5 transition ${
              snap ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:bg-white/5'
            }`}
          >
            <Magnet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleLinked}
            title={isZh ? '音画联动' : 'Linked Selection'}
            className={`rounded p-1.5 transition ${
              linked ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:bg-white/5'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={
              (!activeClip &&
                !selectedAudioClipId &&
                !selectedSubtitleId &&
                !selectedTransitionClipId) ||
              (v1Locked && !selectedAudioClipId && !selectedSubtitleId)
            }
            onClick={onDeleteSelectedClip}
            title={isZh ? '从轨道移除选中片段 (Delete)' : 'Remove Selected Clip (Delete)'}
            className="rounded p-1.5 text-slate-400 transition hover:bg-red-500/15 hover:text-red-400 disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 hidden h-4 w-px bg-white/10 md:inline-block" />

          <div className="hidden items-center gap-1 md:flex">
            <button
              type="button"
              onClick={() => onQuickOpenLeftTab('audio')}
              className="flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 transition hover:bg-emerald-500/20"
            >
              <Mic className="h-3 w-3" />
              <span>{isZh ? '配音' : 'VO'}</span>
            </button>
            <button
              type="button"
              onClick={() => onQuickOpenLeftTab('audio')}
              className="flex items-center gap-1 rounded border border-teal-500/25 bg-teal-500/10 px-2 py-0.5 text-[10px] font-medium text-teal-300 transition hover:bg-teal-500/20"
            >
              <Music className="h-3 w-3" />
              <span>{isZh ? '配乐' : 'BGM'}</span>
            </button>
            <button
              type="button"
              onClick={() => onQuickOpenLeftTab('subtitles')}
              className="flex items-center gap-1 rounded border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300 transition hover:bg-amber-500/20"
            >
              <Captions className="h-3 w-3" />
              <span>{isZh ? '字幕' : 'Sub'}</span>
            </button>
          </div>
        </div>

        {/* Right: Zoom Controls + Fit to View + Engine Badge */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleFitToView}
            title={isZh ? '缩放至全片适配窗口' : 'Fit Timeline to View'}
            className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
          >
            <Maximize className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onZoomChange(Math.max(0.35, Number((zoom - 0.25).toFixed(2))))}
            className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
            title={isZh ? '缩小时间轴' : 'Zoom Out'}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <input
            type="range"
            min={0.35}
            max={2.5}
            step={0.05}
            value={zoom}
            onChange={(e) => onZoomChange(Number(e.target.value))}
            className="hidden h-1 w-20 accent-blue-500 sm:block"
          />
          <span className="mono w-9 text-center text-[10px] text-slate-400">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => onZoomChange(Math.min(2.5, Number((zoom + 0.25).toFixed(2))))}
            className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
            title={isZh ? '放大时间轴' : 'Zoom In'}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Multi-Track Grid */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Column: Track Headers */}
        <div
          className="flex w-36 shrink-0 flex-col border-r select-none"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="flex h-6 shrink-0 items-center border-b px-2.5 mono text-[9px] text-slate-400"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {formatTimecode(playheadSec, fps).slice(0, 8)}
          </div>
          <div
            className="flex h-7 shrink-0 items-center border-b px-2.5 text-[9px] font-semibold tracking-wider text-slate-500"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {isZh ? '章节缓存' : 'CACHE'}
          </div>

          <div
            ref={headersScrollRef}
            onScroll={handleHeadersScroll}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {TRACK_META.map((t) => {
              const st = tracksState[t.id];
              return (
                <div
                  key={t.id}
                  className={`${t.heightClass} flex items-center justify-between gap-1 border-b px-2 transition ${
                    st.muted ? 'opacity-50' : ''
                  }`}
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0">
                    <div className={`mono text-[10px] font-semibold leading-tight ${t.colorClass}`}>
                      {t.badge}
                    </div>
                    <div className="truncate text-[9px] text-slate-500">
                      {isZh ? t.zh : t.en}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onToggleTrackFlag(t.id, 'muted')}
                      title={isZh ? '静音 / 隐藏轨道' : 'Mute / Disable Track'}
                      className={`h-4 w-4 rounded mono text-[8px] font-semibold transition ${
                        st.muted
                          ? 'bg-red-500/25 text-red-300'
                          : 'bg-white/5 text-slate-500 hover:text-slate-200'
                      }`}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleTrackFlag(t.id, 'solo')}
                      title={isZh ? '独奏轨道' : 'Solo Track'}
                      className={`h-4 w-4 rounded mono text-[8px] font-semibold transition ${
                        st.solo
                          ? 'bg-amber-500/25 text-amber-300'
                          : 'bg-white/5 text-slate-500 hover:text-slate-200'
                      }`}
                    >
                      S
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleTrackFlag(t.id, 'locked')}
                      title={isZh ? '锁定轨道' : 'Lock Track'}
                      className={`flex h-4 w-4 items-center justify-center rounded transition ${
                        st.locked
                          ? 'bg-blue-500/25 text-blue-300'
                          : 'bg-white/5 text-slate-500 hover:text-slate-200'
                      }`}
                    >
                      <Lock className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: Scrollable Timeline Lanes */}
        <div
          ref={tracksScrollRef}
          onScroll={handleTracksScroll}
          className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-[#11141b]"
        >
          <div className="relative flex flex-col" style={{ width: `${trackWidthPx}px` }}>
            {/* Sticky Top: Timecode Ruler + Chapter Cache Bar */}
            <div className="sticky top-0 z-10 bg-[#151820]">
              <div
                ref={rulerRef}
                onMouseDown={(e) => {
                  handleRulerSeek(e.clientX);
                  const onMove = (ev: MouseEvent) => handleRulerSeek(ev.clientX);
                  const onUp = () => {
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                  };
                  window.addEventListener('mousemove', onMove);
                  window.addEventListener('mouseup', onUp);
                }}
                className="relative h-6 cursor-ew-resize border-b border-white/10 select-none"
              >
                {rulerTicks.map((t) => (
                  <div
                    key={t}
                    className="absolute top-0 bottom-0 border-l border-white/15 pl-1 pt-0.5 mono text-[9px] text-slate-500"
                    style={{ left: `${t * pxPerSec}px` }}
                  >
                    {formatTimecode(t, fps).slice(0, 8)}
                  </div>
                ))}
              </div>

              {/* Chapter Cache Bar */}
              <div className="relative flex h-7 items-center border-b border-white/8 bg-[#12151c] px-0.5">
                {chapters.length === 0 ? (
                  <div className="px-2 text-[10px] text-slate-600">
                    {isZh ? '暂无章节' : 'No chapters'}
                  </div>
                ) : (
                  chapters.map((ch) => {
                    const chClips = clips.filter((c) => c.clip.chapterId === ch.id);
                    const chDur = chClips.reduce((sum, c) => sum + c.durationSec, 0) || 5;
                    const cached = ch.cacheStatus === 'cached';
                    return (
                      <div
                        key={ch.id}
                        style={{ width: `${Math.max(88, chDur * pxPerSec - 2)}px` }}
                        className={`mr-0.5 flex h-5 shrink-0 items-center justify-between gap-1 rounded border px-2 text-[10px] font-medium ${
                          cached
                            ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                            : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        <span className="truncate">
                          {chapterCodeById.get(ch.id) ?? ch.code}: {ch.title}
                        </span>
                        {cached ? (
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                        ) : (
                          <RefreshCw className="h-3 w-3 shrink-0" />
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* V1 Video Track (Top 18px dedicated Transition Lane + Bottom 50px Video Clip Body — zero text overlap) */}
            <div
              onClick={() => onClearSelection()}
              onMouseLeave={() => setRazorHoverSec(null)}
              className={`relative h-[72px] border-b border-white/8 p-1 ${
                tracksState.v1.muted ? 'opacity-40' : ''
              } ${tool === 'razor' && !v1Locked ? 'cursor-crosshair' : ''}`}
            >
              {clips.length === 0 ? (
                <div className="flex h-full items-center px-3 text-[11px] text-slate-600">
                  {isZh
                    ? '导入分镜或从左侧媒体池点击 + 追加片段至 V1 轨道'
                    : 'Import storyboard or click + in Media Pool to add clips to V1'}
                </div>
              ) : (
                clips.map((item) => {
                  const selected = selectedVideoClipId === item.clip.id;
                  const showTrimHandles = !v1Locked && (selected || tool === 'trim');
                  const isApproved = item.shot?.status === 'approved';
                  const isDropTarget = dropTargetIdx === item.index && draggingClipId !== item.clip.id;

                  return (
                    <div
                      key={item.clip.id}
                      draggable={!v1Locked && tool === 'select'}
                      onDragStart={(e) => {
                        if (v1Locked || tool !== 'select') return;
                        setDraggingClipId(item.clip.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', item.clip.id);
                      }}
                      onDragOver={(e) => {
                        if (!draggingClipId || v1Locked) return;
                        e.preventDefault();
                        setDropTargetIdx(item.index);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggingClipId && !v1Locked) {
                          onReorderClip(draggingClipId, item.index);
                        }
                        setDraggingClipId(null);
                        setDropTargetIdx(null);
                      }}
                      onDragEnd={() => {
                        setDraggingClipId(null);
                        setDropTargetIdx(null);
                      }}
                      onMouseMove={(e) => {
                        if (tool === 'razor' && !v1Locked) {
                          setRazorHoverSec(resolveRazorSec(e.clientX, item));
                        }
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (tool === 'razor' && !v1Locked) {
                          onSplitClipAtSec(item.clip.id, resolveRazorSec(e.clientX, item));
                          return;
                        }
                        onSelectClip(item.clip.id, item.startSec);
                      }}
                      style={{
                        left: `${item.startSec * pxPerSec}px`,
                        width: `${Math.max(44, item.durationSec * pxPerSec - 1)}px`,
                      }}
                      className={`group absolute top-[21px] bottom-1 flex flex-col justify-between overflow-hidden rounded-sm border px-2 py-1 text-left transition ${
                        draggingClipId === item.clip.id ? 'opacity-50' : ''
                      } ${
                        isDropTarget ? 'ring-2 ring-sky-400' : ''
                      } ${
                        selected
                          ? 'border-blue-400 bg-blue-600/30 ring-1 ring-blue-400/50'
                          : isApproved
                            ? 'border-emerald-500/40 bg-emerald-900/30 hover:border-emerald-400'
                            : 'border-white/15 bg-[#1e2636] hover:border-blue-400/60'
                      }`}
                    >
                      {/* Left Trim Handle */}
                      {showTrimHandles && (
                        <div
                          onMouseDown={(e) => startEdgeTrim(e, item, 'in')}
                          title={isZh ? '拖拽裁剪入点 (Trim In)' : 'Drag to Trim In'}
                          className="absolute left-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-blue-400/0 hover:bg-blue-400/70"
                        />
                      )}

                      <div className="flex items-center justify-between gap-1">
                        <span className="mono truncate text-[9px] font-semibold text-slate-100">
                          {item.chapterCode}
                          {item.shot
                            ? `-S${String(item.shot.shotNo).padStart(2, '0')}`
                            : ` #${item.index + 1}`}
                        </span>
                        <span
                          className={`mono shrink-0 text-[9px] text-slate-300 ${
                            !v1Locked ? 'group-hover:hidden' : ''
                          }`}
                        >
                          {item.durationSec.toFixed(1)}s
                          {item.clip.speed !== 1 ? `·${item.clip.speed}x` : ''}
                        </span>
                        {!v1Locked && (
                          <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteVideoClip(item.clip.id);
                            }}
                            title={isZh ? '从视频轨道移除' : 'Remove from video track'}
                            className="hidden shrink-0 items-center justify-center rounded bg-rose-500/20 p-0.5 text-rose-300 transition hover:bg-rose-600 hover:text-white group-hover:flex"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </div>
                      <span className="truncate text-[10px] font-medium text-slate-200">{item.clip.title}</span>

                      {/* Right Trim Handle */}
                      {showTrimHandles && (
                        <div
                          onMouseDown={(e) => startEdgeTrim(e, item, 'out')}
                          title={isZh ? '拖拽裁剪出点 (Trim Out)' : 'Drag to Trim Out'}
                          className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-blue-400/0 hover:bg-blue-400/70"
                        />
                      )}
                    </div>
                  );
                })
              )}

              {/* Centered Cut-Seam Transition Controls (DaVinci-style between adjacent V1 clips) */}
              {clips.length > 1 &&
                clips.slice(0, -1).map((leftItem, idx) => {
                  const rightItem = clips[idx + 1];
                  const cutPx = Math.round(leftItem.endSec * pxPerSec);
                  const trans = leftItem.clip.transitionOut;
                  const hasTrans = trans.type !== 'none';
                  const isSelected = selectedTransitionClipId === leftItem.clip.id;

                  if (!hasTrans) {
                    return (
                      <button
                        key={`seam-${leftItem.clip.id}`}
                        type="button"
                        disabled={v1Locked}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetSeamTransition(leftItem.clip.id, 'cross-dissolve', 500);
                          onSelectTransitionSeam(leftItem.clip.id);
                        }}
                        onDragOver={(e) => {
                          if (e.dataTransfer.types.includes('application/x-airdirector-transition')) {
                            e.preventDefault();
                          }
                        }}
                        onDrop={(e) => {
                          const raw = e.dataTransfer.getData('application/x-airdirector-transition');
                          if (!raw || v1Locked) return;
                          e.preventDefault();
                          e.stopPropagation();
                          try {
                            const parsed = JSON.parse(raw) as {
                              type: VideoTransitionType;
                              durationMs: number;
                            };
                            onSetSeamTransition(leftItem.clip.id, parsed.type, parsed.durationMs);
                            onSelectTransitionSeam(leftItem.clip.id);
                          } catch {
                            // Ignore malformed drag payload
                          }
                        }}
                        title={
                          isZh
                            ? '点击在过渡区域添加转场（或拖入左侧转场效果）'
                            : 'Click to add transition on cut seam (or drop effect here)'
                        }
                        style={{ left: `${cutPx - 9}px` }}
                        className="absolute top-[2px] z-20 flex h-[17px] w-[17px] items-center justify-center rounded-full border border-indigo-400/45 bg-[#151820]/95 text-[10px] font-bold text-indigo-300 opacity-0 shadow transition hover:scale-110 hover:border-indigo-300 hover:bg-indigo-600 hover:text-white hover:opacity-100 focus:opacity-100"
                      >
                        +
                      </button>
                    );
                  }

                  const transWidthPx = Math.max(
                    42,
                    Math.round((trans.durationMs / 1000) * pxPerSec)
                  );
                  const shortLabel =
                    trans.type === 'cross-dissolve'
                      ? isZh
                        ? '叠化'
                        : 'Diss'
                      : trans.type === 'dip-black'
                        ? isZh
                          ? '黑场'
                          : 'Dip'
                        : isZh
                          ? '平滑'
                          : 'Cut';

                  return (
                    <div
                      key={`seam-${leftItem.clip.id}`}
                      style={{
                        left: `${Math.round(cutPx - transWidthPx / 2)}px`,
                        width: `${transWidthPx}px`,
                      }}
                      className="pointer-events-none absolute top-[2px] bottom-1 z-20"
                    >
                      {/* Ultra-subtle translucent range guide over clip body (never obscures clip text) */}
                      <div
                        className={`pointer-events-none absolute inset-x-0 top-[19px] bottom-0 border-x transition ${
                          isSelected
                            ? 'border-indigo-300/65 bg-indigo-400/12'
                            : 'border-indigo-400/25 bg-indigo-500/5'
                        }`}
                      />

                      {/* Dedicated top Transition Strip (17px tall, completely above clip text) */}
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTransitionSeam(leftItem.clip.id);
                        }}
                        onDragOver={(e) => {
                          if (e.dataTransfer.types.includes('application/x-airdirector-transition')) {
                            e.preventDefault();
                          }
                        }}
                        onDrop={(e) => {
                          const raw = e.dataTransfer.getData('application/x-airdirector-transition');
                          if (!raw || v1Locked) return;
                          e.preventDefault();
                          e.stopPropagation();
                          try {
                            const parsed = JSON.parse(raw) as {
                              type: VideoTransitionType;
                              durationMs: number;
                            };
                            onSetSeamTransition(leftItem.clip.id, parsed.type, parsed.durationMs);
                            onSelectTransitionSeam(leftItem.clip.id);
                          } catch {
                            // Ignore
                          }
                        }}
                        title={`${shortLabel} · ${(trans.durationMs / 1000).toFixed(2)}s (${isZh ? '点击编辑，拖拽左右边缘可调时长' : 'Click to inspect, drag edges to resize'})`}
                        className={`pointer-events-auto relative flex h-[17px] w-full cursor-pointer items-center justify-center overflow-hidden rounded-sm border px-1.5 backdrop-blur-sm transition ${
                          isSelected
                            ? 'border-indigo-300 bg-indigo-500/90 text-white shadow ring-1 ring-indigo-300/70'
                            : 'border-indigo-400/65 bg-[#232844]/90 text-indigo-200 hover:border-indigo-300 hover:bg-indigo-600/80 hover:text-white'
                        }`}
                      >
                        {/* Subtle DaVinci bowtie diagonal lines */}
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 100 16"
                          preserveAspectRatio="none"
                          className="pointer-events-none absolute inset-0 h-full w-full opacity-30"
                        >
                          <line x1="0" y1="16" x2="100" y2="0" stroke="currentColor" strokeWidth="1" />
                          <line x1="0" y1="0" x2="100" y2="16" stroke="currentColor" strokeWidth="1" />
                        </svg>

                        {!v1Locked && (
                          <div
                            onMouseDown={(e) =>
                              startSeamTransitionResize(e, leftItem, rightItem, 'left')
                            }
                            title={isZh ? '拖拽调整转场持续时长' : 'Drag to resize transition duration'}
                            className="absolute left-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize hover:bg-white/45"
                          />
                        )}
                        <span className="pointer-events-none relative z-[1] truncate mono text-[8px] font-semibold leading-none">
                          {shortLabel} {(trans.durationMs / 1000).toFixed(1)}s
                        </span>
                        {!v1Locked && (
                          <div
                            onMouseDown={(e) =>
                              startSeamTransitionResize(e, leftItem, rightItem, 'right')
                            }
                            title={isZh ? '拖拽调整转场持续时长' : 'Drag to resize transition duration'}
                            className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize hover:bg-white/45"
                          />
                        )}
                      </div>
                    </div>
                  );
                })}

              {/* Razor Hover Cut Guide */}
              {tool === 'razor' && !v1Locked && razorHoverSec !== null && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 z-20 w-[1.5px] bg-red-400/90"
                  style={{ left: `${Math.round(razorHoverSec * pxPerSec)}px` }}
                />
              )}
            </div>

            {/* A1 / A2 / A3 Audio Tracks (Voiceover / BGM / SFX) */}
            {(
              [
                {
                  id: 'a1' as AudioTrackKind,
                  heightClass: 'h-11',
                  emptyZh: 'A1 · 从左侧「音频」面板导入或添加旁白/配音',
                  emptyEn: 'A1 · Add voiceover from the Audio bin',
                  baseClass: 'border-emerald-500/40 bg-emerald-950/45 text-emerald-200',
                  selectedClass: 'border-emerald-300 bg-emerald-600/35 ring-1 ring-emerald-400/60',
                  barClass: 'bg-emerald-400/45',
                },
                {
                  id: 'a2' as AudioTrackKind,
                  heightClass: 'h-10',
                  emptyZh: 'A2 · 从左侧「音频」面板挂接背景配乐 (BGM，支持自动闪避)',
                  emptyEn: 'A2 · Add background music (supports Auto-Ducking)',
                  baseClass: 'border-teal-500/40 bg-teal-950/45 text-teal-200',
                  selectedClass: 'border-teal-300 bg-teal-600/35 ring-1 ring-teal-400/60',
                  barClass: 'bg-teal-400/45',
                },
                {
                  id: 'a3' as AudioTrackKind,
                  heightClass: 'h-10',
                  emptyZh: 'A3 · 环境音与转场音效 (SFX)',
                  emptyEn: 'A3 · Ambience & sound effects (SFX)',
                  baseClass: 'border-sky-500/40 bg-sky-950/45 text-sky-200',
                  selectedClass: 'border-sky-300 bg-sky-600/35 ring-1 ring-sky-400/60',
                  barClass: 'bg-sky-400/45',
                },
              ] as const
            ).map((lane) => {
              const laneClips = audioClips.filter((c) => c.track === lane.id);
              const locked = tracksState[lane.id].locked;
              return (
                <div
                  key={lane.id}
                  className={`relative ${lane.heightClass} border-b border-white/8 p-1 ${
                    tracksState[lane.id].muted ? 'opacity-40' : ''
                  } ${tool === 'razor' && !locked ? 'cursor-crosshair' : ''}`}
                >
                  {laneClips.length === 0 ? (
                    <div className="flex h-full items-center px-2.5 text-[10px] text-slate-600">
                      {isZh ? lane.emptyZh : lane.emptyEn}
                    </div>
                  ) : (
                    laneClips.map((ac) => {
                      const durSec = Math.max(0.2, (ac.trimOutMs - ac.trimInMs) / 1000);
                      const leftPx = Math.round((ac.startMs / 1000) * pxPerSec);
                      const widthPx = Math.max(44, Math.round(durSec * pxPerSec));
                      const selected = selectedAudioClipId === ac.id;
                      const showTrim = !locked && (selected || tool === 'trim');
                      return (
                        <div
                          key={ac.id}
                          onMouseDown={(e) => {
                            if (tool === 'select') startAudioMove(e, ac);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (tool === 'razor' && !locked) {
                              onSplitAudioClipAtSec(ac.id, resolveAudioRazorSec(e.clientX, ac));
                              return;
                            }
                            onSelectAudioClip(ac.id);
                          }}
                          style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                          className={`group absolute top-1 bottom-1 flex items-center justify-between overflow-hidden rounded-md border px-2 text-left transition ${
                            tool === 'select' && !locked ? 'cursor-grab active:cursor-grabbing' : ''
                          } ${selected ? lane.selectedClass : lane.baseClass}`}
                        >
                          {/* Subtle decorative waveform */}
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-1 bottom-0.5 flex h-3 items-end gap-[2px] opacity-60"
                          >
                            {Array.from({ length: Math.min(36, Math.max(6, Math.floor(widthPx / 8))) }).map(
                              (_, i) => (
                                <span
                                  key={i}
                                  className={`w-[2px] rounded-full ${lane.barClass}`}
                                  style={{
                                    height: `${28 + ((i * 37 + ac.title.length * 13) % 70)}%`,
                                  }}
                                />
                              )
                            )}
                          </div>

                          {showTrim && (
                            <div
                              onMouseDown={(e) => startAudioTrim(e, ac, 'in')}
                              title={isZh ? '拖拽裁剪音频入点' : 'Trim Audio In'}
                              className="absolute left-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-white/0 hover:bg-white/40"
                            />
                          )}

                          <div className="relative z-[1] flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[10px] font-medium">{ac.title}</span>
                            {ac.autoDuck && (
                              <span className="shrink-0 rounded bg-black/35 px-1 py-0.2 mono text-[8px] text-amber-200">
                                Duck
                              </span>
                            )}
                          </div>
                          <span className="relative z-[1] ml-1 shrink-0 mono text-[9px] opacity-75">
                            {durSec.toFixed(1)}s
                          </span>

                          {showTrim && (
                            <div
                              onMouseDown={(e) => startAudioTrim(e, ac, 'out')}
                              title={isZh ? '拖拽裁剪音频出点' : 'Trim Audio Out'}
                              className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-white/0 hover:bg-white/40"
                            />
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}

            {/* S1 Subtitles Track (Interactive: Move, Trim, Blade Split) */}
            <div
              className={`relative h-10 border-b border-white/8 p-1 ${
                tracksState.s1.muted ? 'opacity-40' : ''
              } ${tool === 'razor' && !tracksState.s1.locked ? 'cursor-crosshair' : ''}`}
            >
              {subtitleCues.length === 0 ? (
                <div className="flex h-full items-center px-2.5 text-[10px] text-slate-600">
                  {isZh
                    ? 'S1 · 字幕轨（支持新建、同步台词与 SRT 导入导出）'
                    : 'S1 · Subtitle track (Add / Sync Dialogue / SRT)'}
                </div>
              ) : (
                subtitleCues.map((cue) => {
                  const selected = selectedSubtitleId === cue.id;
                  const s1Locked = tracksState.s1.locked;
                  const showTrim = !s1Locked && (selected || tool === 'trim');
                  const leftPx = Math.round((cue.startMs / 1000) * pxPerSec);
                  const widthPx = Math.max(
                    44,
                    Math.round(((cue.endMs - cue.startMs) / 1000) * pxPerSec)
                  );
                  return (
                    <div
                      key={cue.id}
                      onMouseDown={(e) => {
                        if (tool === 'select') startSubtitleMove(e, cue);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (tool === 'razor' && !s1Locked) {
                          onSplitSubtitleAtSec(cue.id, resolveSubtitleRazorSec(e.clientX, cue));
                          return;
                        }
                        onSelectSubtitle(cue.id, cue.startMs / 1000);
                      }}
                      style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                      className={`group absolute top-1 bottom-1 flex items-center overflow-hidden rounded border px-2 text-left text-[10px] transition ${
                        tool === 'select' && !s1Locked ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${
                        selected
                          ? 'border-amber-300 bg-amber-500/30 text-amber-100 ring-1 ring-amber-400/60'
                          : 'border-amber-500/35 bg-amber-950/40 text-amber-200 hover:border-amber-400'
                      }`}
                    >
                      {showTrim && (
                        <div
                          onMouseDown={(e) => startSubtitleTrim(e, cue, 'in')}
                          title={isZh ? '拖拽调整字幕开始时间' : 'Trim Subtitle Start'}
                          className="absolute left-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-amber-300/0 hover:bg-amber-300/50"
                        />
                      )}
                      <span className="truncate">{cue.text || '…'}</span>
                      {showTrim && (
                        <div
                          onMouseDown={(e) => startSubtitleTrim(e, cue, 'out')}
                          title={isZh ? '拖拽调整字幕结束时间' : 'Trim Subtitle End'}
                          className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-amber-300/0 hover:bg-amber-300/50"
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Red DaVinci-style Playhead Line */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-[2px] bg-red-500"
              style={{ left: `${playheadLeftPx}px` }}
            >
              <div className="sticky top-0 -ml-[5px] h-2.5 w-3 rounded-b-sm bg-red-500" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

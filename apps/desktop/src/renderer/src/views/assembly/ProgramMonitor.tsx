import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Captions,
  Maximize2,
  Minimize2,
  PanelRightOpen,
  Pause,
  Play,
  Redo2,
  Repeat,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ClipColorGrade,
  SubtitleStyle,
  TimelineOverlayClip,
  TimelineSubtitleCue,
  VideoTransitionType,
} from '@airdirector/shared';
import {
  buildAudioMediaUrl,
  formatTimecode,
  type RenderedVideoClip,
  type ViewerZoom,
} from './types';

function buildCssColorGradeFilter(grade?: ClipColorGrade): string {
  if (!grade) return '';
  const parts: string[] = [];
  const brightness = Math.max(0.2, 1 + (grade.exposure ?? 0) * 0.55 + ((grade.gamma ?? 1) - 1) * 0.35);
  const contrast = Math.max(0.4, grade.contrast ?? 1);
  const saturate = Math.max(0, grade.saturation ?? 1);
  const temp = grade.temperature ?? 0;
  const tint = grade.tint ?? 0;
  if (Math.abs(brightness - 1) >= 0.01) parts.push(`brightness(${brightness.toFixed(2)})`);
  if (Math.abs(contrast - 1) >= 0.01) parts.push(`contrast(${contrast.toFixed(2)})`);
  if (Math.abs(saturate - 1) >= 0.01) parts.push(`saturate(${saturate.toFixed(2)})`);
  if (temp > 0.02) parts.push(`sepia(${Math.min(0.45, temp * 0.35).toFixed(2)})`);
  const hueDeg = Math.round(-temp * 14 + tint * 22);
  if (Math.abs(hueDeg) >= 1) parts.push(`hue-rotate(${hueDeg}deg)`);
  return parts.join(' ');
}

interface DeckSlot {
  clipId: string | null;
  url: string | null;
  trimInSec: number;
}

interface ProgramMonitorProps {
  isZh: boolean;
  fps: number;
  aspectRatio: number;
  resolutionLabel: string;
  projectId?: string | null;
  projectTitle: string;
  prevClip: RenderedVideoClip | null;
  activeClip: RenderedVideoClip | null;
  activeVideoUrl: string | null;
  nextClip: RenderedVideoClip | null;
  nextVideoUrl: string | null;
  overlayClips?: TimelineOverlayClip[];
  onActiveClipMediaEnded: () => void;
  activeSubtitle: TimelineSubtitleCue | null;
  subtitleStyle: SubtitleStyle;
  subtitlesMuted: boolean;
  videoMuted: boolean;
  playheadSec: number;
  totalDurationSec: number;
  playing: boolean;
  loop: boolean;
  volume: number;
  rightOpen: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onToggleRight: () => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (val: number) => void;
}

interface TransitionFrameStyle {
  activeOpacityFactor: number;
  activeScaleFactor: number;
  activeBlurPx: number;
  showStandbyUnderneath: boolean;
  standbyBlurPx: number;
  standbyScaleFactor: number;
  isIncomingBlend: boolean;
  activeTransitionType: VideoTransitionType;
}

const EMPTY_SLOT: DeckSlot = { clipId: null, url: null, trimInSec: 0 };

function computeTransitionStyle(
  prevClip: RenderedVideoClip | null,
  activeClip: RenderedVideoClip | null,
  playheadSec: number,
  hasStandbyVideo: boolean
): TransitionFrameStyle {
  const neutral: TransitionFrameStyle = {
    activeOpacityFactor: 1,
    activeScaleFactor: 1,
    activeBlurPx: 0,
    showStandbyUnderneath: false,
    standbyBlurPx: 0,
    standbyScaleFactor: 1,
    isIncomingBlend: false,
    activeTransitionType: 'none',
  };
  if (!activeClip) return neutral;

  const elapsedSec = Math.max(0, playheadSec - activeClip.startSec);
  const remainingSec = Math.max(0, activeClip.endSec - playheadSec);

  // 1. Second half of seam transition between prevClip and activeClip (centered on cut: [cut, cut + D/2])
  // Seam transitions are stored canonically on prevClip.clip.transitionOut (also supports legacy activeClip.clip.transitionIn).
  const incomingSeam =
    prevClip && prevClip.clip.transitionOut.type !== 'none'
      ? prevClip.clip.transitionOut
      : activeClip.clip.transitionIn;

  if (incomingSeam.type !== 'none' && incomingSeam.durationMs > 0) {
    const isSharedSeam = Boolean(prevClip && prevClip.clip.transitionOut.type !== 'none');
    const halfDur = isSharedSeam
      ? Math.min(
          activeClip.durationSec * 0.5,
          (prevClip?.durationSec ?? activeClip.durationSec) * 0.5,
          incomingSeam.durationMs / 2000
        )
      : Math.min(activeClip.durationSec * 0.5, incomingSeam.durationMs / 1000);

    if (halfDur > 0.02 && elapsedSec < halfDur) {
      // For centered shared seam: progress p goes 0.5 -> 1.0; for standalone clip-in: 0 -> 1.0
      const localT = Math.min(1, Math.max(0, elapsedSec / halfDur));
      const p = isSharedSeam ? 0.5 + 0.5 * localT : localT;

      if (incomingSeam.type === 'dip-black') {
        // Symmetric dip-to-black: fades up cleanly from pure black (0 -> 1) after cut
        return {
          ...neutral,
          activeOpacityFactor: localT,
          activeTransitionType: 'dip-black',
        };
      }
      if (incomingSeam.type === 'cross-dissolve') {
        return {
          ...neutral,
          activeOpacityFactor: p,
          showStandbyUnderneath: hasStandbyVideo,
          isIncomingBlend: true,
          activeTransitionType: 'cross-dissolve',
        };
      }
      if (incomingSeam.type === 'smooth-cut') {
        return {
          ...neutral,
          activeOpacityFactor: p,
          activeScaleFactor: 1 + (1 - localT) * 0.035,
          activeBlurPx: (1 - localT) * 3.0,
          showStandbyUnderneath: hasStandbyVideo,
          standbyBlurPx: localT * 2.5,
          standbyScaleFactor: 1 + localT * 0.02,
          isIncomingBlend: true,
          activeTransitionType: 'smooth-cut',
        };
      }
    }
  }

  // 2. First half of seam transition between activeClip and nextClip (centered on cut: [cut - D/2, cut])
  const outgoingSeam = activeClip.clip.transitionOut;
  if (outgoingSeam.type !== 'none' && outgoingSeam.durationMs > 0) {
    const halfDur = Math.min(activeClip.durationSec * 0.5, outgoingSeam.durationMs / 2000);
    if (halfDur > 0.02 && remainingSec < halfDur) {
      // localT goes 0 -> 1 as we approach the cut; centered progress p goes 0 -> 0.5
      const localT = Math.min(1, Math.max(0, 1 - remainingSec / halfDur));
      const p = 0.5 * localT;

      if (outgoingSeam.type === 'dip-black') {
        // Symmetric dip-to-black: fades smoothly to pure black (1 -> 0) into the cut
        return {
          ...neutral,
          activeOpacityFactor: 1 - localT,
          activeTransitionType: 'dip-black',
        };
      }
      if (outgoingSeam.type === 'cross-dissolve') {
        return {
          ...neutral,
          activeOpacityFactor: 1 - p,
          showStandbyUnderneath: hasStandbyVideo,
          activeTransitionType: 'cross-dissolve',
        };
      }
      if (outgoingSeam.type === 'smooth-cut') {
        return {
          ...neutral,
          activeOpacityFactor: 1 - p,
          activeScaleFactor: 1 + localT * 0.035,
          activeBlurPx: localT * 3.0,
          showStandbyUnderneath: hasStandbyVideo,
          standbyBlurPx: (1 - localT) * 3.0,
          standbyScaleFactor: 1 + (1 - localT) * 0.025,
          activeTransitionType: 'smooth-cut',
        };
      }
    }
  }

  return neutral;
}

export function ProgramMonitor({
  isZh,
  fps,
  aspectRatio,
  resolutionLabel,
  projectId,
  projectTitle,
  prevClip,
  activeClip,
  activeVideoUrl,
  nextClip,
  nextVideoUrl,
  overlayClips = [],
  onActiveClipMediaEnded,
  activeSubtitle,
  subtitleStyle,
  subtitlesMuted,
  videoMuted,
  playheadSec,
  totalDurationSec,
  playing,
  loop,
  volume,
  rightOpen,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onToggleRight,
  onTogglePlay,
  onToggleLoop,
  onSeek,
  onVolumeChange,
}: ProgramMonitorProps): React.JSX.Element {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const deckRef0 = useRef<HTMLVideoElement | null>(null);
  const deckRef1 = useRef<HTMLVideoElement | null>(null);
  const deckRefs = [deckRef0, deckRef1] as const;

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [viewerZoom, setViewerZoom] = useState<ViewerZoom>('fit');
  const [showSubtitleOverlay, setShowSubtitleOverlay] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Dual-Deck Ping-Pong state: activeSlot plays current clip, standbySlot pre-buffers next clip (or holds outgoing frame during incoming dissolve)
  const [deckState, setDeckState] = useState<{
    activeSlot: 0 | 1;
    slots: [DeckSlot, DeckSlot];
  }>({
    activeSlot: 0,
    slots: [EMPTY_SLOT, EMPTY_SLOT],
  });

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = (): void => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activeClipId = activeClip?.clip.id ?? null;
  const activeTrimInSec = (activeClip?.clip.trimInMs ?? 0) / 1000;
  const nextClipId = nextClip?.clip.id ?? null;
  const nextTrimInSec = (nextClip?.clip.trimInMs ?? 0) / 1000;

  // Check if we are currently in the second half of an incoming seam blend (hold previous clip's tail frame in standbySlot until the dissolve finishes!)
  const incomingSeamType =
    prevClip && prevClip.clip.transitionOut.type !== 'none'
      ? prevClip.clip.transitionOut.type
      : activeClip?.clip.transitionIn.type ?? 'none';
  const incomingSeamDurationMs =
    prevClip && prevClip.clip.transitionOut.type !== 'none'
      ? prevClip.clip.transitionOut.durationMs
      : activeClip?.clip.transitionIn.durationMs ?? 0;

  const inIncomingBlendWindow = Boolean(
    activeClip &&
      (incomingSeamType === 'cross-dissolve' || incomingSeamType === 'smooth-cut') &&
      incomingSeamDurationMs > 0 &&
      playheadSec - activeClip.startSec <
        Math.min(activeClip.durationSec * 0.5, incomingSeamDurationMs / 2000)
  );

  // Reconcile Dual-Deck slots whenever activeClip or nextClip changes
  useLayoutEffect(() => {
    setDeckState((prev) => {
      const curSlot = prev.activeSlot;
      const standbySlot: 0 | 1 = curSlot === 0 ? 1 : 0;
      let nextActiveSlot: 0 | 1 = curSlot;
      const nextSlots: [DeckSlot, DeckSlot] = [prev.slots[0], prev.slots[1]];

      // 1. Ensure active clip is in activeSlot (instant swap if already pre-buffered in standbySlot!)
      const activeAlreadyInCur =
        nextSlots[curSlot].clipId === activeClipId && nextSlots[curSlot].url === activeVideoUrl;
      const activePreloadedInStandby =
        Boolean(activeVideoUrl) &&
        nextSlots[standbySlot].clipId === activeClipId &&
        nextSlots[standbySlot].url === activeVideoUrl;

      if (activePreloadedInStandby) {
        nextActiveSlot = standbySlot;
      } else if (!activeAlreadyInCur) {
        nextSlots[curSlot] = {
          clipId: activeClipId,
          url: activeVideoUrl,
          trimInSec: activeTrimInSec,
        };
      }

      // 2. Pre-buffer the next clip into standbySlot — UNLESS standbySlot is currently holding the outgoing clip's tail for an incoming dissolve!
      const newStandbySlot: 0 | 1 = nextActiveSlot === 0 ? 1 : 0;
      const holdStandbyForIncomingDissolve =
        inIncomingBlendWindow &&
        Boolean(nextSlots[newStandbySlot].url) &&
        nextSlots[newStandbySlot].clipId !== activeClipId &&
        nextSlots[newStandbySlot].clipId !== nextClipId;

      if (!holdStandbyForIncomingDissolve) {
        const standbyMatchesNext =
          nextSlots[newStandbySlot].clipId === nextClipId &&
          nextSlots[newStandbySlot].url === nextVideoUrl &&
          Math.abs(nextSlots[newStandbySlot].trimInSec - nextTrimInSec) < 0.01;

        if (!standbyMatchesNext && nextVideoUrl) {
          nextSlots[newStandbySlot] = {
            clipId: nextClipId,
            url: nextVideoUrl,
            trimInSec: nextTrimInSec,
          };
        }
      }

      if (
        nextActiveSlot === prev.activeSlot &&
        nextSlots[0] === prev.slots[0] &&
        nextSlots[1] === prev.slots[1]
      ) {
        return prev;
      }
      return { activeSlot: nextActiveSlot, slots: nextSlots };
    });
  }, [
    activeClipId,
    activeVideoUrl,
    activeTrimInSec,
    nextClipId,
    nextVideoUrl,
    nextTrimInSec,
    inIncomingBlendWindow,
  ]);

  // Synchronize playback & pre-seek
  useLayoutEffect(() => {
    const activeVideo = deckRefs[deckState.activeSlot].current;
    const standbyVideo = deckRefs[deckState.activeSlot === 0 ? 1 : 0].current;

    if (standbyVideo && !standbyVideo.paused) {
      standbyVideo.pause();
    }
    if (standbyVideo) {
      standbyVideo.muted = true;
    }

    if (!activeVideo || !activeClip || !activeVideoUrl) return;
    const effectiveMuted = volume <= 0.001;
    activeVideo.muted = effectiveMuted;
    activeVideo.volume = Math.min(1, Math.max(0, volume * activeClip.clip.volume));
    activeVideo.playbackRate = Math.min(4, Math.max(0.25, activeClip.clip.speed || 1));

    const timelineOffsetSec = Math.max(0, playheadSec - activeClip.startSec);
    const targetSourceSec =
      activeClip.clip.trimInMs / 1000 + timelineOffsetSec * (activeClip.clip.speed || 1);

    const driftThreshold = playing ? 0.35 : 0.04;
    if (
      activeVideo.readyState >= 1 &&
      Math.abs(activeVideo.currentTime - targetSourceSec) > driftThreshold
    ) {
      try {
        activeVideo.currentTime = targetSourceSec;
      } catch {
        // Ignore seek before metadata loaded
      }
    }

    if (playing) {
      if (activeVideo.paused) {
        void activeVideo.play().catch(() => undefined);
      }
    } else if (!activeVideo.paused) {
      activeVideo.pause();
    }
  }, [deckState.activeSlot, activeClip, activeVideoUrl, playheadSec, playing, volume]);

  // Pre-seek standby deck to its trimInSec (only when standby holds the NEXT clip, not when holding previous clip's tail for an incoming dissolve)
  const standbySlotIndex: 0 | 1 = deckState.activeSlot === 0 ? 1 : 0;
  const standbySlotData = deckState.slots[standbySlotIndex];
  const standbyIsNextClip = standbySlotData.clipId === nextClipId && Boolean(nextClipId);

  useEffect(() => {
    const standbyVideo = deckRefs[standbySlotIndex].current;
    if (!standbyVideo || !standbySlotData.url || !standbyIsNextClip) return;
    standbyVideo.muted = true;
    if (!standbyVideo.paused) standbyVideo.pause();
    if (
      standbyVideo.readyState >= 1 &&
      Math.abs(standbyVideo.currentTime - standbySlotData.trimInSec) > 0.05
    ) {
      try {
        standbyVideo.currentTime = standbySlotData.trimInSec;
      } catch {
        // Ignore until metadata loads
      }
    }
  }, [
    standbySlotIndex,
    standbySlotData.clipId,
    standbySlotData.url,
    standbySlotData.trimInSec,
    standbyIsNextClip,
  ]);

  const handleDeckLoadedMetadata = (slotIdx: 0 | 1): void => {
    const video = deckRefs[slotIdx].current;
    const slot = deckState.slots[slotIdx];
    if (!video || !slot.url) return;
    const isActive = slotIdx === deckState.activeSlot;

    if (!isActive) {
      video.muted = true;
      video.pause();
      try {
        video.currentTime = slot.trimInSec;
      } catch {
        // Ignore
      }
      return;
    }

    if (activeClip) {
      const timelineOffsetSec = Math.max(0, playheadSec - activeClip.startSec);
      const targetSourceSec =
        activeClip.clip.trimInMs / 1000 + timelineOffsetSec * (activeClip.clip.speed || 1);
      try {
        video.currentTime = targetSourceSec;
      } catch {
        // Ignore
      }
      if (playing) {
        void video.play().catch(() => undefined);
      }
    }
  };

  const handleToggleFullscreen = (): void => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      setIsFullscreen(false);
    } else {
      void el.requestFullscreen?.().catch(() => undefined);
      setIsFullscreen(true);
    }
  };

  useEffect(() => {
    const onFsChange = (): void => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const pad = 20;
  const availW = Math.max(160, stageSize.width - pad);
  const availH = Math.max(90, stageSize.height - pad);
  const safeAspect = aspectRatio > 0.2 ? aspectRatio : 16 / 9;

  let frameW = Math.min(availW, availH * safeAspect);
  let frameH = frameW / safeAspect;
  if (viewerZoom === '50') {
    frameW *= 0.65;
    frameH *= 0.65;
  }

  const compactBar = stageSize.width > 0 && stageSize.width < 520;
  const wideBar = stageSize.width === 0 || stageSize.width >= 640;
  const effectiveMuted = volume <= 0.001;
  const clipZoom = activeClip?.clip.zoom ?? 1;
  const clipOpacity = activeClip?.clip.opacity ?? 1;

  // Compute live GPU-composited transition visual state for the current frame
  const hasStandbyVideo = Boolean(standbySlotData.url) && standbySlotData.clipId !== activeClipId;
  const transitionStyle = computeTransitionStyle(prevClip, activeClip, playheadSec, hasStandbyVideo);

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[#0d1016]">
      {/* Viewer Header Bar */}
      <div
        className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3 text-[11px]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-slate-200">
            {activeClip
              ? `${activeClip.chapterCode} · ${
                  activeClip.shot
                    ? `S${String(activeClip.shot.shotNo).padStart(2, '0')} `
                    : `#${activeClip.index + 1} `
                }${activeClip.clip.title}`
              : projectTitle}
          </span>
          {transitionStyle.activeTransitionType !== 'none' && (
            <span className="shrink-0 rounded border border-indigo-400/40 bg-indigo-500/20 px-1.5 py-0.5 mono text-[9px] text-indigo-200">
              {transitionStyle.activeTransitionType === 'cross-dissolve'
                ? isZh
                  ? '交叉叠化'
                  : 'Dissolve'
                : transitionStyle.activeTransitionType === 'dip-black'
                  ? isZh
                    ? '黑场过渡'
                    : 'Dip Black'
                  : isZh
                    ? '平滑硬切'
                    : 'Smooth Cut'}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="mono hidden rounded border border-white/8 bg-[#151820] px-1.5 py-0.5 text-[10px] text-slate-400 sm:inline-block">
            {resolutionLabel}
          </span>

          {!rightOpen && (
            <button
              type="button"
              onClick={onToggleRight}
              title={isZh ? '展开检查器 / 混音器' : 'Open Inspector / Mixer'}
              className="flex h-6 w-6 items-center justify-center rounded border border-white/10 bg-[#1d222e] text-slate-300 transition hover:border-blue-500/40 hover:text-blue-300"
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Adaptive Aspect-Ratio Viewer Stage */}
      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2.5"
      >
        <div
          style={
            stageSize.width > 0 && stageSize.height > 0
              ? {
                  width: `${Math.round(frameW)}px`,
                  height: `${Math.round(frameH)}px`,
                }
              : undefined
          }
          className="dark-overlay relative flex aspect-video max-h-full max-w-full flex-col items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black shadow-2xl"
        >
          {/* Persistent Dual-Deck Video Layer with Live Transition Compositing */}
          {!videoMuted && (
            <>
              {([0, 1] as const).map((slotIdx) => {
                const slot = deckState.slots[slotIdx];
                const isActive = slotIdx === deckState.activeSlot;
                const activeVisible = isActive && Boolean(activeVideoUrl) && Boolean(slot.url);
                const standbyVisible =
                  !isActive &&
                  transitionStyle.showStandbyUnderneath &&
                  Boolean(slot.url) &&
                  Boolean(activeVideoUrl);

                const computedOpacity = activeVisible
                  ? clipOpacity * transitionStyle.activeOpacityFactor
                  : standbyVisible
                    ? 1
                    : 0;

                const computedScale = activeVisible
                  ? clipZoom * transitionStyle.activeScaleFactor
                  : standbyVisible
                    ? transitionStyle.standbyScaleFactor
                    : 1;

                const computedBlur = activeVisible
                  ? transitionStyle.activeBlurPx
                  : standbyVisible
                    ? transitionStyle.standbyBlurPx
                    : 0;

                const gradeFilter = isActive ? buildCssColorGradeFilter(activeClip?.clip.colorGrade) : '';
                const combinedFilter = [
                  gradeFilter,
                  computedBlur > 0.05 ? `blur(${computedBlur.toFixed(1)}px)` : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                const panX = isActive ? (activeClip?.clip.reframe?.panX ?? 0) * 18 : 0;
                const panY = isActive ? (activeClip?.clip.reframe?.panY ?? 0) * 18 : 0;

                return (
                  <video
                    key={slotIdx}
                    ref={deckRefs[slotIdx]}
                    src={slot.url ?? undefined}
                    preload="auto"
                    playsInline
                    muted={!isActive || effectiveMuted}
                    onLoadedMetadata={() => handleDeckLoadedMetadata(slotIdx)}
                    onEnded={() => {
                      if (isActive) onActiveClipMediaEnded();
                    }}
                    style={{
                      transform: `translate(${panX.toFixed(1)}%, ${panY.toFixed(1)}%) scale(${computedScale})`,
                      opacity: computedOpacity,
                      filter: combinedFilter || undefined,
                      zIndex: activeVisible ? 10 : standbyVisible ? 5 : 0,
                    }}
                    className={`pointer-events-none absolute inset-0 h-full w-full ${
                      viewerZoom === '100' ? 'object-cover' : 'object-contain'
                    } bg-black`}
                  />
                );
              })}

              {/* V2 Overlay Layer (Title Cards & Media PiP/B-Roll) */}
              {overlayClips
                .filter((ov) => {
                  const tMs = Math.round(playheadSec * 1000);
                  return tMs >= ov.startMs && tMs <= ov.startMs + ov.durationMs;
                })
                .map((ov) => {
                  if (ov.kind === 'title' && ov.titleText) {
                    return (
                      <div
                        key={ov.id}
                        style={{
                          left: `${Math.round(ov.x * 100)}%`,
                          top: `${Math.round(ov.y * 100)}%`,
                          transform: 'translate(-50%, -50%)',
                          opacity: ov.opacity,
                          color: ov.textColor || '#ffffff',
                          fontSize: `${Math.max(14, Math.round((ov.fontSize ?? 42) * 0.55))}px`,
                          background: `rgba(0, 0, 0, ${ov.bgOpacity ?? 0.55})`,
                        }}
                        className="pointer-events-none absolute z-25 rounded-md px-3 py-1 font-semibold tracking-wide shadow-lg backdrop-blur-sm"
                      >
                        {ov.titleText}
                      </div>
                    );
                  }
                  const mediaUrl = buildAudioMediaUrl(projectId, ov.source, ov.relPath);
                  if (!mediaUrl) return null;
                  return (
                    <img
                      key={ov.id}
                      src={mediaUrl}
                      alt={ov.title}
                      style={{
                        left: `${Math.round(ov.x * 100)}%`,
                        top: `${Math.round(ov.y * 100)}%`,
                        width: `${Math.round(ov.scale * 100)}%`,
                        transform: 'translate(-50%, -50%)',
                        opacity: ov.opacity,
                      }}
                      className="pointer-events-none absolute z-25 rounded border border-white/20 object-contain shadow-xl"
                    />
                  );
                })}
            </>
          )}

          {/* Fallback Slate (also respects transition opacity/scale/blur so transitions preview even before video renders!) */}
          {videoMuted ? (
            <div className="relative z-20 flex flex-col items-center justify-center gap-1 text-slate-500">
              <span className="mono text-[11px] uppercase tracking-wider">V1 Track Disabled</span>
            </div>
          ) : !activeVideoUrl ? (
            <button
              type="button"
              onClick={onTogglePlay}
              style={{
                transform: `scale(${clipZoom * transitionStyle.activeScaleFactor})`,
                opacity: clipOpacity * transitionStyle.activeOpacityFactor,
                filter:
                  transitionStyle.activeBlurPx > 0.05
                    ? `blur(${transitionStyle.activeBlurPx.toFixed(1)}px)`
                    : undefined,
              }}
              className="group relative z-20 flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#141822] via-[#0e1118] to-[#111722] px-4 text-center focus:outline-none"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-300 transition group-hover:border-blue-400/50 group-hover:bg-blue-500/15 group-hover:text-blue-200">
                {playing ? (
                  <Pause className="h-5 w-5" />
                ) : (
                  <Play className="h-5 w-5 translate-x-0.5" />
                )}
              </div>
              <div className="mt-2 max-w-full truncate text-xs font-medium text-slate-300">
                {activeClip
                  ? activeClip.clip.title
                  : isZh
                    ? '未选中片段'
                    : 'No clip selected'}
              </div>
              <div className="mono mt-0.5 text-[10px] text-slate-500">
                {resolutionLabel}
                {activeClip?.shot?.brief?.framing ? ` · ${activeClip.shot.brief.framing}` : ''}
                {activeClip && activeClip.clip.speed !== 1 ? ` · ${activeClip.clip.speed}x` : ''}
              </div>
            </button>
          ) : null}

          {/* Live Styled Subtitle Overlay Preview */}
          {showSubtitleOverlay && !subtitlesMuted && activeSubtitle && activeSubtitle.text.trim() && (
            <div
              className={`pointer-events-none absolute inset-x-4 z-30 flex justify-center ${
                subtitleStyle.positionY === 'top'
                  ? 'top-3'
                  : subtitleStyle.positionY === 'middle'
                    ? 'top-1/2 -translate-y-1/2'
                    : 'bottom-3'
              }`}
            >
              <div
                style={{
                  fontSize: `${Math.max(10, Math.round((subtitleStyle.fontSize / 1080) * Math.max(180, frameH) * 1.45))}px`,
                  color: subtitleStyle.textColor,
                  backgroundColor: `rgba(0, 0, 0, ${subtitleStyle.bgOpacity})`,
                }}
                className="max-w-[88%] whitespace-pre-wrap rounded-md px-3 py-1 text-center leading-snug shadow backdrop-blur-sm"
              >
                {activeSubtitle.text}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* DaVinci Transport Controls */}
      <div
        className="grid h-10 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-t px-3"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {/* Left: Undo/Redo + Live Timecode */}
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              title={isZh ? '撤销 (⌘Z)' : 'Undo (⌘Z)'}
              className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200 disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              title={isZh ? '重做 (⇧⌘Z)' : 'Redo (⇧⌘Z)'}
              className="rounded p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-200 disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="h-3.5 w-px shrink-0 bg-white/10" />

          <div className="mono flex min-w-0 items-center gap-1 truncate text-[11px] tabular-nums">
            <span className="text-slate-200">{formatTimecode(playheadSec, fps)}</span>
            {!compactBar && (
              <span className="text-slate-500">/ {formatTimecode(totalDurationSec, fps)}</span>
            )}
          </div>
        </div>

        {/* Center: Transport Cluster (strictly centered) */}
        <div className="flex items-center justify-center gap-1">
          <button
            type="button"
            onClick={() => onSeek(0)}
            className="rounded p-1.5 text-slate-300 transition hover:bg-white/5"
            title={isZh ? '跳至开头 (Home)' : 'Start (Home)'}
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onSeek(Math.max(0, playheadSec - 1 / fps))}
            className="rounded p-1.5 text-slate-300 transition hover:bg-white/5"
            title={isZh ? '上一帧 (←)' : 'Prev Frame (←)'}
          >
            <StepBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white shadow transition hover:bg-blue-500"
            title={isZh ? '播放 / 暂停 (Space)' : 'Play / Pause (Space)'}
          >
            {playing ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[1px]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onSeek(Math.min(totalDurationSec, playheadSec + 1 / fps))}
            className="rounded p-1.5 text-slate-300 transition hover:bg-white/5"
            title={isZh ? '下一帧 (→)' : 'Next Frame (→)'}
          >
            <StepForward className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onSeek(totalDurationSec)}
            className="rounded p-1.5 text-slate-300 transition hover:bg-white/5"
            title={isZh ? '跳至末尾 (End)' : 'End (End)'}
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleLoop}
            className={`rounded p-1.5 transition ${
              loop ? 'bg-blue-500/15 text-blue-400' : 'text-slate-400 hover:bg-white/5'
            }`}
            title={isZh ? '循环播放' : 'Loop'}
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Right: Viewer Zoom + Subtitles + Volume + Fullscreen */}
        <div className="flex min-w-0 items-center justify-end gap-1.5">
          {wideBar && (
            <>
              <div className="flex shrink-0 items-center rounded border border-white/10 bg-[#151820] p-0.5 text-[9px]">
                {(['fit', '50', '100'] as ViewerZoom[]).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setViewerZoom(z)}
                    className={`rounded px-1.5 py-0.5 mono transition ${
                      viewerZoom === z
                        ? 'bg-blue-500/25 text-blue-300'
                        : 'text-slate-500 hover:text-slate-200'
                    }`}
                  >
                    {z === 'fit' ? (isZh ? '适配' : 'Fit') : `${z}%`}
                  </button>
                ))}
              </div>
              <span className="h-3.5 w-px shrink-0 bg-white/10" />
            </>
          )}

          <button
            type="button"
            onClick={() => setShowSubtitleOverlay((v) => !v)}
            title={isZh ? '显示/隐藏字幕叠加' : 'Toggle Subtitle Overlay'}
            className={`shrink-0 rounded p-1.5 transition ${
              showSubtitleOverlay && !subtitlesMuted
                ? 'bg-amber-500/15 text-amber-300'
                : 'text-slate-400 hover:bg-white/5'
            }`}
          >
            <Captions className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onVolumeChange(effectiveMuted ? 0.8 : 0)}
            title={effectiveMuted ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute'}
            className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
          >
            {effectiveMuted ? (
              <VolumeX className="h-3.5 w-3.5" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>

          {!compactBar && (
            <div className="flex shrink-0 items-center gap-1.5">
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                className="h-1 w-16 accent-blue-500"
              />
              {wideBar && (
                <span className="mono w-7 text-right text-[10px] tabular-nums text-slate-400">
                  {Math.round(volume * 100)}%
                </span>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isZh ? '全屏预览' : 'Fullscreen Preview'}
            className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
    </section>
  );
}

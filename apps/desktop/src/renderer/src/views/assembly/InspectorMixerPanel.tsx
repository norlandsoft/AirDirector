import { useState } from 'react';
import {
  Captions,
  Film,
  Layers,
  Loader2,
  Mic,
  Palette,
  PanelRightClose,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  DEFAULT_CLIP_COLOR_GRADE,
  type AudioTrackKind,
  type ClipColorGrade,
  type SubtitleStyle,
  type TimelineAudioClip,
  type TimelineOverlayClip,
  type TimelineSubtitleCue,
  type TimelineVideoClip,
  type VideoTransitionType,
} from '@airdirector/shared';
import {
  formatTimecode,
  isAudioTrackAudible,
  MIN_CLIP_DURATION_MS,
  type RenderedVideoClip,
  type RightDockTab,
  type TrackId,
  type TracksStateMap,
} from './types';

const SUBTITLE_COLORS = ['#ffffff', '#fde047', '#bae6fd', '#e2e8f0'] as const;

const DB_MARKS = ['0', '-5', '-10', '-15', '-20', '-30', '-45', '-60'];
const SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;
const TRANSITION_DURATION_PRESETS_MS = [300, 500, 1000, 1500, 2000] as const;
const TRANSITION_OPTIONS: Array<{ value: VideoTransitionType; zh: string; en: string }> = [
  { value: 'cross-dissolve', zh: '交叉叠化', en: 'Cross Dissolve' },
  { value: 'dip-black', zh: '黑场过渡', en: 'Dip to Black' },
  { value: 'smooth-cut', zh: '平滑硬切', en: 'Smooth Cut' },
];

export interface SelectedTransitionSeam {
  leftClip: RenderedVideoClip;
  rightClip: RenderedVideoClip;
}

interface InspectorMixerPanelProps {
  isZh: boolean;
  fps: number;
  widthPx: number;
  activeTab: RightDockTab;
  onTabChange: (tab: RightDockTab) => void;
  onCollapse: () => void;
  activeClip: RenderedVideoClip | null;
  selectedTransitionSeam: SelectedTransitionSeam | null;
  activeAudioClip: TimelineAudioClip | null;
  audioClips: TimelineAudioClip[];
  activeSubtitle: TimelineSubtitleCue | null;
  subtitleStyle: SubtitleStyle;
  playing: boolean;
  playheadSec: number;
  masterVolume: number;
  onMasterVolumeChange: (val: number) => void;
  tracksState: TracksStateMap;
  onToggleTrackMute: (track: TrackId) => void;
  onToggleTrackSolo: (track: TrackId) => void;
  onTrackVolumeChange: (track: TrackId, volume: number) => void;
  onUpdateClip: (clipId: string, patch: Partial<TimelineVideoClip>) => void;
  onResetClip: (clipId: string) => void;
  onDeleteVideoClip: (clipId: string) => void;
  onSetSeamTransition: (
    leftClipId: string,
    type: VideoTransitionType,
    durationMs?: number
  ) => void;
  onUpdateAudioClip: (clipId: string, patch: Partial<TimelineAudioClip>) => void;
  onDeleteAudioClip: (clipId: string) => void;
  onUpdateSubtitle: (cueId: string, patch: Partial<TimelineSubtitleCue>) => void;
  onDeleteSubtitle: (cueId: string) => void;
  onUpdateSubtitleStyle: (patch: Partial<SubtitleStyle>) => void;
  overlayClips?: TimelineOverlayClip[];
  onUpdateOverlayClip?: (overlayId: string, patch: Partial<TimelineOverlayClip>) => void;
  onDeleteOverlayClip?: (overlayId: string) => void;
  onAddPresetOverlay?: (preset: 'cta' | 'chapter') => void;
  onReplaceAudioClipWithTts?: (
    clip: TimelineAudioClip,
    newText: string
  ) => Promise<void>;
  lutOptions?: Array<{ label: string; relPath: string; source: 'project' | 'library' }>;
  canAutoColorMatch?: boolean;
  autoColorMatching?: boolean;
  onAutoColorMatch?: (clipId: string) => void;
  realMeterLevels?: {
    left: number;
    right: number;
    perTrack: Partial<Record<AudioTrackKind, number>>;
  };
}

export function InspectorMixerPanel({
  isZh,
  fps,
  widthPx,
  activeTab,
  onTabChange,
  onCollapse,
  activeClip,
  selectedTransitionSeam,
  activeAudioClip,
  audioClips,
  activeSubtitle,
  subtitleStyle,
  playing,
  playheadSec,
  masterVolume,
  onMasterVolumeChange,
  tracksState,
  onToggleTrackMute,
  onToggleTrackSolo,
  onTrackVolumeChange,
  onUpdateClip,
  onResetClip,
  onDeleteVideoClip,
  onSetSeamTransition,
  onUpdateAudioClip,
  onDeleteAudioClip,
  onUpdateSubtitle,
  onDeleteSubtitle,
  onUpdateSubtitleStyle,
  overlayClips = [],
  onUpdateOverlayClip,
  onDeleteOverlayClip,
  onAddPresetOverlay,
  onReplaceAudioClipWithTts,
  lutOptions = [],
  canAutoColorMatch = false,
  autoColorMatching = false,
  onAutoColorMatch,
  realMeterLevels,
}: InspectorMixerPanelProps): React.JSX.Element {
  const compact = widthPx < 255;
  const [sectionTtsText, setSectionTtsText] = useState('');
  const [sectionTtsBusy, setSectionTtsBusy] = useState(false);
  const [sectionTtsError, setSectionTtsError] = useState<string | null>(null);
  const [showMoreColorSettings, setShowMoreColorSettings] = useState(false);
  const [showMoreAudioSettings, setShowMoreAudioSettings] = useState(false);

  const tabs: Array<{ id: RightDockTab; icon: typeof Film; zh: string; en: string }> = [
    { id: 'video', icon: Film, zh: '视频', en: 'Video' },
    { id: 'audio', icon: Volume2, zh: '音频', en: 'Audio' },
    { id: 'subtitle', icon: Captions, zh: '字幕', en: 'Sub' },
    { id: 'mixer', icon: Sliders, zh: '混音', en: 'Mixer' },
  ];

  const playheadMs = Math.round(playheadSec * 1000);
  const trackHasActiveClip = (track: AudioTrackKind): boolean =>
    audioClips.some(
      (c) =>
        c.track === track &&
        playheadMs >= c.startMs &&
        playheadMs <= c.startMs + (c.trimOutMs - c.trimInMs)
    );

  const levelForTrack = (track: AudioTrackKind, _seed: number): number => {
    if (!playing || !isAudioTrackAudible(track, tracksState)) return 0;
    const real = realMeterLevels?.perTrack[track];
    if (typeof real === 'number') {
      return Math.min(100, Math.max(0, real));
    }
    const hasClip = trackHasActiveClip(track);
    if (!hasClip) return 0;
    return Math.min(96, Math.max(8, 35 * tracksState[track].volume * masterVolume));
  };

  return (
    <aside
      className="flex h-full min-h-0 min-w-0 shrink-0 flex-col border-l select-none"
      style={{
        width: `${widthPx}px`,
        background: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Inspector Mode Tabs */}
      <div
        className="flex h-9 shrink-0 items-center justify-between gap-1 border-b px-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-0.5">
          {tabs.map(({ id, icon: Icon, zh, en }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onTabChange(id)}
                title={isZh ? zh : en}
                className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium transition ${
                  active
                    ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                    : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                {!compact && <span className="truncate">{isZh ? zh : en}</span>}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onCollapse}
          title={isZh ? '收起检查器' : 'Collapse Inspector'}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-transparent text-slate-400 transition hover:border-white/10 hover:bg-white/5 hover:text-slate-100"
        >
          <PanelRightClose className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Tab Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {activeTab === 'video' && (
          <div className="space-y-3">
            {/* Strictly exclusive: show Transition Inspector OR Video Clip Inspector OR empty hint */}
            {selectedTransitionSeam ? (
              <div className="space-y-2.5 rounded-lg border border-indigo-500/40 bg-indigo-950/20 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-indigo-300">
                    {isZh ? '剪辑点转场设置' : 'Cut-Point Transition'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onSetSeamTransition(selectedTransitionSeam.leftClip.clip.id, 'none', 0)
                    }
                    title={isZh ? '移除此转场' : 'Remove Transition'}
                    className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] text-rose-300 transition hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                    <span>{isZh ? '移除' : 'Remove'}</span>
                  </button>
                </div>

                <div className="mono truncate rounded bg-black/25 px-2 py-1 text-[9px] text-slate-300">
                  {selectedTransitionSeam.leftClip.clip.title} ⇄{' '}
                  {selectedTransitionSeam.rightClip.clip.title}
                </div>

                <div className="grid grid-cols-3 gap-1 text-[10px]">
                  {TRANSITION_OPTIONS.map((opt) => {
                    const active =
                      selectedTransitionSeam.leftClip.clip.transitionOut.type === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          onSetSeamTransition(
                            selectedTransitionSeam.leftClip.clip.id,
                            opt.value,
                            selectedTransitionSeam.leftClip.clip.transitionOut.durationMs || 500
                          )
                        }
                        className={`rounded py-1 font-medium transition ${
                          active
                            ? 'border border-indigo-400/60 bg-indigo-500/30 text-indigo-100'
                            : 'border border-transparent bg-white/5 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {isZh ? opt.zh : opt.en}
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const maxMs = Math.min(
                    3000,
                    Math.max(
                      300,
                      Math.round(
                        Math.min(
                          selectedTransitionSeam.leftClip.durationSec,
                          selectedTransitionSeam.rightClip.durationSec
                        ) * 1000
                      )
                    )
                  );
                  const curMs = Math.min(
                    maxMs,
                    selectedTransitionSeam.leftClip.clip.transitionOut.durationMs || 500
                  );
                  return (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-slate-400">{isZh ? '持续时长' : 'Duration'}</span>
                        <span className="mono text-indigo-200">
                          {(curMs / 1000).toFixed(2)}s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={150}
                        max={maxMs}
                        step={50}
                        value={curMs}
                        onChange={(e) =>
                          onSetSeamTransition(
                            selectedTransitionSeam.leftClip.clip.id,
                            selectedTransitionSeam.leftClip.clip.transitionOut.type === 'none'
                              ? 'cross-dissolve'
                              : selectedTransitionSeam.leftClip.clip.transitionOut.type,
                            Number(e.target.value)
                          )
                        }
                        className="h-1 w-full accent-indigo-400"
                      />
                      <div className="grid grid-cols-5 gap-1">
                        {TRANSITION_DURATION_PRESETS_MS.filter((ms) => ms <= maxMs).map((ms) => (
                          <button
                            key={ms}
                            type="button"
                            onClick={() =>
                              onSetSeamTransition(
                                selectedTransitionSeam.leftClip.clip.id,
                                selectedTransitionSeam.leftClip.clip.transitionOut.type === 'none'
                                  ? 'cross-dissolve'
                                  : selectedTransitionSeam.leftClip.clip.transitionOut.type,
                                ms
                              )
                            }
                            className={`rounded py-0.5 mono text-[9px] transition ${
                              Math.abs(curMs - ms) < 30
                                ? 'border border-indigo-400/50 bg-indigo-500/30 text-indigo-100'
                                : 'border border-transparent bg-white/5 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {(ms / 1000).toFixed(1)}s
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            ) : activeClip ? (
              <>
                <div className="rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="mono text-[10px] font-semibold text-blue-300">
                      {activeClip.chapterCode}
                      {activeClip.shot
                        ? `-S${String(activeClip.shot.shotNo).padStart(2, '0')}`
                        : ` #${activeClip.index + 1}`}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onResetClip(activeClip.clip.id)}
                        title={isZh ? '重置片段裁剪与变换参数' : 'Reset Clip Trim & Transform'}
                        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] text-slate-400 transition hover:bg-white/8 hover:text-slate-200"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        <span>{isZh ? '重置' : 'Reset'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={tracksState.v1.locked}
                        onClick={() => onDeleteVideoClip(activeClip.clip.id)}
                        title={isZh ? '从视频轨道移除此片段' : 'Remove clip from video track'}
                        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] text-red-400/90 transition hover:bg-red-500/15 hover:text-red-300 disabled:opacity-35"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                        <span>{isZh ? '移除' : 'Remove'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 truncate text-xs font-medium text-slate-200">
                    {activeClip.clip.title}
                  </div>
                </div>

                {/* Timing & Source Trim */}
                <div className="space-y-2.5 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {isZh ? '裁剪与变速 (Trim & Speed)' : 'Trim & Speed'}
                    </span>
                    <span className="mono text-[10px] text-blue-300">
                      {activeClip.durationSec.toFixed(2)}s
                    </span>
                  </div>

                  {/* Trim In */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">{isZh ? '入点裁剪 (In)' : 'Trim In'}</span>
                      <span className="mono text-slate-200">
                        {formatTimecode(activeClip.clip.trimInMs / 1000, fps)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, activeClip.clip.trimOutMs - MIN_CLIP_DURATION_MS)}
                      step={50}
                      value={activeClip.clip.trimInMs}
                      onChange={(e) =>
                        onUpdateClip(activeClip.clip.id, { trimInMs: Number(e.target.value) })
                      }
                      className="h-1 w-full accent-blue-500"
                    />
                  </div>

                  {/* Trim Out */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">{isZh ? '出点裁剪 (Out)' : 'Trim Out'}</span>
                      <span className="mono text-slate-200">
                        {formatTimecode(activeClip.clip.trimOutMs / 1000, fps)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={activeClip.clip.trimInMs + MIN_CLIP_DURATION_MS}
                      max={activeClip.clip.sourceDurationMs}
                      step={50}
                      value={activeClip.clip.trimOutMs}
                      onChange={(e) =>
                        onUpdateClip(activeClip.clip.id, { trimOutMs: Number(e.target.value) })
                      }
                      className="h-1 w-full accent-blue-500"
                    />
                  </div>

                  {/* Speed */}
                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">{isZh ? '播放变速' : 'Speed'}</span>
                      <span className="mono text-slate-200">
                        {Math.round(activeClip.clip.speed * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={4}
                      step={0.05}
                      value={activeClip.clip.speed}
                      onChange={(e) =>
                        onUpdateClip(activeClip.clip.id, { speed: Number(e.target.value) })
                      }
                      className="h-1 w-full accent-blue-500"
                    />
                    <div className="grid grid-cols-4 gap-1 pt-0.5">
                      {SPEED_PRESETS.map((sp) => (
                        <button
                          key={sp}
                          type="button"
                          onClick={() => onUpdateClip(activeClip.clip.id, { speed: sp })}
                          className={`rounded py-0.5 mono text-[9px] transition ${
                            Math.abs(activeClip.clip.speed - sp) < 0.01
                              ? 'bg-blue-500/25 text-blue-300 border border-blue-500/40'
                              : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                          }`}
                        >
                          {sp}x
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Transform */}
                <div className="space-y-2.5 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {isZh ? '画面变换 (Transform)' : 'Transform'}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">{isZh ? '缩放 (Zoom)' : 'Zoom'}</span>
                      <span className="mono text-slate-200">
                        {Math.round(activeClip.clip.zoom * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={2.5}
                      step={0.05}
                      value={activeClip.clip.zoom}
                      onChange={(e) =>
                        onUpdateClip(activeClip.clip.id, { zoom: Number(e.target.value) })
                      }
                      className="h-1 w-full accent-blue-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">{isZh ? '不透明度' : 'Opacity'}</span>
                      <span className="mono text-slate-200">
                        {Math.round(activeClip.clip.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={activeClip.clip.opacity}
                      onChange={(e) =>
                        onUpdateClip(activeClip.clip.id, { opacity: Number(e.target.value) })
                      }
                      className="h-1 w-full accent-blue-500"
                    />
                  </div>

                  {/* Reframe Pan X / Y (crucial for 9:16 & 1:1 reframing) */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[9px] text-slate-400">
                        <span>Pan X</span>
                        <span className="mono text-slate-300">
                          {Math.round((activeClip.clip.reframe?.panX ?? 0) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={activeClip.clip.reframe?.panX ?? 0}
                        onChange={(e) =>
                          onUpdateClip(activeClip.clip.id, {
                            reframe: {
                              panX: Number(e.target.value),
                              panY: activeClip.clip.reframe?.panY ?? 0,
                            },
                          })
                        }
                        className="h-1 w-full accent-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[9px] text-slate-400">
                        <span>Pan Y</span>
                        <span className="mono text-slate-300">
                          {Math.round((activeClip.clip.reframe?.panY ?? 0) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={activeClip.clip.reframe?.panY ?? 0}
                        onChange={(e) =>
                          onUpdateClip(activeClip.clip.id, {
                            reframe: {
                              panX: activeClip.clip.reframe?.panX ?? 0,
                              panY: Number(e.target.value),
                            },
                          })
                        }
                        className="h-1 w-full accent-blue-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Local Cinema Color Grading + 3D LUT + Auto Shot Match */}
                {(() => {
                  const grade: ClipColorGrade = {
                    ...DEFAULT_CLIP_COLOR_GRADE,
                    ...(activeClip.clip.colorGrade ?? {}),
                  };
                  const patchGrade = (partial: Partial<ClipColorGrade>) =>
                    onUpdateClip(activeClip.clip.id, {
                      colorGrade: { ...grade, ...partial },
                    });
                  return (
                    <div className="space-y-2 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-300/90">
                          <Palette className="h-3 w-3" />
                          <span>{isZh ? '电影调色与 LUT' : 'Color Grading & LUT'}</span>
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowMoreColorSettings((v) => !v)}
                            className="text-[9px] text-blue-300 hover:text-blue-200"
                          >
                            {showMoreColorSettings
                              ? isZh
                                ? '收起'
                                : 'Less'
                              : isZh
                                ? '更多设置...'
                                : 'More...'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateClip(activeClip.clip.id, {
                                colorGrade: { ...DEFAULT_CLIP_COLOR_GRADE },
                              })
                            }
                            className="text-[9px] text-slate-400 hover:text-slate-200"
                          >
                            {isZh ? '归零' : 'Reset'}
                          </button>
                        </div>
                      </div>

                      {onAutoColorMatch && (
                        <button
                          type="button"
                          disabled={!canAutoColorMatch || autoColorMatching}
                          onClick={() => onAutoColorMatch(activeClip.clip.id)}
                          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-1 text-[10px] font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-40"
                        >
                          {autoColorMatching ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Sparkles className="h-3 w-3" />
                          )}
                          <span>
                            {isZh ? '一键匹配上一镜色彩 (Auto Match)' : 'Auto Color Match Prev Clip'}
                          </span>
                        </button>
                      )}

                      {showMoreColorSettings &&
                        (
                          [
                            ['exposure', isZh ? '曝光' : 'Exposure', -0.6, 0.6, 0.02, grade.exposure],
                            ['contrast', isZh ? '对比度' : 'Contrast', 0.6, 1.6, 0.02, grade.contrast],
                            ['saturation', isZh ? '饱和度' : 'Saturation', 0, 1.8, 0.02, grade.saturation],
                            ['temperature', isZh ? '色温 (冷/暖)' : 'Temp', -0.6, 0.6, 0.02, grade.temperature],
                            ['tint', isZh ? '色调 (绿/品)' : 'Tint', -0.5, 0.5, 0.02, grade.tint],
                            ['gamma', isZh ? '中间调 Gamma' : 'Gamma', 0.6, 1.5, 0.02, grade.gamma],
                          ] as const
                        ).map(([field, label, min, max, step, val]) => (
                          <div key={field} className="space-y-0.5">
                            <div className="flex items-center justify-between text-[9px]">
                              <span className="text-slate-400">{label}</span>
                              <span className="mono text-slate-300">{val.toFixed(2)}</span>
                            </div>
                            <input
                              type="range"
                              min={min}
                              max={max}
                              step={step}
                              value={val}
                              onChange={(e) => patchGrade({ [field]: Number(e.target.value) })}
                              className="h-1 w-full accent-amber-400"
                            />
                          </div>
                        ))}

                      <div className="space-y-1 pt-1 border-t border-white/8">
                        <label className="text-[9px] text-slate-400">
                          {isZh ? '3D LUT (.cube)' : '3D LUT (.cube)'}
                        </label>
                        <select
                          value={grade.lutRelPath ? `${grade.lutSource}:${grade.lutRelPath}` : ''}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (!v) {
                              patchGrade({ lutRelPath: null });
                              return;
                            }
                            const [src, ...rest] = v.split(':');
                            patchGrade({
                              lutSource: src === 'project' ? 'project' : 'library',
                              lutRelPath: rest.join(':'),
                            });
                          }}
                          className="w-full rounded border border-white/10 bg-[#0d1017] px-2 py-1 text-[10px] text-slate-200"
                        >
                          <option value="">{isZh ? '无 LUT（原色）' : 'None'}</option>
                          {lutOptions.map((lut) => (
                            <option
                              key={`${lut.source}:${lut.relPath}`}
                              value={`${lut.source}:${lut.relPath}`}
                            >
                              {lut.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })()}
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
                {isZh
                  ? '在时间线中选中视频片段或转场以查看属性'
                  : 'Select a video clip or transition on the timeline to inspect'}
              </div>
            )}

            {/* V2 Overlay / Tutorial PiP / Ad CTA Layer Manager */}
            <div className="space-y-2 rounded-lg border border-cyan-500/20 bg-[#10151f] p-2.5">
              <div className="flex items-center justify-between gap-1">
                <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                  <Layers className="h-3 w-3" />
                  {isZh ? `V2 叠加 / 画中画 / CTA (${overlayClips.length})` : `V2 Overlays (${overlayClips.length})`}
                </span>
                {onAddPresetOverlay && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onAddPresetOverlay('cta')}
                      className="rounded border border-indigo-400/35 bg-indigo-500/15 px-1.5 py-0.5 text-[9px] text-indigo-200 hover:bg-indigo-500/25"
                    >
                      +CTA
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddPresetOverlay('chapter')}
                      className="rounded border border-cyan-400/35 bg-cyan-500/15 px-1.5 py-0.5 text-[9px] text-cyan-200 hover:bg-cyan-500/25"
                    >
                      {isZh ? '+章节卡' : '+Card'}
                    </button>
                  </div>
                )}
              </div>
              {overlayClips.length === 0 ? (
                <div className="text-[10px] text-slate-500">
                  {isZh
                    ? '可从左侧媒体箱点击 +V2 叠加录屏/幻灯片/产品图，或点击上方添加广告 CTA / 教程章节卡。'
                    : 'Use +V2 from Media Bin for PiP/Slides or add a CTA/Chapter card above.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {overlayClips.map((ov) => (
                    <div
                      key={ov.id}
                      className="space-y-1.5 rounded border border-white/10 bg-[#0d1017] p-2 text-[10px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-medium text-cyan-200">
                          {ov.kind === 'title' ? 'T · ' : 'PiP · '}
                          {ov.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => onDeleteOverlayClip?.(ov.id)}
                          className="rounded p-0.5 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      {ov.kind === 'title' && (
                        <input
                          type="text"
                          value={ov.titleText ?? ''}
                          onChange={(e) =>
                            onUpdateOverlayClip?.(ov.id, { titleText: e.target.value })
                          }
                          placeholder={isZh ? '花字 / CTA 文本...' : 'Overlay text...'}
                          className="w-full rounded border border-white/10 bg-[#131824] px-1.5 py-1 text-[10px] text-slate-100"
                        />
                      )}
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateOverlayClip?.(ov.id, { x: 0.78, y: 0.2, scale: 0.32 })
                          }
                          className="rounded bg-white/5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10"
                        >
                          {isZh ? '右上画中画' : 'Top-Right'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateOverlayClip?.(ov.id, { x: 0.5, y: 0.5, scale: 1 })
                          }
                          className="rounded bg-white/5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10"
                        >
                          {isZh ? '居中全屏' : 'Center Full'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateOverlayClip?.(ov.id, { x: 0.5, y: 0.84, scale: 0.9 })
                          }
                          className="rounded bg-white/5 py-0.5 text-[9px] text-slate-300 hover:bg-white/10"
                        >
                          {isZh ? '底部横幅' : 'Bottom Bar'}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="space-y-0.5 text-[9px] text-slate-400">
                          <span className="flex justify-between">
                            <span>X</span>
                            <span className="mono">{Math.round(ov.x * 100)}%</span>
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.02}
                            value={ov.x}
                            onChange={(e) =>
                              onUpdateOverlayClip?.(ov.id, { x: Number(e.target.value) })
                            }
                            className="h-1 w-full accent-cyan-400"
                          />
                        </label>
                        <label className="space-y-0.5 text-[9px] text-slate-400">
                          <span className="flex justify-between">
                            <span>Y</span>
                            <span className="mono">{Math.round(ov.y * 100)}%</span>
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.02}
                            value={ov.y}
                            onChange={(e) =>
                              onUpdateOverlayClip?.(ov.id, { y: Number(e.target.value) })
                            }
                            className="h-1 w-full accent-cyan-400"
                          />
                        </label>
                        <label className="space-y-0.5 text-[9px] text-slate-400">
                          <span className="flex justify-between">
                            <span>{isZh ? '缩放' : 'Scale'}</span>
                            <span className="mono">{Math.round(ov.scale * 100)}%</span>
                          </span>
                          <input
                            type="range"
                            min={0.15}
                            max={1.5}
                            step={0.05}
                            value={ov.scale}
                            onChange={(e) =>
                              onUpdateOverlayClip?.(ov.id, { scale: Number(e.target.value) })
                            }
                            className="h-1 w-full accent-cyan-400"
                          />
                        </label>
                        <label className="space-y-0.5 text-[9px] text-slate-400">
                          <span className="flex justify-between">
                            <span>{isZh ? '时长' : 'Dur'}</span>
                            <span className="mono">{(ov.durationMs / 1000).toFixed(1)}s</span>
                          </span>
                          <input
                            type="range"
                            min={500}
                            max={30000}
                            step={500}
                            value={ov.durationMs}
                            onChange={(e) =>
                              onUpdateOverlayClip?.(ov.id, { durationMs: Number(e.target.value) })
                            }
                            className="h-1 w-full accent-cyan-400"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'audio' && (
          <div className="space-y-3">
            {activeAudioClip ? (
              <>
                <div className="rounded-lg border border-emerald-500/25 bg-[#11141b] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="mono text-[10px] font-semibold uppercase text-emerald-300">
                      {activeAudioClip.track} · {activeAudioClip.source === 'library' ? 'Library' : 'Project'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteAudioClip(activeAudioClip.id)}
                      title={isZh ? '删除音频片段' : 'Delete Audio Clip'}
                      className="rounded p-1 text-slate-400 transition hover:bg-red-500/15 hover:text-red-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="mt-1 truncate text-xs font-medium text-slate-200">
                    {activeAudioClip.title}
                  </div>
                  <div className="mono mt-1 text-[9px] text-slate-500">
                    {formatTimecode(activeAudioClip.startMs / 1000, fps)} ·{' '}
                    {((activeAudioClip.trimOutMs - activeAudioClip.trimInMs) / 1000).toFixed(2)}s
                  </div>
                </div>

                {/* Track reassignment */}
                <div className="space-y-1.5 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {isZh ? '所属音轨' : 'Audio Track'}
                  </div>
                  <div className="grid grid-cols-4 gap-1 text-[10px]">
                    {(
                      [
                        ['a1', isZh ? 'A1 旁白' : 'A1 VO'],
                        ['a2', isZh ? 'A2 配乐' : 'A2 BGM'],
                        ['a3', isZh ? 'A3 音效' : 'A3 SFX'],
                        ['a4', isZh ? 'A4 环境' : 'A4 Amb'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onUpdateAudioClip(activeAudioClip.id, { track: id })}
                        className={`rounded py-1 font-medium transition ${
                          activeAudioClip.track === id
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Gain & Fades (Gain visible + "更多设置..." for Fade In/Out & Auto-Ducking) */}
                <div className="space-y-2.5 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {isZh ? '片段增益与淡入淡出' : 'Clip Gain & Fades'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowMoreAudioSettings((v) => !v)}
                      className="text-[9px] text-blue-300 hover:text-blue-200"
                    >
                      {showMoreAudioSettings
                        ? isZh
                          ? '收起'
                          : 'Less'
                        : isZh
                          ? '更多设置...'
                          : 'More...'}
                    </button>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">{isZh ? '音量增益' : 'Gain'}</span>
                      <span className="mono text-emerald-300">
                        {Math.round(activeAudioClip.gain * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={activeAudioClip.gain}
                      onChange={(e) =>
                        onUpdateAudioClip(activeAudioClip.id, { gain: Number(e.target.value) })
                      }
                      className="h-1 w-full accent-emerald-500"
                    />
                  </div>

                  {showMoreAudioSettings && (
                    <>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-slate-400">{isZh ? '淡入 (Fade In)' : 'Fade In'}</span>
                          <span className="mono text-slate-200">
                            {(activeAudioClip.fadeInMs / 1000).toFixed(1)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={5000}
                          step={100}
                          value={activeAudioClip.fadeInMs}
                          onChange={(e) =>
                            onUpdateAudioClip(activeAudioClip.id, { fadeInMs: Number(e.target.value) })
                          }
                          className="h-1 w-full accent-emerald-500"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-slate-400">{isZh ? '淡出 (Fade Out)' : 'Fade Out'}</span>
                          <span className="mono text-slate-200">
                            {(activeAudioClip.fadeOutMs / 1000).toFixed(1)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={5000}
                          step={100}
                          value={activeAudioClip.fadeOutMs}
                          onChange={(e) =>
                            onUpdateAudioClip(activeAudioClip.id, { fadeOutMs: Number(e.target.value) })
                          }
                          className="h-1 w-full accent-emerald-500"
                        />
                      </div>
                    </>
                  )}
                </div>

                {/* Auto-Ducking Toggle (shown under More settings for non-VO tracks) */}
                {showMoreAudioSettings && activeAudioClip.track !== 'a1' && (
                  <label className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                    <div>
                      <div className="text-[10px] font-semibold text-teal-300">
                        {isZh ? '人声自动闪避 (Auto-Ducking)' : 'Auto-Ducking under VO'}
                      </div>
                      <p className="mt-0.5 text-[9px] leading-relaxed text-slate-500">
                        {isZh
                          ? 'A1 旁白发声时自动压低此片段 -12 dB'
                          : 'Ducks this clip by -12 dB whenever A1 VO plays'}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={activeAudioClip.autoDuck}
                      onChange={(e) =>
                        onUpdateAudioClip(activeAudioClip.id, { autoDuck: e.target.checked })
                      }
                      className="mt-0.5 accent-teal-500"
                    />
                  </label>
                )}

                {/* Tutorial / Podcast Section In-Place Narration Replace (A21 Voice Clone) */}
                {activeAudioClip.track === 'a1' && onReplaceAudioClipWithTts && (
                  <div className="space-y-2 rounded-lg border border-emerald-500/25 bg-[#0f1715] p-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-emerald-300">
                      <Mic className="h-3 w-3" />
                      <span>{isZh ? '本段旁白原地重配 (A21 克隆)' : 'In-Place Section VO Replace'}</span>
                    </div>
                    <textarea
                      rows={2}
                      value={sectionTtsText}
                      onChange={(e) => setSectionTtsText(e.target.value)}
                      placeholder={
                        isZh
                          ? '输入修改后的本段解说/台词，保持原音色原地替换...'
                          : 'Enter revised narration text to replace this clip in-place...'
                      }
                      className="w-full rounded border border-white/10 bg-[#0b1014] p-1.5 text-[10px] text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/50 focus:outline-none"
                    />
                    {sectionTtsError && (
                      <div className="text-[9px] text-rose-300">{sectionTtsError}</div>
                    )}
                    <button
                      type="button"
                      disabled={sectionTtsBusy || !sectionTtsText.trim()}
                      onClick={async () => {
                        setSectionTtsBusy(true);
                        setSectionTtsError(null);
                        try {
                          await onReplaceAudioClipWithTts(activeAudioClip, sectionTtsText.trim());
                          setSectionTtsText('');
                        } catch (err) {
                          setSectionTtsError(err instanceof Error ? err.message : String(err));
                        } finally {
                          setSectionTtsBusy(false);
                        }
                      }}
                      className="flex w-full items-center justify-center gap-1 rounded border border-emerald-400/40 bg-emerald-500/20 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-45"
                    >
                      {sectionTtsBusy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      <span>{sectionTtsBusy ? (isZh ? '5090 合成中...' : 'Synthesizing...') : (isZh ? '原地克隆替换本段旁白' : 'Replace Clip with Cloned VO')}</span>
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-2.5">
                <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
                  {isZh
                    ? '在 A1 / A2 / A3 轨道中选中音频片段以调节增益、淡入淡出与自动闪避'
                    : 'Select an audio clip on A1 / A2 / A3 to inspect gain, fades & ducking'}
                </div>
                <div className="space-y-1.5 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-slate-400">{isZh ? '主输出音量' : 'Master Output'}</span>
                    <span className="mono text-emerald-300">{Math.round(masterVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={masterVolume}
                    onChange={(e) => onMasterVolumeChange(Number(e.target.value))}
                    className="h-1 w-full accent-emerald-500"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'subtitle' && (
          <div className="space-y-3">
            {activeSubtitle ? (
              <div className="space-y-2 rounded-lg border border-amber-500/25 bg-[#11141b] p-2.5">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="font-semibold text-amber-300">
                    {isZh ? '当前字幕条目' : 'Active Subtitle'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="mono text-[9px] text-slate-400">
                      {((activeSubtitle.endMs - activeSubtitle.startMs) / 1000).toFixed(2)}s
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteSubtitle(activeSubtitle.id)}
                      title={isZh ? '删除此字幕' : 'Delete Subtitle'}
                      className="rounded p-1 text-slate-400 transition hover:bg-red-500/15 hover:text-red-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <textarea
                  rows={3}
                  value={activeSubtitle.text}
                  onChange={(e) => onUpdateSubtitle(activeSubtitle.id, { text: e.target.value })}
                  placeholder={isZh ? '输入字幕内容（支持换行）...' : 'Enter subtitle text...'}
                  className="w-full resize-none rounded border border-white/10 bg-black/30 p-2 text-[11px] leading-relaxed text-slate-100 outline-none focus:border-amber-400"
                />

                <div className="grid grid-cols-2 gap-2 text-[10px]">
                  <label className="space-y-0.5">
                    <span className="text-[9px] text-slate-500">{isZh ? '开始 (秒)' : 'Start (s)'}</span>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={Number((activeSubtitle.startMs / 1000).toFixed(2))}
                      onChange={(e) => {
                        const nextStart = Math.max(0, Math.round(Number(e.target.value) * 1000));
                        if (nextStart < activeSubtitle.endMs - MIN_CLIP_DURATION_MS) {
                          onUpdateSubtitle(activeSubtitle.id, { startMs: nextStart });
                        }
                      }}
                      className="mono w-full rounded border border-white/10 bg-[#151820] px-1.5 py-1 text-[10px] text-slate-200 outline-none focus:border-amber-400"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[9px] text-slate-500">{isZh ? '结束 (秒)' : 'End (s)'}</span>
                    <input
                      type="number"
                      min={0.2}
                      step={0.1}
                      value={Number((activeSubtitle.endMs / 1000).toFixed(2))}
                      onChange={(e) => {
                        const nextEnd = Math.max(
                          activeSubtitle.startMs + MIN_CLIP_DURATION_MS,
                          Math.round(Number(e.target.value) * 1000)
                        );
                        onUpdateSubtitle(activeSubtitle.id, { endMs: nextEnd });
                      }}
                      className="mono w-full rounded border border-white/10 bg-[#151820] px-1.5 py-1 text-[10px] text-slate-200 outline-none focus:border-amber-400"
                    />
                  </label>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
                {isZh
                  ? '在 S1 轨道中选中字幕或在左侧「字幕」面板新建条目'
                  : 'Select a subtitle cue on S1 or add one in Subtitles tab'}
              </div>
            )}

            {/* Global Subtitle Style */}
            <div className="space-y-2.5 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {isZh ? '全局字幕样式 (S1 Style)' : 'Global Subtitle Style'}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-400">{isZh ? '字号 (1080p 基准)' : 'Font Size'}</span>
                  <span className="mono text-slate-200">{subtitleStyle.fontSize}px</span>
                </div>
                <input
                  type="range"
                  min={18}
                  max={64}
                  step={2}
                  value={subtitleStyle.fontSize}
                  onChange={(e) => onUpdateSubtitleStyle({ fontSize: Number(e.target.value) })}
                  className="h-1 w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-400">{isZh ? '底栏背景不透明度' : 'Backdrop Opacity'}</span>
                  <span className="mono text-slate-200">
                    {Math.round(subtitleStyle.bgOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={subtitleStyle.bgOpacity}
                  onChange={(e) => onUpdateSubtitleStyle({ bgOpacity: Number(e.target.value) })}
                  className="h-1 w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-slate-400">{isZh ? '纵向位置' : 'Vertical Position'}</span>
                <div className="grid grid-cols-3 gap-1 text-[10px]">
                  {(
                    [
                      ['bottom', isZh ? '底部' : 'Bottom'],
                      ['middle', isZh ? '居中' : 'Middle'],
                      ['top', isZh ? '顶部' : 'Top'],
                    ] as const
                  ).map(([pos, label]) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => onUpdateSubtitleStyle({ positionY: pos })}
                      className={`rounded py-1 font-medium transition ${
                        subtitleStyle.positionY === pos
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[10px] text-slate-400">{isZh ? '文字颜色' : 'Text Color'}</span>
                <div className="flex items-center gap-1.5">
                  {SUBTITLE_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => onUpdateSubtitleStyle({ textColor: hex })}
                      className={`h-4 w-4 rounded-full border transition ${
                        subtitleStyle.textColor === hex
                          ? 'scale-110 border-blue-400 ring-1 ring-blue-400'
                          : 'border-white/25'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'mixer' && (
          <div className="flex h-full min-h-[210px] flex-col gap-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {isZh ? 'Fairlight 风格多轨混音器' : 'Multi-Track Audio Mixer'}
            </div>
            <div className="grid flex-1 min-h-[175px] grid-cols-4 gap-1.5 rounded-lg border border-white/8 bg-[#11141b] p-2">
              {(
                [
                  { id: 'a1' as AudioTrackKind, label: 'A1', sub: isZh ? '旁白' : 'VO', seed: 1 },
                  { id: 'a2' as AudioTrackKind, label: 'A2', sub: 'BGM', seed: 2 },
                  { id: 'a3' as AudioTrackKind, label: 'A3', sub: 'SFX', seed: 3 },
                ] as const
              ).map((ch) => {
                const st = tracksState[ch.id];
                const lvl = levelForTrack(ch.id, ch.seed);
                return (
                  <div key={ch.id} className="flex flex-col items-center justify-between gap-1.5">
                    <span className="mono text-[9px] font-semibold text-emerald-300">{ch.label}</span>
                    <div className="flex flex-1 w-full items-end justify-center gap-1 py-1">
                      <div className="flex h-full w-2 items-end overflow-hidden rounded-full bg-white/6">
                        <div
                          className="w-full rounded-full transition-all duration-100"
                          style={{
                            height: `${lvl}%`,
                            background: 'linear-gradient(0deg, #22c55e 0%, #eab308 72%, #ef4444 100%)',
                          }}
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={st.volume}
                      onChange={(e) => onTrackVolumeChange(ch.id, Number(e.target.value))}
                      title={`${ch.label} ${Math.round(st.volume * 100)}%`}
                      className="h-1 w-full accent-emerald-500"
                    />
                    <div className="grid w-full grid-cols-2 gap-0.5">
                      <button
                        type="button"
                        onClick={() => onToggleTrackMute(ch.id)}
                        className={`rounded py-0.5 mono text-[8px] font-semibold transition ${
                          st.muted
                            ? 'bg-red-500/25 text-red-300 border border-red-500/40'
                            : 'bg-white/6 text-slate-400 hover:text-slate-200 border border-transparent'
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleTrackSolo(ch.id)}
                        className={`rounded py-0.5 mono text-[8px] font-semibold transition ${
                          st.solo
                            ? 'bg-amber-500/25 text-amber-300 border border-amber-500/40'
                            : 'bg-white/6 text-slate-400 hover:text-slate-200 border border-transparent'
                        }`}
                      >
                        S
                      </button>
                    </div>
                    <span className="truncate text-[8px] text-slate-500">
                      {ch.sub} {Math.round(st.volume * 100)}%
                    </span>
                  </div>
                );
              })}

              <div className="flex flex-col items-center justify-between gap-1.5 border-l border-white/8 pl-1.5">
                <span className="mono text-[9px] font-semibold text-blue-300">M1</span>
                <div className="flex flex-1 w-full items-end justify-center gap-1 py-1">
                  {[
                    Math.max(levelForTrack('a1', 1), levelForTrack('a2', 2), levelForTrack('a3', 3)),
                    Math.max(
                      levelForTrack('a1', 1.4) * 0.96,
                      levelForTrack('a2', 2.4) * 0.96,
                      levelForTrack('a3', 3.4) * 0.96
                    ),
                  ].map((h, i) => (
                    <div key={i} className="flex h-full w-1.5 items-end overflow-hidden rounded-full bg-white/6">
                      <div
                        className="w-full rounded-full transition-all duration-100"
                        style={{
                          height: `${h}%`,
                          background: 'linear-gradient(0deg, #22c55e 0%, #eab308 72%, #ef4444 100%)',
                        }}
                      />
                    </div>
                  ))}
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={masterVolume}
                  onChange={(e) => onMasterVolumeChange(Number(e.target.value))}
                  className="h-1 w-full accent-blue-500"
                />
                <span className="mono text-[8px] text-slate-400">{Math.round(masterVolume * 100)}%</span>
                <span className="text-[8px] text-slate-500">Master</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

interface CompactMasterVuStripProps {
  playing: boolean;
  playheadSec: number;
  volume: number;
  muted: boolean;
  leftLevel?: number;
  rightLevel?: number;
}

export function CompactMasterVuStrip({
  playing,
  volume,
  muted,
  leftLevel,
  rightLevel,
}: CompactMasterVuStripProps): React.JSX.Element {
  const vuLeft =
    playing && !muted
      ? Math.min(100, Math.max(0, typeof leftLevel === 'number' ? leftLevel : 32 * volume))
      : 0;
  const vuRight =
    playing && !muted
      ? Math.min(100, Math.max(0, typeof rightLevel === 'number' ? rightLevel : 30 * volume))
      : 0;

  return (
    <aside
      className="flex h-full w-[52px] shrink-0 flex-col items-center justify-between border-l py-2.5 select-none"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <span className="mono text-[9px] text-slate-500">dB</span>
      <div className="flex min-h-0 flex-1 items-end gap-1 py-2">
        <div className="flex h-full flex-col justify-between pr-0.5 text-right mono text-[8px] text-slate-500">
          {DB_MARKS.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </div>
        <div className="flex h-full items-end gap-1">
          {[vuLeft, vuRight].map((h, i) => (
            <div key={i} className="flex h-full w-1.5 items-end overflow-hidden rounded-full bg-white/6">
              <div
                className="w-full rounded-full transition-all duration-100"
                style={{
                  height: `${h}%`,
                  background: 'linear-gradient(0deg, #22c55e 0%, #eab308 72%, #ef4444 100%)',
                }}
              />
            </div>
          ))}
        </div>
      </div>
      <span className="mono text-[8px] text-slate-500">L / R</span>
    </aside>
  );
}

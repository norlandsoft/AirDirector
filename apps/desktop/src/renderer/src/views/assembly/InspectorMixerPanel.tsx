import {
  Captions,
  Film,
  PanelRightClose,
  RotateCcw,
  Sliders,
  Volume2,
} from 'lucide-react';
import type { TimelineVideoClip, VideoTransitionType } from '@airdirector/shared';
import {
  formatTimecode,
  MIN_CLIP_DURATION_MS,
  type RenderedVideoClip,
  type RightDockTab,
  type SubtitleCue,
  type TrackId,
  type TracksStateMap,
} from './types';

const DB_MARKS = ['0', '-5', '-10', '-15', '-20', '-30', '-45', '-60'];
const SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;
const TRANSITION_OPTIONS: Array<{ value: VideoTransitionType; zh: string; en: string }> = [
  { value: 'none', zh: '无转场', en: 'None' },
  { value: 'cross-dissolve', zh: '交叉叠化', en: 'Cross Dissolve' },
  { value: 'dip-black', zh: '黑场过渡', en: 'Dip to Black' },
  { value: 'smooth-cut', zh: '平滑硬切', en: 'Smooth Cut' },
];

interface InspectorMixerPanelProps {
  isZh: boolean;
  fps: number;
  widthPx: number;
  activeTab: RightDockTab;
  onTabChange: (tab: RightDockTab) => void;
  onCollapse: () => void;
  activeClip: RenderedVideoClip | null;
  activeSubtitle: SubtitleCue | null;
  playing: boolean;
  playheadSec: number;
  masterVolume: number;
  onMasterVolumeChange: (val: number) => void;
  tracksState: TracksStateMap;
  onToggleTrackMute: (track: TrackId) => void;
  onUpdateClip: (clipId: string, patch: Partial<TimelineVideoClip>) => void;
  onResetClip: (clipId: string) => void;
}

export function InspectorMixerPanel({
  isZh,
  fps,
  widthPx,
  activeTab,
  onTabChange,
  onCollapse,
  activeClip,
  activeSubtitle,
  playing,
  playheadSec,
  masterVolume,
  onMasterVolumeChange,
  tracksState,
  onToggleTrackMute,
  onUpdateClip,
  onResetClip,
}: InspectorMixerPanelProps): React.JSX.Element {
  const compact = widthPx < 255;

  const tabs: Array<{ id: RightDockTab; icon: typeof Film; zh: string; en: string }> = [
    { id: 'video', icon: Film, zh: '视频', en: 'Video' },
    { id: 'audio', icon: Volume2, zh: '音频', en: 'Audio' },
    { id: 'subtitle', icon: Captions, zh: '字幕', en: 'Sub' },
    { id: 'mixer', icon: Sliders, zh: '混音', en: 'Mixer' },
  ];

  const levelFor = (seed: number, muted: boolean): number => {
    if (!playing || muted) return 0;
    const raw =
      38 + Math.sin(playheadSec * (6 + seed * 1.7) + seed) * 28 + Math.cos(playheadSec * 4.3) * 10;
    return Math.min(94, Math.max(12, raw * masterVolume));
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
            {activeClip ? (
              <>
                <div className="rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="mono text-[10px] font-semibold text-blue-300">
                      {activeClip.chapterCode}
                      {activeClip.shot
                        ? `-S${String(activeClip.shot.shotNo).padStart(2, '0')}`
                        : ` #${activeClip.index + 1}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => onResetClip(activeClip.clip.id)}
                      title={isZh ? '重置片段裁剪与变换参数' : 'Reset Clip Trim & Transform'}
                      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] text-slate-400 transition hover:bg-white/8 hover:text-slate-200"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      <span>{isZh ? '重置' : 'Reset'}</span>
                    </button>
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
                </div>

                {/* Transitions */}
                <div className="space-y-2 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {isZh ? '片头 / 片尾转场' : 'Clip Transitions'}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[10px]">
                    <label className="space-y-1">
                      <span className="text-[9px] text-slate-500">{isZh ? '入场转场' : 'In'}</span>
                      <select
                        value={activeClip.clip.transitionIn.type}
                        onChange={(e) =>
                          onUpdateClip(activeClip.clip.id, {
                            transitionIn: {
                              type: e.target.value as VideoTransitionType,
                              durationMs: activeClip.clip.transitionIn.durationMs || 500,
                            },
                          })
                        }
                        className="w-full rounded border border-white/10 bg-[#151820] px-1.5 py-1 text-[10px] text-slate-200 outline-none focus:border-blue-500"
                      >
                        {TRANSITION_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {isZh ? opt.zh : opt.en}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[9px] text-slate-500">{isZh ? '出场转场' : 'Out'}</span>
                      <select
                        value={activeClip.clip.transitionOut.type}
                        onChange={(e) =>
                          onUpdateClip(activeClip.clip.id, {
                            transitionOut: {
                              type: e.target.value as VideoTransitionType,
                              durationMs: activeClip.clip.transitionOut.durationMs || 500,
                            },
                          })
                        }
                        className="w-full rounded border border-white/10 bg-[#151820] px-1.5 py-1 text-[10px] text-slate-200 outline-none focus:border-blue-500"
                      >
                        {TRANSITION_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {isZh ? opt.zh : opt.en}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-white/10 p-5 text-center text-[11px] text-slate-500">
                {isZh ? '在时间线中选中片段以调整剪辑参数' : 'Select a clip on the timeline to inspect'}
              </div>
            )}
          </div>
        )}

        {activeTab === 'audio' && (
          <div className="space-y-3">
            <div className="space-y-2 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {isZh ? '主音量与淡入淡出' : 'Master Gain & Fades'}
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-400">{isZh ? '输出增益' : 'Output Volume'}</span>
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
              <div className="grid grid-cols-2 gap-2 pt-1 text-[10px]">
                <div className="flex items-center justify-between rounded bg-white/5 px-2 py-1">
                  <span className="text-slate-500">{isZh ? '淡入' : 'Fade In'}</span>
                  <span className="mono text-slate-200">0.0s</span>
                </div>
                <div className="flex items-center justify-between rounded bg-white/5 px-2 py-1">
                  <span className="text-slate-500">{isZh ? '淡出' : 'Fade Out'}</span>
                  <span className="mono text-slate-200">0.0s</span>
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {isZh ? '配乐闪避 (Auto-Ducking)' : 'BGM Auto-Ducking'}
              </div>
              <p className="text-[10px] leading-relaxed text-slate-400">
                {isZh
                  ? '当 A1 旁白轨道检测到人声时，自动压低 A2 背景配乐音量（默认 -12 dB）。'
                  : 'Automatically lowers A2 BGM (-12 dB) whenever A1 voiceover is active.'}
              </p>
            </div>
          </div>
        )}

        {activeTab === 'subtitle' && (
          <div className="space-y-3">
            {activeSubtitle ? (
              <>
                <div className="space-y-2 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-semibold text-amber-300">
                      {activeSubtitle.chapterCode}
                      {activeSubtitle.shotNo !== null
                        ? `-S${String(activeSubtitle.shotNo).padStart(2, '0')}`
                        : ''}
                    </span>
                    <span className="mono text-slate-500">
                      {formatTimecode(activeSubtitle.startSec, fps).slice(3)} –{' '}
                      {formatTimecode(activeSubtitle.endSec, fps).slice(3)}
                    </span>
                  </div>
                  <div className="rounded border border-white/10 bg-black/25 p-2 text-[11px] leading-relaxed text-slate-200">
                    {activeSubtitle.text}
                  </div>
                </div>
                <div className="space-y-2 rounded-lg border border-white/8 bg-[#11141b] p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {isZh ? '字幕样式 (Style)' : 'Subtitle Style'}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[10px]">
                    <div className="flex items-center justify-between rounded bg-white/5 px-2 py-1">
                      <span className="text-slate-500">{isZh ? '字号' : 'Size'}</span>
                      <span className="mono text-slate-200">36px</span>
                    </div>
                    <div className="flex items-center justify-between rounded bg-white/5 px-2 py-1">
                      <span className="text-slate-500">{isZh ? '位置' : 'Pos Y'}</span>
                      <span className="mono text-slate-200">Bottom</span>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-white/10 p-5 text-center text-[11px] text-slate-500">
                {isZh ? '当前播放头位置暂无字幕条目' : 'No subtitle cue at playhead'}
              </div>
            )}
          </div>
        )}

        {activeTab === 'mixer' && (
          <div className="flex h-full min-h-[180px] flex-col gap-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {isZh ? 'Fairlight 风格多轨混音器' : 'Multi-Track Audio Mixer'}
            </div>
            <div className="grid flex-1 min-h-[150px] grid-cols-4 gap-1.5 rounded-lg border border-white/8 bg-[#11141b] p-2">
              {(
                [
                  { id: 'a1' as TrackId, label: 'A1', sub: isZh ? '旁白' : 'VO', seed: 1 },
                  { id: 'a2' as TrackId, label: 'A2', sub: 'BGM', seed: 2 },
                  { id: 'a3' as TrackId, label: 'A3', sub: 'SFX', seed: 3 },
                ] as const
              ).map((ch) => {
                const muted = tracksState[ch.id].muted;
                const lvl = levelFor(ch.seed, muted);
                return (
                  <div key={ch.id} className="flex flex-col items-center justify-between gap-1.5">
                    <span className="mono text-[9px] font-semibold text-emerald-300">{ch.label}</span>
                    <div className="flex flex-1 w-full items-end justify-center gap-0.5 py-1">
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
                    <button
                      type="button"
                      onClick={() => onToggleTrackMute(ch.id)}
                      className={`w-full rounded py-0.5 mono text-[9px] font-semibold transition ${
                        muted
                          ? 'bg-red-500/25 text-red-300 border border-red-500/40'
                          : 'bg-white/6 text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      M
                    </button>
                    <span className="truncate text-[8px] text-slate-500">{ch.sub}</span>
                  </div>
                );
              })}

              <div className="flex flex-col items-center justify-between gap-1.5 border-l border-white/8 pl-1.5">
                <span className="mono text-[9px] font-semibold text-blue-300">M1</span>
                <div className="flex flex-1 w-full items-end justify-center gap-1 py-1">
                  {[4, 5].map((s) => (
                    <div key={s} className="flex h-full w-1.5 items-end overflow-hidden rounded-full bg-white/6">
                      <div
                        className="w-full rounded-full transition-all duration-100"
                        style={{
                          height: `${levelFor(s, tracksState.a1.muted && tracksState.a2.muted && tracksState.a3.muted)}%`,
                          background: 'linear-gradient(0deg, #22c55e 0%, #eab308 72%, #ef4444 100%)',
                        }}
                      />
                    </div>
                  ))}
                </div>
                <span className="mono text-[8px] text-slate-400">{Math.round(masterVolume * 100)}%</span>
                <span className="text-[8px] text-slate-500">L / R</span>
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
}

export function CompactMasterVuStrip({
  playing,
  playheadSec,
  volume,
  muted,
}: CompactMasterVuStripProps): React.JSX.Element {
  const vuLeft =
    playing && !muted ? Math.min(92, Math.max(18, (45 + Math.sin(playheadSec * 9) * 28) * volume)) : 0;
  const vuRight =
    playing && !muted ? Math.min(92, Math.max(16, (42 + Math.cos(playheadSec * 7.5) * 26) * volume)) : 0;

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

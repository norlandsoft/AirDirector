import { useMemo, useState } from 'react';
import {
  AudioLines,
  Captions,
  Film,
  LayoutGrid,
  List,
  Mic,
  Music,
  Plus,
  Search,
  Sparkles,
  Volume2,
  Wand2,
} from 'lucide-react';
import type { ShotRecord, VideoTransitionType } from '@airdirector/shared';
import { SidebarCollapseButton } from '../../components/SidebarToggle';
import {
  formatTimecode,
  type LeftDockTab,
  type PoolFilter,
  type PoolView,
  type RenderedVideoClip,
  type SubtitleCue,
} from './types';

interface MediaToolboxPanelProps {
  isZh: boolean;
  fps: number;
  widthPx: number;
  activeTab: LeftDockTab;
  onTabChange: (tab: LeftDockTab) => void;
  onCollapse: () => void;
  shots: ShotRecord[];
  clips: RenderedVideoClip[];
  subtitleCues: SubtitleCue[];
  activeClip: RenderedVideoClip | null;
  chapterCodeById: Map<string, string>;
  onSelectShot: (shotId: string, jumpToStartSec?: number) => void;
  onAppendShotToTimeline: (shot: ShotRecord) => void;
  onApplyTransition: (edge: 'in' | 'out', type: VideoTransitionType, durationMs: number) => void;
  onGoToShoot: () => void;
  onJumpToTime: (sec: number) => void;
}

const VIDEO_TRANSITIONS: Array<{
  id: VideoTransitionType;
  zh: string;
  en: string;
  durationMs: number;
}> = [
  { id: 'cross-dissolve', zh: '交叉叠化', en: 'Cross Dissolve', durationMs: 500 },
  { id: 'dip-black', zh: '黑场过渡', en: 'Dip to Black', durationMs: 800 },
  { id: 'smooth-cut', zh: '平滑硬切', en: 'Smooth Cut', durationMs: 250 },
  { id: 'none', zh: '清除转场', en: 'Remove Transition', durationMs: 0 },
];

export function MediaToolboxPanel({
  isZh,
  fps,
  widthPx,
  activeTab,
  onTabChange,
  onCollapse,
  shots,
  clips,
  subtitleCues,
  activeClip,
  chapterCodeById,
  onSelectShot,
  onAppendShotToTimeline,
  onApplyTransition,
  onGoToShoot,
  onJumpToTime,
}: MediaToolboxPanelProps): React.JSX.Element {
  const [poolQuery, setPoolQuery] = useState('');
  const [poolView, setPoolView] = useState<PoolView>('list');
  const [poolFilter, setPoolFilter] = useState<PoolFilter>('all');
  const [transitionEdge, setTransitionEdge] = useState<'in' | 'out'>('in');

  const compact = widthPx < 245;

  const poolShots = useMemo(() => {
    const q = poolQuery.trim().toLowerCase();
    return shots.filter((s) => {
      if (poolFilter === 'approved' && s.status !== 'approved') return false;
      if (poolFilter === 'pending' && s.status === 'approved') return false;
      if (!q) return true;
      const chCode = chapterCodeById.get(s.chapterId) ?? '';
      return (
        (s.title ?? '').toLowerCase().includes(q) ||
        chCode.toLowerCase().includes(q) ||
        String(s.shotNo).includes(q)
      );
    });
  }, [shots, poolQuery, poolFilter, chapterCodeById]);

  const tabs: Array<{ id: LeftDockTab; icon: typeof Film; zh: string; en: string }> = [
    { id: 'media', icon: Film, zh: '媒体', en: 'Media' },
    { id: 'audio', icon: Music, zh: '音频', en: 'Audio' },
    { id: 'subtitles', icon: Captions, zh: '字幕', en: 'Subs' },
    { id: 'effects', icon: Wand2, zh: '效果', en: 'FX' },
  ];

  return (
    <aside
      className="flex h-full min-h-0 min-w-0 shrink-0 flex-col border-r select-none"
      style={{
        width: `${widthPx}px`,
        background: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Top Tab Strip */}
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
        <SidebarCollapseButton onCollapse={onCollapse} isZh={isZh} />
      </div>

      {/* Tab 1: Media Pool (Takes) */}
      {activeTab === 'media' && (
        <>
          <div className="space-y-2 border-b p-2.5 shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={poolQuery}
                  onChange={(e) => setPoolQuery(e.target.value)}
                  placeholder={isZh ? '搜索镜号 / 标题...' : 'Search takes...'}
                  className="w-full rounded-md border border-white/10 bg-[#11141b] py-1 pl-6 pr-2 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="button"
                onClick={() => setPoolView('list')}
                className={`rounded p-1 ${poolView === 'list' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-500 hover:text-slate-200'}`}
                title={isZh ? '列表视图' : 'List'}
              >
                <List className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setPoolView('grid')}
                className={`rounded p-1 ${poolView === 'grid' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-500 hover:text-slate-200'}`}
                title={isZh ? '网格视图' : 'Grid'}
              >
                <LayoutGrid className="h-3 w-3" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1 text-[10px]">
              {(
                [
                  ['all', isZh ? '全部' : 'All'],
                  ['approved', isZh ? '已锁定' : 'Locked'],
                  ['pending', isZh ? '待锁定' : 'Pending'],
                ] as Array<[PoolFilter, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPoolFilter(id)}
                  className={`rounded py-1 font-medium transition ${
                    poolFilter === id
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                      : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {poolShots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-[11px] text-slate-500">
                {shots.length === 0
                  ? isZh
                    ? '暂无可剪辑的镜头，请先导入分镜并完成拍摄。'
                    : 'No takes available yet.'
                  : isZh
                    ? '无匹配片段'
                    : 'No matches'}
              </div>
            ) : poolView === 'list' ? (
              <div className="space-y-1">
                {poolShots.map((shot) => {
                  const active = activeClip?.clip.shotId === shot.id;
                  const dur = shot.brief?.durationSec ?? 5;
                  return (
                    <div
                      key={shot.id}
                      className={`group flex w-full items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 transition ${
                        active
                          ? 'border-blue-500/45 bg-blue-500/15 text-blue-200'
                          : 'border-transparent text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const match = clips.find((c) => c.clip.shotId === shot.id);
                          onSelectShot(shot.id, match?.startSec);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            shot.status === 'approved' ? 'bg-emerald-400' : 'bg-amber-400'
                          }`}
                        />
                        <span className="mono shrink-0 text-[10px] opacity-70">
                          {chapterCodeById.get(shot.chapterId)
                            ? `${chapterCodeById.get(shot.chapterId)}-`
                            : ''}
                          S{String(shot.shotNo).padStart(2, '0')}
                        </span>
                        <span className="truncate text-[11px] font-medium">
                          {shot.title ?? `Shot ${shot.shotNo}`}
                        </span>
                      </button>

                      <span className="mono shrink-0 text-[10px] text-slate-500 group-hover:hidden">
                        {formatTimecode(dur, fps).slice(3)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onAppendShotToTimeline(shot)}
                        title={isZh ? '追加到 V1 时间线末尾' : 'Append to V1 Timeline'}
                        className="hidden shrink-0 items-center justify-center rounded bg-blue-500/20 p-0.5 text-blue-300 hover:bg-blue-500/35 group-hover:flex"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {poolShots.map((shot) => {
                  const active = activeClip?.clip.shotId === shot.id;
                  const dur = shot.brief?.durationSec ?? 5;
                  return (
                    <div
                      key={shot.id}
                      className={`group relative flex flex-col overflow-hidden rounded-lg border transition ${
                        active
                          ? 'border-blue-500 bg-blue-500/15'
                          : 'border-white/10 bg-[#11141b] hover:border-white/25'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const match = clips.find((c) => c.clip.shotId === shot.id);
                          onSelectShot(shot.id, match?.startSec);
                        }}
                        className="text-left"
                      >
                        <div className="flex h-11 items-center justify-center bg-black/30 mono text-[10px] text-slate-500">
                          S{String(shot.shotNo).padStart(2, '0')}
                        </div>
                        <div className="p-1.5">
                          <div className="truncate text-[10px] font-medium text-slate-200">
                            {shot.title ?? `Shot ${shot.shotNo}`}
                          </div>
                          <div className="mono mt-0.5 text-[9px] text-slate-500">{dur}s</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onAppendShotToTimeline(shot)}
                        title={isZh ? '追加到 V1 时间线' : 'Append to V1'}
                        className="absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded bg-blue-600/90 text-white shadow hover:bg-blue-500 group-hover:flex"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="shrink-0 border-t p-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={onGoToShoot}
              className="flex w-full items-center justify-center gap-1 rounded-md border border-white/10 bg-[#1d222e] py-1.5 text-[11px] text-slate-200 transition hover:bg-[#242a38]"
            >
              <Plus className="h-3 w-3 text-blue-400" />
              <span className="truncate">{isZh ? '去拍摄补充镜头' : 'Shoot More Takes'}</span>
            </button>
          </div>
        </>
      )}

      {/* Tab 2: Voiceover, BGM & SFX Audio Bin */}
      {activeTab === 'audio' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5 space-y-2.5">
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/8 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
              <Mic className="h-3.5 w-3.5 shrink-0" />
              <span>{isZh ? 'A1 · 旁白 / 配音 (Voiceover)' : 'A1 · Voiceover'}</span>
            </div>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
              {isZh
                ? '支持导入配音音频、麦克风录制或按分镜台词生成 AI 旁白并自动对齐到 A1 轨。'
                : 'Import voiceover tracks, record narration, or generate TTS aligned to A1.'}
            </p>
          </div>

          <div className="rounded-lg border border-teal-500/25 bg-teal-500/8 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-300">
              <Music className="h-3.5 w-3.5 shrink-0" />
              <span>{isZh ? 'A2 · 背景配乐 (BGM)' : 'A2 · Background Music'}</span>
            </div>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
              {isZh
                ? '从全局音频资产库挂接 BGM（零拷贝逻辑引用），支持自动闪避（Auto-Ducking）。'
                : 'Link BGM from the shared audio library with auto-ducking under dialogue.'}
            </p>
          </div>

          <div className="rounded-lg border border-sky-500/25 bg-sky-500/8 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-300">
              <AudioLines className="h-3.5 w-3.5 shrink-0" />
              <span>{isZh ? 'A3 · 环境音效 (SFX)' : 'A3 · Sound Effects'}</span>
            </div>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
              {isZh
                ? '放置转场音效、环境底噪与拟音点，配合右侧混音器实时监听电平。'
                : 'Place transitions, ambience, and foley cues monitored via the Mixer.'}
            </p>
          </div>

          <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[10px] text-slate-500">
            <Volume2 className="mx-auto mb-1.5 h-4 w-4 opacity-60" />
            {isZh ? '音频挂载与混音预览将在 Phase 3 接入' : 'Audio linking & mixing coming in Phase 3'}
          </div>
        </div>
      )}

      {/* Tab 3: Subtitles Cue List */}
      {activeTab === 'subtitles' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            className="flex items-center justify-between border-b px-2.5 py-2 text-[10px] text-slate-400 shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span>
              {isZh ? `S1 字幕条目 (${subtitleCues.length})` : `S1 Subtitles (${subtitleCues.length})`}
            </span>
            <span className="mono text-[9px] text-amber-300">SRT / ASS</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-1.5">
            {subtitleCues.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-[11px] text-slate-500">
                {isZh
                  ? '当前分镜暂无台词字幕。可从分镜台词同步或通过 ASR 自动生成。'
                  : 'No subtitle cues yet. Sync from shot dialogue or run ASR.'}
              </div>
            ) : (
              subtitleCues.map((cue) => {
                const isActive = cue.shotId !== null && activeClip?.clip.shotId === cue.shotId;
                return (
                  <button
                    key={cue.id}
                    type="button"
                    onClick={() => {
                      if (cue.shotId) onSelectShot(cue.shotId, cue.startSec);
                      onJumpToTime(cue.startSec);
                    }}
                    className={`w-full rounded-md border p-2 text-left transition ${
                      isActive
                        ? 'border-amber-400/50 bg-amber-500/12'
                        : 'border-white/8 bg-[#11141b] hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mono text-[9px] text-amber-300/90">
                      <span>
                        {cue.chapterCode}
                        {cue.shotNo !== null ? `-S${String(cue.shotNo).padStart(2, '0')}` : ''}
                      </span>
                      <span className="text-slate-500">
                        {formatTimecode(cue.startSec, fps).slice(3)} → {formatTimecode(cue.endSec, fps).slice(3)}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-200">
                      {cue.text}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Transitions & Effects (Interactive for selected V1 clip) */}
      {activeTab === 'effects' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-1 px-0.5">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <Sparkles className="h-3 w-3 text-blue-400" />
              <span>{isZh ? '视频转场' : 'Video Transitions'}</span>
            </div>
            <div className="flex rounded border border-white/10 bg-[#11141b] p-0.5 text-[9px]">
              <button
                type="button"
                onClick={() => setTransitionEdge('in')}
                className={`rounded px-1.5 py-0.5 transition ${
                  transitionEdge === 'in'
                    ? 'bg-blue-500/25 text-blue-300'
                    : 'text-slate-500 hover:text-slate-200'
                }`}
              >
                {isZh ? '入场' : 'In'}
              </button>
              <button
                type="button"
                onClick={() => setTransitionEdge('out')}
                className={`rounded px-1.5 py-0.5 transition ${
                  transitionEdge === 'out'
                    ? 'bg-blue-500/25 text-blue-300'
                    : 'text-slate-500 hover:text-slate-200'
                }`}
              >
                {isZh ? '出场' : 'Out'}
              </button>
            </div>
          </div>

          {!activeClip && (
            <div className="rounded-md border border-dashed border-white/10 p-2.5 text-[10px] text-slate-500">
              {isZh ? '请先在 V1 时间线中选中一个片段' : 'Select a V1 clip first to apply'}
            </div>
          )}

          {VIDEO_TRANSITIONS.map((fx) => {
            const currentType =
              transitionEdge === 'in'
                ? activeClip?.clip.transitionIn.type
                : activeClip?.clip.transitionOut.type;
            const applied = currentType === fx.id;
            return (
              <button
                key={fx.id}
                type="button"
                disabled={!activeClip}
                onClick={() => onApplyTransition(transitionEdge, fx.id, fx.durationMs)}
                className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left text-[11px] transition disabled:opacity-45 ${
                  applied
                    ? 'border-blue-500/50 bg-blue-500/15 text-blue-200'
                    : 'border-white/8 bg-[#11141b] text-slate-200 hover:border-blue-500/35'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{isZh ? fx.zh : fx.en}</div>
                  <div className="text-[9px] text-slate-500">
                    {transitionEdge === 'in'
                      ? isZh
                        ? '应用于片段入点'
                        : 'Apply to Clip In'
                      : isZh
                        ? '应用于片段出点'
                        : 'Apply to Clip Out'}
                  </div>
                </div>
                <span className="mono shrink-0 rounded bg-white/6 px-1.5 py-0.5 text-[9px] text-slate-400">
                  {fx.durationMs > 0 ? `${(fx.durationMs / 1000).toFixed(2)}s` : '—'}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}

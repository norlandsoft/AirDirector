import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Film,
  LayoutGrid,
  Link2,
  List,
  Magnet,
  Maximize2,
  MousePointer2,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Repeat,
  Scissors,
  Search,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Trash2,
  Undo2,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ShotRecord } from '@airdirector/shared';
import {
  HeroActionButton,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { CollapsedSidebarRail, SidebarCollapseButton } from '../../components/SidebarToggle';
import { useAppStore } from '../../stores/useAppStore';

type EditTool = 'select' | 'razor';
type PoolView = 'list' | 'grid';
type PoolFilter = 'all' | 'approved' | 'pending';

function formatTimecode(sec: number, fps = 30): string {
  const clamped = Math.max(0, sec);
  const totalFrames = Math.floor(clamped * fps);
  const f = totalFrames % fps;
  const totalSec = Math.floor(totalFrames / fps);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}:${p(f)}`;
}

interface TimelineClip {
  shot: ShotRecord;
  startSec: number;
  durationSec: number;
  endSec: number;
  chapterCode: string;
}

const DB_MARKS = ['0', '-5', '-10', '-15', '-20', '-25', '-30', '-40', '-60'];

export function AssemblyView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const shots = useAppStore((s) => s.shots);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  const fps = activeProject?.videoSpec.fps ?? 30;

  // Media pool (Takes) state
  const [poolQuery, setPoolQuery] = useState('');
  const [poolView, setPoolView] = useState<PoolView>('list');
  const [poolFilter, setPoolFilter] = useState<PoolFilter>('all');

  // Transport & Timeline state
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [tool, setTool] = useState<EditTool>('select');
  const [snap, setSnap] = useState(true);
  const [linked, setLinked] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [mutedTracks, setMutedTracks] = useState<{ v1: boolean; a1: boolean; s1: boolean }>({
    v1: false,
    a1: false,
    s1: false,
  });

  const rulerRef = useRef<HTMLDivElement | null>(null);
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

  const totalDurationSec = clips.length > 0 ? clips[clips.length - 1].endSec : 30;

  // Filter media pool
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

  const activeClip = useMemo(() => {
    if (selectedShotId) {
      const found = clips.find((c) => c.shot.id === selectedShotId);
      if (found) return found;
    }
    return clips.find((c) => playheadSec >= c.startSec && playheadSec < c.endSec) ?? clips[0] ?? null;
  }, [clips, selectedShotId, playheadSec]);

  // Simple playhead playback loop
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

  // Space bar play/pause
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pxPerSec = 36 * zoom;
  const trackWidthPx = Math.max(760, Math.round(totalDurationSec * pxPerSec));
  const playheadLeftPx = Math.min(trackWidthPx, Math.round(playheadSec * pxPerSec));

  const handleRulerSeek = (clientX: number): void => {
    const el = rulerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(trackWidthPx, clientX - rect.left));
    setPlayheadSec(Math.min(totalDurationSec, x / pxPerSec));
  };

  // Compute VU meter bar heights
  const vuLeft = playing ? Math.min(92, Math.max(24, (45 + Math.sin(playheadSec * 9) * 28) * volume)) : 0;
  const vuRight = playing ? Math.min(92, Math.max(20, (42 + Math.cos(playheadSec * 7.5) * 26) * volume)) : 0;

  const tickStepSec = zoom >= 1.5 ? 2 : zoom <= 0.7 ? 10 : 5;
  const rulerTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let s = 0; s <= totalDurationSec; s += tickStepSec) ticks.push(s);
    return ticks;
  }, [totalDurationSec, tickStepSec]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <PageHeroHeader
        themeKey="assembly"
        icon={<Film className="h-4.5 w-4.5" />}
        title={isZh ? '剪辑' : 'Edit'}
        subtitle={
          activeClip
            ? `${activeClip.chapterCode} · Shot ${String(activeClip.shot.shotNo).padStart(3, '0')}${activeClip.shot.title ? ` · ${activeClip.shot.title}` : ''}`
            : isZh
              ? '全片粗剪时间线'
              : 'Master Timeline'
        }
        actions={
          <HeroActionButton variant="primary" onClick={() => setActiveRoute('deliver')}>
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{isZh ? '前往交付' : 'Go to Deliver'}</span>
          </HeroActionButton>
        }
      />

      {/* Top Workspace: Left Takes Pool | Center Proxy Monitor | Right Stereo VU */}
      <div
        className={`grid flex-1 min-h-0 grid-cols-1 border-b ${
          sidebarCollapsed ? 'lg:grid-cols-[40px_1fr_64px]' : 'lg:grid-cols-[290px_1fr_64px]'
        }`}
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {/* 1. Left: Media Pool / Takes Selector */}
        {sidebarCollapsed ? (
          <CollapsedSidebarRail
            onExpand={toggleSidebar}
            title={isZh ? '媒体池' : 'TAKES POOL'}
            isZh={isZh}
          />
        ) : (
        <aside
          className="flex min-h-0 flex-col border-r"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex h-10 shrink-0 items-center justify-between border-b px-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-1.5">
              <Film className="h-3.5 w-3.5 text-blue-400" />
              <span className="text-[11px] font-semibold tracking-wider text-slate-300">
                {isZh ? '媒体池 / TAKES' : 'TAKES POOL'}
              </span>
            </div>
            <div className="flex items-center gap-1">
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
              <SidebarCollapseButton onCollapse={toggleSidebar} isZh={isZh} />
            </div>
          </div>

          <div className="space-y-2 border-b p-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={poolQuery}
                onChange={(e) => setPoolQuery(e.target.value)}
                placeholder={isZh ? '搜索镜号 / 标题...' : 'Search takes...'}
                className="w-full rounded-md border border-white/10 bg-[#11141b] py-1 pl-7 pr-2 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-blue-500"
              />
            </div>
            <div className="grid grid-cols-3 gap-1 text-[10px]">
              {([
                ['all', isZh ? '全部' : 'All'],
                ['approved', isZh ? '已锁定' : 'Locked'],
                ['pending', isZh ? '待锁定' : 'Pending'],
              ] as Array<[PoolFilter, string]>).map(([id, label]) => (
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

          <div className="flex-1 overflow-y-auto p-2">
            {poolShots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 p-5 text-center text-[11px] text-slate-500">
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
                  const active = activeClip?.shot.id === shot.id;
                  const dur = shot.brief?.durationSec ?? 5;
                  return (
                    <button
                      key={shot.id}
                      type="button"
                      onClick={() => {
                        setSelectedShotId(shot.id);
                        const match = clips.find((c) => c.shot.id === shot.id);
                        if (match) setPlayheadSec(match.startSec);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition ${
                        active
                          ? 'border-blue-500/45 bg-blue-500/15 text-blue-200'
                          : 'border-transparent text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              shot.status === 'approved' ? 'bg-emerald-400' : 'bg-amber-400'
                            }`}
                          />
                          <span className="mono text-[10px] opacity-70">
                            {chapterCodeById.get(shot.chapterId)
                              ? `${chapterCodeById.get(shot.chapterId)}-`
                              : ''}
                            S{String(shot.shotNo).padStart(2, '0')}
                          </span>
                          <span className="truncate text-[11px] font-medium">
                            {shot.title ?? `Shot ${shot.shotNo}`}
                          </span>
                        </div>
                      </div>
                      <span className="mono shrink-0 text-[10px] text-slate-500">
                        {formatTimecode(dur, fps).slice(3)}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {poolShots.map((shot) => {
                  const active = activeClip?.shot.id === shot.id;
                  const dur = shot.brief?.durationSec ?? 5;
                  return (
                    <button
                      key={shot.id}
                      type="button"
                      onClick={() => {
                        setSelectedShotId(shot.id);
                        const match = clips.find((c) => c.shot.id === shot.id);
                        if (match) setPlayheadSec(match.startSec);
                      }}
                      className={`flex flex-col overflow-hidden rounded-lg border text-left transition ${
                        active ? 'border-blue-500 bg-blue-500/15' : 'border-white/10 bg-[#11141b] hover:border-white/25'
                      }`}
                    >
                      <div className="flex h-12 items-center justify-center bg-black/30 text-[10px] text-slate-500 mono">
                        S{String(shot.shotNo).padStart(2, '0')}
                      </div>
                      <div className="p-1.5">
                        <div className="truncate text-[10px] font-medium text-slate-200">
                          {shot.title ?? `Shot ${shot.shotNo}`}
                        </div>
                        <div className="mono mt-0.5 text-[9px] text-slate-500">{dur}s</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t p-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setActiveRoute('shoot')}
              className="flex w-full items-center justify-center gap-1 rounded-md border border-white/10 bg-[#1d222e] py-1.5 text-[11px] text-slate-200 hover:bg-[#242a38]"
            >
              <Plus className="h-3 w-3 text-blue-400" />
              <span>{isZh ? '去拍摄补充镜头' : 'Shoot More Takes'}</span>
            </button>
          </div>
        </aside>
        )}

        {/* 2. Center: 720p Hardware Proxy Monitor & Transport Bar */}
        <section className="flex min-w-0 flex-col bg-[#0d1016]">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/8 px-3.5 text-[11px]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate font-medium text-slate-200">
                {activeClip
                  ? `${activeClip.chapterCode} · S${String(activeClip.shot.shotNo).padStart(2, '0')} ${activeClip.shot.title ?? ''}`
                  : activeProject?.title ?? (isZh ? '时间线预览' : 'Timeline Preview')}
              </span>
              <span className="hidden rounded bg-white/8 px-1.5 py-0.5 text-[9px] text-slate-400 sm:inline">
                720p Proxy
              </span>
            </div>
            <span className="mono text-[11px] text-slate-300">
              {formatTimecode(playheadSec, fps)}{' '}
              <span className="text-slate-500">/ {formatTimecode(totalDurationSec, fps)}</span>
            </span>
          </div>

          {/* 16:9 Viewer Canvas */}
          <div className="flex flex-1 min-h-0 items-center justify-center p-3">
            <div className="relative flex aspect-video max-h-full w-full max-w-4xl flex-col items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-gradient-to-br from-[#141822] via-[#0e1118] to-[#111722] shadow-2xl">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-300">
                {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 translate-x-0.5" />}
              </div>
              <div className="mt-2.5 text-xs font-medium text-slate-300">
                {activeClip
                  ? activeClip.shot.title ?? `Shot ${activeClip.shot.shotNo}`
                  : isZh
                    ? '未选中片段'
                    : 'No clip selected'}
              </div>
              <div className="mono mt-1 text-[10px] text-slate-500">
                {activeProject ? `${activeProject.videoSpec.width}×${activeProject.videoSpec.height} · ${fps}fps` : '1080p · 30fps'}
                {activeClip?.shot.brief?.framing ? ` · ${activeClip.shot.brief.framing}` : ''}
              </div>
              {activeClip?.shot.brief?.dialogue && (
                <div className="absolute bottom-4 max-w-[80%] rounded-md bg-black/70 px-3 py-1 text-center text-xs text-white backdrop-blur-sm">
                  {activeClip.shot.brief.dialogue}
                </div>
              )}
            </div>
          </div>

          {/* DaVinci Transport Controls */}
          <div
            className="flex h-11 shrink-0 items-center justify-between border-t px-3.5"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-1">
              <button type="button" title={isZh ? '撤销' : 'Undo'} className="rounded p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200">
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button type="button" title={isZh ? '重做' : 'Redo'} className="rounded p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200">
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPlayheadSec(0)}
                className="rounded p-1.5 text-slate-300 hover:bg-white/5"
                title={isZh ? '跳至开头' : 'Start'}
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPlayheadSec((p) => Math.max(0, p - 1 / fps))}
                className="rounded p-1.5 text-slate-300 hover:bg-white/5"
                title={isZh ? '上一帧' : 'Prev Frame'}
              >
                <StepBack className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white shadow hover:bg-blue-500"
                title={isZh ? '播放 / 暂停 (Space)' : 'Play / Pause (Space)'}
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-[1px]" />}
              </button>
              <button
                type="button"
                onClick={() => setPlayheadSec((p) => Math.min(totalDurationSec, p + 1 / fps))}
                className="rounded p-1.5 text-slate-300 hover:bg-white/5"
                title={isZh ? '下一帧' : 'Next Frame'}
              >
                <StepForward className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPlayheadSec(totalDurationSec)}
                className="rounded p-1.5 text-slate-300 hover:bg-white/5"
                title={isZh ? '跳至末尾' : 'End'}
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLoop((l) => !l)}
                className={`rounded p-1.5 transition ${loop ? 'text-blue-400 bg-blue-500/15' : 'text-slate-400 hover:bg-white/5'}`}
                title={isZh ? '循环播放' : 'Loop'}
              >
                <Repeat className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <Volume2 className="h-3.5 w-3.5 text-slate-400" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="hidden h-1 w-16 accent-blue-500 sm:block"
              />
              <button
                type="button"
                onClick={() => setActiveRoute('deliver')}
                className="flex items-center gap-1 rounded-md bg-blue-600/20 border border-blue-500/35 px-2 py-1 text-[10px] font-medium text-blue-300 hover:bg-blue-600/30"
              >
                <span>{isZh ? '交付' : 'Deliver'}</span>
                <ArrowRight className="h-3 w-3" />
              </button>
              <button type="button" title={isZh ? '全屏' : 'Fullscreen'} className="rounded p-1 text-slate-400 hover:bg-white/5">
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* 3. Right: Vertical Stereo VU Meter */}
        <aside
          className="hidden flex-col items-center justify-between border-l py-3 lg:flex"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="mono text-[9px] text-slate-500">dB</span>
          <div className="flex h-4/5 items-end gap-1.5">
            <div className="flex h-full flex-col justify-between text-right mono text-[8px] text-slate-500 pr-0.5">
              {DB_MARKS.map((m) => (
                <span key={m}>{m}</span>
              ))}
            </div>
            <div className="flex h-full items-end gap-1">
              <div className="flex h-full w-2 items-end overflow-hidden rounded-full bg-white/6">
                <div
                  className="w-full rounded-full transition-all duration-100"
                  style={{
                    height: `${vuLeft}%`,
                    background: 'linear-gradient(0deg, #22c55e 0%, #eab308 72%, #ef4444 100%)',
                  }}
                />
              </div>
              <div className="flex h-full w-2 items-end overflow-hidden rounded-full bg-white/6">
                <div
                  className="w-full rounded-full transition-all duration-100"
                  style={{
                    height: `${vuRight}%`,
                    background: 'linear-gradient(0deg, #22c55e 0%, #eab308 72%, #ef4444 100%)',
                  }}
                />
              </div>
            </div>
          </div>
          <span className="mono text-[9px] text-slate-500">L / R</span>
        </aside>
      </div>

      {/* Bottom: Assembly Timeline */}
      <div className="flex h-[250px] shrink-0 flex-col" style={{ background: 'var(--bg-surface)' }}>
        {/* Timeline Action Toolbar */}
        <div
          className="flex h-9 shrink-0 items-center justify-between border-b px-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTool('select')}
              title={isZh ? '选择工具' : 'Select'}
              className={`rounded p-1.5 transition ${tool === 'select' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:bg-white/5'}`}
            >
              <MousePointer2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTool('razor')}
              title={isZh ? '刀片切分' : 'Razor Split'}
              className={`rounded p-1.5 transition ${tool === 'razor' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:bg-white/5'}`}
            >
              <Scissors className="h-3.5 w-3.5" />
            </button>
            <span className="mx-1 h-4 w-px bg-white/10" />
            <button
              type="button"
              onClick={() => setSnap((s) => !s)}
              title={isZh ? '磁吸对齐' : 'Snap'}
              className={`rounded p-1.5 transition ${snap ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:bg-white/5'}`}
            >
              <Magnet className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setLinked((l) => !l)}
              title={isZh ? '音画联动' : 'Link Selection'}
              className={`rounded p-1.5 transition ${linked ? 'bg-blue-500/20 text-blue-300' : 'text-slate-400 hover:bg-white/5'}`}
            >
              <Link2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={isZh ? '移除选中片段' : 'Delete Clip'}
              className="rounded p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <span className="mx-1 h-4 w-px bg-white/10" />
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              className="rounded p-1.5 text-slate-400 hover:bg-white/5"
              title={isZh ? '缩小时间轴' : 'Zoom Out'}
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="mono w-9 text-center text-[10px] text-slate-400">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
              className="rounded p-1.5 text-slate-400 hover:bg-white/5"
              title={isZh ? '放大时间轴' : 'Zoom In'}
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="mono hidden rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 text-[10px] text-emerald-300 sm:inline">
              FFmpeg concat -c copy
            </span>
          </div>
        </div>

        {/* Scrollable Multi-Track Grid */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Track Headers */}
          <div
            className="flex w-32 shrink-0 flex-col border-r"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="h-6 border-b px-2.5 flex items-center mono text-[9px] text-slate-500" style={{ borderColor: 'var(--border-subtle)' }}>
              {formatTimecode(playheadSec, fps).slice(0, 8)}
            </div>
            <div className="h-7 border-b px-2.5 flex items-center text-[9px] font-semibold tracking-wider text-slate-500" style={{ borderColor: 'var(--border-subtle)' }}>
              {isZh ? '章节缓存' : 'CACHE'}
            </div>
            <button
              type="button"
              onClick={() => setMutedTracks((m) => ({ ...m, v1: !m.v1 }))}
              className={`h-14 border-b px-2.5 flex flex-col justify-center text-left transition ${mutedTracks.v1 ? 'opacity-45' : ''}`}
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="mono text-[10px] font-semibold text-blue-300">V1</span>
              <span className="truncate text-[9px] text-slate-500">02_takes</span>
            </button>
            <button
              type="button"
              onClick={() => setMutedTracks((m) => ({ ...m, a1: !m.a1 }))}
              className={`h-12 border-b px-2.5 flex flex-col justify-center text-left transition ${mutedTracks.a1 ? 'opacity-45' : ''}`}
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="mono text-[10px] font-semibold text-emerald-300">A1</span>
              <span className="truncate text-[9px] text-slate-500">Voice / BGM</span>
            </button>
            <button
              type="button"
              onClick={() => setMutedTracks((m) => ({ ...m, s1: !m.s1 }))}
              className={`flex-1 px-2.5 flex flex-col justify-center text-left transition ${mutedTracks.s1 ? 'opacity-45' : ''}`}
            >
              <span className="mono text-[10px] font-semibold text-amber-300">S1</span>
              <span className="truncate text-[9px] text-slate-500">Subtitles</span>
            </button>
          </div>

          {/* Tracks Scroll Viewport */}
          <div className="relative flex-1 overflow-x-auto overflow-y-hidden bg-[#11141b]">
            <div className="relative flex h-full flex-col" style={{ width: `${trackWidthPx}px` }}>
              {/* Timecode Ruler */}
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
                className="relative h-6 shrink-0 cursor-ew-resize border-b border-white/10 bg-[#151820] select-none"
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
              <div className="relative flex h-7 shrink-0 items-center border-b border-white/8 px-0.5">
                {chapters.length === 0 ? (
                  <div className="px-2 text-[10px] text-slate-600">No chapters</div>
                ) : (
                  chapters.map((ch) => {
                    const chClips = clips.filter((c) => c.shot.chapterId === ch.id);
                    const chDur = chClips.reduce((sum, c) => sum + c.durationSec, 0) || 5;
                    const cached = ch.cacheStatus === 'cached';
                    return (
                      <div
                        key={ch.id}
                        style={{ width: `${Math.max(88, chDur * pxPerSec - 2)}px` }}
                        className={`mr-0.5 flex h-5 shrink-0 items-center justify-between gap-1 rounded px-2 text-[10px] font-medium border ${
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

              {/* V1 Video Track */}
              <div className="relative h-14 shrink-0 border-b border-white/8 p-1">
                {clips.length === 0 ? (
                  <div className="flex h-full items-center px-3 text-[11px] text-slate-600">
                    {isZh ? '导入分镜并拍摄后，片段将自动排布至 V1 轨道' : 'Shots auto-populate V1 once imported'}
                  </div>
                ) : (
                  clips.map((clip) => {
                    const selected = activeClip?.shot.id === clip.shot.id;
                    return (
                      <button
                        key={clip.shot.id}
                        type="button"
                        onClick={() => {
                          setSelectedShotId(clip.shot.id);
                          setPlayheadSec(clip.startSec);
                        }}
                        style={{
                          left: `${clip.startSec * pxPerSec + 2}px`,
                          width: `${Math.max(48, clip.durationSec * pxPerSec - 4)}px`,
                        }}
                        className={`absolute top-1.5 bottom-1.5 flex flex-col justify-between overflow-hidden rounded-md border px-2 py-1 text-left transition ${
                          selected
                            ? 'border-blue-400 bg-blue-600/30 ring-1 ring-blue-400/50'
                            : clip.shot.status === 'approved'
                              ? 'border-emerald-500/40 bg-emerald-900/30 hover:border-emerald-400'
                              : 'border-white/15 bg-[#1e2636] hover:border-blue-400/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="mono truncate text-[9px] font-semibold text-white/90">
                            {clip.chapterCode}-S{String(clip.shot.shotNo).padStart(2, '0')}
                          </span>
                          <span className="mono text-[9px] text-white/60">{clip.durationSec}s</span>
                        </div>
                        <span className="truncate text-[10px] text-white/85">
                          {clip.shot.title ?? `Shot ${clip.shot.shotNo}`}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {/* A1 Audio Track */}
              <div className="relative h-12 shrink-0 border-b border-white/8 p-1">
                <div className="flex h-full items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-950/35 px-2.5 text-[10px] text-emerald-300/80">
                  <span className="mono">A1 · Master Voiceover &amp; BGM</span>
                </div>
              </div>

              {/* S1 Subtitles Track */}
              <div className="relative flex-1 p-1">
                {clips
                  .filter((c) => c.shot.brief?.dialogue)
                  .map((clip) => (
                    <div
                      key={`${clip.shot.id}-sub`}
                      style={{
                        left: `${clip.startSec * pxPerSec + 2}px`,
                        width: `${Math.max(48, clip.durationSec * pxPerSec - 4)}px`,
                      }}
                      className="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded border border-amber-500/35 bg-amber-950/35 px-2 text-[10px] text-amber-200"
                    >
                      <span className="truncate">{clip.shot.brief?.dialogue}</span>
                    </div>
                  ))}
              </div>

              {/* Red DaVinci-style Playhead Line */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-[2px] bg-red-500"
                style={{ left: `${playheadLeftPx}px` }}
              >
                <div className="absolute -left-[5px] top-0 h-2.5 w-3 rounded-b-sm bg-red-500" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

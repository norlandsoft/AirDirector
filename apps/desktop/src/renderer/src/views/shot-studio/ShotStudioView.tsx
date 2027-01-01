import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Film,
  Grid,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
} from 'lucide-react';
import type { TakeRecord } from '@airdirector/shared';
import { useAppStore } from '../../stores/useAppStore';
import {
  buildResourceAssetMediaUrl,
  buildShotFrameMediaUrl,
  encodeMediaRelPath,
  isShotFrameRelPath,
} from '../../utils/mediaUrl';

function formatTimecode24(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalFrames = Math.floor(safe * 24);
  const ff = totalFrames % 24;
  const totalSec = Math.floor(totalFrames / 24);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}

export function ShotStudioView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const shots = useAppStore((s) => s.shots);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  const activeShot = useMemo(
    () => shots.find((s) => s.id === selectedShotId) ?? shots[0] ?? null,
    [shots, selectedShotId]
  );

  const activeChapter = useMemo(
    () => chapters.find((c) => c.id === activeShot?.chapterId) ?? null,
    [chapters, activeShot?.chapterId]
  );

  const [takes, setTakes] = useState<TakeRecord[]>([]);
  const [selectedTakeId, setSelectedTakeId] = useState<string | null>(null);
  const [leftMode, setLeftMode] = useState<'start_frame' | 'end_frame' | 'scene_ref'>('start_frame');
  const [splitPct, setSplitPct] = useState(50);
  const [showGrid, setShowGrid] = useState(true);
  const [showLetterbox, setShowLetterbox] = useState(activeProject?.preset === 'film');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const draggingSplitRef = useRef(false);

  const loadTakes = useCallback(async () => {
    if (!activeShot || !window.airDirector) {
      setTakes([]);
      setSelectedTakeId(null);
      return;
    }
    const list = await window.airDirector.listTakesByShot(activeShot.id);
    setTakes(list);
    setSelectedTakeId((prev) => {
      if (prev && list.some((t) => t.id === prev)) return prev;
      if (activeShot.approvedTakeId && list.some((t) => t.id === activeShot.approvedTakeId)) {
        return activeShot.approvedTakeId;
      }
      return list[0]?.id ?? null;
    });
  }, [activeShot]);

  useEffect(() => {
    void loadTakes();
    setFallbackNotice(null);
  }, [loadTakes]);

  const activeTake = useMemo(
    () => takes.find((t) => t.id === selectedTakeId) ?? takes[0] ?? null,
    [takes, selectedTakeId]
  );

  const takeVideoUrl = useMemo(() => {
    if (!activeTake || !activeProject?.projectId) return null;
    return `airmedia://project/${encodeURIComponent(activeProject.projectId)}/${encodeMediaRelPath(activeTake.fileRelPath)}`;
  }, [activeTake, activeProject?.projectId]);

  const referenceCandidates = useMemo(() => {
    const pid = activeProject?.projectId;
    const brief = activeShot?.brief;
    if (!pid || !brief) {
      return { start_frame: null, end_frame: null, scene_ref: null };
    }
    const resolveFrame = (rel?: string | null, src?: 'local' | 'global_link') => {
      if (!rel) return null;
      if (isShotFrameRelPath(rel)) return buildShotFrameMediaUrl(pid, rel, null, false);
      return buildResourceAssetMediaUrl(pid, rel, src ?? 'local', null, false);
    };
    const firstRef = brief.referenceAssets?.find((r) =>
      /\.(png|jpe?g|webp)$/i.test(r.relPath)
    );
    return {
      start_frame: resolveFrame(brief.startFrameRelPath, brief.startFrameSource),
      end_frame: resolveFrame(brief.endFrameRelPath, brief.endFrameSource),
      scene_ref:
        resolveFrame(brief.sceneRefRelPath, 'local') ??
        (firstRef ? buildResourceAssetMediaUrl(pid, firstRef.relPath, firstRef.source, firstRef.sha256, false) : null),
    };
  }, [activeProject?.projectId, activeShot?.brief]);

  const leftImageUrl =
    referenceCandidates[leftMode] ??
    referenceCandidates.start_frame ??
    referenceCandidates.scene_ref ??
    referenceCandidates.end_frame;

  const parsedTakeMeta = useMemo(() => {
    if (!activeTake?.paramsJson) return {} as Record<string, unknown>;
    try {
      return JSON.parse(activeTake.paramsJson) as Record<string, unknown>;
    } catch {
      return {} as Record<string, unknown>;
    }
  }, [activeTake?.paramsJson]);

  const togglePlay = (): void => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  };

  const stepFrame = (deltaFrames: number): void => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.pause();
    setIsPlaying(false);
    const next = Math.max(0, Math.min(vid.duration || 0, vid.currentTime + deltaFrames / 24));
    vid.currentTime = next;
    setCurrentTime(next);
  };

  const handleViewportPointer = (clientX: number): void => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(2, Math.min(98, Math.round(pct))));
  };

  const handleApprove = async (): Promise<void> => {
    if (!activeShot || !activeTake || !window.airDirector) return;
    setBusyAction(true);
    try {
      await window.airDirector.approveTake(activeShot.id, activeTake.id);
      setFallbackNotice(null);
      await loadTakes();
    } finally {
      setBusyAction(false);
    }
  };

  const handleReject = async (): Promise<void> => {
    if (!activeShot || !activeTake || !window.airDirector?.rejectShotTake) return;
    setBusyAction(true);
    try {
      const res = await window.airDirector.rejectShotTake(activeShot.id, activeTake.id);
      if (res.shouldSuggestFallback && res.suggestion) {
        setFallbackNotice(res.suggestion);
      } else {
        setFallbackNotice(
          isZh
            ? `已记录本镜废弃（当前连败 ${res.failStreak} 次；达 2 次将触发回退首尾帧建议）。`
            : `Recorded take rejection (streak ${res.failStreak}; 2 triggers fallback).`
        );
      }
    } finally {
      setBusyAction(false);
    }
  };

  const shotIdx = activeShot ? shots.findIndex((s) => s.id === activeShot.id) : -1;
  const goPrevShot = (): void => {
    if (shotIdx > 0) setSelectedShotId(shots[shotIdx - 1]!.id);
  };
  const goNextShot = (): void => {
    if (shotIdx >= 0 && shotIdx < shots.length - 1) setSelectedShotId(shots[shotIdx + 1]!.id);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Studio Header */}
      <div
        className="flex h-10 shrink-0 items-center justify-between border-b px-3"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setActiveRoute('shoot')}
            className="flex items-center gap-1.5 text-xs font-medium text-slate-300 transition hover:text-blue-400"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? '返回拍摄' : 'Back to Shoot'}</span>
          </button>
          {activeShot && (
            <span className="mono text-[11px] text-slate-400">
              {activeChapter?.code ?? 'SC'} · Shot {String(activeShot.shotNo).padStart(3, '0')} · {activeShot.title}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={shotIdx <= 0}
            onClick={goPrevShot}
            className="rounded border border-white/10 bg-white/5 p-1 text-slate-300 hover:bg-white/10 disabled:opacity-35"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="mono text-[11px] text-slate-400">
            {shotIdx >= 0 ? `${shotIdx + 1}/${shots.length}` : '0/0'}
          </span>
          <button
            type="button"
            disabled={shotIdx < 0 || shotIdx >= shots.length - 1}
            onClick={goNextShot}
            className="rounded border border-white/10 bg-white/5 p-1 text-slate-300 hover:bg-white/10 disabled:opacity-35"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Split Comparison & Inspector */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[1fr_340px]">
        {/* Left: 50/50 Split Viewport + Micro-Timeline */}
        <div className="flex min-h-0 flex-col gap-3 border-r border-white/10 p-3">
          {/* Viewport Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">{isZh ? '左侧锚点：' : 'Left Anchor:'}</span>
              {(
                [
                  { id: 'start_frame', zh: '首帧', en: 'Start Frame' },
                  { id: 'end_frame', zh: '尾帧', en: 'End Frame' },
                  { id: 'scene_ref', zh: '参考场景', en: 'Scene Ref' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLeftMode(tab.id)}
                  className={`rounded px-2 py-0.5 transition ${
                    leftMode === tab.id
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                      : 'border border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {isZh ? tab.zh : tab.en}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowGrid((v) => !v)}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 ${
                  showGrid
                    ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                    : 'border-white/10 bg-white/5 text-slate-400'
                }`}
              >
                <Grid className="h-3 w-3" />
                <span>{isZh ? '三分网格' : 'Grid'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowLetterbox((v) => !v)}
                className={`rounded border px-2 py-0.5 ${
                  showLetterbox
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-white/10 bg-white/5 text-slate-400'
                }`}
              >
                2.39:1
              </button>
              <span className="mono text-slate-400">Split {splitPct}%</span>
            </div>
          </div>

          {/* 50/50 Interactive Split Viewport */}
          <div
            ref={viewportRef}
            onPointerDown={(e) => {
              draggingSplitRef.current = true;
              handleViewportPointer(e.clientX);
            }}
            onPointerMove={(e) => {
              if (draggingSplitRef.current) handleViewportPointer(e.clientX);
            }}
            onPointerUp={() => {
              draggingSplitRef.current = false;
            }}
            onPointerLeave={() => {
              draggingSplitRef.current = false;
            }}
            className="relative flex flex-1 min-h-[280px] select-none items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#0b0e14] cursor-ew-resize"
          >
            {/* Base Layer (Left Anchor Image) */}
            {leftImageUrl ? (
              <img
                src={leftImageUrl}
                alt="Anchor reference"
                draggable={false}
                className="pointer-events-none absolute inset-0 h-full w-full object-contain"
              />
            ) : (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-500">
                {isZh ? '该镜头未绑定参考首帧/场景图' : 'No reference anchor bound'}
              </div>
            )}

            {/* Right Clipped Layer (Generated Video Take) */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
            >
              {takeVideoUrl ? (
                <video
                  ref={videoRef}
                  src={takeVideoUrl}
                  playsInline
                  loop
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                  onEnded={() => setIsPlaying(false)}
                  className="h-full w-full object-contain bg-[#0b0e14]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#0d1119] text-xs text-slate-500">
                  {isZh ? '暂无已拍摄视频版本' : 'No takes generated yet'}
                </div>
              )}
            </div>

            {/* Rule of Thirds Grid Overlay */}
            {showGrid && (
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/15" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/15" />
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/15" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/15" />
              </div>
            )}

            {/* Optional 2.39:1 Cinema Letterbox Mask */}
            {showLetterbox && (
              <>
                <div className="pointer-events-none absolute top-0 left-0 right-0 h-[12.5%] bg-black/85" />
                <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-[12.5%] bg-black/85" />
              </>
            )}

            {/* Split Divider Handle */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-blue-400 shadow-[0_0_8px_rgba(59,130,246,0.9)]"
              style={{ left: `${splitPct}%` }}
            >
              <div className="absolute top-1/2 -left-3.5 -mt-3.5 flex h-7 w-7 items-center justify-center rounded-full border border-blue-300 bg-blue-600/90 text-white shadow-lg">
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </div>
            </div>

            {/* Corner HUD Badges */}
            <span className="mono pointer-events-none absolute top-2.5 left-2.5 rounded bg-black/70 px-2 py-0.5 text-[10px] text-slate-200 backdrop-blur">
              {isZh ? '参考锚点' : 'ANCHOR'} · {leftMode.toUpperCase()}
            </span>
            <span className="mono pointer-events-none absolute top-2.5 right-2.5 rounded bg-blue-600/75 px-2 py-0.5 text-[10px] text-white backdrop-blur">
              {activeTake ? `${activeTake.version} · ${activeTake.engine.toUpperCase()}` : 'NO TAKE'}
            </span>
          </div>

          {/* Micro-Timeline Transport */}
          <div className="flex flex-col gap-2 rounded-lg border border-white/10 bg-[#141821] px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepFrame(-1)}
                  disabled={!takeVideoUrl}
                  title={isZh ? '上一帧 (-1f)' : 'Prev frame'}
                  className="rounded border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                >
                  <SkipBack className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!takeVideoUrl}
                  className="flex items-center gap-1 rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-40"
                >
                  {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  <span>{isPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '播放' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => stepFrame(1)}
                  disabled={!takeVideoUrl}
                  title={isZh ? '下一帧 (+1f)' : 'Next frame'}
                  className="rounded border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mono text-[11px] text-slate-300">
                {formatTimecode24(currentTime)} / {formatTimecode24(duration)} (24fps)
              </div>
            </div>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={1 / 24}
              value={currentTime}
              disabled={!takeVideoUrl}
              onChange={(e) => {
                const t = Number(e.target.value);
                if (videoRef.current) videoRef.current.currentTime = t;
                setCurrentTime(t);
              }}
              className="w-full accent-blue-500"
            />
          </div>
        </div>

        {/* Right: Inspector, Version Tree, Circuit Breaker & Approve/Reject */}
        <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto bg-[#151820] p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {isZh ? '参数检查与版本树' : 'Inspector & Version Tree'}
            </span>
            {activeShot && activeShot.failStreak >= 2 && (
              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                {isZh ? `连败 ${activeShot.failStreak} 次` : `Streak ${activeShot.failStreak}`}
              </span>
            )}
          </div>

          {(fallbackNotice || (activeShot && activeShot.failStreak >= 2)) && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{isZh ? '连续失败熔断提示' : 'Circuit Breaker Fallback'}</span>
              </div>
              <p className="mt-1 leading-relaxed text-amber-100/90">
                {fallbackNotice ??
                  (isZh
                    ? '本镜已连续失败/废弃 ≥2 次，建议回退至分镜精修重新锁定首尾帧或 3D 机位后再拍。'
                    : 'This shot has failed ≥2 times. Consider returning to Shot Editor to lock keyframes.')}
              </p>
              <button
                type="button"
                onClick={() => setActiveRoute('shot-editor')}
                className="mt-2 rounded bg-amber-500/25 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/35"
              >
                {isZh ? '回退分镜精修首尾帧 →' : 'Return to Shot Editor →'}
              </button>
            </div>
          )}

          {/* Version Tree */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {isZh ? `已拍版本 (${takes.length})` : `Versions (${takes.length})`}
            </div>
            {takes.length === 0 ? (
              <div className="rounded-md border border-dashed border-white/10 p-3 text-center text-xs text-slate-500">
                <Film className="mx-auto mb-1 h-4 w-4 opacity-60" />
                {isZh ? '暂无拍摄版本' : 'No takes yet'}
              </div>
            ) : (
              <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                {takes.map((t) => {
                  const selected = t.id === activeTake?.id;
                  const approved = t.id === activeShot?.approvedTakeId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTakeId(t.id)}
                      className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-xs transition ${
                        selected
                          ? 'border-blue-500/60 bg-blue-500/15 text-slate-100'
                          : 'border-white/10 bg-[#10141c] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="mono font-semibold">{t.version}</span>
                        <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
                          {t.engine} · {t.tier}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {t.costCny > 0 && (
                          <span className="mono text-[10px] text-amber-300">¥{t.costCny.toFixed(2)}</span>
                        )}
                        {approved && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Recipe & Metadata */}
          {activeTake && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#10141c] p-3 text-[11px]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {isZh ? '配方与文件元数据' : 'Recipe & File Metadata'}
              </div>
              <div className="mono space-y-1 text-slate-300">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Seed</span>
                  <span>{String(parsedTakeMeta.seed ?? '—')}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Cost</span>
                  <span>¥{activeTake.costCny.toFixed(2)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">SHA-256</span>
                  <span>{activeTake.fileSha256.slice(0, 14)}…</span>
                </div>
                <div className="truncate text-[10px] text-slate-500" title={activeTake.fileRelPath}>
                  {activeTake.fileRelPath}
                </div>
              </div>
              {activeTake.prompt && (
                <div className="max-h-28 overflow-y-auto rounded bg-black/30 p-2 text-[11px] leading-relaxed text-slate-300">
                  {activeTake.prompt}
                </div>
              )}
            </div>
          )}

          {/* Decision Buttons */}
          <div className="mt-auto space-y-2 pt-2">
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!activeTake || busyAction}
                onClick={() => void handleReject()}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
              >
                <ThumbsDown className="h-3.5 w-3.5" />
                <span>{isZh ? '标记废片' : 'Reject'}</span>
              </button>
              <button
                type="button"
                disabled={!activeTake || busyAction}
                onClick={() => void handleApprove()}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-emerald-600 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{isZh ? '锁定入剪' : 'Approve Shot'}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setActiveRoute('shoot')}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-white/10 bg-[#1d222e] py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              <Sparkles className="h-3.5 w-3.5 text-blue-400" />
              <span>{isZh ? '返回拍摄台重新生成' : 'Back to Shoot to Regenerate'}</span>
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Film,
  Loader2,
  Play,
  SkipForward,
  Sparkles,
  Square,
  Wand2,
  XCircle,
} from 'lucide-react';
import type { ChapterRecord, ShotRecord, TakeRecord } from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { useAppStore } from '../../stores/useAppStore';

interface SequenceReviewModalProps {
  open: boolean;
  projectId: string;
  chapter: ChapterRecord | null;
  shots: ShotRecord[];
  workstationId?: string;
  isZh: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void> | void;
  onOpenShotEditor: (shotId: string) => void;
}

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function SequenceReviewModal({
  open,
  projectId,
  chapter,
  shots,
  workstationId,
  isZh,
  onClose,
  onRefresh,
  onOpenShotEditor,
}: SequenceReviewModalProps): React.JSX.Element {
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);

  const [takesByShotId, setTakesByShotId] = useState<Record<string, TakeRecord[]>>({});
  const [activeIdx, setActiveIdx] = useState(0);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [batchShooting, setBatchShooting] = useState(false);
  const [batchText, setBatchText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const loadAllTakes = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const entries = await Promise.all(
      shots.map(async (s) => {
        const list = await bridge.listTakesByShot(s.id).catch(() => []);
        return [s.id, list] as const;
      })
    );
    setTakesByShotId(Object.fromEntries(entries));
  };

  useEffect(() => {
    if (!open) return;
    setErrorText(null);
    setActiveIdx(0);
    void loadAllTakes();
  }, [open, chapter?.id, shots.length]);

  const framesApprovedShots = useMemo(
    () =>
      shots.filter(
        (s) =>
          s.brief?.frameReviewStatus === 'frames_approved' ||
          Boolean(s.brief?.startFrameRelPath)
      ),
    [shots]
  );

  const activeShot = shots[activeIdx] ?? null;
  const activeTakes = activeShot ? takesByShotId[activeShot.id] ?? [] : [];
  const activeTake = useMemo(() => {
    if (!activeShot) return null;
    if (activeShot.approvedTakeId) {
      const app = activeTakes.find((t) => t.id === activeShot.approvedTakeId);
      if (app) return app;
    }
    return activeTakes[0] ?? null;
  }, [activeShot, activeTakes]);

  const activeVideoUrl = activeTake?.fileRelPath
    ? `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(activeTake.fileRelPath)}`
    : null;

  const handleBatchShoot = async (tier: 'draft' | '1080p'): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const targets =
      tier === 'draft'
        ? framesApprovedShots.filter((s) => s.status !== 'approved')
        : shots.filter((s) => {
            const list = takesByShotId[s.id] ?? [];
            const hasTake = list.length > 0;
            const alreadyMaster = list.some(
              (t) => t.id === s.approvedTakeId && t.tier === 'master'
            );
            return (s.status === 'approved' || hasTake) && !alreadyMaster && Boolean(s.brief?.startFrameRelPath || (s.brief?.referenceAssets?.length ?? 0) > 0);
          });

    if (targets.length === 0) {
      setErrorText(
        tier === 'draft'
          ? isZh
            ? '没有待拍 Draft 的已定稿首尾帧镜头。'
            : 'No approved-frame shots pending Draft shoot.'
          : isZh
            ? '没有待升级为 1080p 母版的过审镜头。'
            : 'No shots pending 1080p upgrade.'
      );
      return;
    }

    setErrorText(null);
    cancelRef.current = false;
    setBatchShooting(true);
    try {
      for (let i = 0; i < targets.length; i++) {
        if (cancelRef.current) break;
        const shot = targets[i]!;
        setBatchText(
          isZh
            ? `Tela FL2VA 批拍 ${tier === 'draft' ? 'Draft 粗拍' : '1080p 母版'} (${i + 1}/${targets.length})：Shot ${String(shot.shotNo).padStart(3, '0')}…`
            : `Batch shooting ${tier} (${i + 1}/${targets.length}): Shot ${String(shot.shotNo).padStart(3, '0')}…`
        );
        await bridge.updateShotBrief(shot.id, {
          engine: 'tela',
          telaQuality: tier,
        });
        await bridge.generateShotVideo({
          shotId: shot.id,
          workstationId,
          engine: 'tela',
          telaQuality: tier,
        });
        await loadAllTakes();
        await onRefresh();
      }
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已完成 ${targets.length} 个镜头的 Tela ${tier === 'draft' ? 'Draft 粗拍' : '1080p 母版'}批跑！`
          : `Finished batch ${tier} shoot for ${targets.length} shots.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchShooting(false);
      setBatchText(null);
    }
  };

  const handleApproveCurrent = async (): Promise<void> => {
    if (!activeShot || !activeTake || !window.airDirector) return;
    await window.airDirector.approveTake(activeShot.id, activeTake.id);
    await onRefresh();
    if (activeIdx < shots.length - 1) {
      setActiveIdx((i) => i + 1);
    }
  };

  const handleSendBackToFrames = async (): Promise<void> => {
    if (!activeShot || !window.airDirector) return;
    await window.airDirector.updateShotBrief(activeShot.id, {
      frameReviewStatus: 'start_candidates',
    });
    await onRefresh();
    onClose();
    onOpenShotEditor(activeShot.id);
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      closeLabel={isZh ? '关闭' : 'Close'}
      panelClassName="max-w-5xl"
      bodyClassName="flex h-[82vh] flex-col overflow-hidden p-0"
      title={
        <div className="flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-blue-400" />
          <span>
            {isZh
              ? `${chapter?.code ?? ''} · 两段式整场批拍 & Gate 3 串播审片台`
              : `${chapter?.code ?? ''} · Two-Stage Batch Shoot & Sequence Review`}
          </span>
        </div>
      }
      subtitle={
        isZh
          ? 'GPU 分相合批（常驻 Tela FL2VA 零重载）：先整场批跑 Draft 粗拍并连续串播审片，确认节奏与演技后一键将过审镜头批量升为 1080p 母版。'
          : 'Batch shoot Drafts on warm Tela FL2VA, review the continuous sequence, then batch-upgrade approved shots to native 1080p.'
      }
    >
      {/* Top Batch Controls */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={batchShooting || framesApprovedShots.length === 0}
            onClick={() => void handleBatchShoot('draft')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-45"
          >
            {batchShooting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>
              {isZh
                ? `① 整场批拍 Draft (~20s/镜 · ${framesApprovedShots.length}镜)`
                : `① Batch Draft (${framesApprovedShots.length})`}
            </span>
          </button>
          <button
            type="button"
            disabled={batchShooting}
            onClick={() => void handleBatchShoot('1080p')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? '② 过审镜头一键升 1080p 母版' : '② Batch Upgrade 1080p'}</span>
          </button>
          {batchShooting && (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/45 bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-200"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>{isZh ? '停止批拍' : 'Stop'}</span>
            </button>
          )}
        </div>
        {batchText && <span className="text-[11px] text-blue-300">{batchText}</span>}
      </div>

      {errorText && (
        <div className="flex items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorText}</span>
        </div>
      )}

      {/* Main Split: Shot Sequence List + Continuous Player */}
      <div className="grid flex-1 min-h-0 grid-cols-[240px_1fr] divide-x divide-white/10">
        <aside className="overflow-y-auto bg-[#0c1018] p-2 space-y-1.5">
          {shots.map((shot, idx) => {
            const list = takesByShotId[shot.id] ?? [];
            const active = idx === activeIdx;
            return (
              <button
                key={shot.id}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? 'border-blue-500/60 bg-blue-500/15'
                    : 'border-white/8 bg-[#121622] hover:border-white/20'
                }`}
              >
                <div className="min-w-0">
                  <div className="mono text-[11px] font-semibold text-slate-100">
                    S{String(shot.shotNo).padStart(3, '0')} · {shot.title}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {list.length > 0 ? `${list.length} takes` : isZh ? '未出片' : 'No take'}
                  </div>
                </div>
                {shot.status === 'approved' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : list.length > 0 ? (
                  <Film className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                )}
              </button>
            );
          })}
        </aside>

        <div className="flex flex-col bg-[#090c12] p-3 space-y-2.5">
          <div className="dark-overlay relative flex-1 min-h-0 overflow-hidden rounded-lg border border-white/10 bg-black flex items-center justify-center">
            {activeVideoUrl ? (
              <video
                key={activeVideoUrl}
                ref={videoRef}
                src={activeVideoUrl}
                controls
                autoPlay
                onEnded={() => {
                  if (autoAdvance && activeIdx < shots.length - 1) {
                    setActiveIdx((i) => i + 1);
                  }
                }}
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <div className="text-xs text-slate-500">
                {isZh ? '当前镜头尚未生成视频 Take' : 'No video take for this shot yet.'}
              </div>
            )}
            {activeShot && (
              <div className="mono absolute top-3 left-3 rounded bg-black/75 px-2.5 py-1 text-[11px] text-white">
                Shot {String(activeShot.shotNo).padStart(3, '0')} · {activeShot.title}
                {activeTake ? ` · ${activeTake.version} (${activeTake.tier})` : ''}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#10141d] px-3.5 py-2.5">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAdvance}
                onChange={(e) => setAutoAdvance(e.target.checked)}
                className="accent-blue-500"
              />
              <span>{isZh ? '播完自动连续串播下一镜' : 'Auto-advance continuous playback'}</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!activeShot}
                onClick={() => void handleSendBackToFrames()}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>{isZh ? '退回改首尾帧' : 'Fix Frames'}</span>
              </button>
              <button
                type="button"
                disabled={activeIdx >= shots.length - 1}
                onClick={() => setActiveIdx((i) => Math.min(shots.length - 1, i + 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span>{isZh ? '下一镜' : 'Next'}</span>
              </button>
              <button
                type="button"
                disabled={!activeShot || !activeTake}
                onClick={() => void handleApproveCurrent()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{isZh ? '锁定入剪 (Approve)' : 'Approve Take'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}

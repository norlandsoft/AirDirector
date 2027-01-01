import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Cpu,
  Film,
  Loader2,
  Play,
  Server,
  SkipForward,
  Sparkles,
  Square,
  Wand2,
  XCircle,
} from 'lucide-react';
import type {
  BatchShootProgress,
  ChapterRecord,
  ShotRecord,
  TakeRecord,
  WorkstationRecord,
} from '@airdirector/shared';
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
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [useClusterPool, setUseClusterPool] = useState(true);
  const [batchEngine, setBatchEngine] = useState<'tela' | 'comfyui'>('tela');
  const [batchProgress, setBatchProgress] = useState<BatchShootProgress | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const loadAllTakes = useCallback(async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const entries = await Promise.all(
      shots.map(async (s) => {
        const list = await bridge.listTakesByShot(s.id).catch(() => []);
        return [s.id, list] as const;
      })
    );
    setTakesByShotId(Object.fromEntries(entries));
  }, [shots]);

  useEffect(() => {
    if (!open) return;
    setErrorText(null);
    setActiveIdx(0);
    void loadAllTakes();
    void window.airDirector?.listWorkstations().then((list) => {
      setWorkstations(list.filter((w) => w.enabled));
    });
    void window.airDirector?.getBatchShootStatus().then((st) => {
      if (st && st.projectId === projectId) {
        setBatchProgress(st);
      }
    });
  }, [open, chapter?.id, shots.length, projectId, loadAllTakes]);

  useEffect(() => {
    const off = window.airDirector?.onBatchShootProgress((progress) => {
      if (progress.projectId !== projectId) return;
      setBatchProgress(progress);
      void loadAllTakes();
      void onRefresh();
      if (progress.status === 'completed') {
        setGlobalToast({
          tone: 'ok',
          text: progress.message,
        });
      }
    });
    return () => {
      off?.();
    };
  }, [loadAllTakes, onRefresh, projectId, setGlobalToast]);

  const shootableShots = useMemo(
    () =>
      shots.filter(
        (s) =>
          Boolean(s.brief?.prompt?.trim()) &&
          (s.brief?.frameReviewStatus === 'frames_approved' ||
            Boolean(s.brief?.startFrameRelPath) ||
            (s.brief?.referenceAssets?.length ?? 0) > 0)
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

  const isBatchRunning = batchProgress?.status === 'running';

  const handleBatchShoot = async (tier: 'draft' | '1080p'): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || isBatchRunning) return;
    const targets =
      tier === 'draft'
        ? shootableShots.filter((s) => s.status !== 'approved')
        : shootableShots.filter((s) => {
            const list = takesByShotId[s.id] ?? [];
            const hasTake = list.length > 0;
            const alreadyMaster = list.some(
              (t) => t.id === s.approvedTakeId && t.tier === 'master'
            );
            return (s.status === 'approved' || hasTake) && !alreadyMaster;
          });

    if (targets.length === 0) {
      setErrorText(
        tier === 'draft'
          ? isZh
            ? '没有待拍 Draft 的就绪镜头（请确保镜头已填写提示词并绑定首帧或参考图）。'
            : 'No ready shots pending Draft shoot.'
          : isZh
            ? '没有待升级为 1080p 母版的过审/已有草稿镜头。'
            : 'No shots pending 1080p upgrade.'
      );
      return;
    }

    setErrorText(null);
    try {
      const started = await bridge.startBatchShoot({
        chapterId: chapter?.id,
        shotIds: targets.map((s) => s.id),
        engine: batchEngine,
        telaQuality: tier,
        workstationIds:
          !useClusterPool && workstationId ? [workstationId] : undefined,
      });
      setBatchProgress(started);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelBatch = async (): Promise<void> => {
    if (!batchProgress || !window.airDirector) return;
    await window.airDirector.cancelBatchShoot(batchProgress.batchId);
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

  const enabledClusterCount = workstations.length;

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      closeLabel={isZh ? '关闭（后台继续运行）' : 'Close (keeps running)'}
      panelClassName="max-w-5xl"
      bodyClassName="flex h-[82vh] flex-col overflow-hidden p-0"
      title={
        <div className="flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-blue-400" />
          <span>
            {isZh
              ? `${chapter?.code ?? ''} · 多节点 5090 集群批拍 & 串播审片台`
              : `${chapter?.code ?? ''} · Multi-Node 5090 Cluster Batch Shoot & Review`}
          </span>
        </div>
      }
      subtitle={
        isZh
          ? '后台持久化并行调度（关闭弹窗不中断）：自动向全部在线 5090 节点并发分发镜头并支持节点异常自动漂移；先批跑 Draft 串播审片，再一键升 1080p24 母版。'
          : 'Persistent multi-node background cluster dispatch (closing modal does not cancel): auto fan-out across all enabled 5090 nodes with failover.'
      }
    >
      {/* Top Batch Controls */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Cluster Pool & Engine Controls */}
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#10141d] p-0.5 text-[11px]">
            <button
              type="button"
              disabled={isBatchRunning}
              onClick={() => setUseClusterPool(true)}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 transition ${
                useClusterPool
                  ? 'bg-violet-500/25 text-violet-200 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Server className="h-3 w-3" />
              <span>
                {isZh ? `全集群并行 (${enabledClusterCount}卡)` : `Cluster (${enabledClusterCount})`}
              </span>
            </button>
            <button
              type="button"
              disabled={isBatchRunning || !workstationId}
              onClick={() => setUseClusterPool(false)}
              className={`rounded px-2 py-1 transition ${
                !useClusterPool
                  ? 'bg-blue-500/25 text-blue-200 font-medium'
                  : 'text-slate-400 hover:text-slate-200 disabled:opacity-40'
              }`}
            >
              {isZh ? '仅当前节点' : 'Single Node'}
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#10141d] p-0.5 text-[11px]">
            <button
              type="button"
              disabled={isBatchRunning}
              onClick={() => setBatchEngine('tela')}
              className={`rounded px-2 py-1 transition ${
                batchEngine === 'tela'
                  ? 'bg-blue-500/25 text-blue-200 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Tela
            </button>
            <button
              type="button"
              disabled={isBatchRunning}
              onClick={() => setBatchEngine('comfyui')}
              className={`rounded px-2 py-1 transition ${
                batchEngine === 'comfyui'
                  ? 'bg-blue-500/25 text-blue-200 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              ComfyUI
            </button>
          </div>

          <button
            type="button"
            disabled={isBatchRunning || shootableShots.length === 0}
            onClick={() => void handleBatchShoot('draft')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-45"
          >
            {isBatchRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>
              {isZh
                ? `① 整场批拍 Draft (${shootableShots.length}镜)`
                : `① Batch Draft (${shootableShots.length})`}
            </span>
          </button>
          <button
            type="button"
            disabled={isBatchRunning || shootableShots.length === 0}
            onClick={() => void handleBatchShoot('1080p')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? '② 过审镜一键升 1080p24' : '② Batch 1080p24'}</span>
          </button>
          {isBatchRunning && (
            <button
              type="button"
              onClick={() => void handleCancelBatch()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/45 bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/25"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>{isZh ? '停止集群批拍' : 'Stop Cluster'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Cluster Progress Strip */}
      {batchProgress && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-blue-500/25 bg-blue-500/10 px-4 py-2 text-[11px]">
          <div className="flex items-center gap-2 text-blue-200 min-w-0">
            {isBatchRunning ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
            ) : (
              <Cpu className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            )}
            <span className="truncate">{batchProgress.message}</span>
          </div>
          <div className="mono shrink-0 flex items-center gap-2 text-slate-300">
            <span>
              {batchProgress.nodeCount} {isZh ? '节点' : 'nodes'}
            </span>
            <span>·</span>
            <span className="text-emerald-300">
              {batchProgress.completedShots}/{batchProgress.totalShots}
            </span>
            {batchProgress.failedShots > 0 && (
              <span className="text-rose-300">
                ({batchProgress.failedShots} {isZh ? '失败' : 'err'})
              </span>
            )}
          </div>
        </div>
      )}

      {errorText && (
        <div className="flex items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorText}</span>
        </div>
      )}

      {/* Main Split: Shot Sequence List + Continuous Player */}
      <div className="grid flex-1 min-h-0 grid-cols-[260px_1fr] divide-x divide-white/10">
        <aside className="overflow-y-auto bg-[#0c1018] p-2 space-y-1.5">
          {shots.map((shot, idx) => {
            const list = takesByShotId[shot.id] ?? [];
            const active = idx === activeIdx;
            const bState = batchProgress?.shotStatuses[shot.id];
            const latestTier = list[0]?.tier;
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
                  <div className="mono truncate text-[11px] font-semibold text-slate-100">
                    S{String(shot.shotNo).padStart(3, '0')} · {shot.title}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                    <span>
                      {list.length > 0
                        ? `${list.length} takes${latestTier ? ` · ${latestTier}` : ''}`
                        : isZh
                          ? '未出片'
                          : 'No take'}
                    </span>
                    {bState?.status === 'running' && bState.workstationName && (
                      <span className="rounded bg-blue-500/20 px-1 text-[9px] text-blue-300">
                        {bState.workstationName}
                      </span>
                    )}
                    {bState?.status === 'failed' && (
                      <span className="rounded bg-rose-500/20 px-1 text-[9px] text-rose-300">
                        {isZh ? '失败' : 'ERR'}
                      </span>
                    )}
                  </div>
                </div>
                {bState?.status === 'running' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
                ) : shot.status === 'approved' ? (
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

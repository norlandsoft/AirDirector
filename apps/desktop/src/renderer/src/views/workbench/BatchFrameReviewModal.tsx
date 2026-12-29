import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  Film,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
  type ChapterRecord,
  type ShotFrameCandidate,
  type ShotFrameRoute,
  type ShotRecord,
  type WorkstationRecord,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { toThumbUrl } from '../../utils/mediaUrl';
import { useAppStore } from '../../stores/useAppStore';

interface BatchFrameReviewModalProps {
  open: boolean;
  projectId: string;
  chapter: ChapterRecord | null;
  displayCode: string;
  shots: ShotRecord[];
  isZh: boolean;
  onClose: () => void;
  onShotsChanged: () => Promise<void> | void;
  onOpenShotEditor: (shotId: string) => void;
  onGoToShoot: () => void;
}

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function imgUrl(
  projectId: string,
  relPath?: string | null,
  source: 'local' | 'global_link' = 'local',
  sha256?: string | null
): string | null {
  if (!relPath) return null;
  const raw =
    source === 'global_link'
      ? `airmedia://library/${encodeRelPath(relPath)}`
      : `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(relPath)}`;
  return sha256 ? toThumbUrl(raw, sha256) : raw;
}

export function BatchFrameReviewModal({
  open,
  projectId,
  chapter,
  displayCode,
  shots,
  isZh,
  onClose,
  onShotsChanged,
  onOpenShotEditor,
  onGoToShoot,
}: BatchFrameReviewModalProps): React.JSX.Element {
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);

  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [selectedWsId, setSelectedWsId] = useState('');
  const [selectedShotIds, setSelectedShotIds] = useState<string[]>([]);
  const [activeShotId, setActiveShotId] = useState<string | null>(null);

  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgressText, setBatchProgressText] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const [runningQa, setRunningQa] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Blink & Onion-Skin comparison state
  const [blinkActive, setBlinkActive] = useState(false);
  const [blinkShowEnd, setBlinkShowEnd] = useState(false);
  const [onionOpacity, setOnionOpacity] = useState(0);

  const anchorPack = chapter?.storyline?.anchorPack;
  const cameras = anchorPack?.blenderStage?.cameras ?? [];
  const opticalSuffix = anchorPack?.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX;

  useEffect(() => {
    if (!open) return;
    setSelectedShotIds(shots.map((s) => s.id));
    setActiveShotId((prev) =>
      prev && shots.some((s) => s.id === prev) ? prev : shots[0]?.id ?? null
    );
    setErrorText(null);
    void window.airDirector
      ?.listWorkstations()
      .then((list) => {
        const enabled = list.filter((w) => w.enabled);
        setWorkstations(enabled);
        const def = enabled.find((w) => w.isDefault) ?? enabled[0];
        if (def) setSelectedWsId(def.id);
      })
      .catch(() => {});
  }, [open, chapter?.id]);

  // Blink timer (350ms alternate Start <-> End)
  useEffect(() => {
    if (!blinkActive) {
      setBlinkShowEnd(false);
      return;
    }
    const timer = window.setInterval(() => setBlinkShowEnd((v) => !v), 350);
    return () => window.clearInterval(timer);
  }, [blinkActive]);

  const activeShot = useMemo(
    () => shots.find((s) => s.id === activeShotId) ?? shots[0] ?? null,
    [shots, activeShotId]
  );

  const startCandidates = useMemo(
    () => (activeShot?.brief?.frameCandidates ?? []).filter((c) => c.slot === 'start'),
    [activeShot]
  );

  const approvedCount = shots.filter((s) => s.brief?.frameReviewStatus === 'frames_approved').length;

  const resolveShotRefsForStartFrame = (
    shot: ShotRecord,
    prevShot: ShotRecord | null
  ): Array<{ kind: 'project' | 'global'; relPath: string; fileName?: string }> => {
    const out: Array<{ kind: 'project' | 'global'; relPath: string; fileName?: string }> = [];
    const seen = new Set<string>();
    const pushRef = (
      relPath: string | null | undefined,
      source: 'local' | 'global_link' = 'local',
      fileName?: string
    ) => {
      if (!relPath || seen.has(relPath)) return;
      seen.add(relPath);
      out.push({ kind: source === 'global_link' ? 'global' : 'project', relPath, fileName });
    };

    // 0. Optional shot-specific start clay blocking guide
    if (shot.brief?.startClayRelPath) {
      pushRef(shot.brief.startClayRelPath, 'local', `shot_${shot.shotNo}_start_clay.png`);
    }

    // 1. Camera plate photoreal set (or clay fallback)
    const camId = shot.brief?.cameraPlateId || anchorPack?.blenderStage?.masterCameraId;
    const cam = cameras.find((c) => c.id === camId) ?? cameras[0];
    if (cam?.photorealRelPath) {
      pushRef(cam.photorealRelPath, 'local', `${cam.id}_set.png`);
    } else if (cam?.clayRelPath) {
      pushRef(cam.clayRelPath, 'local', `${cam.id}_clay.png`);
    }

    // 2. Continuity previous shot's end/start frame if inheritPrevFrame is enabled
    if (shot.brief?.inheritPrevFrame && prevShot) {
      const prevRel = prevShot.brief?.endFrameRelPath || prevShot.brief?.startFrameRelPath;
      const prevSrc = prevShot.brief?.endFrameRelPath
        ? prevShot.brief?.endFrameSource ?? 'local'
        : prevShot.brief?.startFrameSource ?? 'local';
      if (prevRel) {
        pushRef(prevRel, prevSrc, `prev_shot_${prevShot.shotNo}.png`);
      }
    }

    // 3. Shot-bound references + Scene default character anchors
    for (const r of shot.brief?.referenceAssets ?? []) {
      pushRef(r.relPath, r.source, `${r.title}.png`);
    }
    for (const r of anchorPack?.defaultReferences ?? []) {
      pushRef(r.relPath, r.source, `${r.title}.png`);
    }
    return out.slice(0, 9);
  };

  const generateStartCandidatesForShot = async (
    shot: ShotRecord,
    prevShot: ShotRecord | null,
    wsId: string
  ): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const refs = resolveShotRefsForStartFrame(shot, prevShot);
    const baseDesc =
      shot.brief?.startFramePrompt?.trim() ||
      shot.brief?.prompt?.trim() ||
      shot.title ||
      `镜头 ${shot.shotNo}`;
    const framingHint = [shot.brief?.framing, shot.brief?.cameraAngle, shot.brief?.lensMm]
      .filter(Boolean)
      .join(' · ');
    const blockingHint = shot.brief?.blockingNote?.trim() || '';
    const prompt = [
      refs.length > 0
        ? `16:9 电影实拍首帧定格画面（严格继承参考图中的场景空间光影与人物外貌服装，严禁出现拼图分栏或水印）。`
        : '16:9 电影实拍首帧定格画面。',
      framingHint ? `景别与机位：${framingHint}。` : '',
      blockingHint ? `站位与调度：${blockingHint}。` : '',
      baseDesc,
      opticalSuffix,
    ]
      .filter(Boolean)
      .join(' ');

    const newCandidates: ShotFrameCandidate[] = [];
    for (let k = 0; k < 2; k++) {
      if (cancelRef.current) break;
      setBatchProgressText(
        isZh
          ? `正在生成 Shot ${String(shot.shotNo).padStart(3, '0')} 首帧（Seed ${k + 1}/2）…`
          : `Generating Shot ${String(shot.shotNo).padStart(3, '0')} Start Frame (Seed ${k + 1}/2)…`
      );
      const res = await bridge.generateAssetImg2Img({
        scope: 'project',
        workstationId: wsId,
        engine: 'tela',
        category: 'camera_designs',
        prompt,
        references: refs,
        aspectRatio: '16:9',
        upscale4k: false,
        steps: 6,
        title: `${displayCode} Shot ${String(shot.shotNo).padStart(3, '0')} · 首帧候选 #${k + 1}`,
        tags: ['首帧候选', 'h3-image', displayCode.toLowerCase()],
      });
      newCandidates.push({
        id: `cand-${Date.now().toString(36)}-${k}`,
        slot: 'start',
        relPath: res.relPath,
        source: 'local',
        sha256: res.sha256,
        seed: res.seed,
        width: res.width,
        height: res.height,
        engine: 'tela',
        createdAt: new Date().toISOString(),
      });
    }

    if (newCandidates.length > 0) {
      const existingEnd = (shot.brief?.frameCandidates ?? []).filter((c) => c.slot === 'end');
      const primary = newCandidates[0]!;
      await bridge.updateShotBrief(shot.id, {
        startFrameRelPath: primary.relPath,
        startFrameSource: 'local',
        shootMode: 'frames',
        frameRoute: shot.brief?.frameRoute ?? 'start_only',
        frameCandidates: [...newCandidates, ...existingEnd].slice(0, 16),
        frameReviewStatus: 'start_candidates',
      });
      await bridge.runShotFrameQa(shot.id).catch(() => null);
    }
  };

  const handleBatchGenerateStartFrames = async (): Promise<void> => {
    const wsId = selectedWsId || workstations[0]?.id;
    if (!wsId) {
      setErrorText(isZh ? '未找到已启用的 Tela 算力节点。' : 'No enabled workstation.');
      return;
    }
    const targetShots = shots.filter((s) => selectedShotIds.includes(s.id));
    if (targetShots.length === 0) return;

    setErrorText(null);
    cancelRef.current = false;
    setBatchRunning(true);
    try {
      for (let i = 0; i < targetShots.length; i++) {
        if (cancelRef.current) break;
        const shot = targetShots[i]!;
        const idxInChapter = shots.findIndex((s) => s.id === shot.id);
        const prevShot = idxInChapter > 0 ? shots[idxInChapter - 1] ?? null : null;
        await generateStartCandidatesForShot(shot, prevShot, wsId);
        await onShotsChanged();
      }
      setGlobalToast({
        tone: 'ok',
        text: cancelRef.current
          ? isZh
            ? '已中止批量首帧生成'
            : 'Batch start frame generation cancelled.'
          : isZh
            ? `已完成 ${targetShots.length} 个镜头的双 Seed 首帧批产，请在右侧审图定稿！`
            : `Generated 2-seed start frames for ${targetShots.length} shots.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchRunning(false);
      setBatchProgressText(null);
    }
  };

  const handleBatchDeriveEndFrames = async (): Promise<void> => {
    const bridge = window.airDirector;
    const wsId = selectedWsId || workstations[0]?.id;
    if (!bridge || !wsId) {
      setErrorText(isZh ? '未找到已启用的 Tela 算力节点。' : 'No enabled workstation.');
      return;
    }
    const targets = shots.filter(
      (s) =>
        selectedShotIds.includes(s.id) &&
        s.brief?.frameRoute === 'start_end' &&
        Boolean(s.brief?.startFrameRelPath)
    );
    if (targets.length === 0) {
      setErrorText(
        isZh
          ? '所选镜头中没有标记为「首尾双帧」且已具备首帧的镜头（可先在右侧切换路由为首尾双帧）。'
          : 'No selected shots are marked Start+End with a ready Start Frame.'
      );
      return;
    }

    setErrorText(null);
    cancelRef.current = false;
    setBatchRunning(true);
    try {
      for (let i = 0; i < targets.length; i++) {
        if (cancelRef.current) break;
        const shot = targets[i]!;
        setBatchProgressText(
          isZh
            ? `正在由首帧 1 跳派生尾帧 (${i + 1}/${targets.length})：Shot ${String(shot.shotNo).padStart(3, '0')}…`
            : `Deriving End Frame (${i + 1}/${targets.length}): Shot ${String(shot.shotNo).padStart(3, '0')}…`
        );
        const startRel = shot.brief!.startFrameRelPath!;
        const startSrc = shot.brief?.startFrameSource === 'global_link' ? 'global' : 'project';
        const endDesc =
          shot.brief?.endFramePrompt?.trim() ||
          shot.brief?.prompt?.trim() ||
          '保持背景与机位光色完全不变，呈现镜头动作自然收尾后的最终姿态与微表情';
        const prompt = `严格锁定图1（本镜头已定稿首帧）的场景空间、背景物体、机位透视、色温布光以及人物五官服装完全一致，仅推进至动作收尾瞬间：${endDesc}。${opticalSuffix}。`;

        const res = await bridge.generateAssetImg2Img({
          scope: 'project',
          workstationId: wsId,
          engine: 'tela',
          category: 'camera_designs',
          prompt,
          references: [{ kind: startSrc, relPath: startRel, fileName: `shot_${shot.shotNo}_start.png` }],
          aspectRatio: '16:9',
          upscale4k: false,
          steps: 6,
          title: `${displayCode} Shot ${String(shot.shotNo).padStart(3, '0')} · 派生尾帧`,
          tags: ['尾帧', 'h3-image', displayCode.toLowerCase()],
        });

        const existingStarts = (shot.brief?.frameCandidates ?? []).filter((c) => c.slot === 'start');
        const endCand: ShotFrameCandidate = {
          id: `cand-end-${Date.now().toString(36)}`,
          slot: 'end',
          relPath: res.relPath,
          source: 'local',
          sha256: res.sha256,
          seed: res.seed,
          width: res.width,
          height: res.height,
          engine: 'tela',
          createdAt: new Date().toISOString(),
        };
        await bridge.updateShotBrief(shot.id, {
          endFrameRelPath: res.relPath,
          endFrameSource: 'local',
          frameCandidates: [...existingStarts, endCand].slice(0, 16),
          frameReviewStatus: 'end_candidates',
        });
        await bridge.runShotFrameQa(shot.id).catch(() => null);
        await onShotsChanged();
      }
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已完成 ${targets.length} 个双帧镜头的尾帧 1 跳派生与自动预检`
          : `Derived end frames and ran QA for ${targets.length} shots.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchRunning(false);
      setBatchProgressText(null);
    }
  };

  const handleRunAllQa = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setRunningQa(true);
    try {
      for (const shot of shots) {
        if (shot.brief?.startFrameRelPath || shot.brief?.endFrameRelPath) {
          await bridge.runShotFrameQa(shot.id).catch(() => null);
        }
      }
      await onShotsChanged();
      setGlobalToast({
        tone: 'ok',
        text: isZh ? '本场首尾帧本地自动预检已完成' : 'Local QA precheck completed.',
      });
    } finally {
      setRunningQa(false);
    }
  };

  const handleSelectCandidate = async (shot: ShotRecord, cand: ShotFrameCandidate): Promise<void> => {
    if (!window.airDirector) return;
    await window.airDirector.updateShotBrief(shot.id, {
      startFrameRelPath: cand.relPath,
      startFrameSource: cand.source,
      shootMode: 'frames',
      frameReviewStatus:
        shot.brief?.frameRoute === 'start_end' && !shot.brief?.endFrameRelPath
          ? 'start_approved'
          : shot.brief?.frameReviewStatus === 'frames_approved'
            ? 'frames_approved'
            : 'start_approved',
    });
    await window.airDirector.runShotFrameQa(shot.id).catch(() => null);
    await onShotsChanged();
  };

  const handleApproveFrames = async (shot: ShotRecord): Promise<void> => {
    if (!window.airDirector) return;
    await window.airDirector.updateShotBrief(shot.id, {
      shootMode: shot.brief?.frameRoute === 'ingredients' ? 'ingredients' : 'frames',
      frameReviewStatus: 'frames_approved',
    });
    await onShotsChanged();
    // Auto-advance to next unapproved shot
    const next = shots.find(
      (s) => s.id !== shot.id && s.brief?.frameReviewStatus !== 'frames_approved'
    );
    if (next) setActiveShotId(next.id);
  };

  const handlePatchActiveShot = async (
    patch: Partial<{
      frameRoute: ShotFrameRoute;
      cameraPlateId: string | null;
      inheritPrevFrame: boolean;
      startFramePrompt: string;
      endFramePrompt: string;
    }>
  ): Promise<void> => {
    if (!activeShot || !window.airDirector) return;
    await window.airDirector.updateShotBrief(activeShot.id, patch);
    await onShotsChanged();
  };

  const startUrl = imgUrl(
    projectId,
    activeShot?.brief?.startFrameRelPath,
    activeShot?.brief?.startFrameSource ?? 'local'
  );
  const endUrl = imgUrl(
    projectId,
    activeShot?.brief?.endFrameRelPath,
    activeShot?.brief?.endFrameSource ?? 'local'
  );

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      closeLabel={isZh ? '关闭' : 'Close'}
      panelClassName="max-w-6xl"
      bodyClassName="flex h-[84vh] flex-col overflow-hidden p-0"
      title={
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-blue-400" />
          <span>
            {isZh
              ? `${displayCode} · 双 Seed 首尾帧批产 & Gate 2 快审台`
              : `${displayCode} · Batch 2-Seed Frames & Gate 2 Review Desk`}
          </span>
          <span className="mono rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
            {isZh ? `已定稿 ${approvedCount}/${shots.length}` : `Approved ${approvedCount}/${shots.length}`}
          </span>
        </div>
      }
      subtitle={
        isZh
          ? 'GPU 分相合批（全程常驻 Tela H3-Image 零重载）：每镜批出 2 张 Seed 候选 → 秒选定稿 → 双帧镜头 1 跳派生尾帧 → 0.3s 闪切/洋葱皮质检后放行批拍。'
          : 'Phase-batched Tela H3-Image: generate 2-seed start candidates, pick winner, 1-hop derive end frames, blink/onion-skin inspect, then batch shoot.'
      }
    >
      {/* Top Batch Action Bar */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={batchRunning || selectedShotIds.length === 0}
            onClick={() => void handleBatchGenerateStartFrames()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-45"
          >
            {batchRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>
              {isZh
                ? `① 批画首帧 · 每镜 2 Seed (${selectedShotIds.length}镜)`
                : `① Batch Start 2-Seed (${selectedShotIds.length})`}
            </span>
          </button>
          <button
            type="button"
            disabled={batchRunning || selectedShotIds.length === 0}
            onClick={() => void handleBatchDeriveEndFrames()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/45 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-45"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>{isZh ? '② 批派尾帧 (1跳锁首帧)' : '② Batch Derive End Frames'}</span>
          </button>
          <button
            type="button"
            disabled={runningQa || batchRunning}
            onClick={() => void handleRunAllQa()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#151a25] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-45"
          >
            {runningQa ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />}
            <span>{isZh ? '③ 全场本地预检' : '③ Run Local QA'}</span>
          </button>
          {batchRunning && (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/45 bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/25"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>{isZh ? '停止批产' : 'Stop'}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {batchProgressText && (
            <span className="text-[11px] text-blue-300">{batchProgressText}</span>
          )}
          <button
            type="button"
            onClick={() => {
              onClose();
              onGoToShoot();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
          >
            <Film className="h-3.5 w-3.5" />
            <span>{isZh ? `前往批拍 (${approvedCount}镜就绪)` : `Go to Shoot (${approvedCount})`}</span>
          </button>
        </div>
      </div>

      {errorText && (
        <div className="flex items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorText}</span>
        </div>
      )}

      {/* Main Split: Left Shot List + Right Gate 2 Reviewer */}
      <div className="grid flex-1 min-h-0 grid-cols-[270px_1fr] divide-x divide-white/10">
        {/* Left Shot Selector List */}
        <aside className="flex flex-col overflow-hidden bg-[#0c1018]">
          <div className="flex items-center justify-between border-b border-white/8 px-3 py-2 text-[11px] text-slate-400">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={selectedShotIds.length === shots.length && shots.length > 0}
                onChange={(e) =>
                  setSelectedShotIds(e.target.checked ? shots.map((s) => s.id) : [])
                }
                className="accent-blue-500"
              />
              <span>{isZh ? `全选 (${selectedShotIds.length}/${shots.length})` : `All (${selectedShotIds.length})`}</span>
            </label>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {shots.map((shot) => {
              const checked = selectedShotIds.includes(shot.id);
              const isActive = shot.id === activeShot?.id;
              const rev = shot.brief?.frameReviewStatus ?? 'none';
              const qa = shot.brief?.frameQa;
              const thumb = imgUrl(
                projectId,
                shot.brief?.startFrameRelPath,
                shot.brief?.startFrameSource ?? 'local'
              );
              return (
                <div
                  key={shot.id}
                  onClick={() => setActiveShotId(shot.id)}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2 transition ${
                    isActive
                      ? 'border-blue-500/60 bg-blue-500/15'
                      : 'border-white/8 bg-[#121622] hover:border-white/20'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      setSelectedShotIds((prev) =>
                        e.target.checked ? [...prev, shot.id] : prev.filter((id) => id !== shot.id)
                      )
                    }
                    className="accent-blue-500 shrink-0"
                  />
                  <div className="h-10 w-16 shrink-0 overflow-hidden rounded bg-black/50">
                    {thumb ? (
                      <img src={thumb} alt={shot.title ?? `Shot ${shot.shotNo}`} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-[9px] text-slate-600">
                        {isZh ? '待画' : 'None'}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="mono text-[11px] font-semibold text-slate-100">
                        S{String(shot.shotNo).padStart(3, '0')}
                      </span>
                      {rev === 'frames_approved' ? (
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.2 text-[9px] text-emerald-300">
                          {isZh ? '已定稿' : 'OK'}
                        </span>
                      ) : rev === 'start_candidates' ? (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-[9px] text-amber-300">
                          {isZh ? '双Seed待选' : '2-Seed'}
                        </span>
                      ) : rev === 'end_candidates' ? (
                        <span className="rounded bg-indigo-500/20 px-1.5 py-0.2 text-[9px] text-indigo-300">
                          {isZh ? '首尾待审' : 'Review'}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">{shot.title}</div>
                    <div className="mt-0.5 flex items-center gap-1 text-[9px]">
                      <span className="rounded bg-white/8 px-1 text-slate-300">
                        {shot.brief?.frameRoute === 'start_end'
                          ? isZh
                            ? '首尾双帧'
                            : 'Start+End'
                          : isZh
                            ? '单首帧I2V'
                            : 'Start I2V'}
                      </span>
                      {qa && (
                        <span
                          className={`rounded px-1 font-medium ${
                            qa.overall === 'pass'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : qa.overall === 'warn'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          QA {qa.overall.toUpperCase()}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right Review Stage */}
        {activeShot ? (
          <div className="flex flex-1 flex-col overflow-y-auto p-4 space-y-4 bg-[#0a0d14]">
            {/* Shot Controls Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101520] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mono text-xs font-bold text-blue-300">
                  Shot {String(activeShot.shotNo).padStart(3, '0')}
                </span>
                <span className="text-xs font-medium text-slate-100">{activeShot.title}</span>

                {/* Route selector */}
                <div className="ml-2 inline-flex rounded-md border border-white/10 bg-[#0b0e15] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => void handlePatchActiveShot({ frameRoute: 'start_only' })}
                    className={`rounded px-2 py-0.5 ${
                      (activeShot.brief?.frameRoute ?? 'start_only') === 'start_only'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    {isZh ? '单首帧 I2V' : 'Start I2V'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePatchActiveShot({ frameRoute: 'start_end' })}
                    className={`rounded px-2 py-0.5 ${
                      activeShot.brief?.frameRoute === 'start_end'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    {isZh ? '首尾双帧 FL2VA' : 'Start+End'}
                  </button>
                </div>

                {/* Camera plate binding */}
                {cameras.length > 0 && (
                  <select
                    value={activeShot.brief?.cameraPlateId ?? anchorPack?.blenderStage?.masterCameraId ?? ''}
                    onChange={(e) =>
                      void handlePatchActiveShot({ cameraPlateId: e.target.value || null })
                    }
                    className="rounded-md border border-white/10 bg-[#0b0e15] px-2 py-1 text-[11px] text-slate-200 outline-none"
                  >
                    {cameras.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id} · {c.label}
                      </option>
                    ))}
                  </select>
                )}

                <label className="inline-flex items-center gap-1 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(activeShot.brief?.inheritPrevFrame)}
                    onChange={(e) =>
                      void handlePatchActiveShot({ inheritPrevFrame: e.target.checked })
                    }
                    className="accent-blue-500"
                  />
                  <span>{isZh ? '连戏承接上镜' : 'Inherit Prev'}</span>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={batchRunning}
                  onClick={() => {
                    const wsId = selectedWsId || workstations[0]?.id;
                    if (!wsId) return;
                    cancelRef.current = false;
                    setBatchRunning(true);
                    const idx = shots.findIndex((s) => s.id === activeShot.id);
                    const prev = idx > 0 ? shots[idx - 1] ?? null : null;
                    void generateStartCandidatesForShot(activeShot, prev, wsId)
                      .then(() => onShotsChanged())
                      .catch((e) => setErrorText(e instanceof Error ? e.message : String(e)))
                      .finally(() => {
                        setBatchRunning(false);
                        setBatchProgressText(null);
                      });
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{isZh ? '重抽 2 Seed' : 'Re-roll 2 Seeds'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShotEditor(activeShot.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                >
                  <Wand2 className="h-3 w-3 text-blue-400" />
                  <span>{isZh ? '单镜精修' : 'Edit Shot'}</span>
                </button>
                <button
                  type="button"
                  disabled={!activeShot.brief?.startFrameRelPath}
                  onClick={() => void handleApproveFrames(activeShot)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{isZh ? '定稿放行' : 'Approve Frames'}</span>
                </button>
              </div>
            </div>

            {/* Dual-Seed Start Frame Picker */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold text-slate-200">
                  {isZh
                    ? `首帧双 Seed 候选比选（点击选中定稿首帧）`
                    : `Start Frame 2-Seed Candidates (click to pick)`}
                </span>
                {startCandidates.length > 0 && (
                  <span className="mono">{startCandidates.length} candidates</span>
                )}
              </div>
              {startCandidates.length > 0 ? (
                <div className="grid grid-cols-2 gap-3">
                  {startCandidates.slice(0, 2).map((cand, idx) => {
                    const isSelected = activeShot.brief?.startFrameRelPath === cand.relPath;
                    const url = imgUrl(projectId, cand.relPath, cand.source, cand.sha256);
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => void handleSelectCandidate(activeShot, cand)}
                        className={`group overflow-hidden rounded-xl border text-left transition ${
                          isSelected
                            ? 'border-emerald-500 ring-2 ring-emerald-500/35 bg-emerald-500/5'
                            : 'border-white/10 bg-[#10141d] hover:border-blue-500/50'
                        }`}
                      >
                        <div className="relative aspect-video w-full bg-black/50">
                          {url && <img src={url} alt={`Seed ${cand.seed}`} className="h-full w-full object-contain" />}
                          <span className="mono absolute top-2 left-2 rounded bg-black/75 px-2 py-0.5 text-[10px] text-white">
                            #{idx + 1} · Seed {cand.seed}
                          </span>
                          {isSelected && (
                            <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                              <CheckCircle2 className="h-3 w-3" />
                              {isZh ? '当前主首帧' : 'Selected'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-slate-400">
                  {isZh
                    ? '本镜尚未生成双 Seed 首帧候选，点击上方「① 批画首帧」或「重抽 2 Seed」立即出图。'
                    : 'No start candidates yet. Click Batch Start 2-Seed above.'}
                </div>
              )}
            </div>

            {/* Start <-> End Blink & Onion-Skin Reviewer */}
            {startUrl && endUrl && (
              <div className="rounded-xl border border-indigo-500/30 bg-[#101420] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
                    <Eye className="h-4 w-4 text-indigo-400" />
                    <span>{isZh ? '首尾帧闪切 & 洋葱皮一致性审图' : 'Start ↔ End Blink & Onion-Skin Check'}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setOnionOpacity(0);
                        setBlinkActive((v) => !v);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        blinkActive
                          ? 'border-indigo-400 bg-indigo-600 text-white'
                          : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <Play className="h-3 w-3" />
                      <span>{blinkActive ? (isZh ? '停止 0.35s 闪切' : 'Stop Blink') : isZh ? '开启 0.35s 闪切' : '0.35s Blink'}</span>
                    </button>
                    <div className="flex items-center gap-2 text-[11px] text-slate-300">
                      <Layers className="h-3.5 w-3.5 text-slate-400" />
                      <span>{isZh ? '洋葱皮' : 'Onion'}</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={onionOpacity}
                        onChange={(e) => {
                          setBlinkActive(false);
                          setOnionOpacity(Number(e.target.value));
                        }}
                        className="w-24 accent-indigo-500"
                      />
                      <span className="mono w-8 text-[10px]">{onionOpacity}%</span>
                    </div>
                  </div>
                </div>

                <div className="relative mx-auto aspect-video max-h-[300px] w-full overflow-hidden rounded-lg bg-black/60">
                  <img
                    src={blinkActive && blinkShowEnd ? endUrl : startUrl}
                    alt="Start Frame"
                    className="h-full w-full object-contain"
                  />
                  {!blinkActive && onionOpacity > 0 && (
                    <img
                      src={endUrl}
                      alt="End Frame Overlay"
                      style={{ opacity: onionOpacity / 100 }}
                      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                    />
                  )}
                  <span className="mono absolute bottom-2 left-2 rounded bg-black/75 px-2 py-0.5 text-[10px] text-white">
                    {blinkActive
                      ? blinkShowEnd
                        ? isZh
                          ? '尾帧 END'
                          : 'END'
                        : isZh
                          ? '首帧 START'
                          : 'START'
                      : onionOpacity > 0
                        ? `START + ${onionOpacity}% END`
                        : 'START'}
                  </span>
                </div>
              </div>
            )}

            {/* Local QA Diagnostics */}
            {activeShot.brief?.frameQa && (
              <div
                className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                  activeShot.brief.frameQa.overall === 'pass'
                    ? 'border-emerald-500/35 bg-emerald-500/8 text-emerald-200'
                    : activeShot.brief.frameQa.overall === 'warn'
                      ? 'border-amber-500/35 bg-amber-500/8 text-amber-200'
                      : 'border-rose-500/35 bg-rose-500/8 text-rose-200'
                }`}
              >
                <div className="flex flex-wrap items-center gap-3 font-medium">
                  <span>
                    {isZh ? '本地自动预检：' : 'Local QA: '}
                    {activeShot.brief.frameQa.overall.toUpperCase()}
                  </span>
                  {activeShot.brief.frameQa.startWidth && (
                    <span className="mono text-[11px]">
                      Start {activeShot.brief.frameQa.startWidth}×{activeShot.brief.frameQa.startHeight}
                    </span>
                  )}
                  {activeShot.brief.frameQa.endWidth && (
                    <span className="mono text-[11px]">
                      End {activeShot.brief.frameQa.endWidth}×{activeShot.brief.frameQa.endHeight}
                    </span>
                  )}
                  {typeof activeShot.brief.frameQa.bgColorDrift === 'number' && (
                    <span className="mono text-[11px]">
                      {isZh ? '背景漂移' : 'BG Drift'} {activeShot.brief.frameQa.bgColorDrift}%
                    </span>
                  )}
                  {typeof activeShot.brief.frameQa.motionDelta === 'number' && (
                    <span className="mono text-[11px]">
                      {isZh ? '动作跨度' : 'Delta'} {activeShot.brief.frameQa.motionDelta}%
                    </span>
                  )}
                </div>
                {activeShot.brief.frameQa.warnings.length > 0 && (
                  <ul className="list-disc pl-4 text-[11px] space-y-0.5">
                    {activeShot.brief.frameQa.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </ModalDialog>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Film,
  FolderOpen,
  ImagePlus,
  Layers,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
  computeAutoBindPlan,
  extractProductionAssetNeeds,
  matchProductionAssetNeeds,
  planShotCamerasAndBlocking,
  toShotReferenceAsset,
  type ChapterRecord,
  type GenerateShotFrameResult,
  type ProjectAssetRecord,
  type SceneAnchorPack,
  type ShotFrameCandidate,
  type ShotFrameRecord,
  type ShotFrameReference,
  type ShotFrameRoute,
  type ShotRecord,
  type ShotReferenceAsset,
  type WorkstationRecord,
} from '@airdirector/shared';
import { useAppStore } from '../../stores/useAppStore';
import {
  buildResourceAssetMediaUrl,
  buildShotFrameMediaUrl,
  isShotFrameRelPath,
} from '../../utils/mediaUrl';
import {
  FrameStudioModal,
  type FrameStudioIntent,
  type FrameStudioTarget,
} from '../shot-editor/FrameStudioModal';

interface SceneStagingPanelProps {
  projectId: string;
  chapter: ChapterRecord | null;
  displayCode: string;
  displayTitle: string;
  shots: ShotRecord[];
  isZh: boolean;
  onChapterUpdated: (chapter: ChapterRecord) => void;
  onShotsChanged: () => Promise<void> | void;
  onOpenShotEditor: (shotId: string, chapterId: string) => void;
  onGoToShoot: () => void;
}

function buildDefaultAnchorPack(chapter: ChapterRecord | null): SceneAnchorPack {
  const existing = chapter?.storyline?.anchorPack;
  return {
    defaultReferences: existing?.defaultReferences ?? [],
    opticalStyleSuffix: existing?.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
    blenderStage: existing?.blenderStage,
    lockedAt: existing?.lockedAt ?? null,
  };
}

export function SceneStagingPanel({
  projectId,
  chapter,
  displayCode,
  displayTitle,
  shots,
  isZh,
  onChapterUpdated,
  onShotsChanged,
  onOpenShotEditor,
  onGoToShoot,
}: SceneStagingPanelProps): React.JSX.Element {
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const activeProject = useAppStore((s) => s.activeProject);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);

  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [selectedWsId, setSelectedWsId] = useState('');
  const [upscale4k, setUpscale4k] = useState(true);
  const [selectedShotIds, setSelectedShotIds] = useState<string[]>([]);
  const [activeShotId, setActiveShotId] = useState<string | null>(null);
  const [chapterFrames, setChapterFrames] = useState<ShotFrameRecord[]>([]);
  const [projectAssets, setProjectAssets] = useState<ProjectAssetRecord[]>([]);

  // Collapsible scene-level anchor & optical settings drawer (migrated from retired 3D Stage tab)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showAnchorPicker, setShowAnchorPicker] = useState(false);
  const [pack, setPack] = useState<SceneAnchorPack>(() => buildDefaultAnchorPack(chapter));
  const [savingPack, setSavingPack] = useState(false);
  const [syncingShots, setSyncingShots] = useState(false);

  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgressText, setBatchProgressText] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const [runningQa, setRunningQa] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Editable start/end staging prompts for active shot
  const [startPromptDraft, setStartPromptDraft] = useState('');
  const [endPromptDraft, setEndPromptDraft] = useState('');

  // Blink & Onion-Skin comparison state
  const [blinkActive, setBlinkActive] = useState(false);
  const [blinkShowEnd, setBlinkShowEnd] = useState(false);
  const [onionOpacity, setOnionOpacity] = useState(0);

  // Single-frame interactive studio modal
  const [frameStudio, setFrameStudio] = useState<{
    open: boolean;
    target: FrameStudioTarget;
    intent: FrameStudioIntent;
  }>({ open: false, target: 'start', intent: 'create' });

  const anchorPack = pack;
  const cameras = anchorPack.blenderStage?.cameras ?? [];
  const opticalSuffix = anchorPack.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX;

  useEffect(() => {
    setPack(buildDefaultAnchorPack(chapter));
  }, [chapter?.id, chapter?.updatedAt]);

  const scenePrepSummary = useMemo(() => {
    if (!chapter) return null;
    const needs = extractProductionAssetNeeds({
      chapters: [chapter],
      shots,
      preset: activeProject?.preset ?? 'film',
    });
    return matchProductionAssetNeeds(needs, projectAssets);
  }, [chapter, shots, projectAssets, activeProject?.preset]);

  const persistPack = async (next: SceneAnchorPack): Promise<ChapterRecord | null> => {
    if (!chapter || !window.airDirector) return null;
    setSavingPack(true);
    try {
      const updated = await window.airDirector.updateChapterAnchorPack(chapter.id, next);
      if (updated) {
        setPack(buildDefaultAnchorPack(updated));
        onChapterUpdated(updated);
      }
      return updated;
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setSavingPack(false);
    }
  };

  const handleMountReadySceneAssets = async (): Promise<void> => {
    if (!scenePrepSummary) return;
    const existingSha = new Set(pack.defaultReferences.map((r) => r.sha256));
    const merged = [...pack.defaultReferences];
    let added = 0;
    for (const item of scenePrepSummary.items) {
      if (item.matchedProjectAsset && !existingSha.has(item.matchedProjectAsset.sha256) && merged.length < 12) {
        existingSha.add(item.matchedProjectAsset.sha256);
        merged.push(toShotReferenceAsset(item.matchedProjectAsset, item.role));
        added += 1;
      }
    }
    if (added === 0) {
      setGlobalToast({
        tone: 'ok',
        text: isZh ? '本场已备资产已全部挂载到参考锚点。' : 'All ready scene assets are already mounted.',
      });
      return;
    }
    await persistPack({ ...pack, defaultReferences: merged });
    setGlobalToast({
      tone: 'ok',
      text: isZh ? `已自动挂载 ${added} 项已备资产到本场参考锚点` : `Mounted ${added} ready assets to scene anchors.`,
    });
  };

  const handleAddDefaultAnchor = async (asset: ProjectAssetRecord): Promise<void> => {
    if (isShotFrameRelPath(asset.relPath)) return;
    if (pack.defaultReferences.some((r) => r.sha256 === asset.sha256)) return;
    const role: ShotReferenceAsset['role'] =
      asset.category === 'makeup'
        ? 'character'
        : asset.category === 'blank_scenes'
          ? 'scene'
          : asset.category === 'props_wardrobe'
            ? 'prop'
            : 'style';
    await persistPack({
      ...pack,
      defaultReferences: [
        ...pack.defaultReferences,
        {
          assetId: asset.id,
          source: asset.source,
          sha256: asset.sha256,
          title: asset.title,
          relPath: asset.relPath,
          role,
        },
      ].slice(0, 12),
    });
  };

  const handleRemoveDefaultAnchor = async (sha256: string): Promise<void> => {
    await persistPack({
      ...pack,
      defaultReferences: pack.defaultReferences.filter((r) => r.sha256 !== sha256),
    });
  };

  const handleSyncPackToShots = async (): Promise<void> => {
    if (!window.airDirector || !chapter || shots.length === 0) return;
    setSyncingShots(true);
    try {
      const cameraPlan = planShotCamerasAndBlocking({ shots, cameras });
      const cameraPlanByShotId = new Map(cameraPlan.map((p) => [p.shotId, p]));
      const autoBind = computeAutoBindPlan({
        chapters: [chapter],
        shots,
        projectAssets,
      });
      const autoBindByShotId = new Map(autoBind.shotUpdates.map((u) => [u.shotId, u.referenceAssets]));

      let synced = 0;
      let startEndCount = 0;
      for (const shot of shots) {
        const baseRefs = autoBindByShotId.get(shot.id) ?? shot.brief?.referenceAssets ?? [];
        const mergedRefs = [...baseRefs];
        for (const defRef of pack.defaultReferences) {
          if (!mergedRefs.some((r) => r.sha256 === defRef.sha256)) {
            mergedRefs.push(defRef);
          }
        }
        const camPatch = cameraPlanByShotId.get(shot.id);
        if (camPatch?.frameRoute === 'start_end') startEndCount += 1;

        await window.airDirector.updateShotBrief(shot.id, {
          referenceAssets: mergedRefs.slice(0, 12),
          ...(camPatch?.cameraPlateId ? { cameraPlateId: camPatch.cameraPlateId } : {}),
          ...(camPatch ? { frameRoute: camPatch.frameRoute } : {}),
          ...(camPatch ? { inheritPrevFrame: camPatch.inheritPrevFrame } : {}),
          ...(camPatch?.blockingNote ? { blockingNote: camPatch.blockingNote } : {}),
        });
        synced += 1;
      }

      await onShotsChanged();
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已完成 ${synced} 镜自动装配：同步参考锚点、180° 轴线机位与站位（${startEndCount} 镜首尾双帧、${synced - startEndCount} 镜单首帧）`
          : `Auto-synced anchors, cameras & blocking for ${synced} shots.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingShots(false);
    }
  };

  const refreshChapterFrames = useCallback(async () => {
    if (!chapter || !window.airDirector) {
      setChapterFrames([]);
      return;
    }
    try {
      const list = await window.airDirector.listShotFramesByChapter(chapter.id);
      setChapterFrames(list);
    } catch {
      setChapterFrames([]);
    }
  }, [chapter?.id]);

  // Load workstations & resource images (used strictly as AI generation conditioning inputs)
  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;
    void bridge
      .listWorkstations()
      .then((list) => {
        const enabled = list.filter((w) => w.enabled);
        setWorkstations(enabled);
        setSelectedWsId((prev) => {
          if (prev && enabled.some((w) => w.id === prev)) return prev;
          return (enabled.find((w) => w.isDefault) ?? enabled[0])?.id ?? '';
        });
      })
      .catch(() => {});
    void bridge
      .queryProjectAssets({})
      .then((res) => setProjectAssets(res.assets))
      .catch(() => setProjectAssets([]));
  }, [projectId]);

  // Sync shot selection & chapter-scoped isolated frame list whenever scene/shots change
  useEffect(() => {
    setSelectedShotIds(shots.map((s) => s.id));
    setActiveShotId((prev) => {
      if (selectedShotId && shots.some((s) => s.id === selectedShotId)) return selectedShotId;
      if (prev && shots.some((s) => s.id === prev)) return prev;
      return shots[0]?.id ?? null;
    });
    setErrorText(null);
    void refreshChapterFrames();
  }, [chapter?.id, shots.length, refreshChapterFrames, selectedShotId]);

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

  // Sync prompt drafts when activeShot changes
  useEffect(() => {
    setStartPromptDraft(activeShot?.brief?.startFramePrompt ?? '');
    setEndPromptDraft(activeShot?.brief?.endFramePrompt ?? '');
    setBlinkActive(false);
    setOnionOpacity(0);
  }, [activeShot?.id, activeShot?.brief?.startFramePrompt, activeShot?.brief?.endFramePrompt]);

  const framesByShotId = useMemo(() => {
    const map = new Map<string, ShotFrameRecord[]>();
    for (const f of chapterFrames) {
      const list = map.get(f.shotId) ?? [];
      list.push(f);
      map.set(f.shotId, list);
    }
    return map;
  }, [chapterFrames]);

  const activeShotFrames = useMemo(
    () => (activeShot ? framesByShotId.get(activeShot.id) ?? [] : []),
    [activeShot, framesByShotId]
  );

  const activeStartFrames = useMemo(
    () => activeShotFrames.filter((f) => f.slot === 'start'),
    [activeShotFrames]
  );
  const activeEndFrames = useMemo(
    () => activeShotFrames.filter((f) => f.slot === 'end'),
    [activeShotFrames]
  );

  const approvedCount = shots.filter((s) => s.brief?.frameReviewStatus === 'frames_approved').length;

  /**
   * Collects conditioning inputs (3D camera plate / blank scene, character makeup, props,
   * optional previous shot's staged frame for continuity) to feed into Tela H3-Image.
   * Output is always written strictly into `02_frames/<scene>/<shot>/` via `generateShotFrame`.
   */
  const resolveShotRefsForStartFrame = (
    shot: ShotRecord,
    prevShot: ShotRecord | null
  ): ShotFrameReference[] => {
    const out: ShotFrameReference[] = [];
    const seen = new Set<string>();
    const pushRef = (
      kind: 'project' | 'global' | 'shot_frame',
      relPath: string | null | undefined,
      fileName?: string
    ) => {
      if (!relPath) return;
      if (kind === 'shot_frame' && !isShotFrameRelPath(relPath)) return;
      if (kind === 'project' && isShotFrameRelPath(relPath)) return;
      const key = `${kind}:${relPath}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ kind, relPath, fileName });
    };

    // 0. Optional shot-specific start clay blocking guide
    if (shot.brief?.startClayRelPath && !isShotFrameRelPath(shot.brief.startClayRelPath)) {
      pushRef('project', shot.brief.startClayRelPath, `shot_${shot.shotNo}_start_clay.png`);
    }

    // 1. Camera plate photoreal blank set (or clay fallback)
    const camId = shot.brief?.cameraPlateId || anchorPack?.blenderStage?.masterCameraId;
    const cam = cameras.find((c) => c.id === camId) ?? cameras[0];
    if (cam?.photorealRelPath) {
      pushRef('project', cam.photorealRelPath, `${cam.id}_set.png`);
    } else if (cam?.clayRelPath) {
      pushRef('project', cam.clayRelPath, `${cam.id}_clay.png`);
    }

    // 2. Continuity previous shot's staged frame (strictly from 02_frames/)
    if (shot.brief?.inheritPrevFrame && prevShot) {
      const prevRel = prevShot.brief?.endFrameRelPath || prevShot.brief?.startFrameRelPath;
      if (prevRel && isShotFrameRelPath(prevRel)) {
        pushRef('shot_frame', prevRel, `prev_shot_${prevShot.shotNo}.png`);
      }
    }

    // 3. Shot-bound resource references + Scene default character/prop anchors
    for (const r of shot.brief?.referenceAssets ?? []) {
      pushRef(r.source === 'global_link' ? 'global' : 'project', r.relPath, `${r.title}.png`);
    }
    for (const r of anchorPack?.defaultReferences ?? []) {
      pushRef(r.source === 'global_link' ? 'global' : 'project', r.relPath, `${r.title}.png`);
    }
    return out.slice(0, 9);
  };

  const generateStartCandidatesForShot = async (
    shot: ShotRecord,
    prevShot: ShotRecord | null,
    wsId: string
  ): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;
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
        ? `16:9 电影实拍首帧定格布景画面（严格继承参考图中的场地空间光影与人物外貌服装，按本镜调度摆好人物站位与道具，严禁出现拼图分栏或水印）。`
        : '16:9 电影实拍首帧定格布景画面。',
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
          ? `正在布景 Shot ${String(shot.shotNo).padStart(3, '0')} 首帧（Seed ${k + 1}/2）…`
          : `Staging Shot ${String(shot.shotNo).padStart(3, '0')} Start Frame (Seed ${k + 1}/2)…`
      );
      const res = await bridge.generateShotFrame({
        chapterId: chapter.id,
        shotId: shot.id,
        slot: 'start',
        workstationId: wsId,
        prompt,
        references: refs,
        aspectRatio: '16:9',
        upscale4k,
        steps: 6,
      });
      newCandidates.push({
        id: res.frameId,
        slot: 'start',
        relPath: res.relPath,
        source: 'local',
        sha256: res.sha256,
        seed: res.seed,
        width: res.width,
        height: res.height,
        engine: 'tela',
        createdAt: res.createdAt,
      });
    }

    if (newCandidates.length > 0) {
      const existingEnd = (shot.brief?.frameCandidates ?? []).filter(
        (c) => c.slot === 'end' && isShotFrameRelPath(c.relPath)
      );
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

  const deriveEndFrameForShot = async (shot: ShotRecord, wsId: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;
    const startRel = shot.brief?.startFrameRelPath;
    if (!startRel || !isShotFrameRelPath(startRel)) {
      throw new Error(
        isZh
          ? `Shot ${String(shot.shotNo).padStart(3, '0')} 尚未生成首帧，请先生成首帧后再派生尾帧。`
          : `Shot ${String(shot.shotNo).padStart(3, '0')} needs a staged Start Frame first.`
      );
    }
    const endDesc =
      shot.brief?.endFramePrompt?.trim() ||
      shot.brief?.prompt?.trim() ||
      '保持背景与机位光色完全不变，呈现镜头动作自然收尾后的最终姿态与微表情';
    const prompt = `严格锁定图1（本镜头已定稿首帧）的场景空间、背景物体、机位透视、色温布光以及人物五官服装完全一致，仅推进至动作收尾瞬间：${endDesc}。${opticalSuffix}。`;

    const res = await bridge.generateShotFrame({
      chapterId: chapter.id,
      shotId: shot.id,
      slot: 'end',
      workstationId: wsId,
      prompt,
      references: [
        { kind: 'shot_frame', relPath: startRel, fileName: `shot_${shot.shotNo}_start.png` },
      ],
      aspectRatio: '16:9',
      upscale4k,
      steps: 6,
    });

    const existingStarts = (shot.brief?.frameCandidates ?? []).filter(
      (c) => c.slot === 'start' && isShotFrameRelPath(c.relPath)
    );
    const endCand: ShotFrameCandidate = {
      id: res.frameId,
      slot: 'end',
      relPath: res.relPath,
      source: 'local',
      sha256: res.sha256,
      seed: res.seed,
      width: res.width,
      height: res.height,
      engine: 'tela',
      createdAt: res.createdAt,
    };
    await bridge.updateShotBrief(shot.id, {
      endFrameRelPath: res.relPath,
      endFrameSource: 'local',
      shootMode: 'frames',
      frameRoute: 'start_end',
      frameCandidates: [...existingStarts, endCand].slice(0, 16),
      frameReviewStatus: 'end_candidates',
    });
    await bridge.runShotFrameQa(shot.id).catch(() => null);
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
        await Promise.all([onShotsChanged(), refreshChapterFrames()]);
      }
      setGlobalToast({
        tone: 'ok',
        text: cancelRef.current
          ? isZh
            ? '已中止批量首帧布景'
            : 'Batch start frame staging cancelled.'
          : isZh
            ? `已完成 ${targetShots.length} 个镜头的双 Seed 首帧布景（独立存入 02_frames/）`
            : `Staged 2-seed start frames for ${targetShots.length} shots.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchRunning(false);
      setBatchProgressText(null);
    }
  };

  const handleBatchDeriveEndFrames = async (): Promise<void> => {
    const wsId = selectedWsId || workstations[0]?.id;
    if (!wsId) {
      setErrorText(isZh ? '未找到已启用的 Tela 算力节点。' : 'No enabled workstation.');
      return;
    }
    const targets = shots.filter(
      (s) =>
        selectedShotIds.includes(s.id) &&
        s.brief?.frameRoute === 'start_end' &&
        isShotFrameRelPath(s.brief?.startFrameRelPath)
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
        await deriveEndFrameForShot(shot, wsId);
        await Promise.all([onShotsChanged(), refreshChapterFrames()]);
      }
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已完成 ${targets.length} 个双帧镜头的尾帧派生与预检`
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
        if (
          isShotFrameRelPath(shot.brief?.startFrameRelPath) ||
          isShotFrameRelPath(shot.brief?.endFrameRelPath)
        ) {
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

  const handleSelectFrame = async (shot: ShotRecord, frame: ShotFrameRecord): Promise<void> => {
    if (!window.airDirector) return;
    if (frame.slot === 'start') {
      await window.airDirector.updateShotBrief(shot.id, {
        startFrameRelPath: frame.relPath,
        startFrameSource: 'local',
        shootMode: 'frames',
        frameReviewStatus:
          shot.brief?.frameRoute === 'start_end' && !isShotFrameRelPath(shot.brief?.endFrameRelPath)
            ? 'start_approved'
            : shot.brief?.frameReviewStatus === 'frames_approved'
              ? 'frames_approved'
              : 'start_approved',
      });
    } else {
      await window.airDirector.updateShotBrief(shot.id, {
        endFrameRelPath: frame.relPath,
        endFrameSource: 'local',
        shootMode: 'frames',
        frameRoute: 'start_end',
        frameReviewStatus:
          shot.brief?.frameReviewStatus === 'frames_approved'
            ? 'frames_approved'
            : 'end_candidates',
      });
    }
    await window.airDirector.runShotFrameQa(shot.id).catch(() => null);
    await onShotsChanged();
  };

  const handleDeleteFrame = async (frame: ShotFrameRecord): Promise<void> => {
    if (!window.airDirector) return;
    try {
      await window.airDirector.deleteShotFrame(frame.id, true);
      await Promise.all([onShotsChanged(), refreshChapterFrames()]);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApproveFrames = async (shot: ShotRecord): Promise<void> => {
    if (!window.airDirector) return;
    await window.airDirector.updateShotBrief(shot.id, {
      shootMode: shot.brief?.frameRoute === 'ingredients' ? 'ingredients' : 'frames',
      frameReviewStatus: 'frames_approved',
    });
    await onShotsChanged();
    const next = shots.find(
      (s) => s.id !== shot.id && s.brief?.frameReviewStatus !== 'frames_approved'
    );
    if (next) {
      setActiveShotId(next.id);
      setSelectedShotId(next.id);
    }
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

  const handleApplyStudioFrame = async (
    result: GenerateShotFrameResult,
    target: FrameStudioTarget
  ): Promise<void> => {
    if (!activeShot || !window.airDirector) return;
    const prevCandidates = (activeShot.brief?.frameCandidates ?? []).filter((c) =>
      isShotFrameRelPath(c.relPath)
    );
    const nextCand: ShotFrameCandidate = {
      id: result.frameId,
      slot: target,
      relPath: result.relPath,
      source: 'local',
      sha256: result.sha256,
      seed: result.seed,
      width: result.width,
      height: result.height,
      engine: result.engine,
      createdAt: result.createdAt,
    };
    await window.airDirector.updateShotBrief(activeShot.id, {
      shootMode: 'frames',
      ...(target === 'start'
        ? {
            startFrameRelPath: result.relPath,
            startFrameSource: 'local',
            frameReviewStatus:
              activeShot.brief?.frameRoute === 'start_end' &&
              !isShotFrameRelPath(activeShot.brief?.endFrameRelPath)
                ? 'start_approved'
                : 'start_approved',
          }
        : {
            endFrameRelPath: result.relPath,
            endFrameSource: 'local',
            frameRoute: 'start_end',
            frameReviewStatus: 'end_candidates',
          }),
      frameCandidates: [
        nextCand,
        ...prevCandidates.filter((c) => c.relPath !== result.relPath),
      ].slice(0, 16),
    });
    await window.airDirector.runShotFrameQa(activeShot.id).catch(() => null);
    await Promise.all([onShotsChanged(), refreshChapterFrames()]);
    setGlobalToast({
      tone: 'ok',
      text:
        target === 'start'
          ? isZh
            ? '已更新并绑定本镜首帧（存储于 02_frames/）'
            : 'Bound new Start Frame (stored in 02_frames/)'
          : isZh
            ? '已更新并绑定本镜尾帧（存储于 02_frames/）'
            : 'Bound new End Frame (stored in 02_frames/)',
    });
  };

  if (!chapter) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-xs text-slate-400">
        {isZh ? '请先在左侧选择或创建一个场景。' : 'Select or create a scene first.'}
      </div>
    );
  }

  if (shots.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-xs text-slate-400">
        <ImagePlus className="h-7 w-7 text-slate-600" />
        <p className="font-medium text-slate-200">
          {isZh ? '当前场景暂无镜头，无法进行首尾帧布景' : 'No shots in this scene yet'}
        </p>
        <p className="max-w-md text-[11px] text-slate-500">
          {isZh
            ? '请先在「镜头」标签页创建镜头，再回到「布景」为每个镜头生成独立存储的首尾帧。'
            : 'Create shots in the Shots tab first, then stage their isolated start/end frames here.'}
        </p>
      </div>
    );
  }

  const startUrl = buildShotFrameMediaUrl(projectId, activeShot?.brief?.startFrameRelPath);
  const endUrl = buildShotFrameMediaUrl(projectId, activeShot?.brief?.endFrameRelPath);
  const activeShotStoragePath = activeShot
    ? `02_frames/${chapter.code.replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase()}/shot_${String(activeShot.shotNo).padStart(3, '0')}/`
    : '02_frames/';

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
      {/* Top Staging Action Bar */}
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
            {batchRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {isZh
                ? `① 批画首帧 · 双 Seed (${selectedShotIds.length}镜)`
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
            {runningQa ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            )}
            <span>{isZh ? '③ 全场预检' : '③ Local QA'}</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
              settingsOpen
                ? 'border-blue-500/50 bg-blue-500/20 text-blue-200'
                : 'border-white/15 bg-[#151a25] text-slate-200 hover:bg-white/10'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
            <span>
              {isZh
                ? `本场参考与词尾 (${pack.defaultReferences.length})`
                : `Scene Anchors (${pack.defaultReferences.length})`}
            </span>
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
              <span>{isZh ? '停止' : 'Stop'}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {batchProgressText && (
            <span className="text-[11px] text-blue-300">{batchProgressText}</span>
          )}
          {workstations.length > 1 && (
            <select
              value={selectedWsId}
              disabled={batchRunning}
              onChange={(e) => setSelectedWsId(e.target.value)}
              className="rounded-md border border-white/10 bg-[#0e131d] px-2 py-1 text-[11px] text-slate-200 outline-none"
            >
              {workstations.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          <div className="inline-flex items-center rounded-md border border-white/10 bg-[#0e131d] p-0.5 text-[10px]">
            <button
              type="button"
              disabled={batchRunning}
              onClick={() => setUpscale4k(false)}
              className={`rounded px-2 py-0.5 transition ${
                !upscale4k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              1080p
            </button>
            <button
              type="button"
              disabled={batchRunning}
              onClick={() => setUpscale4k(true)}
              className={`rounded px-2 py-0.5 transition ${
                upscale4k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              4K
            </button>
          </div>
          <span className="mono rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
            {isZh ? `已定稿 ${approvedCount}/${shots.length}` : `Approved ${approvedCount}/${shots.length}`}
          </span>
          <button
            type="button"
            onClick={onGoToShoot}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
          >
            <Film className="h-3.5 w-3.5" />
            <span>{isZh ? '前往拍摄' : 'Go to Shoot'}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Scene Reference Anchors & Optical Settings Drawer */}
      {settingsOpen && (
        <div className="shrink-0 space-y-3 border-b border-white/10 bg-[#0d121c] px-4 py-3">
          {scenePrepSummary && scenePrepSummary.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#101521] px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <ClipboardCheck className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-[11px] font-medium text-slate-200">
                  {isZh
                    ? `本场资产筹备 (${scenePrepSummary.readyCount}/${scenePrepSummary.total})`
                    : `Scene Prep (${scenePrepSummary.readyCount}/${scenePrepSummary.total})`}
                </span>
                {scenePrepSummary.items.map((item) => (
                  <span
                    key={item.key}
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${
                      item.status === 'ready'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    }`}
                  >
                    <span>{item.name}</span>
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                {scenePrepSummary.readyCount > 0 && (
                  <button
                    type="button"
                    disabled={savingPack}
                    onClick={() => void handleMountReadySceneAssets()}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-45"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    <span>{isZh ? '挂载已备资产' : 'Mount Ready'}</span>
                  </button>
                )}
                {scenePrepSummary.missingCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveRoute('project-assets')}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-500/20"
                  >
                    <span>{isZh ? `去资产库补齐 ${scenePrepSummary.missingCount} 项` : `Prep ${scenePrepSummary.missingCount} Missing`}</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={syncingShots || shots.length === 0}
                  onClick={() => void handleSyncPackToShots()}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[10px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-45"
                >
                  {syncingShots ? <Loader2 className="h-3 w-3 animate-spin" /> : <Layers className="h-3 w-3" />}
                  <span>{isZh ? `分配机位并同步 ${shots.length} 镜` : `Sync ${shots.length} Shots`}</span>
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {/* Scene Default Reference Anchors (Conditioning inputs only) */}
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#101521] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-200">
                  {isZh
                    ? `本场常驻生图参考（角色定妆 / 空白场地 / 道具 · ${pack.defaultReferences.length}）`
                    : `Scene Conditioning Anchors (${pack.defaultReferences.length})`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowAnchorPicker((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#181e2b] px-2 py-0.5 text-[10px] text-slate-200 hover:bg-white/10"
                  >
                    <Plus className="h-3 w-3 text-blue-400" />
                    <span>{isZh ? '添加参考' : 'Add Ref'}</span>
                  </button>
                  {!(scenePrepSummary && scenePrepSummary.total > 0) && (
                    <button
                      type="button"
                      disabled={syncingShots || shots.length === 0}
                      onClick={() => void handleSyncPackToShots()}
                      className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-45"
                    >
                      {syncingShots ? <Loader2 className="h-3 w-3 animate-spin" /> : <Layers className="h-3 w-3" />}
                      <span>{isZh ? `同步 ${shots.length} 镜` : `Sync ${shots.length}`}</span>
                    </button>
                  )}
                </div>
              </div>
              {pack.defaultReferences.length === 0 ? (
                <div className="rounded border border-dashed border-white/10 px-3 py-2 text-[10px] text-slate-500">
                  {isZh
                    ? '可绑定本场出场角色的定妆照与空白场地，批画首帧时将自动作为生图参考输入。'
                    : 'Bind character makeup portraits & blank scenes as conditioning inputs for batch start frames.'}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {pack.defaultReferences.map((ref) => {
                    const url = buildResourceAssetMediaUrl(projectId, ref.relPath, ref.source, ref.sha256);
                    return (
                      <div
                        key={ref.sha256}
                        className="group relative flex w-24 flex-col overflow-hidden rounded-lg border border-white/10 bg-[#0b0e15]"
                      >
                        <div className="aspect-video w-full bg-black/40">
                          {url ? (
                            <img src={url} alt={ref.title} className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full items-center justify-center text-slate-500">
                              <FolderOpen className="h-3.5 w-3.5" />
                            </div>
                          )}
                        </div>
                        <div className="truncate px-1.5 py-0.5 text-[9px] text-slate-300">{ref.title}</div>
                        <button
                          type="button"
                          onClick={() => void handleRemoveDefaultAnchor(ref.sha256)}
                          className="absolute right-0.5 top-0.5 rounded-full bg-black/75 p-0.5 text-slate-200 opacity-0 transition hover:bg-rose-600 group-hover:opacity-100"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {showAnchorPicker && (
                <div className="max-h-36 overflow-y-auto rounded border border-white/10 bg-[#0b0e15] p-1.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {projectAssets
                      .filter((a) => /\.(png|jpe?g|webp)$/i.test(a.fileName || a.relPath))
                      .map((asset) => {
                        const already = pack.defaultReferences.some((r) => r.sha256 === asset.sha256);
                        const url = buildResourceAssetMediaUrl(projectId, asset.relPath, asset.source, asset.sha256);
                        return (
                          <button
                            key={asset.id}
                            type="button"
                            disabled={already}
                            onClick={() => void handleAddDefaultAnchor(asset)}
                            className={`overflow-hidden rounded border text-left transition ${
                              already ? 'border-emerald-500/40 opacity-50' : 'border-white/10 hover:border-blue-500/60'
                            }`}
                          >
                            <div className="aspect-video w-full bg-black/40">
                              {url && <img src={url} alt={asset.title} className="h-full w-full object-cover" />}
                            </div>
                            <div className="truncate px-1 py-0.5 text-[9px] text-slate-300">{asset.title}</div>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>

            {/* Unified Optical & Film Suffix */}
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#101521] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-200">
                  {isZh ? '本场统一电影光学与胶片质感词尾' : 'Unified Scene Optical & Film Suffix'}
                </span>
                <button
                  type="button"
                  disabled={savingPack}
                  onClick={() => void persistPack(pack)}
                  className="rounded-md bg-blue-600/20 px-2 py-0.5 text-[10px] font-medium text-blue-300 hover:bg-blue-600/30 disabled:opacity-45"
                >
                  {savingPack ? (isZh ? '保存中…' : 'Saving…') : isZh ? '保存词尾' : 'Save Suffix'}
                </button>
              </div>
              <textarea
                rows={2}
                value={pack.opticalStyleSuffix}
                onChange={(e) => setPack((p) => ({ ...p, opticalStyleSuffix: e.target.value }))}
                className="w-full resize-none rounded-lg border border-white/10 bg-[#0b0e15] px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-100 focus:border-blue-500/60 focus:outline-none"
              />
            </div>
          </div>
        </div>
      )}

      {/* Concept & Isolation Banner */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-blue-500/5 px-4 py-1.5 text-[11px] text-slate-400">
        <span>
          {isZh
            ? `${displayCode} ${displayTitle} · 首尾帧布景用于生成含人物/站位/动作起止态的镜头首尾帧（与资产库「空白场地」分离，独立存储不可互访）`
            : `${displayCode} ${displayTitle} · Shot start/end frame staging (stored separately from blank scene assets by scene & shot)`}
        </span>
        <span className="mono rounded bg-white/5 px-2 py-0.5 text-[10px] text-sky-300">
          {activeShotStoragePath}
        </span>
      </div>

      {errorText && (
        <div className="flex shrink-0 items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span className="flex-1">{errorText}</span>
          <button
            type="button"
            onClick={() => setErrorText(null)}
            className="text-rose-300/70 hover:text-rose-200"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Split: Left Shot List + Right Staging Stage */}
      <div className="grid flex-1 min-h-0 grid-cols-[276px_1fr] divide-x divide-white/10">
        {/* Left Shot Selector List */}
        <aside className="flex min-h-0 flex-col overflow-hidden bg-[#0c1018]">
          <div className="flex items-center justify-between border-b border-white/8 px-3 py-2 text-[11px] text-slate-400">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={selectedShotIds.length === shots.length && shots.length > 0}
                onChange={(e) =>
                  setSelectedShotIds(e.target.checked ? shots.map((s) => s.id) : [])
                }
                className="accent-blue-500"
              />
              <span>
                {isZh
                  ? `本场镜头 (${selectedShotIds.length}/${shots.length})`
                  : `Shots (${selectedShotIds.length}/${shots.length})`}
              </span>
            </label>
            <span className="mono text-[10px] text-slate-500">
              {chapterFrames.length} {isZh ? '帧' : 'f'}
            </span>
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
            {shots.map((shot) => {
              const checked = selectedShotIds.includes(shot.id);
              const isActive = shot.id === activeShot?.id;
              const rev = shot.brief?.frameReviewStatus ?? 'none';
              const qa = shot.brief?.frameQa;
              const startThumb = buildShotFrameMediaUrl(projectId, shot.brief?.startFrameRelPath);
              const endThumb = buildShotFrameMediaUrl(projectId, shot.brief?.endFrameRelPath);
              const shotFrameCount = (framesByShotId.get(shot.id) ?? []).length;

              return (
                <div
                  key={shot.id}
                  onClick={() => {
                    setActiveShotId(shot.id);
                    setSelectedShotId(shot.id);
                  }}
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
                        e.target.checked
                          ? [...prev, shot.id]
                          : prev.filter((id) => id !== shot.id)
                      )
                    }
                    className="shrink-0 accent-blue-500"
                  />
                  <div className="flex shrink-0 items-center gap-1">
                    <div className="h-9 w-14 overflow-hidden rounded bg-black/50">
                      {startThumb ? (
                        <img
                          src={startThumb}
                          alt={`Shot ${shot.shotNo} start`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-[9px] text-slate-600">
                          {isZh ? '首' : 'S'}
                        </div>
                      )}
                    </div>
                    {shot.brief?.frameRoute === 'start_end' && (
                      <div className="h-9 w-10 overflow-hidden rounded bg-black/40">
                        {endThumb ? (
                          <img
                            src={endThumb}
                            alt={`Shot ${shot.shotNo} end`}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-[9px] text-slate-600">
                            {isZh ? '尾' : 'E'}
                          </div>
                        )}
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
                          {isZh ? '待选' : 'Pick'}
                        </span>
                      ) : rev === 'end_candidates' ? (
                        <span className="rounded bg-indigo-500/20 px-1.5 py-0.2 text-[9px] text-indigo-300">
                          {isZh ? '待审' : 'Review'}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">{shot.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px]">
                      <span className="rounded bg-white/8 px-1 text-slate-300">
                        {shot.brief?.frameRoute === 'start_end'
                          ? isZh
                            ? '首尾双帧'
                            : 'Start+End'
                          : isZh
                            ? '单首帧'
                            : 'Start'}
                      </span>
                      {shotFrameCount > 0 && (
                        <span className="mono rounded bg-sky-500/15 px-1 text-sky-300">
                          {shotFrameCount}{isZh ? '帧' : 'f'}
                        </span>
                      )}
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

        {/* Right Shot Staging Workspace */}
        {activeShot ? (
          <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-y-auto bg-[#0a0d14] p-4">
            {/* Shot Controls Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101520] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mono text-xs font-bold text-blue-300">
                  {displayCode} · Shot {String(activeShot.shotNo).padStart(3, '0')}
                </span>
                <span className="text-xs font-medium text-slate-100">{activeShot.title}</span>

                {/* Route selector */}
                <div className="ml-1 inline-flex rounded-md border border-white/10 bg-[#0b0e15] p-0.5 text-[11px]">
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
                    value={
                      activeShot.brief?.cameraPlateId ??
                      anchorPack?.blenderStage?.masterCameraId ??
                      ''
                    }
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

                <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-300">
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

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={batchRunning}
                  onClick={() => {
                    const wsId = selectedWsId || workstations[0]?.id;
                    if (!wsId) {
                      setErrorText(isZh ? '未找到已启用的 Tela 算力节点。' : 'No enabled workstation.');
                      return;
                    }
                    cancelRef.current = false;
                    setBatchRunning(true);
                    const idx = shots.findIndex((s) => s.id === activeShot.id);
                    const prev = idx > 0 ? shots[idx - 1] ?? null : null;
                    void generateStartCandidatesForShot(activeShot, prev, wsId)
                      .then(() => Promise.all([onShotsChanged(), refreshChapterFrames()]))
                      .catch((e) => setErrorText(e instanceof Error ? e.message : String(e)))
                      .finally(() => {
                        setBatchRunning(false);
                        setBatchProgressText(null);
                      });
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{isZh ? '重抽 2 Seed 首帧' : 'Re-roll 2 Seeds'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenShotEditor(activeShot.id, activeShot.chapterId)}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                >
                  <Pencil className="h-3 w-3 text-slate-400" />
                  <span>{isZh ? '编辑分镜' : 'Edit Shot'}</span>
                </button>
                <button
                  type="button"
                  disabled={!isShotFrameRelPath(activeShot.brief?.startFrameRelPath)}
                  onClick={() => void handleApproveFrames(activeShot)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{isZh ? '定稿放行' : 'Approve Frames'}</span>
                </button>
              </div>
            </div>

            {/* Staging Prompts Row (Start & End Frame Prompts) */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#0f131d] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-blue-200">
                    {isZh ? '首帧布景描述 (Start Frame)' : 'Start Frame Staging Prompt'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {startUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setFrameStudio({ open: true, target: 'start', intent: 'edit' })
                        }
                        className="rounded border border-blue-500/40 bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-200 hover:bg-blue-500/25"
                      >
                        {isZh ? '精修改图' : 'Refine'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setFrameStudio({ open: true, target: 'start', intent: 'create' })
                      }
                      className="inline-flex items-center gap-1 rounded bg-blue-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-blue-500"
                    >
                      <Wand2 className="h-2.5 w-2.5" />
                      <span>{isZh ? '单镜画首帧' : 'Draw Start'}</span>
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={startPromptDraft}
                  onChange={(e) => setStartPromptDraft(e.target.value)}
                  onBlur={() => {
                    if (startPromptDraft !== (activeShot.brief?.startFramePrompt ?? '')) {
                      void handlePatchActiveShot({ startFramePrompt: startPromptDraft });
                    }
                  }}
                  placeholder={
                    activeShot.brief?.prompt?.slice(0, 140) ||
                    (isZh
                      ? '留空将自动继承本镜分镜描述；可补充人物起势站位、视线与道具摆位…'
                      : 'Defaults to shot prompt; specify opening character blocking & prop placement…')
                  }
                  className="w-full resize-none rounded-lg border border-white/10 bg-[#0a0d14] px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-200 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#0f131d] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-indigo-200">
                    {isZh ? '尾帧布景描述 (End Frame)' : 'End Frame Staging Prompt'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {startUrl && (
                      <button
                        type="button"
                        disabled={batchRunning}
                        onClick={() => {
                          const wsId = selectedWsId || workstations[0]?.id;
                          if (!wsId) {
                            setErrorText(
                              isZh ? '未找到已启用的 Tela 算力节点。' : 'No enabled workstation.'
                            );
                            return;
                          }
                          setBatchRunning(true);
                          setBatchProgressText(
                            isZh
                              ? `正在由首帧 1 跳派生 Shot ${String(activeShot.shotNo).padStart(3, '0')} 尾帧…`
                              : `Deriving Shot ${String(activeShot.shotNo).padStart(3, '0')} End Frame…`
                          );
                          void deriveEndFrameForShot(activeShot, wsId)
                            .then(() => Promise.all([onShotsChanged(), refreshChapterFrames()]))
                            .catch((e) => setErrorText(e instanceof Error ? e.message : String(e)))
                            .finally(() => {
                              setBatchRunning(false);
                              setBatchProgressText(null);
                            });
                        }}
                        className="rounded border border-indigo-500/45 bg-indigo-500/15 px-2 py-0.5 text-[10px] text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40"
                      >
                        {isZh ? '1跳派生尾帧' : '1-Hop Derive'}
                      </button>
                    )}
                    {endUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setFrameStudio({ open: true, target: 'end', intent: 'edit' })
                        }
                        className="rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] text-indigo-200 hover:bg-indigo-500/25"
                      >
                        {isZh ? '精修改图' : 'Refine'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setFrameStudio({
                          open: true,
                          target: 'end',
                          intent: startUrl ? 'derive_end' : 'create',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-indigo-500"
                    >
                      <Wand2 className="h-2.5 w-2.5" />
                      <span>{isZh ? '单镜画尾帧' : 'Draw End'}</span>
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={endPromptDraft}
                  onChange={(e) => setEndPromptDraft(e.target.value)}
                  onBlur={() => {
                    if (endPromptDraft !== (activeShot.brief?.endFramePrompt ?? '')) {
                      void handlePatchActiveShot({ endFramePrompt: endPromptDraft });
                    }
                  }}
                  placeholder={
                    isZh
                      ? '描述动作收尾瞬间的人物最终姿态与表情（背景与光色锁定首帧）…'
                      : 'Describe closing posture/expression at the end of the shot (locked to start frame)…'
                  }
                  className="w-full resize-none rounded-lg border border-white/10 bg-[#0a0d14] px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-200 placeholder:text-slate-500 focus:border-indigo-500/60 focus:outline-none"
                />
              </div>
            </div>

            {/* Start Frame Isolated Gallery for THIS Shot */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold text-slate-200">
                  {isZh
                    ? `本镜首帧布景库（点击选中定稿首帧）`
                    : `Shot Start Frames (click to bind)`}
                </span>
                <span className="mono">{activeStartFrames.length}</span>
              </div>
              {activeStartFrames.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
                  {activeStartFrames.map((frame, idx) => {
                    const isSelected = activeShot.brief?.startFrameRelPath === frame.relPath;
                    const url = buildShotFrameMediaUrl(projectId, frame.relPath, frame.sha256);
                    return (
                      <div
                        key={frame.id}
                        onClick={() => void handleSelectFrame(activeShot, frame)}
                        className={`group relative cursor-pointer overflow-hidden rounded-xl border text-left transition ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-500/5 ring-2 ring-emerald-500/35'
                            : 'border-white/10 bg-[#10141d] hover:border-blue-500/50'
                        }`}
                      >
                        <div className="relative aspect-video w-full bg-black/50">
                          {url && (
                            <img
                              src={url}
                              alt={`Start Seed ${frame.seed}`}
                              className="h-full w-full object-contain"
                            />
                          )}
                          <span className="mono absolute left-2 top-2 rounded bg-black/75 px-2 py-0.5 text-[10px] text-white">
                            #{idx + 1} · Seed {frame.seed}
                          </span>
                          {isSelected && (
                            <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                              <CheckCircle2 className="h-3 w-3" />
                              {isZh ? '当前首帧' : 'Active Start'}
                            </span>
                          )}
                          <button
                            type="button"
                            title={isZh ? '删除此首帧' : 'Delete frame'}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteFrame(frame);
                            }}
                            className="absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-black/75 text-slate-300 opacity-0 transition hover:bg-rose-600 hover:text-white group-hover:opacity-100"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        <div className="mono flex items-center justify-between px-2.5 py-1.5 text-[10px] text-slate-400">
                          <span className="truncate">{frame.relPath.split('/').pop()}</span>
                          {frame.width && frame.height && (
                            <span className="shrink-0">
                              {frame.width}×{frame.height}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-slate-400">
                  {isZh
                    ? '本镜尚未生成首帧，点击上方「① 批画首帧」「重抽 2 Seed 首帧」或「单镜画首帧」立即布景。'
                    : 'No start frames staged for this shot yet.'}
                </div>
              )}
            </div>

            {/* End Frame Isolated Gallery for THIS Shot */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold text-slate-200">
                  {isZh
                    ? `本镜尾帧布景库（点击选中定稿尾帧）`
                    : `Shot End Frames (click to bind)`}
                </span>
                <span className="mono">{activeEndFrames.length}</span>
              </div>
              {activeEndFrames.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
                  {activeEndFrames.map((frame, idx) => {
                    const isSelected = activeShot.brief?.endFrameRelPath === frame.relPath;
                    const url = buildShotFrameMediaUrl(projectId, frame.relPath, frame.sha256);
                    return (
                      <div
                        key={frame.id}
                        onClick={() => void handleSelectFrame(activeShot, frame)}
                        className={`group relative cursor-pointer overflow-hidden rounded-xl border text-left transition ${
                          isSelected
                            ? 'border-indigo-400 bg-indigo-500/8 ring-2 ring-indigo-500/35'
                            : 'border-white/10 bg-[#10141d] hover:border-indigo-500/50'
                        }`}
                      >
                        <div className="relative aspect-video w-full bg-black/50">
                          {url && (
                            <img
                              src={url}
                              alt={`End Seed ${frame.seed}`}
                              className="h-full w-full object-contain"
                            />
                          )}
                          <span className="mono absolute left-2 top-2 rounded bg-black/75 px-2 py-0.5 text-[10px] text-white">
                            #{idx + 1} · Seed {frame.seed}
                          </span>
                          {isSelected && (
                            <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                              <CheckCircle2 className="h-3 w-3" />
                              {isZh ? '当前尾帧' : 'Active End'}
                            </span>
                          )}
                          <button
                            type="button"
                            title={isZh ? '删除此尾帧' : 'Delete frame'}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteFrame(frame);
                            }}
                            className="absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-black/75 text-slate-300 opacity-0 transition hover:bg-rose-600 hover:text-white group-hover:opacity-100"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        <div className="mono flex items-center justify-between px-2.5 py-1.5 text-[10px] text-slate-400">
                          <span className="truncate">{frame.relPath.split('/').pop()}</span>
                          {frame.width && frame.height && (
                            <span className="shrink-0">
                              {frame.width}×{frame.height}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-white/10 p-4 text-center text-[11px] text-slate-500">
                  {activeShot.brief?.frameRoute === 'start_end'
                    ? isZh
                      ? '本镜已设为首尾双帧，定稿首帧后可点击「1跳派生尾帧」或「单镜画尾帧」。'
                      : 'Marked Start+End — derive or draw an End Frame after picking the Start Frame.'
                    : isZh
                      ? '单首帧 I2V 模式无需尾帧；如需首尾精准控态，可切换上方路由为「首尾双帧 FL2VA」。'
                      : 'Optional in Start I2V mode; switch route to Start+End to stage an End Frame.'}
                </div>
              )}
            </div>

            {/* Start <-> End Blink & Onion-Skin Reviewer */}
            {startUrl && endUrl && (
              <div className="space-y-3 rounded-xl border border-indigo-500/30 bg-[#101420] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
                    <Eye className="h-4 w-4 text-indigo-400" />
                    <span>
                      {isZh ? '首尾帧闪切 & 洋葱皮一致性审图' : 'Start ↔ End Blink & Onion-Skin Check'}
                    </span>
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
                      <span>
                        {blinkActive
                          ? isZh
                            ? '停止 0.35s 闪切'
                            : 'Stop Blink'
                          : isZh
                            ? '开启 0.35s 闪切'
                            : '0.35s Blink'}
                      </span>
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

                <div className="relative mx-auto aspect-video max-h-[320px] w-full overflow-hidden rounded-lg bg-black/60">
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
                className={`space-y-1.5 rounded-xl border p-3 text-xs ${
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
                      Start {activeShot.brief.frameQa.startWidth}×
                      {activeShot.brief.frameQa.startHeight}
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
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px]">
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

      {/* Single-Frame Interactive Studio Modal */}
      {activeShot && (
        <FrameStudioModal
          open={frameStudio.open}
          target={frameStudio.target}
          intent={frameStudio.intent}
          isZh={isZh}
          projectId={projectId}
          chapterId={chapter.id}
          shotId={activeShot.id}
          shotLabel={`${displayCode}-S${String(activeShot.shotNo).padStart(3, '0')}`}
          shotTitle={activeShot.title ?? `Shot ${activeShot.shotNo}`}
          shotPrompt={
            (frameStudio.target === 'start' ? startPromptDraft : endPromptDraft) ||
            activeShot.brief?.prompt ||
            ''
          }
          startFrameRelPath={activeShot.brief?.startFrameRelPath ?? null}
          endFrameRelPath={activeShot.brief?.endFrameRelPath ?? null}
          shotReferences={[
            ...(activeShot.brief?.referenceAssets ?? []),
            ...(anchorPack?.defaultReferences ?? []),
          ]}
          projectAssets={projectAssets}
          onClose={() => setFrameStudio((prev) => ({ ...prev, open: false }))}
          onApplyFrame={handleApplyStudioFrame}
        />
      )}
    </div>
  );
}

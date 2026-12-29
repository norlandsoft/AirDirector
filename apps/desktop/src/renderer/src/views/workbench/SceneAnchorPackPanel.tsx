import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  FolderOpen,
  Layers,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Unlock,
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
  type ProjectAssetRecord,
  type SceneAnchorPack,
  type SceneBlenderCameraPlate,
  type ShotRecord,
  type ShotReferenceAsset,
  type WorkstationRecord,
} from '@airdirector/shared';
import { toThumbUrl } from '../../utils/mediaUrl';
import { useAppStore } from '../../stores/useAppStore';

interface SceneAnchorPackPanelProps {
  projectId: string;
  chapter: ChapterRecord | null;
  displayCode: string;
  displayTitle: string;
  shots: ShotRecord[];
  isZh: boolean;
  onChapterUpdated: (chapter: ChapterRecord) => void;
  onOpenBatchFrames: () => void;
}

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildImgUrl(
  projectId: string,
  relPath: string | null | undefined,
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

function defaultPack(chapter: ChapterRecord | null): SceneAnchorPack {
  const existing = chapter?.storyline?.anchorPack;
  return {
    defaultReferences: existing?.defaultReferences ?? [],
    opticalStyleSuffix: existing?.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
    blenderStage: existing?.blenderStage,
    lockedAt: existing?.lockedAt ?? null,
  };
}

export function SceneAnchorPackPanel({
  projectId,
  chapter,
  displayCode,
  displayTitle,
  shots,
  isZh,
  onChapterUpdated,
  onOpenBatchFrames,
}: SceneAnchorPackPanelProps): React.JSX.Element {
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const setShots = useAppStore((s) => s.setShots);
  const defaultAgentId = useAppStore((s) => s.defaultAgentId);
  const activeProject = useAppStore((s) => s.activeProject);

  const [pack, setPack] = useState<SceneAnchorPack>(() => defaultPack(chapter));
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [selectedWsId, setSelectedWsId] = useState('');
  const [projectAssets, setProjectAssets] = useState<ProjectAssetRecord[]>([]);
  const [showAssetPicker, setShowAssetPicker] = useState(false);

  const [sceneStylePrompt, setSceneStylePrompt] = useState('');
  const [runningBlender, setRunningBlender] = useState(false);
  const [runningAiBlender, setRunningAiBlender] = useState(false);
  const [renderingCamId, setRenderingCamId] = useState<string | null>(null);
  const [batchingCameras, setBatchingCameras] = useState(false);
  const [batchStatusText, setBatchStatusText] = useState<string | null>(null);
  const [savingPack, setSavingPack] = useState(false);
  const [syncingShots, setSyncingShots] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'photoreal' | 'clay'>('photoreal');

  useEffect(() => {
    setPack(defaultPack(chapter));
    setErrorText(null);
    const defaultDesc =
      chapter?.continuityNote?.trim() ||
      chapter?.storyline?.visualTone?.trim() ||
      chapter?.storyline?.synopsis?.trim() ||
      chapter?.title ||
      '';
    setSceneStylePrompt(defaultDesc);
  }, [chapter?.id, chapter?.updatedAt]);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;
    void bridge
      .listWorkstations()
      .then((list) => {
        const enabled = list.filter((w) => w.enabled);
        setWorkstations(enabled);
        const def = enabled.find((w) => w.isDefault) ?? enabled[0];
        if (def) setSelectedWsId(def.id);
      })
      .catch(() => {});
    void bridge
      .queryProjectAssets({})
      .then((res) => setProjectAssets(res.assets))
      .catch(() => {});
  }, [projectId]);

  const cameras = pack.blenderStage?.cameras ?? [];
  const masterCamId = pack.blenderStage?.masterCameraId || cameras[0]?.id || 'CAM_01_WIDE';
  const masterCam = cameras.find((c) => c.id === masterCamId) ?? cameras[0] ?? null;
  const photorealReadyCount = cameras.filter((c) => Boolean(c.photorealRelPath)).length;
  const remainingClayCams = useMemo(
    () => cameras.filter((c) => c.id !== masterCam?.id && Boolean(c.clayRelPath)),
    [cameras, masterCam?.id]
  );

  const scenePrepSummary = useMemo(() => {
    if (!chapter) return null;
    const needs = extractProductionAssetNeeds({
      chapters: [chapter],
      shots,
      preset: activeProject?.preset ?? 'film',
    });
    return matchProductionAssetNeeds(needs, projectAssets);
  }, [chapter, shots, projectAssets, activeProject?.preset]);

  const handleMountReadySceneAssets = async (): Promise<void> => {
    if (!scenePrepSummary) return;
    const additions: ShotReferenceAsset[] = [];
    for (const item of scenePrepSummary.items) {
      if (item.matchedProjectAsset) {
        additions.push(toShotReferenceAsset(item.matchedProjectAsset, item.role));
      }
    }
    const existingSha = new Set(pack.defaultReferences.map((r) => r.sha256));
    const merged = [...pack.defaultReferences];
    let added = 0;
    for (const ref of additions) {
      if (!existingSha.has(ref.sha256) && merged.length < 12) {
        existingSha.add(ref.sha256);
        merged.push(ref);
        added += 1;
      }
    }
    if (added === 0) {
      setGlobalToast({
        tone: 'ok',
        text: isZh ? '本场已备资产已全部挂载到锚点包。' : 'All ready scene assets are already mounted.',
      });
      return;
    }
    await persistPack({ ...pack, defaultReferences: merged });
    setGlobalToast({
      tone: 'ok',
      text: isZh ? `已自动挂载 ${added} 项已筹备资产到本场锚点包` : `Mounted ${added} ready assets to anchor pack.`,
    });
  };

  const persistPack = async (next: SceneAnchorPack): Promise<ChapterRecord | null> => {
    if (!chapter || !window.airDirector) return null;
    setSavingPack(true);
    try {
      const updated = await window.airDirector.updateChapterAnchorPack(chapter.id, next);
      if (updated) {
        setPack(defaultPack(updated));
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

  const handleRunBlenderMultiCam = async (customPythonCode?: string): Promise<void> => {
    if (!chapter || !window.airDirector) return;
    setErrorText(null);
    setRunningBlender(true);
    try {
      const res = await window.airDirector.runSceneBlenderMultiCam({
        chapterId: chapter.id,
        sceneTitle: displayTitle,
        sceneDescription: sceneStylePrompt.trim() || chapter.continuityNote || chapter.title,
        pythonCode: customPythonCode,
      });
      if (res.chapter) {
        setPack(defaultPack(res.chapter));
        onChapterUpdated(res.chapter);
      }
      if (res.blenderError) {
        setErrorText(res.blenderError);
      } else {
        setPreviewMode('clay');
        setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `Blender 无头白模已渲染完成：生成 ${res.cameras.length} 台机位白模图`
            : `Blender rendered ${res.cameras.length} multi-camera clay plates.`,
        });
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningBlender(false);
    }
  };

  const handleAiGenerateBlenderStage = async (): Promise<void> => {
    if (!chapter || !window.airDirector) return;
    setErrorText(null);
    setRunningAiBlender(true);
    try {
      const shotSummaryLines = shots
        .slice(0, 14)
        .map((s) => {
          const chars = s.brief?.characterNames?.length ? `人物:${s.brief.characterNames.join('、')}` : '空景';
          const framing = s.brief?.framing ? `[${s.brief.framing}]` : '';
          const desc = (s.brief?.prompt || s.title || '').slice(0, 80);
          return `- Shot ${s.shotNo} ${framing} (${chars}): ${desc}`;
        })
        .join('\n');

      const prompt = [
        `请为影视场景「${displayTitle}」编写一段可直接由无头 Blender（3.x/4.x 通用）执行的 Python (bpy) 多机位 3D 白模脚本。`,
        `场景空间与剧情描述：${sceneStylePrompt.trim() || chapter.continuityNote || chapter.title}`,
        shotSummaryLines ? `\n本场分镜与人物站位需求：\n${shotSummaryLines}` : '',
        '',
        '严格要求（仅输出一个 ```python ... ``` 代码块）：',
        '1. 从 `os.environ.get("AIRDIRECTOR_OUT_DIR", os.getcwd())` 读取输出目录。',
        '2. 使用 `bpy.ops.wm.read_factory_settings(use_empty=True)` 与 `scene.render.engine = "BLENDER_WORKBENCH"`（1920x1080 PNG 哑光白模，快速无头渲染）。',
        '3. 搭建真实比例的建筑空间壳体、门窗、家具道具，并在剧情对应位置放置带朝向指示的简化人体站位代理体块（Proxy Mannequins，区分角色 A/B 位置，确保人物与家具比例真实）。',
        '4. 严格遵守电影 180° 轴线规则，在同一 3D 场景同侧架设 6 台机位：`CAM_01_WIDE`（主全景 28mm, role="master_wide"）、`CAM_02_MED_TWO`（中景双人 35mm, role="ots"）、`CAM_03_OTS_A`（过肩A 50mm, role="ots"）、`CAM_04_OTS_B`（过肩反打B 50mm, role="reverse"）、`CAM_05_CU_A`（近景A 85mm, role="closeup"）、`CAM_06_CU_B`（近景B 85mm, role="closeup"），确保所有机位视线无墙体遮挡。',
        '5. 保存 `os.path.join(OUT_DIR, "scene.blend")`，渲染 6 张 `<id>.png`，并写入 `os.path.join(OUT_DIR, "cameras.json")` 格式 `{"cameras":[{"id":"CAM_01_WIDE","label":"主全景 (28mm)","role":"master_wide","lensMm":"28mm","fileName":"CAM_01_WIDE.png"}]}`。',
      ]
        .filter(Boolean)
        .join('\n');

      const runId = `blender-mc-${Date.now().toString(36)}`;
      const res = await window.airDirector.runAgentCliTask({
        runId,
        agentId: defaultAgentId,
        prompt,
        timeoutSec: 180,
      });
      if (!res.ok || !res.stdout?.trim()) {
        throw new Error(res.stderr || res.error || 'Agent 未返回有效的 Blender 脚本');
      }
      await handleRunBlenderMultiCam(res.stdout);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningAiBlender(false);
    }
  };

  const renderSingleCameraPhotoreal = async (
    cam: SceneBlenderCameraPlate,
    currentPack: SceneAnchorPack,
    masterPlate: SceneBlenderCameraPlate | null
  ): Promise<SceneAnchorPack> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || !cam.clayRelPath) return currentPack;
    const wsId = selectedWsId || workstations[0]?.id;
    if (!wsId) {
      throw new Error('请先在「设置 → 算力工作站」启用远端 Tela 算力节点。');
    }

    const isMaster = !masterPlate || cam.id === masterPlate.id || !masterPlate.photorealRelPath;
    const refs: Array<{ kind: 'project'; relPath: string; fileName?: string }> = isMaster
      ? [{ kind: 'project', relPath: cam.clayRelPath, fileName: `${cam.id}_clay.png` }]
      : [
          {
            kind: 'project',
            relPath: masterPlate.photorealRelPath!,
            fileName: `${masterPlate.id}_master.png`,
          },
          { kind: 'project', relPath: cam.clayRelPath, fileName: `${cam.id}_clay.png` },
        ];

    const sceneDesc = sceneStylePrompt.trim() || displayTitle;
    const opticalSuffix = pack.opticalStyleSuffix.trim() || DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX;
    const prompt = isMaster
      ? `严格锁定图1（Blender 3D 场景白模）的建筑透视、空间结构、门窗家具位置与镜头机位，完全去除灰色白模与人物占位体块，转化为真实无人电影实景空白场景母版（严禁出现任何人物或假人）。场景美术设定：${sceneDesc}。${opticalSuffix}。`
      : `严格继承图1（主景写实母版）的墙面/地面/家具真实材质、色调、光影方向、色温与电影胶片氛围，并严格锁定图2（当前机位 Blender 3D 白模）的镜头透视角度与空间物体位置，完全去除灰色白模与人物占位体块，生成同一真实无人电影场景的「${cam.label}」写实空白场景图（严禁出现任何人物或假人）。${opticalSuffix}。`;

    setRenderingCamId(cam.id);
    try {
      const generated = await bridge.generateAssetImg2Img({
        scope: 'project',
        workstationId: wsId,
        engine: 'tela',
        category: 'blank_scenes',
        prompt,
        references: refs,
        aspectRatio: '16:9',
        upscale4k: false,
        steps: 6,
        title: `${displayCode} · ${cam.label} 实景空镜`,
        tags: ['多机位空景', displayCode.toLowerCase(), cam.id.toLowerCase()],
      });

      const nextCameras = (currentPack.blenderStage?.cameras ?? []).map((item) =>
        item.id === cam.id
          ? {
              ...item,
              photorealRelPath: generated.relPath,
              photorealSha256: generated.sha256,
              photorealAssetId: generated.assetId ?? null,
              updatedAt: new Date().toISOString(),
            }
          : item
      );
      const nextPack: SceneAnchorPack = {
        ...currentPack,
        blenderStage: {
          scriptRelPath: currentPack.blenderStage?.scriptRelPath ?? null,
          blendRelPath: currentPack.blenderStage?.blendRelPath ?? null,
          masterCameraId: currentPack.blenderStage?.masterCameraId ?? masterCamId,
          cameras: nextCameras,
          updatedAt: new Date().toISOString(),
        },
      };
      await persistPack(nextPack);
      return nextPack;
    } finally {
      setRenderingCamId(null);
    }
  };

  const handleRenderMaster = async (): Promise<void> => {
    if (!masterCam) return;
    setErrorText(null);
    try {
      await renderSingleCameraPhotoreal(masterCam, pack, null);
      setPreviewMode('photoreal');
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `主景母版「${masterCam.label}」已定调完成，现在可一键批量转其余机位写实空景！`
          : `Master set plate "${masterCam.label}" rendered.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBatchRenderRemainingCameras = async (): Promise<void> => {
    if (!masterCam?.photorealRelPath) {
      setErrorText(isZh ? '请先定调主全景写实母版（CAM_01_WIDE），再批量生成其余机位！' : 'Render the Master Wide set plate first.');
      return;
    }
    setErrorText(null);
    setBatchingCameras(true);
    let workingPack = pack;
    try {
      for (let i = 0; i < remainingClayCams.length; i++) {
        const cam = remainingClayCams[i]!;
        setBatchStatusText(
          isZh
            ? `正在批量转写实空景 (${i + 1}/${remainingClayCams.length})：${cam.label}…`
            : `Rendering set plate (${i + 1}/${remainingClayCams.length}): ${cam.label}…`
        );
        const latestMaster =
          workingPack.blenderStage?.cameras.find((c) => c.id === masterCam.id) ?? masterCam;
        workingPack = await renderSingleCameraPhotoreal(cam, workingPack, latestMaster);
      }
      setPreviewMode('photoreal');
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `全部 ${remainingClayCams.length} 个机位写实空景已按主景光色批量生成完毕！`
          : `Batch rendered ${remainingClayCams.length} matching set plates!`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchingCameras(false);
      setBatchStatusText(null);
    }
  };

  const handleToggleLockGate1 = async (): Promise<void> => {
    const nextPack: SceneAnchorPack = {
      ...pack,
      lockedAt: pack.lockedAt ? null : new Date().toISOString(),
    };
    const updated = await persistPack(nextPack);
    if (updated) {
      setGlobalToast({
        tone: 'ok',
        text: nextPack.lockedAt
          ? isZh
            ? 'Gate 1 场级锚点包已锁定，可进入首尾帧批产！'
            : 'Gate 1 Scene Anchor Pack locked.'
          : isZh
            ? '已解锁场级锚点包'
            : 'Scene Anchor Pack unlocked.',
      });
    }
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

      const allShots = await window.airDirector.listAllShots();
      setShots(allShots);

      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已完成 ${synced} 镜自动装配：分配 180° 轴线机位与站位，同步资产引用（其中 ${startEndCount} 镜设为首尾帧、${synced - startEndCount} 镜设为单首帧）`
          : `Auto-assigned cameras, blocking & refs for ${synced} shots (${startEndCount} start+end, ${synced - startEndCount} start-only).`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingShots(false);
    }
  };

  const handleAddDefaultAsset = async (asset: ProjectAssetRecord): Promise<void> => {
    if (pack.defaultReferences.some((r) => r.sha256 === asset.sha256)) return;
    const role: ShotReferenceAsset['role'] =
      asset.category === 'makeup'
        ? 'character'
        : asset.category === 'blank_scenes'
          ? 'scene'
          : asset.category === 'props_wardrobe'
            ? 'prop'
            : 'style';
    const nextRef: ShotReferenceAsset = {
      assetId: asset.id,
      source: asset.source,
      sha256: asset.sha256,
      title: asset.title,
      relPath: asset.relPath,
      role,
    };
    await persistPack({
      ...pack,
      defaultReferences: [...pack.defaultReferences, nextRef].slice(0, 12),
    });
  };

  const handleRemoveDefaultRef = async (sha256: string): Promise<void> => {
    await persistPack({
      ...pack,
      defaultReferences: pack.defaultReferences.filter((r) => r.sha256 !== sha256),
    });
  };

  if (!chapter) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-xs text-slate-400">
        {isZh ? '请先在左侧选择或创建一个场次章节。' : 'Select or create a scene chapter first.'}
      </div>
    );
  }

  const selectableAssets = projectAssets.filter((a) =>
    /\.(png|jpe?g|webp)$/i.test(a.fileName || a.relPath)
  );

  return (
    <div className="flex-1 overflow-y-auto p-5 space-y-5">
      {/* Top Pipeline Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-500/25 bg-blue-500/8 px-4 py-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-100">
            <Box className="h-4 w-4 text-blue-400" />
            <span>
              {isZh
                ? `${displayCode} · 每场必经 Blender 3D 多机位白模 → 写实空景包 → 场级锚点`
                : `${displayCode} · Scene Blender 3D Multi-Cam Stage & Anchor Pack`}
            </span>
            {pack.lockedAt && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                {isZh ? 'Gate 1 已锁定' : 'Gate 1 Locked'}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            {isZh
              ? '先本地无头 Blender 5 秒渲出全机位白模，再由 Tela H3-Image 定调 1 张主景并批量派生其余机位写实空景，保证全场景几何与光色 100% 一致。'
              : 'Render 6 camera clay plates locally in Blender, dress 1 Master Wide plate via H3-Image, then batch-dress all remaining angles locked to the master.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={savingPack}
            onClick={() => void handleToggleLockGate1()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              pack.lockedAt
                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                : 'border-white/15 bg-[#151a24] text-slate-200 hover:bg-white/10'
            }`}
          >
            {pack.lockedAt ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            <span>{pack.lockedAt ? (isZh ? '已锁定 Gate 1' : 'Locked') : isZh ? '锁定 Gate 1' : 'Lock Gate 1'}</span>
          </button>
          <button
            type="button"
            disabled={syncingShots || shots.length === 0}
            onClick={() => void handleSyncPackToShots()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#151a24] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
          >
            {syncingShots ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5 text-sky-400" />}
            <span>{isZh ? `分配机位并同步 ${shots.length} 镜` : `Auto-Assign & Sync ${shots.length} Shots`}</span>
          </button>
          <button
            type="button"
            onClick={onOpenBatchFrames}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? '进入双 Seed 首尾帧批产' : 'Batch 2-Seed Frames'}</span>
          </button>
        </div>
      </div>

      {errorText && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span className="flex-1 whitespace-pre-wrap">{errorText}</span>
        </div>
      )}

      {/* Section 0: Scene Asset Readiness Check */}
      {scenePrepSummary && scenePrepSummary.total > 0 && (
        <section className="rounded-xl border border-white/10 bg-[#10141d] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-emerald-400" />
              <h3 className="text-xs font-semibold text-slate-100">
                {isZh ? '0. 本场资产筹备检查（人物定妆 / 场地母图 / 道具）' : '0. Scene Asset Readiness'}
              </h3>
              <span className="mono rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-300">
                {isZh
                  ? `就绪 ${scenePrepSummary.readyCount}/${scenePrepSummary.total}`
                  : `${scenePrepSummary.readyCount}/${scenePrepSummary.total} Ready`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {scenePrepSummary.readyCount > 0 && (
                <button
                  type="button"
                  disabled={savingPack}
                  onClick={() => void handleMountReadySceneAssets()}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-45"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{isZh ? '自动挂载已备资产' : 'Mount Ready Assets'}</span>
                </button>
              )}
              {scenePrepSummary.missingCount > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveRoute('project-assets')}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/12 px-2.5 py-1 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/20"
                >
                  <span>{isZh ? `去资产台筹备 ${scenePrepSummary.missingCount} 项缺失` : `Prep ${scenePrepSummary.missingCount} Missing`}</span>
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {scenePrepSummary.items.map((item) => {
              const ready = item.status === 'ready';
              const kindLabel =
                item.kind === 'character'
                  ? isZh
                    ? '人物'
                    : 'Char'
                  : item.kind === 'location'
                    ? isZh
                      ? '场地'
                      : 'Set'
                    : isZh
                      ? '道具'
                      : 'Prop';
              return (
                <span
                  key={item.key}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${
                    ready
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  {ready ? (
                    <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="h-3 w-3 text-amber-400" />
                  )}
                  <span className="text-[10px] opacity-75">{kindLabel}</span>
                  <span className="font-medium">{item.name}</span>
                </span>
              );
            })}
          </div>
        </section>
      )}

      {/* Section 1: Blender Multi-Camera 3D Stage */}
      <section className="rounded-xl border border-white/10 bg-[#10141d] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-sky-400" />
            <h3 className="text-xs font-semibold text-slate-100">
              {isZh ? '1. Blender 3D 多机位场景白模与写实空景包' : '1. Blender 3D Multi-Camera Stage & Set Plates'}
            </h3>
            <span className="mono rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-300">
              {isZh
                ? `白模 ${cameras.length} 机位 · 实景 ${photorealReadyCount}/${cameras.length}`
                : `${cameras.length} Clay · ${photorealReadyCount}/${cameras.length} Set`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cameras.length > 0 && (
              <div className="inline-flex rounded-lg border border-white/10 bg-[#0b0e15] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setPreviewMode('photoreal')}
                  className={`rounded px-2 py-0.5 transition ${
                    previewMode === 'photoreal' ? 'bg-blue-600 text-white' : 'text-slate-400'
                  }`}
                >
                  {isZh ? '写实空景' : 'Photoreal'}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('clay')}
                  className={`rounded px-2 py-0.5 transition ${
                    previewMode === 'clay' ? 'bg-blue-600 text-white' : 'text-slate-400'
                  }`}
                >
                  {isZh ? '3D 白模' : 'Clay'}
                </button>
              </div>
            )}
            <button
              type="button"
              disabled={runningBlender || runningAiBlender}
              onClick={() => void handleRunBlenderMultiCam()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-45"
            >
              {runningBlender ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Box className="h-3.5 w-3.5" />}
              <span>{isZh ? '快速生成 6 机位标准白模' : 'Render 6-Cam White-Box'}</span>
            </button>
            <button
              type="button"
              disabled={runningBlender || runningAiBlender}
              onClick={() => void handleAiGenerateBlenderStage()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-45"
            >
              {runningAiBlender ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
              <span>{isZh ? 'AI 按剧情定制 3D 白模' : 'AI Custom 3D Stage'}</span>
            </button>
          </div>
        </div>

        {/* Scene Art Direction Prompt */}
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-400">
            {isZh
              ? '本场空间与美术设定（驱动 Blender 空间建构 + 主景写实定调）'
              : 'Scene Spatial & Art Direction (drives Blender layout + Master Set dressing)'}
          </label>
          <textarea
            rows={2}
            value={sceneStylePrompt}
            onChange={(e) => setSceneStylePrompt(e.target.value)}
            placeholder={
              isZh
                ? '例如：现代纽约高管办公室，落地玻璃幕墙外是阴天都市天际线，浅橡木长桌、冷灰大理石墙面、漫射自然天光…'
                : 'Describe architecture, materials, furniture, and natural lighting...'
            }
            className="w-full resize-none rounded-lg border border-white/10 bg-[#0b0e15] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
          />
        </div>

        {/* Master & Batch Photoreal Action Bar */}
        {cameras.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#0c1018] px-3 py-2">
            <div className="flex items-center gap-2 text-[11px] text-slate-300">
              <span className="font-medium text-blue-300">
                {isZh ? 'Step B · H3-Image 转写实空景：' : 'Step B · H3-Image Set Dressing:'}
              </span>
              {batchStatusText ? (
                <span className="inline-flex items-center gap-1.5 text-blue-200">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {batchStatusText}
                </span>
              ) : (
                <span className="text-slate-400">
                  {masterCam?.photorealRelPath
                    ? isZh
                      ? '主全景母版已就绪，可一键锁定主景批量转出其余所有机位'
                      : 'Master plate ready — batch render remaining cameras locked to master'
                    : isZh
                      ? '请先点击「① 定调主全景母版」，满意后再一键批量转其余机位'
                      : 'First dress Master Wide plate, then batch remaining cameras'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={batchingCameras || Boolean(renderingCamId) || !masterCam?.clayRelPath}
                onClick={() => void handleRenderMaster()}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/45 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-40"
              >
                {renderingCamId === masterCam?.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                <span>{isZh ? '① 定调主全景母版' : '① Dress Master Wide'}</span>
              </button>
              <button
                type="button"
                disabled={
                  batchingCameras ||
                  Boolean(renderingCamId) ||
                  !masterCam?.photorealRelPath ||
                  remainingClayCams.length === 0
                }
                onClick={() => void handleBatchRenderRemainingCameras()}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
              >
                {batchingCameras ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>
                  {isZh
                    ? `② 一键批量转其余 ${remainingClayCams.length} 机位实景`
                    : `② Batch ${remainingClayCams.length} Angles`}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Multi-Camera Grid */}
        {cameras.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] p-6 text-center text-xs text-slate-400">
            {isZh
              ? '本场尚未建立 Blender 多机位白模。点击上方「快速生成 6 机位标准白模」或「AI 按剧情定制 3D 白模」即可 5 秒生成全机位空间基准。'
              : 'No Blender multi-camera stage yet. Click above to render 6 camera white-box plates.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {cameras.map((cam) => {
              const isMaster = cam.id === masterCam?.id;
              const showingPhotoreal = previewMode === 'photoreal' && Boolean(cam.photorealRelPath);
              const imgUrl = showingPhotoreal
                ? buildImgUrl(projectId, cam.photorealRelPath, 'local', cam.photorealSha256)
                : buildImgUrl(projectId, cam.clayRelPath, 'local', cam.claySha256);
              const busy = renderingCamId === cam.id;
              return (
                <div
                  key={cam.id}
                  className={`overflow-hidden rounded-xl border transition ${
                    isMaster
                      ? 'border-blue-500/45 bg-[#121826]'
                      : 'border-white/10 bg-[#0d111a]'
                  }`}
                >
                  <div className="relative aspect-video w-full bg-black/50">
                    {imgUrl ? (
                      <img src={imgUrl} alt={cam.label} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-[11px] text-slate-500">
                        {isZh ? '暂无预览' : 'No preview'}
                      </div>
                    )}
                    <div className="absolute top-2 left-2 flex items-center gap-1">
                      <span className="mono rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {cam.id}
                      </span>
                      <span className="rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-slate-200">
                        {cam.lensMm}
                      </span>
                      {isMaster && (
                        <span className="rounded bg-blue-600/90 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          {isZh ? '主景母版' : 'Master'}
                        </span>
                      )}
                    </div>
                    <span
                      className={`absolute top-2 right-2 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        cam.photorealRelPath
                          ? 'bg-emerald-600/85 text-white'
                          : 'bg-slate-700/85 text-slate-200'
                      }`}
                    >
                      {cam.photorealRelPath
                        ? showingPhotoreal
                          ? isZh
                            ? '写实空景'
                            : 'Photoreal'
                          : isZh
                            ? '白模(已有实景)'
                            : 'Clay (Set OK)'
                        : isZh
                          ? '仅白模'
                          : 'Clay Only'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="truncate text-xs font-medium text-slate-200">{cam.label}</span>
                    <button
                      type="button"
                      disabled={busy || batchingCameras || !cam.clayRelPath}
                      onClick={() =>
                        void renderSingleCameraPhotoreal(
                          cam,
                          pack,
                          isMaster ? null : masterCam
                        ).catch((e) => setErrorText(e instanceof Error ? e.message : String(e)))
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
                    >
                      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3 text-blue-400" />}
                      <span>{cam.photorealRelPath ? (isZh ? '重渲实景' : 'Re-render') : isZh ? '转写实' : 'Dress'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Default Character Anchors + Unified Optical Film Suffix */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-white/10 bg-[#10141d] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-100">
              {isZh
                ? `2. 本场常驻角色/道具锚点 (${pack.defaultReferences.length})`
                : `2. Default Scene Character/Prop Anchors (${pack.defaultReferences.length})`}
            </h3>
            <button
              type="button"
              onClick={() => setShowAssetPicker((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#181e2b] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
            >
              <Plus className="h-3 w-3 text-blue-400" />
              <span>{isZh ? '从资产库绑定' : 'Bind Asset'}</span>
            </button>
          </div>

          {pack.defaultReferences.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-[11px] text-slate-400">
              {isZh
                ? '绑定本场出场角色的 4K 定妆母版（或单视角定妆照）与关键道具，批产首帧时将自动挂载。'
                : 'Bind character casting portraits and key props to auto-inject into batch start frames.'}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {pack.defaultReferences.map((ref) => {
                const url = buildImgUrl(projectId, ref.relPath, ref.source, ref.sha256);
                return (
                  <div
                    key={ref.sha256}
                    className="group relative overflow-hidden rounded-lg border border-white/10 bg-[#0b0e15]"
                  >
                    <div className="aspect-video w-full bg-black/40">
                      {url ? (
                        <img src={url} alt={ref.title} className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full items-center justify-center text-slate-500">
                          <FolderOpen className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                    <div className="truncate px-2 py-1 text-[10px] text-slate-200">{ref.title}</div>
                    <button
                      type="button"
                      onClick={() => void handleRemoveDefaultRef(ref.sha256)}
                      className="absolute top-1 right-1 rounded-full bg-black/70 p-1 text-slate-200 opacity-0 transition group-hover:opacity-100 hover:bg-rose-600"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {showAssetPicker && (
            <div className="max-h-48 overflow-y-auto rounded-lg border border-white/10 bg-[#0b0e15] p-2">
              <div className="grid grid-cols-3 gap-1.5">
                {selectableAssets.map((asset) => {
                  const already = pack.defaultReferences.some((r) => r.sha256 === asset.sha256);
                  const url = buildImgUrl(projectId, asset.relPath, asset.source, asset.sha256);
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      disabled={already}
                      onClick={() => void handleAddDefaultAsset(asset)}
                      className={`overflow-hidden rounded border text-left transition ${
                        already
                          ? 'border-emerald-500/40 opacity-50'
                          : 'border-white/10 hover:border-blue-500/60'
                      }`}
                    >
                      <div className="aspect-video w-full bg-black/40">
                        {url && <img src={url} alt={asset.title} className="h-full w-full object-cover" />}
                      </div>
                      <div className="truncate px-1.5 py-0.5 text-[9px] text-slate-300">
                        {asset.title}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-white/10 bg-[#10141d] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-100">
              {isZh ? '3. 本场统一电影光学与胶片质感词尾' : '3. Unified Scene Optical & Film Suffix'}
            </h3>
            <button
              type="button"
              disabled={savingPack}
              onClick={() => void persistPack(pack)}
              className="rounded-md bg-blue-600/20 px-2.5 py-1 text-[11px] font-medium text-blue-300 hover:bg-blue-600/30"
            >
              {savingPack ? (isZh ? '保存中…' : 'Saving…') : isZh ? '保存词尾' : 'Save Suffix'}
            </button>
          </div>
          <textarea
            rows={4}
            value={pack.opticalStyleSuffix}
            onChange={(e) => setPack((p) => ({ ...p, opticalStyleSuffix: e.target.value }))}
            className="w-full resize-none rounded-lg border border-white/10 bg-[#0b0e15] px-3 py-2 text-xs leading-relaxed text-slate-100 focus:border-blue-500/60 focus:outline-none"
          />
          <p className="text-[11px] text-slate-400">
            {isZh
              ? '该词尾将在批量绘制本场空景、双 Seed 首帧与派生尾帧时自动追加，确保所有镜头肤质、光比、颗粒与光学微柔高度统一。'
              : 'Automatically appended to all set plates and batch start/end frames in this scene for consistent film realism.'}
          </p>
        </section>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Film,
  FolderOpen,
  ImagePlus,
  Layers,
  Loader2,
  Maximize2,
  PenTool,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
  computeAutoBindPlan,
  extractProductionAssetNeeds,
  matchProductionAssetNeeds,
  planShotCamerasAndBlocking,
  resolveShotShootMode,
  sanitizeStorylineSvg,
  toShotReferenceAsset,
  type AssetGenerationProgress,
  type ChapterRecord,
  type ChapterStorylineBeat,
  type ProjectAssetRecord,
  type SceneAnchorPack,
  type ShootMode,
  type ShotFrameRecord,
  type ShotFrameReference,
  type ShotFrameSlot,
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
import { rasterizeSvgToBase64Png } from './SceneStorylinePanel';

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

interface StagingRefItem {
  id: string;
  kind: 'global' | 'project' | 'shot_frame' | 'local_file';
  relPath?: string;
  absPath?: string;
  title: string;
  fileName: string;
  thumbUrl: string | null;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;
const MAX_REFS = 9;

const QUICK_CHIPS = [
  {
    zh: '自然胶片质感',
    en: '35mm Film Look',
    textZh: '，35mm电影胶片实拍质感，自然真实肤质与柔和光影，浅景深自然散景，无塑料感',
    textEn: ', candid 35mm cinema still frame, natural skin texture, soft ambient lighting, shallow depth of field',
  },
  {
    zh: '保持图1改动作',
    en: 'Keep P1, Update Pose',
    textZh: '保持图1的场地环境、光影色温与人物五官服装完全一致，调整人物姿态与动作：',
    textEn: 'Keep exact setting, lighting, and character identity from <Picture 1>, updating pose/action: ',
  },
  {
    zh: '推进至中近景',
    en: 'Push to MCU',
    textZh: '保持图1的空间光影与人物外貌一致，机位平滑推进至中近景，构图克制有电影感',
    textEn: 'Keep exact room, lighting, and characters from <Picture 1>, push camera into a cinematic medium close-up',
  },
];

function buildDefaultAnchorPack(chapter: ChapterRecord | null): SceneAnchorPack {
  const existing = chapter?.storyline?.anchorPack;
  return {
    defaultReferences: existing?.defaultReferences ?? [],
    opticalStyleSuffix: existing?.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
    blenderStage: existing?.blenderStage,
    lockedAt: existing?.lockedAt ?? null,
  };
}

function makeRefThumbUrl(
  projectId: string,
  kind: 'global' | 'project' | 'shot_frame',
  relPath: string,
  sha256?: string | null
): string | null {
  if (kind === 'shot_frame') {
    return buildShotFrameMediaUrl(projectId, relPath, sha256);
  }
  return buildResourceAssetMediaUrl(
    projectId,
    relPath,
    kind === 'global' ? 'global_link' : 'local',
    sha256
  );
}

function cleanBriefSummary(raw: string | undefined | null): string {
  return (raw ?? '')
    .replace(/@\{\{[^|}]+\|([^}]+)\}\}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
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
  const [activeFrameSlot, setActiveFrameSlot] = useState<'start' | 'end'>('start');

  const [chapterFrames, setChapterFrames] = useState<ShotFrameRecord[]>([]);
  const [projectAssets, setProjectAssets] = useState<ProjectAssetRecord[]>([]);

  // Inline drawing controls for the active shot + active slot
  const [refs, setRefs] = useState<StagingRefItem[]>([]);
  const [promptDraft, setPromptDraft] = useState('');
  const [showRefPicker, setShowRefPicker] = useState(false);
  const [showStoryGuidePicker, setShowStoryGuidePicker] = useState(false);
  const [attachingBeatKey, setAttachingBeatKey] = useState<string | null>(null);
  const [refPickerSearch, setRefPickerSearch] = useState('');
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Generation & batch state
  const [generating, setGenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [genProgress, setGenProgress] = useState<AssetGenerationProgress | null>(null);
  const [batchProgressText, setBatchProgressText] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const [runningQa, setRunningQa] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Collapsible scene-level conditioning anchor & optical settings drawer
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showAnchorPicker, setShowAnchorPicker] = useState(false);
  const [pack, setPack] = useState<SceneAnchorPack>(() => buildDefaultAnchorPack(chapter));
  const [savingPack, setSavingPack] = useState(false);
  const [syncingShots, setSyncingShots] = useState(false);

  // Start <-> End blink & onion-skin reviewer + lightbox
  const [blinkActive, setBlinkActive] = useState(false);
  const [blinkShowEnd, setBlinkShowEnd] = useState(false);
  const [onionOpacity, setOnionOpacity] = useState(0);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const cameras = pack.blenderStage?.cameras ?? [];
  const opticalSuffix = pack.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX;

  useEffect(() => {
    setPack(buildDefaultAnchorPack(chapter));
  }, [chapter?.id, chapter?.updatedAt]);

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

  // Load workstations & resource images (strictly for AI generation conditioning inputs)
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

  // Subscribe to live image generation progress
  useEffect(() => {
    if (!window.airDirector) return;
    return window.airDirector.onAssetGenerationProgress((ev) => {
      if (activeJobId && ev.jobId !== activeJobId) return;
      setGenProgress(ev);
    });
  }, [activeJobId]);

  // Sync shot selection & chapter-scoped isolated frames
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

  const activeMode: ShootMode = activeShot ? resolveShotShootMode(activeShot.brief) : 'ingredients';
  const activeSlot: ShotFrameSlot = activeMode === 'ingredients' ? 'scene_ref' : activeFrameSlot;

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

  const activeSlotFrames = useMemo(
    () => activeShotFrames.filter((f) => f.slot === activeSlot),
    [activeShotFrames, activeSlot]
  );

  const buildDefaultRefsForSlot = useCallback(
    (shot: ShotRecord, slot: ShotFrameSlot, prevShot: ShotRecord | null): StagingRefItem[] => {
      const out: StagingRefItem[] = [];
      const seen = new Set<string>();
      const push = (
        kind: 'global' | 'project' | 'shot_frame',
        relPath: string | null | undefined,
        title: string,
        sha256?: string | null
      ) => {
        if (!relPath) return;
        if (kind === 'shot_frame' && !isShotFrameRelPath(relPath)) return;
        if (kind === 'project' && isShotFrameRelPath(relPath)) return;
        if (!IMAGE_EXT_RE.test(relPath)) return;
        const id = `${kind}:${relPath}`;
        if (seen.has(id) || out.length >= MAX_REFS) return;
        seen.add(id);
        out.push({
          id,
          kind,
          relPath,
          title,
          fileName: relPath.split('/').pop() ?? title,
          thumbUrl: makeRefThumbUrl(projectId, kind, relPath, sha256),
        });
      };

      if (slot === 'end') {
        // End frame locks to this shot's bound Start Frame as Picture 1
        if (shot.brief?.startFrameRelPath && isShotFrameRelPath(shot.brief.startFrameRelPath)) {
          push('shot_frame', shot.brief.startFrameRelPath, isZh ? '本镜首帧' : 'Shot Start Frame');
          return out;
        }
      }

      // Linked Story beat's Blender clay or rasterized sketch guide (preferred spatial/composition guide)
      const storyBeats = chapter?.storyline?.beats ?? [];
      const linkedBeats = storyBeats.filter((b) => (b.linkedShotNos ?? []).includes(shot.shotNo));
      const candidateBeats =
        linkedBeats.length > 0
          ? linkedBeats
          : storyBeats.filter((b) => b.beatNo === shot.shotNo);
      for (const beat of candidateBeats) {
        if (beat.blenderClayRelPath) {
          push(
            'project',
            beat.blenderClayRelPath,
            isZh ? `节拍${String(beat.beatNo).padStart(2, '0')} 白模` : `Beat ${beat.beatNo} Clay`
          );
        } else if (beat.sketchPngRelPath) {
          push(
            'project',
            beat.sketchPngRelPath,
            isZh ? `节拍${String(beat.beatNo).padStart(2, '0')} 素描` : `Beat ${beat.beatNo} Sketch`
          );
        }
      }

      // Optional shot-specific clay guide
      if (shot.brief?.startClayRelPath && !isShotFrameRelPath(shot.brief.startClayRelPath)) {
        push('project', shot.brief.startClayRelPath, isZh ? '本镜白模' : 'Shot Clay');
      }

      // Scene Blender camera plate (photoreal blank scene or clay fallback)
      const camId = shot.brief?.cameraPlateId || pack.blenderStage?.masterCameraId;
      const cam = cameras.find((c) => c.id === camId) ?? cameras[0];
      if (cam?.photorealRelPath) {
        push('project', cam.photorealRelPath, `${cam.label} 空景`, cam.photorealSha256);
      } else if (cam?.clayRelPath) {
        push('project', cam.clayRelPath, `${cam.label} 白模`, cam.claySha256);
      }

      // Continuity inherit previous shot's staged output
      if (shot.brief?.inheritPrevFrame && prevShot) {
        const prevRel =
          prevShot.brief?.endFrameRelPath ||
          prevShot.brief?.startFrameRelPath ||
          prevShot.brief?.sceneRefRelPath;
        if (prevRel && isShotFrameRelPath(prevRel)) {
          push('shot_frame', prevRel, isZh ? `上镜 S${String(prevShot.shotNo).padStart(3, '0')}` : `Prev S${prevShot.shotNo}`);
        }
      }

      // Shot-bound resource references + Scene default anchors (characters / blank venues / props)
      for (const r of shot.brief?.referenceAssets ?? []) {
        push(r.source === 'global_link' ? 'global' : 'project', r.relPath, r.title, r.sha256);
      }
      for (const r of pack.defaultReferences) {
        push(r.source === 'global_link' ? 'global' : 'project', r.relPath, r.title, r.sha256);
      }
      return out;
    },
    [cameras, chapter?.storyline?.beats, isZh, pack.blenderStage?.masterCameraId, pack.defaultReferences, projectId]
  );

  const buildDefaultPromptForSlot = useCallback(
    (shot: ShotRecord, slot: ShotFrameSlot): string => {
      if (slot === 'scene_ref' && shot.brief?.sceneRefPrompt?.trim()) {
        return shot.brief.sceneRefPrompt.trim();
      }
      if (slot === 'start' && shot.brief?.startFramePrompt?.trim()) {
        return shot.brief.startFramePrompt.trim();
      }
      if (slot === 'end' && shot.brief?.endFramePrompt?.trim()) {
        return shot.brief.endFramePrompt.trim();
      }

      const summary = cleanBriefSummary(shot.brief?.prompt) || shot.title || `镜头 ${shot.shotNo}`;
      const framingHint = [shot.brief?.framing, shot.brief?.cameraAngle, shot.brief?.lensMm]
        .filter(Boolean)
        .join(' · ');
      const blockingHint = shot.brief?.blockingNote?.trim() || '';

      if (slot === 'end') {
        return [
          isZh
            ? '保持图1（本镜首帧）的场景空间、背景物体、机位透视、色温布光与人物外貌服装完全一致，仅推进至本镜动作收尾后的最终姿态与神态：'
            : 'Keep the exact room, lighting, camera, and character identity from <Picture 1>, showing the closing pose/expression: ',
          summary,
        ]
          .filter(Boolean)
          .join('');
      }

      const prefix =
        slot === 'scene_ref'
          ? isZh
            ? '16:9 电影实拍镜头布景参考画面（用于视频生成参考场景，构图、光影氛围与空间布局清晰准确，严禁拼图分栏或水印）。'
            : '16:9 cinematic live-action scene staging reference frame for video generation.'
          : isZh
            ? '16:9 电影实拍首帧定格画面（严格继承参考图中的场地光影与人物外貌服装，按本镜调度摆好人物起势站位与道具，严禁拼图分栏或水印）。'
            : '16:9 cinematic live-action opening start frame with exact character & venue consistency.';

      return [
        prefix,
        framingHint ? (isZh ? `景别与机位：${framingHint}。` : `Framing: ${framingHint}.`) : '',
        blockingHint ? (isZh ? `站位调度：${blockingHint}。` : `Blocking: ${blockingHint}.`) : '',
        summary,
      ]
        .filter(Boolean)
        .join(' ');
    },
    [isZh]
  );

  // Sync inline prompt & default refs whenever active shot or active slot switches
  useEffect(() => {
    if (!activeShot) {
      setRefs([]);
      setPromptDraft('');
      return;
    }
    const idx = shots.findIndex((s) => s.id === activeShot.id);
    const prevShot = idx > 0 ? shots[idx - 1] ?? null : null;
    setRefs(buildDefaultRefsForSlot(activeShot, activeSlot, prevShot));
    setPromptDraft(buildDefaultPromptForSlot(activeShot, activeSlot));
    setShowRefPicker(false);
    setBlinkActive(false);
    setOnionOpacity(0);
  }, [activeShot?.id, activeSlot, activeMode]);

  const scenePrepSummary = useMemo(() => {
    if (!chapter) return null;
    const needs = extractProductionAssetNeeds({
      chapters: [chapter],
      shots,
      preset: activeProject?.preset ?? 'film',
    });
    return matchProductionAssetNeeds(needs, projectAssets);
  }, [chapter, shots, projectAssets, activeProject?.preset]);

  const readyShotsCount = useMemo(
    () =>
      shots.filter((s) => {
        const m = resolveShotShootMode(s.brief);
        return m === 'ingredients'
          ? isShotFrameRelPath(s.brief?.sceneRefRelPath)
          : isShotFrameRelPath(s.brief?.startFrameRelPath);
      }).length,
    [shots]
  );

  const imageProjectAssets = useMemo(() => {
    const q = refPickerSearch.trim().toLowerCase();
    return projectAssets
      .filter((a) => IMAGE_EXT_RE.test(a.relPath) && !isShotFrameRelPath(a.relPath))
      .filter(
        (a) =>
          !q ||
          a.title.toLowerCase().includes(q) ||
          a.fileName.toLowerCase().includes(q) ||
          a.tags.some((t) => t.toLowerCase().includes(q))
      );
  }, [projectAssets, refPickerSearch]);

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
      if (
        item.matchedProjectAsset &&
        !existingSha.has(item.matchedProjectAsset.sha256) &&
        merged.length < 12
      ) {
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
      text: isZh ? `已挂载 ${added} 项已备资产到本场参考锚点` : `Mounted ${added} ready assets.`,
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

      for (const shot of shots) {
        const baseRefs = autoBindByShotId.get(shot.id) ?? shot.brief?.referenceAssets ?? [];
        const mergedRefs = [...baseRefs];
        for (const defRef of pack.defaultReferences) {
          if (!mergedRefs.some((r) => r.sha256 === defRef.sha256)) {
            mergedRefs.push(defRef);
          }
        }
        const camPatch = cameraPlanByShotId.get(shot.id);
        await window.airDirector.updateShotBrief(shot.id, {
          referenceAssets: mergedRefs.slice(0, 12),
          ...(camPatch?.cameraPlateId ? { cameraPlateId: camPatch.cameraPlateId } : {}),
          ...(camPatch?.blockingNote ? { blockingNote: camPatch.blockingNote } : {}),
        });
      }

      await onShotsChanged();
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已同步本场参考锚点与机位站位至 ${shots.length} 个镜头`
          : `Synced scene anchors & camera notes to ${shots.length} shots.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingShots(false);
    }
  };

  const handlePatchActiveShot = async (
    patch: Partial<{
      shootMode: ShootMode;
      cameraPlateId: string | null;
      inheritPrevFrame: boolean;
      sceneRefPrompt: string;
      startFramePrompt: string;
      endFramePrompt: string;
      sceneRefRelPath: string | null;
      startFrameRelPath: string | null;
      endFrameRelPath: string | null;
    }>
  ): Promise<void> => {
    if (!activeShot || !window.airDirector) return;
    await window.airDirector.updateShotBrief(activeShot.id, patch);
    await onShotsChanged();
  };

  const saveCurrentPromptDraft = async (): Promise<void> => {
    if (!activeShot) return;
    const trimmed = promptDraft.trim();
    if (activeSlot === 'scene_ref' && trimmed !== (activeShot.brief?.sceneRefPrompt ?? '')) {
      await handlePatchActiveShot({ sceneRefPrompt: trimmed });
    } else if (activeSlot === 'start' && trimmed !== (activeShot.brief?.startFramePrompt ?? '')) {
      await handlePatchActiveShot({ startFramePrompt: trimmed });
    } else if (activeSlot === 'end' && trimmed !== (activeShot.brief?.endFramePrompt ?? '')) {
      await handlePatchActiveShot({ endFramePrompt: trimmed });
    }
  };

  const insertPromptSnippet = (snippet: string): void => {
    const el = promptInputRef.current;
    if (!el) {
      setPromptDraft((p) => (p ? `${p}${snippet}` : snippet));
      return;
    }
    const s = el.selectionStart ?? promptDraft.length;
    const e = el.selectionEnd ?? promptDraft.length;
    const next = `${promptDraft.slice(0, s)}${snippet}${promptDraft.slice(e)}`;
    setPromptDraft(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = s + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleAttachStoryBeatVisual = async (
    beat: ChapterStorylineBeat,
    kind: 'sketch' | 'clay'
  ): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;

    if (kind === 'clay') {
      if (!beat.blenderClayRelPath) return;
      const relPath = beat.blenderClayRelPath;
      const id = `project:${relPath}`;
      setRefs((prev) => {
        if (prev.length >= MAX_REFS || prev.some((r) => r.id === id)) return prev;
        return [
          ...prev,
          {
            id,
            kind: 'project',
            relPath,
            title: isZh
              ? `节拍${String(beat.beatNo).padStart(2, '0')} 白模`
              : `Beat ${beat.beatNo} Clay`,
            fileName: relPath.split('/').pop() ?? `beat_${beat.beatNo}_clay.png`,
            thumbUrl: makeRefThumbUrl(projectId, 'project', relPath),
          },
        ];
      });
      return;
    }

    // Sketch: use existing rasterized PNG if available, otherwise rasterize SVG -> PNG on the fly
    const key = `${beat.id}:sketch`;
    setAttachingBeatKey(key);
    try {
      let sketchRelPath = beat.sketchPngRelPath ?? null;
      if (!sketchRelPath) {
        const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
        if (!safeSvg) return;
        const base64Png = await rasterizeSvgToBase64Png(safeSvg);
        const saved = await bridge.saveStorylineSketchPng({
          base64Png,
          fileName: `${chapter.code.toLowerCase()}_beat_${String(beat.beatNo).padStart(2, '0')}_sketch.png`,
          title: `${displayCode} 素描手稿 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
          tags: ['故事线手稿', '素描线条图', displayCode.toLowerCase()],
          conceptKey: `${chapter.code}_beat_${beat.beatNo}_sketch`,
        });
        sketchRelPath = saved.relPath;
        if (chapter.storyline) {
          const updatedBeats = chapter.storyline.beats.map((b) =>
            b.id === beat.id ? { ...b, sketchPngRelPath: saved.relPath } : b
          );
          const updatedChapter = await bridge.updateChapterStoryline(chapter.id, {
            ...chapter.storyline,
            beats: updatedBeats,
          });
          if (updatedChapter) onChapterUpdated(updatedChapter);
        }
      }
      if (!sketchRelPath) return;
      const id = `project:${sketchRelPath}`;
      setRefs((prev) => {
        if (prev.length >= MAX_REFS || prev.some((r) => r.id === id)) return prev;
        return [
          ...prev,
          {
            id,
            kind: 'project',
            relPath: sketchRelPath!,
            title: isZh
              ? `节拍${String(beat.beatNo).padStart(2, '0')} 素描`
              : `Beat ${beat.beatNo} Sketch`,
            fileName: sketchRelPath!.split('/').pop() ?? `beat_${beat.beatNo}_sketch.png`,
            thumbUrl: makeRefThumbUrl(projectId, 'project', sketchRelPath!),
          },
        ];
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setAttachingBeatKey(null);
    }
  };

  const handleAddProjectAssetRef = (asset: ProjectAssetRecord): void => {
    if (isShotFrameRelPath(asset.relPath)) return;
    const kind: 'global' | 'project' = asset.source === 'global_link' ? 'global' : 'project';
    const id = `${kind}:${asset.relPath}`;
    setRefs((prev) => {
      if (prev.length >= MAX_REFS || prev.some((r) => r.id === id)) return prev;
      return [
        ...prev,
        {
          id,
          kind,
          relPath: asset.relPath,
          title: asset.title,
          fileName: asset.fileName,
          thumbUrl: makeRefThumbUrl(projectId, kind, asset.relPath, asset.sha256),
        },
      ];
    });
  };

  const handlePickLocalRefFiles = async (): Promise<void> => {
    if (!window.airDirector) return;
    const files = (await window.airDirector.selectFiles()).filter((f) => IMAGE_EXT_RE.test(f));
    if (files.length === 0) return;
    const previews = await Promise.all(
      files.slice(0, MAX_REFS).map(async (absPath) => ({
        absPath,
        thumbUrl: await window.airDirector!.readLocalImagePreview(absPath).catch(() => null),
      }))
    );
    setRefs((prev) => {
      const next = [...prev];
      for (const { absPath, thumbUrl } of previews) {
        if (next.length >= MAX_REFS) break;
        const id = `local:${absPath}`;
        if (next.some((r) => r.id === id)) continue;
        const fileName = absPath.split(/[\\/]/).pop() ?? absPath;
        next.push({
          id,
          kind: 'local_file',
          absPath,
          title: fileName.replace(/\.[^.]+$/, ''),
          fileName,
          thumbUrl,
        });
      }
      return next;
    });
  };

  const handleUseFrameAsPrimaryRef = (frame: ShotFrameRecord): void => {
    const primary: StagingRefItem = {
      id: `shot_frame:${frame.relPath}`,
      kind: 'shot_frame',
      relPath: frame.relPath,
      title: `${frame.slot === 'scene_ref' ? (isZh ? '参考场景' : 'Scene') : frame.slot === 'start' ? (isZh ? '首帧' : 'Start') : isZh ? '尾帧' : 'End'} #${frame.seed}`,
      fileName: frame.relPath.split('/').pop() ?? 'frame.png',
      thumbUrl: buildShotFrameMediaUrl(projectId, frame.relPath, frame.sha256),
    };
    setRefs((prev) => [primary, ...prev.filter((r) => r.id !== primary.id).slice(0, MAX_REFS - 1)]);
    setPromptDraft(
      isZh
        ? '保持图1的场地布局、光影色温与人物外貌服装完全一致，仅按以下要求局部微调：'
        : 'Keep the exact scene, lighting, and character identity from <Picture 1>, refining only: '
    );
    requestAnimationFrame(() => promptInputRef.current?.focus());
  };

  const runDrawActiveShot = async (count: 1 | 2): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || !activeShot || generating) return;
    const wsId = selectedWsId || workstations[0]?.id;
    if (!wsId) {
      setErrorText(
        isZh ? '未找到已启用的 Tela 算力节点，请先在设置中启用。' : 'No enabled workstation.'
      );
      return;
    }
    const cleanPrompt = promptDraft.trim();
    if (!cleanPrompt) {
      setErrorText(isZh ? '请输入布景绘制提示词。' : 'Please enter a prompt.');
      return;
    }

    await saveCurrentPromptDraft();
    setErrorText(null);
    cancelRef.current = false;
    setGenerating(true);

    const payloadRefs: ShotFrameReference[] = refs.slice(0, MAX_REFS).map((r) =>
      r.kind === 'local_file'
        ? { kind: 'local_file', absPath: r.absPath!, fileName: r.fileName }
        : { kind: r.kind, relPath: r.relPath!, fileName: r.fileName }
    );
    const fullPrompt = opticalSuffix.trim()
      ? `${cleanPrompt} ${opticalSuffix.trim()}`
      : cleanPrompt;

    try {
      for (let i = 0; i < count; i++) {
        if (cancelRef.current) break;
        const jobId = `stage-${activeSlot}-${Date.now().toString(36)}-${i}`;
        setActiveJobId(jobId);
        setGenProgress({
          jobId,
          stage: 'queued',
          percent: 5,
          message:
            count === 2
              ? isZh
                ? `正在绘制双 Seed 对比 (${i + 1}/2)…`
                : `Drawing 2-Seed (${i + 1}/2)…`
              : isZh
                ? '正在提交 Tela H3-Image 绘制…'
                : 'Submitting Tela H3-Image…',
        });

        await bridge.generateShotFrame({
          jobId,
          chapterId: chapter.id,
          shotId: activeShot.id,
          slot: activeSlot,
          workstationId: wsId,
          prompt: fullPrompt,
          references: payloadRefs,
          aspectRatio: '16:9',
          upscale4k,
          steps: 6,
          autoBind: i === 0,
        });
        await Promise.all([onShotsChanged(), refreshChapterFrames()]);
      }
      if (activeSlot !== 'scene_ref') {
        await bridge.runShotFrameQa(activeShot.id).catch(() => null);
        await onShotsChanged();
      }
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `绘制完成，已独立存入 02_frames/ 并绑定为本镜${activeSlot === 'scene_ref' ? '参考场景' : activeSlot === 'start' ? '首帧' : '尾帧'}`
          : 'Staging image generated & bound in isolated 02_frames/.',
      });
    } catch (err) {
      if (!cancelRef.current) {
        const raw = err instanceof Error ? err.message : String(err);
        setErrorText(raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, ''));
      }
    } finally {
      setGenerating(false);
      setActiveJobId(null);
      setGenProgress(null);
    }
  };

  const handleBatchDrawSelectedShots = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || generating) return;
    const wsId = selectedWsId || workstations[0]?.id;
    if (!wsId) {
      setErrorText(isZh ? '未找到已启用的 Tela 算力节点。' : 'No enabled workstation.');
      return;
    }
    const targetShots = shots.filter((s) => selectedShotIds.includes(s.id));
    if (targetShots.length === 0) return;

    setErrorText(null);
    cancelRef.current = false;
    setGenerating(true);

    try {
      for (let i = 0; i < targetShots.length; i++) {
        if (cancelRef.current) break;
        const shot = targetShots[i]!;
        const idxInChapter = shots.findIndex((s) => s.id === shot.id);
        const prevShot = idxInChapter > 0 ? shots[idxInChapter - 1] ?? null : null;
        const mode = resolveShotShootMode(shot.brief);
        const targetSlot: ShotFrameSlot = mode === 'ingredients' ? 'scene_ref' : 'start';

        setBatchProgressText(
          isZh
            ? `批量绘制 (${i + 1}/${targetShots.length})：Shot ${String(shot.shotNo).padStart(3, '0')} · ${targetSlot === 'scene_ref' ? '参考场景' : '首帧'}…`
            : `Batch drawing (${i + 1}/${targetShots.length}): Shot ${String(shot.shotNo).padStart(3, '0')}…`
        );

        const defaultRefs = buildDefaultRefsForSlot(shot, targetSlot, prevShot);
        const payloadRefs: ShotFrameReference[] = defaultRefs.map((r) =>
          r.kind === 'local_file'
            ? { kind: 'local_file', absPath: r.absPath!, fileName: r.fileName }
            : { kind: r.kind, relPath: r.relPath!, fileName: r.fileName }
        );
        const basePrompt = buildDefaultPromptForSlot(shot, targetSlot);
        const fullPrompt = opticalSuffix.trim()
          ? `${basePrompt} ${opticalSuffix.trim()}`
          : basePrompt;

        const jobId = `batch-${targetSlot}-${Date.now().toString(36)}-${i}`;
        setActiveJobId(jobId);
        await bridge.generateShotFrame({
          jobId,
          chapterId: chapter.id,
          shotId: shot.id,
          slot: targetSlot,
          workstationId: wsId,
          prompt: fullPrompt,
          references: payloadRefs,
          aspectRatio: '16:9',
          upscale4k,
          steps: 6,
          autoBind: true,
        });
        if (targetSlot === 'start') {
          await bridge.runShotFrameQa(shot.id).catch(() => null);
        }
        await Promise.all([onShotsChanged(), refreshChapterFrames()]);
      }

      setGlobalToast({
        tone: 'ok',
        text: cancelRef.current
          ? isZh
            ? '已中止批量绘制'
            : 'Batch drawing stopped.'
          : isZh
            ? `已完成 ${targetShots.length} 个镜头的布景图批量绘制`
            : `Batch drew staging images for ${targetShots.length} shots.`,
      });
    } catch (err) {
      if (!cancelRef.current) {
        setErrorText(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setGenerating(false);
      setActiveJobId(null);
      setGenProgress(null);
      setBatchProgressText(null);
    }
  };

  const handleCancelGeneration = async (): Promise<void> => {
    cancelRef.current = true;
    if (activeJobId && window.airDirector) {
      await window.airDirector.cancelTask(activeJobId).catch(() => {});
    }
  };

  const handleBindFrame = async (shot: ShotRecord, frame: ShotFrameRecord): Promise<void> => {
    if (!window.airDirector) return;
    if (frame.slot === 'scene_ref') {
      await window.airDirector.updateShotBrief(shot.id, {
        shootMode: 'ingredients',
        sceneRefRelPath: frame.relPath,
      });
    } else if (frame.slot === 'start') {
      await window.airDirector.updateShotBrief(shot.id, {
        shootMode: 'frames',
        startFrameRelPath: frame.relPath,
        startFrameSource: 'local',
      });
      await window.airDirector.runShotFrameQa(shot.id).catch(() => null);
    } else {
      await window.airDirector.updateShotBrief(shot.id, {
        shootMode: 'frames',
        endFrameRelPath: frame.relPath,
        endFrameSource: 'local',
      });
      await window.airDirector.runShotFrameQa(shot.id).catch(() => null);
    }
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

  const handleRunShotQa = async (shotId: string): Promise<void> => {
    if (!window.airDirector) return;
    setRunningQa(true);
    try {
      await window.airDirector.runShotFrameQa(shotId);
      await onShotsChanged();
    } finally {
      setRunningQa(false);
    }
  };

  const handleApproveShotStaging = async (shot: ShotRecord): Promise<void> => {
    if (!window.airDirector) return;
    await window.airDirector.updateShotBrief(shot.id, {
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
          {isZh ? '当前场景暂无镜头，无法进行布景绘制' : 'No shots in this scene yet'}
        </p>
        <p className="max-w-md text-[11px] text-slate-500">
          {isZh
            ? '请先在「镜头」中创建分镜，再回到「布景」绘制每个镜头所需的参考场景图或首尾帧。'
            : 'Create shots first, then return here to draw reference scenes or start/end frames.'}
        </p>
      </div>
    );
  }

  const boundRelPath =
    activeSlot === 'scene_ref'
      ? activeShot?.brief?.sceneRefRelPath ?? null
      : activeSlot === 'start'
        ? activeShot?.brief?.startFrameRelPath ?? null
        : activeShot?.brief?.endFrameRelPath ?? null;
  const boundFrameRecord = activeSlotFrames.find((f) => f.relPath === boundRelPath) ?? null;
  const boundPreviewUrl = buildShotFrameMediaUrl(
    projectId,
    boundRelPath,
    boundFrameRecord?.sha256,
    false
  );

  const startUrl = buildShotFrameMediaUrl(projectId, activeShot?.brief?.startFrameRelPath);
  const endUrl = buildShotFrameMediaUrl(projectId, activeShot?.brief?.endFrameRelPath);

  const activeShotStoragePath = activeShot
    ? `02_frames/${chapter.code.replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase()}/shot_${String(activeShot.shotNo).padStart(3, '0')}/`
    : '02_frames/';

  const primaryDrawLabel =
    activeSlot === 'scene_ref'
      ? isZh
        ? '绘制参考场景图'
        : 'Draw Scene Ref'
      : activeSlot === 'start'
        ? isZh
          ? '绘制首帧'
          : 'Draw Start Frame'
        : startUrl
          ? isZh
            ? '由首帧派生尾帧'
            : 'Derive End Frame'
          : isZh
            ? '绘制尾帧'
            : 'Draw End Frame';

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
      {/* Top Toolbar */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={generating || selectedShotIds.length === 0}
            onClick={() => void handleBatchDrawSelectedShots()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-45"
          >
            {generating && batchProgressText ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {isZh
                ? `整场批量绘制 (${selectedShotIds.length}镜)`
                : `Batch Draw (${selectedShotIds.length})`}
            </span>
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

          {generating && (
            <button
              type="button"
              onClick={() => void handleCancelGeneration()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/45 bg-rose-500/15 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/25"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>{isZh ? '停止' : 'Stop'}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(batchProgressText || genProgress?.message) && generating && (
            <span className="max-w-[260px] truncate text-[11px] text-blue-300">
              {batchProgressText ?? genProgress?.message}
            </span>
          )}
          {workstations.length > 1 && (
            <select
              value={selectedWsId}
              disabled={generating}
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
              disabled={generating}
              onClick={() => setUpscale4k(false)}
              className={`rounded px-2 py-0.5 transition ${
                !upscale4k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              1080p
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => setUpscale4k(true)}
              className={`rounded px-2 py-0.5 transition ${
                upscale4k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              4K
            </button>
          </div>
          <span className="mono rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
            {isZh ? `已绘 ${readyShotsCount}/${shots.length}` : `Ready ${readyShotsCount}/${shots.length}`}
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

      {/* Collapsible Scene Conditioning Anchors & Optical Settings Drawer */}
      {settingsOpen && (
        <div className="shrink-0 space-y-3 border-b border-white/10 bg-[#0d121c] px-5 py-3">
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
                    <span>
                      {isZh
                        ? `去资产库补齐 ${scenePrepSummary.missingCount} 项`
                        : `Prep ${scenePrepSummary.missingCount} Missing`}
                    </span>
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={syncingShots || shots.length === 0}
                  onClick={() => void handleSyncPackToShots()}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[10px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-45"
                >
                  {syncingShots ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Layers className="h-3 w-3" />
                  )}
                  <span>{isZh ? `同步至 ${shots.length} 镜` : `Sync ${shots.length} Shots`}</span>
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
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
                      {syncingShots ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Layers className="h-3 w-3" />
                      )}
                      <span>{isZh ? `同步 ${shots.length} 镜` : `Sync ${shots.length}`}</span>
                    </button>
                  )}
                </div>
              </div>
              {pack.defaultReferences.length === 0 ? (
                <div className="rounded border border-dashed border-white/10 px-3 py-2 text-[10px] text-slate-500">
                  {isZh
                    ? '绑定本场角色的定妆照与空白场地后，绘制参考场景或首尾帧时将自动挂载为生图输入。'
                    : 'Bind character makeup & blank scenes as conditioning inputs for drawing.'}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {pack.defaultReferences.map((ref) => {
                    const url = buildResourceAssetMediaUrl(
                      projectId,
                      ref.relPath,
                      ref.source,
                      ref.sha256
                    );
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
                        <div className="truncate px-1.5 py-0.5 text-[9px] text-slate-300">
                          {ref.title}
                        </div>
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
                      .filter(
                        (a) =>
                          IMAGE_EXT_RE.test(a.fileName || a.relPath) &&
                          !isShotFrameRelPath(a.relPath)
                      )
                      .map((asset) => {
                        const already = pack.defaultReferences.some(
                          (r) => r.sha256 === asset.sha256
                        );
                        const url = buildResourceAssetMediaUrl(
                          projectId,
                          asset.relPath,
                          asset.source,
                          asset.sha256
                        );
                        return (
                          <button
                            key={asset.id}
                            type="button"
                            disabled={already}
                            onClick={() => void handleAddDefaultAnchor(asset)}
                            className={`overflow-hidden rounded border text-left transition ${
                              already
                                ? 'border-emerald-500/40 opacity-50'
                                : 'border-white/10 hover:border-blue-500/60'
                            }`}
                          >
                            <div className="aspect-video w-full bg-black/40">
                              {url && (
                                <img
                                  src={url}
                                  alt={asset.title}
                                  className="h-full w-full object-cover"
                                />
                              )}
                            </div>
                            <div className="truncate px-1 py-0.5 text-[9px] text-slate-300">
                              {asset.title}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2 rounded-lg border border-white/10 bg-[#101521] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-200">
                  {isZh ? '本场统一电影光学与胶片质感词尾' : 'Unified Scene Optical Suffix'}
                </span>
                <button
                  type="button"
                  disabled={savingPack}
                  onClick={() => void persistPack(pack)}
                  className="rounded-md bg-blue-600/20 px-2 py-0.5 text-[10px] font-medium text-blue-300 hover:bg-blue-600/30 disabled:opacity-45"
                >
                  {savingPack ? (isZh ? '保存中…' : 'Saving…') : isZh ? '保存词尾' : 'Save'}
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

      {errorText && (
        <div className="flex shrink-0 items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-5 py-2 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span className="flex-1">{errorText}</span>
          <button
            type="button"
            onClick={() => setErrorText(null)}
            className="text-rose-300/70 hover:text-rose-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Split: Left Shot List + Right Drawing Studio */}
      <div className="grid flex-1 min-h-0 grid-cols-[268px_1fr] divide-x divide-white/10">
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
              <span title={displayTitle}>
                {isZh
                  ? `${displayCode} 镜头 (${selectedShotIds.length}/${shots.length})`
                  : `${displayCode} Shots (${selectedShotIds.length}/${shots.length})`}
              </span>
            </label>
            <span className="mono text-[10px] text-slate-500">
              {chapterFrames.length} {isZh ? '张' : 'img'}
            </span>
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
            {shots.map((shot) => {
              const checked = selectedShotIds.includes(shot.id);
              const isActive = shot.id === activeShot?.id;
              const mode = resolveShotShootMode(shot.brief);
              const sceneThumb = buildShotFrameMediaUrl(projectId, shot.brief?.sceneRefRelPath);
              const startThumb = buildShotFrameMediaUrl(projectId, shot.brief?.startFrameRelPath);
              const endThumb = buildShotFrameMediaUrl(projectId, shot.brief?.endFrameRelPath);
              const count = (framesByShotId.get(shot.id) ?? []).length;
              const approved = shot.brief?.frameReviewStatus === 'frames_approved';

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

                  {mode === 'ingredients' ? (
                    <div className="h-9 w-16 shrink-0 overflow-hidden rounded bg-black/50">
                      {sceneThumb ? (
                        <img
                          src={sceneThumb}
                          alt={`Shot ${shot.shotNo} scene`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-[9px] text-slate-600">
                          {isZh ? '待绘' : 'Empty'}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1">
                      <div className="h-9 w-11 overflow-hidden rounded bg-black/50">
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
                      <div className="h-9 w-11 overflow-hidden rounded bg-black/40">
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
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="mono text-[11px] font-semibold text-slate-100">
                        S{String(shot.shotNo).padStart(3, '0')}
                      </span>
                      {approved && (
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.2 text-[9px] text-emerald-300">
                          {isZh ? '已定稿' : 'OK'}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">{shot.title}</div>
                    <div className="mt-0.5 flex items-center gap-1 text-[9px]">
                      <span
                        className={`rounded px-1 ${
                          mode === 'ingredients'
                            ? 'bg-sky-500/15 text-sky-300'
                            : 'bg-indigo-500/15 text-indigo-300'
                        }`}
                      >
                        {mode === 'ingredients'
                          ? isZh
                            ? '参考场景'
                            : 'Scene Ref'
                          : isZh
                            ? '首尾帧'
                            : 'Frames'}
                      </span>
                      {count > 0 && (
                        <span className="mono rounded bg-white/8 px-1 text-slate-300">
                          {count}
                          {isZh ? '张' : ''}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right: Active Shot Drawing Studio */}
        {activeShot ? (
          <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-y-auto bg-[#0a0d14] p-5">
            {/* Shot Header + Mode Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#101520] px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="mono text-xs font-bold text-blue-300">
                  {displayCode} · Shot {String(activeShot.shotNo).padStart(3, '0')}
                </span>
                <span className="text-xs font-medium text-slate-100">{activeShot.title}</span>

                {/* Primary Mode Switch: 参考场景 (ingredients) vs 首尾帧 (frames) */}
                <div className="inline-flex rounded-lg border border-white/10 bg-[#0a0e16] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => void handlePatchActiveShot({ shootMode: 'ingredients' })}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      activeMode === 'ingredients'
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {isZh ? '参考场景（参考图生视频）' : 'Scene Ref (Ingredients)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePatchActiveShot({ shootMode: 'frames' })}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      activeMode === 'frames'
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {isZh ? '首尾帧（首尾帧生视频）' : 'Start / End Frames'}
                  </button>
                </div>

                {/* Slot Switcher when in 首尾帧 mode */}
                {activeMode === 'frames' && (
                  <div className="inline-flex rounded-lg border border-indigo-500/30 bg-indigo-500/8 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setActiveFrameSlot('start')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                        activeFrameSlot === 'start'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <span>{isZh ? '首帧 Start' : 'Start Frame'}</span>
                      {startUrl && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveFrameSlot('end')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                        activeFrameSlot === 'end'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <span>{isZh ? '尾帧 End' : 'End Frame'}</span>
                      {endUrl && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="mono hidden rounded bg-white/5 px-2 py-0.5 text-[10px] text-slate-400 xl:inline">
                  {activeShotStoragePath}
                </span>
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
                  disabled={!boundRelPath}
                  onClick={() => void handleApproveShotStaging(activeShot)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{isZh ? '定稿' : 'Approve'}</span>
                </button>
              </div>
            </div>

            {/* Main 2-Column Drawing Studio: Left Controls | Right Preview & Isolated Gallery */}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.02fr_1fr]">
              {/* Left: Drawing Controls */}
              <div className="flex flex-col gap-3.5 rounded-xl border border-white/10 bg-[#0f131d] p-4">
                {/* Conditioning Reference Inputs */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-slate-200">
                        {isZh
                          ? `生图参考输入 (${refs.length}/${MAX_REFS})`
                          : `Conditioning Inputs (${refs.length}/${MAX_REFS})`}
                      </span>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-slate-400">
                        <input
                          type="checkbox"
                          checked={Boolean(activeShot.brief?.inheritPrevFrame)}
                          onChange={(e) => {
                            void handlePatchActiveShot({ inheritPrevFrame: e.target.checked });
                          }}
                          className="accent-blue-500"
                        />
                        <span>{isZh ? '承接上镜' : 'Inherit Prev'}</span>
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(chapter.storyline?.beats?.length ?? 0) > 0 && (
                        <button
                          type="button"
                          disabled={generating || refs.length >= MAX_REFS}
                          onClick={() => {
                            setShowRefPicker(false);
                            setShowStoryGuidePicker((v) => !v);
                          }}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] transition disabled:opacity-40 ${
                            showStoryGuidePicker
                              ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                              : 'border-white/10 bg-[#1a1f2b] text-slate-200 hover:bg-[#23293a]'
                          }`}
                        >
                          <PenTool className="h-3 w-3 text-amber-400" />
                          <span>{isZh ? '故事素描/白模' : 'Story Sketch/Clay'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={generating || refs.length >= MAX_REFS}
                        onClick={() => {
                          setShowStoryGuidePicker(false);
                          setShowRefPicker((v) => !v);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1f2b] px-2 py-1 text-[10px] text-slate-200 hover:bg-[#23293a] disabled:opacity-40"
                      >
                        <FolderOpen className="h-3 w-3 text-blue-400" />
                        <span>{isZh ? '角色/空白场地参考' : 'Asset Ref'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={generating || refs.length >= MAX_REFS}
                        onClick={() => void handlePickLocalRefFiles()}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1f2b] px-2 py-1 text-[10px] text-slate-200 hover:bg-[#23293a] disabled:opacity-40"
                      >
                        <Upload className="h-3 w-3 text-emerald-400" />
                        <span>{isZh ? '本地图片' : 'Local'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={generating}
                        onClick={() => {
                          const idx = shots.findIndex((s) => s.id === activeShot.id);
                          const prev = idx > 0 ? shots[idx - 1] ?? null : null;
                          setRefs(buildDefaultRefsForSlot(activeShot, activeSlot, prev));
                        }}
                        className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200 disabled:opacity-40"
                      >
                        {isZh ? '重置' : 'Reset'}
                      </button>
                    </div>
                  </div>

                  {refs.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-white/12 bg-black/15 px-3 py-2.5 text-[11px] text-slate-500">
                      {isZh
                        ? '可直接文生图绘制，或添加资产库的空白场地 / 角色定妆照 / 道具作为 图1..图N 参考（仅作生图输入，成品单独存于 02_frames/）。'
                        : 'Draw from text directly, or add blank scenes / characters / props as <Picture 1..N> inputs.'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 gap-2">
                      {refs.map((r, idx) => (
                        <div
                          key={r.id}
                          className="group relative overflow-hidden rounded-lg border border-white/10 bg-[#0b0e15]"
                        >
                          <div className="aspect-video w-full bg-black/40">
                            {r.thumbUrl ? (
                              <img
                                src={r.thumbUrl}
                                alt={r.title}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center text-slate-600">
                                <ImagePlus className="h-4 w-4" />
                              </div>
                            )}
                          </div>
                          <span className="mono absolute left-1 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold text-blue-200">
                            {isZh ? `图${idx + 1}` : `P${idx + 1}`}
                          </span>
                          <button
                            type="button"
                            disabled={generating}
                            onClick={() =>
                              setRefs((prev) => prev.filter((item) => item.id !== r.id))
                            }
                            className="absolute right-1 top-1 rounded bg-black/75 p-0.5 text-slate-300 opacity-0 transition hover:text-rose-300 group-hover:opacity-100"
                          >
                            <X className="h-3 w-3" />
                          </button>
                          <div className="truncate px-1.5 py-0.5 text-[9px] text-slate-400">
                            {r.title}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {showStoryGuidePicker && (chapter.storyline?.beats?.length ?? 0) > 0 && (
                    <div className="space-y-2 rounded-lg border border-amber-500/30 bg-[#0b0f18] p-2.5">
                      <div className="flex items-center justify-between text-[11px] text-amber-200">
                        <span className="font-medium">
                          {isZh
                            ? '从本场故事节拍添加素描 / 白模作为构图参考'
                            : 'Add Story Beat Sketch / Clay as Composition Reference'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowStoryGuidePicker(false)}
                          className="text-slate-400 hover:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
                        {(chapter.storyline?.beats ?? []).map((beat) => {
                          const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
                          const clayUrl = beat.blenderClayRelPath
                            ? makeRefThumbUrl(projectId, 'project', beat.blenderClayRelPath)
                            : null;
                          const sketchAdded = Boolean(
                            beat.sketchPngRelPath &&
                              refs.some((r) => r.id === `project:${beat.sketchPngRelPath}`)
                          );
                          const clayAdded = Boolean(
                            beat.blenderClayRelPath &&
                              refs.some((r) => r.id === `project:${beat.blenderClayRelPath}`)
                          );
                          const attachingSketch = attachingBeatKey === `${beat.id}:sketch`;
                          return (
                            <div
                              key={beat.id}
                              className="space-y-1.5 rounded-lg border border-white/10 bg-[#111521] p-2"
                            >
                              <div className="truncate text-[10px] font-medium text-slate-200">
                                <span className="mono mr-1 text-blue-300">
                                  B{String(beat.beatNo).padStart(2, '0')}
                                </span>
                                {beat.title}
                              </div>
                              <div className="grid grid-cols-2 gap-1.5">
                                <button
                                  type="button"
                                  disabled={!safeSvg || sketchAdded || attachingSketch || refs.length >= MAX_REFS}
                                  onClick={() => void handleAttachStoryBeatVisual(beat, 'sketch')}
                                  className={`overflow-hidden rounded border text-left transition disabled:opacity-45 ${
                                    sketchAdded
                                      ? 'border-emerald-500/50'
                                      : 'border-white/10 hover:border-blue-500/60'
                                  }`}
                                >
                                  <div className="relative aspect-video bg-[#f8f6f0]">
                                    {safeSvg ? (
                                      <div
                                        className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:block"
                                        dangerouslySetInnerHTML={{ __html: safeSvg }}
                                      />
                                    ) : (
                                      <div className="flex h-full items-center justify-center bg-black/40 text-[9px] text-slate-500">
                                        {isZh ? '无' : '-'}
                                      </div>
                                    )}
                                    {attachingSketch && (
                                      <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                                        <Loader2 className="h-3 w-3 animate-spin text-blue-300" />
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex items-center justify-center gap-0.5 bg-[#0a0d14] py-0.5 text-[9px] text-slate-300">
                                    <PenTool className="h-2.5 w-2.5 text-blue-400" />
                                    <span>{sketchAdded ? (isZh ? '已加素描' : 'Added') : isZh ? '素描' : 'Sketch'}</span>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  disabled={!clayUrl || clayAdded || refs.length >= MAX_REFS}
                                  onClick={() => void handleAttachStoryBeatVisual(beat, 'clay')}
                                  className={`overflow-hidden rounded border text-left transition disabled:opacity-45 ${
                                    clayAdded
                                      ? 'border-emerald-500/50'
                                      : 'border-white/10 hover:border-amber-500/60'
                                  }`}
                                >
                                  <div className="relative aspect-video bg-black/40">
                                    {clayUrl ? (
                                      <img
                                        src={clayUrl}
                                        alt={`Beat ${beat.beatNo} clay`}
                                        className="h-full w-full object-cover"
                                      />
                                    ) : (
                                      <div className="flex h-full items-center justify-center text-[9px] text-slate-500">
                                        {isZh ? '未生成' : 'None'}
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex items-center justify-center gap-0.5 bg-[#0a0d14] py-0.5 text-[9px] text-slate-300">
                                    <Box className="h-2.5 w-2.5 text-amber-400" />
                                    <span>{clayAdded ? (isZh ? '已加白模' : 'Added') : isZh ? '白模' : 'Clay'}</span>
                                  </div>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {showRefPicker && (
                    <div className="space-y-2 rounded-lg border border-blue-500/30 bg-[#0b0f18] p-2.5">
                      <div className="flex items-center gap-2">
                        <Search className="h-3.5 w-3.5 text-slate-500" />
                        <input
                          value={refPickerSearch}
                          onChange={(e) => setRefPickerSearch(e.target.value)}
                          placeholder={
                            isZh
                              ? '搜索角色定妆 / 空白场地 / 道具作为生图参考…'
                              : 'Search characters / blank scenes / props…'
                          }
                          className="flex-1 bg-transparent text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRefPicker(false)}
                          className="text-slate-400 hover:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="grid max-h-36 grid-cols-4 gap-1.5 overflow-y-auto">
                        {imageProjectAssets.map((asset) => {
                          const kind: 'global' | 'project' =
                            asset.source === 'global_link' ? 'global' : 'project';
                          const id = `${kind}:${asset.relPath}`;
                          const added = refs.some((r) => r.id === id);
                          const url = makeRefThumbUrl(projectId, kind, asset.relPath, asset.sha256);
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              disabled={added || refs.length >= MAX_REFS}
                              onClick={() => handleAddProjectAssetRef(asset)}
                              className={`relative overflow-hidden rounded-lg border text-left transition ${
                                added
                                  ? 'border-emerald-500/50 opacity-50'
                                  : 'border-white/10 hover:border-blue-500/60'
                              }`}
                            >
                              <div className="aspect-video bg-black/30">
                                {url && (
                                  <img
                                    src={url}
                                    alt={asset.title}
                                    className="h-full w-full object-cover"
                                  />
                                )}
                              </div>
                              <div className="truncate px-1 py-0.5 text-[9px] text-slate-300">
                                {asset.title}
                              </div>
                              {added && (
                                <Check className="absolute right-1 top-1 h-3 w-3 rounded-full bg-emerald-600 p-0.5 text-white" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Prompt Editor */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label className="text-[11px] font-semibold text-slate-200">
                      {activeSlot === 'scene_ref'
                        ? isZh
                          ? '参考场景绘制提示词'
                          : 'Reference Scene Prompt'
                        : activeSlot === 'start'
                          ? isZh
                            ? '首帧绘制提示词'
                            : 'Start Frame Prompt'
                          : isZh
                            ? '尾帧绘制提示词'
                            : 'End Frame Prompt'}
                    </label>
                    {refs.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {refs.map((r, idx) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() =>
                              insertPromptSnippet(isZh ? `图${idx + 1}` : `<Picture ${idx + 1}>`)
                            }
                            className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300 hover:bg-blue-500/30"
                          >
                            +{isZh ? `图${idx + 1}` : `P${idx + 1}`}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <textarea
                    ref={promptInputRef}
                    rows={5}
                    value={promptDraft}
                    onChange={(e) => setPromptDraft(e.target.value)}
                    onBlur={() => void saveCurrentPromptDraft()}
                    placeholder={
                      isZh
                        ? '描述当前镜头需要绘制的画面构图、空间光影、人物站位或改图要求…'
                        : 'Describe the staged composition, lighting, character blocking, or edit instruction…'
                    }
                    className="w-full resize-none rounded-xl border border-white/10 bg-[#0a0d14] px-3 py-2 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {QUICK_CHIPS.map((chip) => (
                      <button
                        key={chip.en}
                        type="button"
                        onClick={() =>
                          insertPromptSnippet(isZh ? chip.textZh : chip.textEn)
                        }
                        className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300 transition hover:border-blue-500/40 hover:bg-blue-500/15 hover:text-blue-200"
                      >
                        + {isZh ? chip.zh : chip.en}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Primary Draw & 2-Seed Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {generating ? (
                    <button
                      type="button"
                      onClick={() => void handleCancelGeneration()}
                      className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-rose-500/50 bg-rose-500/15 px-4 py-2.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span>{isZh ? '取消绘制' : 'Cancel'}</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={!promptDraft.trim() || workstations.length === 0}
                        onClick={() => void runDrawActiveShot(1)}
                        className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-blue-900/30 transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                        <span>{primaryDrawLabel}</span>
                      </button>
                      <button
                        type="button"
                        disabled={!promptDraft.trim() || workstations.length === 0}
                        onClick={() => void runDrawActiveShot(2)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-500/40 bg-blue-500/12 px-3.5 py-2.5 text-xs font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{isZh ? '双 Seed 对比' : '2-Seed Compare'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Right: Live Result Preview & Isolated Shot Version Gallery */}
              <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#0f131d] p-4">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-200">
                    {activeSlot === 'scene_ref'
                      ? isZh
                        ? '当前绑定参考场景图'
                        : 'Active Scene Reference'
                      : activeSlot === 'start'
                        ? isZh
                          ? '当前绑定首帧'
                          : 'Active Start Frame'
                        : isZh
                          ? '当前绑定尾帧'
                          : 'Active End Frame'}
                  </span>
                  {boundFrameRecord && (
                    <span className="mono text-[10px] text-slate-400">
                      Seed {boundFrameRecord.seed}
                      {boundFrameRecord.width && boundFrameRecord.height
                        ? ` · ${boundFrameRecord.width}×${boundFrameRecord.height}`
                        : ''}
                    </span>
                  )}
                </div>

                {/* 16:9 Live Preview Canvas */}
                <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/55">
                  {boundPreviewUrl ? (
                    <>
                      <img
                        src={boundPreviewUrl}
                        alt="Staged frame preview"
                        className="h-full w-full object-contain"
                      />
                      <button
                        type="button"
                        onClick={() => setLightboxUrl(boundPreviewUrl)}
                        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-lg bg-black/70 text-slate-200 transition hover:bg-black/90"
                        title={isZh ? '放大查看' : 'Zoom'}
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : generating ? (
                    <div className="flex flex-col items-center gap-2.5 px-6 text-center">
                      <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
                      <div className="text-xs font-medium text-slate-200">
                        {genProgress?.message ??
                          batchProgressText ??
                          (isZh ? '正在绘制布景图…' : 'Drawing staging image…')}
                      </div>
                      {genProgress && (
                        <div className="h-1.5 w-48 overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-blue-500 transition-all duration-300"
                            style={{
                              width: `${Math.max(4, Math.min(100, genProgress.percent))}%`,
                            }}
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2 px-6 text-center text-slate-500">
                      <ImagePlus className="h-8 w-8 text-slate-600" />
                      <p className="text-xs">
                        {isZh
                          ? '点击左侧绘制按钮即可生成，结果独立存入本镜 02_frames/ 目录（与资产库空白场地分离，不可互访）。'
                          : 'Click Draw on the left. Output saves strictly to this shot’s isolated 02_frames/ folder.'}
                      </p>
                    </div>
                  )}

                  {generating && boundPreviewUrl && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/65 backdrop-blur-[2px]">
                      <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                      <span className="text-xs text-slate-100">
                        {genProgress?.message ??
                          batchProgressText ??
                          (isZh ? '正在绘制新版本…' : 'Drawing new version…')}
                      </span>
                    </div>
                  )}
                </div>

                {/* Quick Refine / Unbind Row */}
                {boundFrameRecord && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => handleUseFrameAsPrimaryRef(boundFrameRecord)}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-blue-500/40 bg-blue-500/12 px-3 py-1.5 text-xs font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-45"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{isZh ? '以此图为图1继续改图' : 'Refine as Picture 1'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => {
                        if (activeSlot === 'scene_ref') {
                          void handlePatchActiveShot({ sceneRefRelPath: null });
                        } else if (activeSlot === 'start') {
                          void handlePatchActiveShot({ startFrameRelPath: null });
                        } else {
                          void handlePatchActiveShot({ endFrameRelPath: null });
                        }
                      }}
                      className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-400 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-45"
                    >
                      {isZh ? '取消绑定' : 'Unbind'}
                    </button>
                  </div>
                )}

                {/* Isolated Version Strip for THIS Shot + Active Slot */}
                <div className="space-y-1.5 border-t border-white/10 pt-3">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      {isZh
                        ? `本镜已绘版本（点击切换绑定 · 独立存储于 02_frames/）`
                        : `Shot Versions (click to bind · isolated in 02_frames/)`}
                    </span>
                    <span className="mono">{activeSlotFrames.length}</span>
                  </div>
                  {activeSlotFrames.length > 0 ? (
                    <div className="grid grid-cols-3 gap-2">
                      {activeSlotFrames.map((frame) => {
                        const isBound = boundRelPath === frame.relPath;
                        const url = buildShotFrameMediaUrl(projectId, frame.relPath, frame.sha256);
                        return (
                          <div
                            key={frame.id}
                            onClick={() => void handleBindFrame(activeShot, frame)}
                            className={`group relative cursor-pointer overflow-hidden rounded-lg border transition ${
                              isBound
                                ? 'border-emerald-500 bg-emerald-500/5 ring-1 ring-emerald-500/40'
                                : 'border-white/10 bg-[#0b0e15] hover:border-blue-500/50'
                            }`}
                          >
                            <div className="relative aspect-video w-full bg-black/50">
                              {url && (
                                <img
                                  src={url}
                                  alt={`Seed ${frame.seed}`}
                                  className="h-full w-full object-cover"
                                />
                              )}
                              {isBound && (
                                <span className="absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-emerald-600 px-1.5 py-0.2 text-[9px] font-semibold text-white">
                                  <Check className="h-2.5 w-2.5" />
                                  {isZh ? '当前' : 'Active'}
                                </span>
                              )}
                              <button
                                type="button"
                                title={isZh ? '删除此版本' : 'Delete version'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteFrame(frame);
                                }}
                                className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded bg-black/75 text-slate-300 opacity-0 transition hover:bg-rose-600 hover:text-white group-hover:opacity-100"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                              </button>
                            </div>
                            <div className="mono flex items-center justify-between px-1.5 py-1 text-[9px] text-slate-400">
                              <span>Seed {frame.seed}</span>
                              {frame.width && <span>{frame.width >= 3000 ? '4K' : `${frame.width}p`}</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-white/10 px-3 py-3 text-center text-[10px] text-slate-500">
                      {isZh ? '暂无历史版本' : 'No generated versions yet'}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Start <-> End Consistency Reviewer & Local QA (only in Frames mode when Start+End ready) */}
            {activeMode === 'frames' && startUrl && endUrl && (
              <div className="space-y-3 rounded-xl border border-indigo-500/30 bg-[#101420] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
                    <Eye className="h-4 w-4 text-indigo-400" />
                    <span>
                      {isZh
                        ? '首尾帧一致性检视（闪切 / 洋葱皮 / 本地预检）'
                        : 'Start ↔ End Consistency Check'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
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
                            ? '0.35s 闪切'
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
                    <button
                      type="button"
                      disabled={runningQa}
                      onClick={() => void handleRunShotQa(activeShot.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-45"
                    >
                      {runningQa ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3 w-3 text-emerald-400" />
                      )}
                      <span>{isZh ? '运行本地预检' : 'Run QA'}</span>
                    </button>
                  </div>
                </div>

                <div className="relative mx-auto aspect-video max-h-[300px] w-full overflow-hidden rounded-lg bg-black/60">
                  <img
                    src={blinkActive && blinkShowEnd ? endUrl : startUrl}
                    alt="Start/End comparison"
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
                        ? 'END'
                        : 'START'
                      : onionOpacity > 0
                        ? `START + ${onionOpacity}% END`
                        : 'START'}
                  </span>
                </div>

                {activeShot.brief?.frameQa && (
                  <div
                    className={`space-y-1 rounded-lg border px-3 py-2 text-[11px] ${
                      activeShot.brief.frameQa.overall === 'pass'
                        ? 'border-emerald-500/35 bg-emerald-500/8 text-emerald-200'
                        : activeShot.brief.frameQa.overall === 'warn'
                          ? 'border-amber-500/35 bg-amber-500/8 text-amber-200'
                          : 'border-rose-500/35 bg-rose-500/8 text-rose-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-3 font-medium">
                      <span>QA: {activeShot.brief.frameQa.overall.toUpperCase()}</span>
                      {typeof activeShot.brief.frameQa.bgColorDrift === 'number' && (
                        <span className="mono">
                          {isZh ? '背景漂移' : 'BG Drift'} {activeShot.brief.frameQa.bgColorDrift}%
                        </span>
                      )}
                      {typeof activeShot.brief.frameQa.motionDelta === 'number' && (
                        <span className="mono">
                          {isZh ? '动作跨度' : 'Delta'} {activeShot.brief.frameQa.motionDelta}%
                        </span>
                      )}
                    </div>
                    {activeShot.brief.frameQa.warnings.length > 0 && (
                      <ul className="list-disc pl-4 text-[10px]">
                        {activeShot.brief.frameQa.warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Fullscreen Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-6xl overflow-hidden rounded-2xl border border-white/15 bg-black"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxUrl}
              alt="Full preview"
              className="max-h-[88vh] w-auto object-contain"
            />
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              className="absolute right-3 top-3 rounded-full bg-black/75 p-1.5 text-slate-200 hover:bg-black"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

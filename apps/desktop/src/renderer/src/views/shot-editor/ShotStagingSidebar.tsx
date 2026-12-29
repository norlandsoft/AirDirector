import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Eye,
  FolderOpen,
  ImagePlus,
  Layers,
  Loader2,
  Maximize2,
  PenTool,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
  sanitizeStorylineSvg,
  type AssetGenerationProgress,
  type ChapterRecord,
  type ChapterStorylineBeat,
  type GenerateShotFrameResult,
  type ProjectAssetRecord,
  type ShotFrameRecord,
  type ShotFrameReference,
  type ShotFrameSlot,
  type ShotRecord,
  type WorkstationRecord,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { useAppStore } from '../../stores/useAppStore';
import {
  buildResourceAssetMediaUrl,
  buildShotFrameMediaUrl,
  isShotFrameRelPath,
} from '../../utils/mediaUrl';
import { rasterizeSvgToBase64Png } from '../workbench/SceneStorylinePanel';

export type ShotStagingIntent = 'create' | 'edit' | 'derive_end';

export interface ShotStagingSidebarProps {
  projectId: string | null;
  chapter: ChapterRecord | null;
  displayCode: string;
  shot: ShotRecord;
  prevShot?: ShotRecord | null;
  initialSlot: ShotFrameSlot;
  initialIntent?: ShotStagingIntent;
  /** Increment to force re-seeding slot/intent/refs when the user clicks a different trigger button. */
  triggerNonce?: number;
  isZh: boolean;
  onClose: () => void;
  onChapterUpdated?: (chapter: ChapterRecord) => void;
  onShotUpdated: (result?: GenerateShotFrameResult) => Promise<void> | void;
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
    textEn:
      ', candid 35mm cinema still frame, natural skin texture, soft ambient lighting, shallow depth of field',
  },
  {
    zh: '保持图1改动作',
    en: 'Keep P1, Update Pose',
    textZh: '保持图1的场地环境、光影色温与人物五官服装完全一致，调整人物姿态与动作：',
    textEn:
      'Keep exact setting, lighting, and character identity from <Picture 1>, updating pose/action: ',
  },
  {
    zh: '推进至中近景',
    en: 'Push to MCU',
    textZh: '保持图1的空间光影与人物外貌一致，机位平滑推进至中近景，构图克制有电影感',
    textEn:
      'Keep exact room, lighting, and characters from <Picture 1>, push camera into a cinematic medium close-up',
  },
];

function makeRefThumbUrl(
  projectId: string | null,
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

export function ShotStagingSidebar({
  projectId,
  chapter,
  displayCode,
  shot,
  prevShot = null,
  initialSlot,
  initialIntent = 'create',
  triggerNonce = 0,
  isZh,
  onClose,
  onChapterUpdated,
  onShotUpdated,
}: ShotStagingSidebarProps): React.JSX.Element {
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);

  const [activeSlot, setActiveSlot] = useState<ShotFrameSlot>(initialSlot);
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [selectedWsId, setSelectedWsId] = useState('');
  const [upscale4k, setUpscale4k] = useState(true);
  const [projectAssets, setProjectAssets] = useState<ProjectAssetRecord[]>([]);
  const [shotFrames, setShotFrames] = useState<ShotFrameRecord[]>([]);

  const [refs, setRefs] = useState<StagingRefItem[]>([]);
  const [promptDraft, setPromptDraft] = useState('');
  const [showRefPicker, setShowRefPicker] = useState(false);
  const [showStoryGuidePicker, setShowStoryGuidePicker] = useState(false);
  const [attachingBeatKey, setAttachingBeatKey] = useState<string | null>(null);
  const [refPickerSearch, setRefPickerSearch] = useState('');
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [generating, setGenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<AssetGenerationProgress | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const cancelRef = useRef(false);

  // Start <-> End comparison & lightbox
  const [blinkActive, setBlinkActive] = useState(false);
  const [blinkShowEnd, setBlinkShowEnd] = useState(false);
  const [onionOpacity, setOnionOpacity] = useState(0);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const anchorPack = chapter?.storyline?.anchorPack;
  const opticalSuffix = anchorPack?.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX;

  const refreshShotFrames = useCallback(async () => {
    if (!window.airDirector) return;
    try {
      const list = await window.airDirector.listShotFramesByShot(shot.chapterId, shot.id);
      setShotFrames(list);
    } catch {
      setShotFrames([]);
    }
  }, [shot.chapterId, shot.id]);

  // Load workstations & project resource assets (conditioning inputs only)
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

  useEffect(() => {
    void refreshShotFrames();
  }, [refreshShotFrames]);

  useEffect(() => {
    if (!window.airDirector) return;
    return window.airDirector.onAssetGenerationProgress((ev) => {
      if (activeJobId && ev.jobId !== activeJobId) return;
      setProgress(ev);
    });
  }, [activeJobId]);

  useEffect(() => {
    if (!blinkActive) {
      setBlinkShowEnd(false);
      return;
    }
    const timer = window.setInterval(() => setBlinkShowEnd((v) => !v), 350);
    return () => window.clearInterval(timer);
  }, [blinkActive]);

  const buildRefsForSlot = useCallback(
    (slot: ShotFrameSlot, intent: ShotStagingIntent): StagingRefItem[] => {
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

      // Edit mode: lock current bound staged image as Picture 1
      if (intent === 'edit') {
        const currentRel =
          slot === 'scene_ref'
            ? shot.brief?.sceneRefRelPath
            : slot === 'start'
              ? shot.brief?.startFrameRelPath
              : shot.brief?.endFrameRelPath;
        if (currentRel && isShotFrameRelPath(currentRel)) {
          push(
            'shot_frame',
            currentRel,
            slot === 'scene_ref'
              ? isZh
                ? '当前参考场景'
                : 'Current Scene'
              : slot === 'start'
                ? isZh
                  ? '当前首帧'
                  : 'Current Start'
                : isZh
                  ? '当前尾帧'
                  : 'Current End'
          );
          return out;
        }
      }

      // Derive end frame: lock bound Start Frame as Picture 1
      if (slot === 'end' && shot.brief?.startFrameRelPath && isShotFrameRelPath(shot.brief.startFrameRelPath)) {
        push('shot_frame', shot.brief.startFrameRelPath, isZh ? '本镜首帧' : 'Shot Start Frame');
        return out;
      }

      // Linked story beat's realistic story sketches (Frame 1 for opening/scene, Frame 2 for end)
      const storyBeats = chapter?.storyline?.beats ?? [];
      const linkedBeats = storyBeats.filter((b) => (b.linkedShotNos ?? []).includes(shot.shotNo));
      const candidateBeats =
        linkedBeats.length > 0 ? linkedBeats : storyBeats.filter((b) => b.beatNo === shot.shotNo);
      for (const beat of candidateBeats) {
        const preferredRel =
          slot === 'end'
            ? (beat.sketch2PngRelPath || beat.sketchPngRelPath)
            : (beat.sketchPngRelPath || beat.sketch2PngRelPath);
        if (preferredRel) {
          const isSecond = preferredRel === beat.sketch2PngRelPath;
          push(
            'project',
            preferredRel,
            isZh
              ? `节拍${String(beat.beatNo).padStart(2, '0')} 素描${isSecond ? '图2' : '图1'}`
              : `Beat ${beat.beatNo} Sketch ${isSecond ? '2' : '1'}`
          );
        }
      }

      // Continuity previous shot staged image
      if (shot.brief?.inheritPrevFrame && prevShot) {
        const prevRel =
          prevShot.brief?.endFrameRelPath ||
          prevShot.brief?.startFrameRelPath ||
          prevShot.brief?.sceneRefRelPath;
        if (prevRel && isShotFrameRelPath(prevRel)) {
          push('shot_frame', prevRel, `S${String(prevShot.shotNo).padStart(3, '0')}`);
        }
      }

      // Shot-bound resource references + scene default anchors
      for (const r of shot.brief?.referenceAssets ?? []) {
        push(r.source === 'global_link' ? 'global' : 'project', r.relPath, r.title, r.sha256);
      }
      for (const r of anchorPack?.defaultReferences ?? []) {
        push(r.source === 'global_link' ? 'global' : 'project', r.relPath, r.title, r.sha256);
      }

      return out;
    },
    [anchorPack?.defaultReferences, chapter?.storyline?.beats, isZh, prevShot, projectId, shot]
  );

  const buildPromptForSlot = useCallback(
    (slot: ShotFrameSlot, intent: ShotStagingIntent): string => {
      if (intent === 'edit') {
        return isZh
          ? '保持图1的场景布局、光影色温与人物面部特征完全一致，仅按以下要求局部微调：'
          : 'Keep the exact scene, lighting, and character identity from <Picture 1>, modifying only: ';
      }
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

      if (slot === 'end') {
        return `${
          isZh
            ? '保持图1（本镜首帧）的场景空间、背景物体、机位透视、色温布光与人物外貌服装完全一致，仅推进至本镜动作收尾后的最终姿态与神态：'
            : 'Keep the exact room, lighting, camera, and character identity from <Picture 1>, rendering the closing end-frame state: '
        }${summary}`;
      }

      const prefix =
        slot === 'scene_ref'
          ? isZh
            ? '16:9 电影实拍镜头布景参考画面（用于参考图生视频，构图、光影氛围与空间布局清晰准确，严禁拼图分栏或水印）。'
            : '16:9 cinematic live-action scene reference frame for video generation.'
          : isZh
            ? '16:9 电影实拍首帧定格画面（严格继承参考图中的场地光影与人物外貌服装，按本镜调度摆好人物起势站位与道具，严禁拼图分栏或水印）。'
            : '16:9 cinematic live-action opening start frame.';

      return [
        prefix,
        framingHint ? (isZh ? `景别与机位：${framingHint}。` : `Framing: ${framingHint}.`) : '',
        summary,
      ]
        .filter(Boolean)
        .join(' ');
    },
    [isZh, shot]
  );

  // Sync slot/refs/prompt when shot or external trigger changes
  useEffect(() => {
    setActiveSlot(initialSlot);
    setRefs(buildRefsForSlot(initialSlot, initialIntent));
    setPromptDraft(buildPromptForSlot(initialSlot, initialIntent));
    setShowRefPicker(false);
    setShowStoryGuidePicker(false);
    setErrorText(null);
    setBlinkActive(false);
    setOnionOpacity(0);
  }, [shot.id, initialSlot, initialIntent, triggerNonce]);

  const handleSwitchSlot = (nextSlot: ShotFrameSlot): void => {
    if (nextSlot === activeSlot) return;
    setActiveSlot(nextSlot);
    const nextIntent: ShotStagingIntent =
      nextSlot === 'end' && isShotFrameRelPath(shot.brief?.startFrameRelPath)
        ? 'derive_end'
        : 'create';
    setRefs(buildRefsForSlot(nextSlot, nextIntent));
    setPromptDraft(buildPromptForSlot(nextSlot, nextIntent));
    setShowRefPicker(false);
    setShowStoryGuidePicker(false);
    setErrorText(null);
  };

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

  const activeSlotFrames = useMemo(
    () => shotFrames.filter((f) => f.slot === activeSlot),
    [shotFrames, activeSlot]
  );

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
    frameIndex: 1 | 2
  ): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;

    if (frameIndex === 2) {
      if (!beat.sketch2PngRelPath) return;
      const relPath = beat.sketch2PngRelPath;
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
              ? `节拍${String(beat.beatNo).padStart(2, '0')} 素描图2`
              : `Beat ${beat.beatNo} Sketch 2`,
            fileName: relPath.split('/').pop() ?? `beat_${beat.beatNo}_f2.png`,
            thumbUrl: makeRefThumbUrl(projectId, 'project', relPath),
          },
        ];
      });
      return;
    }

    const key = `${beat.id}:1`;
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
          title: `${displayCode} 写实素描 ${String(beat.beatNo).padStart(2, '0')}-1 · ${beat.title}`,
          tags: ['故事素描', '写实素描', displayCode.toLowerCase()],
          conceptKey: `${chapter.code}_beat_${beat.beatNo}_f1`,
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
          if (updatedChapter) onChapterUpdated?.(updatedChapter);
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
              ? `节拍${String(beat.beatNo).padStart(2, '0')} 素描图1`
              : `Beat ${beat.beatNo} Sketch 1`,
            fileName: sketchRelPath!.split('/').pop() ?? `beat_${beat.beatNo}_f1.png`,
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

  const handleToggleProjectAssetRef = (asset: ProjectAssetRecord): void => {
    if (isShotFrameRelPath(asset.relPath)) return;
    const kind: 'global' | 'project' = asset.source === 'global_link' ? 'global' : 'project';
    const id = `${kind}:${asset.relPath}`;
    setRefs((prev) => {
      if (prev.some((r) => r.id === id)) {
        return prev.filter((r) => r.id !== id);
      }
      if (prev.length >= MAX_REFS) return prev;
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
      title: `${
        frame.slot === 'scene_ref'
          ? isZh
            ? '参考场景'
            : 'Scene'
          : frame.slot === 'start'
            ? isZh
              ? '首帧'
              : 'Start'
            : isZh
              ? '尾帧'
              : 'End'
      } #${frame.seed}`,
      fileName: frame.relPath.split('/').pop() ?? 'frame.png',
      thumbUrl: buildShotFrameMediaUrl(projectId, frame.relPath, frame.sha256),
    };
    setRefs((prev) => [primary, ...prev.filter((r) => r.id !== primary.id).slice(0, MAX_REFS - 1)]);
    setPromptDraft(
      isZh
        ? '保持图1的场景布局、光影色温与人物外貌服装完全一致，仅按以下要求局部微调：'
        : 'Keep the exact scene, lighting, and character identity from <Picture 1>, refining only: '
    );
    requestAnimationFrame(() => promptInputRef.current?.focus());
  };

  const savePromptDraftToShot = async (): Promise<void> => {
    if (!window.airDirector) return;
    const trimmed = promptDraft.trim();
    if (!trimmed) return;
    if (activeSlot === 'scene_ref' && trimmed !== (shot.brief?.sceneRefPrompt ?? '')) {
      await window.airDirector.updateShotBrief(shot.id, { sceneRefPrompt: trimmed });
    } else if (activeSlot === 'start' && trimmed !== (shot.brief?.startFramePrompt ?? '')) {
      await window.airDirector.updateShotBrief(shot.id, { startFramePrompt: trimmed });
    } else if (activeSlot === 'end' && trimmed !== (shot.brief?.endFramePrompt ?? '')) {
      await window.airDirector.updateShotBrief(shot.id, { endFramePrompt: trimmed });
    }
  };

  const handleGenerate = async (count: 1 | 2): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || generating) return;
    const wsId = selectedWsId || workstations[0]?.id;
    if (!wsId) {
      setErrorText(
        isZh ? '未找到已启用的 Tela 算力节点，请先在设置中启用。' : 'No enabled workstation.'
      );
      return;
    }
    const cleanPrompt = promptDraft.trim();
    if (!cleanPrompt) {
      setErrorText(isZh ? '请输入绘制提示词。' : 'Please enter a prompt.');
      return;
    }

    await savePromptDraftToShot().catch(() => {});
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

    let lastResult: GenerateShotFrameResult | undefined;
    try {
      for (let i = 0; i < count; i++) {
        if (cancelRef.current) break;
        const jobId = `shot-stage-${activeSlot}-${Date.now().toString(36)}-${i}`;
        setActiveJobId(jobId);
        setProgress({
          jobId,
          stage: 'queued',
          percent: 5,
          message:
            count === 2
              ? isZh
                ? `正在生成双 Seed (${i + 1}/2)…`
                : `Generating 2-Seed (${i + 1}/2)…`
              : isZh
                ? '正在提交 Tela H3-Image…'
                : 'Submitting Tela H3-Image…',
        });

        const res = await bridge.generateShotFrame({
          jobId,
          chapterId: shot.chapterId,
          shotId: shot.id,
          slot: activeSlot,
          workstationId: wsId,
          prompt: fullPrompt,
          references: payloadRefs,
          aspectRatio: '16:9',
          upscale4k,
          steps: 6,
          autoBind: i === 0,
        });
        if (i === 0) lastResult = res;
        await refreshShotFrames();
        await onShotUpdated(i === 0 ? res : undefined);
      }

      if (activeSlot !== 'scene_ref') {
        await bridge.runShotFrameQa(shot.id).catch(() => null);
        await onShotUpdated(lastResult);
      }

      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已生成并绑定本镜${activeSlot === 'scene_ref' ? '参考场景图' : activeSlot === 'start' ? '首帧' : '尾帧'}（独立存储于 02_frames/）`
          : 'Generated & bound in isolated 02_frames/.',
      });
    } catch (err) {
      if (!cancelRef.current) {
        const raw = err instanceof Error ? err.message : String(err);
        setErrorText(raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, ''));
      }
    } finally {
      setGenerating(false);
      setActiveJobId(null);
      setProgress(null);
    }
  };

  const handleCancel = async (): Promise<void> => {
    cancelRef.current = true;
    if (activeJobId && window.airDirector) {
      await window.airDirector.cancelTask(activeJobId).catch(() => {});
    }
  };

  const handleBindFrame = async (frame: ShotFrameRecord): Promise<void> => {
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
    } else {
      await window.airDirector.updateShotBrief(shot.id, {
        shootMode: 'frames',
        endFrameRelPath: frame.relPath,
        endFrameSource: 'local',
      });
    }
    await onShotUpdated();
  };

  const handleUnbindCurrent = async (): Promise<void> => {
    if (!window.airDirector) return;
    if (activeSlot === 'scene_ref') {
      await window.airDirector.updateShotBrief(shot.id, { sceneRefRelPath: null });
    } else if (activeSlot === 'start') {
      await window.airDirector.updateShotBrief(shot.id, { startFrameRelPath: null });
    } else {
      await window.airDirector.updateShotBrief(shot.id, { endFrameRelPath: null });
    }
    await onShotUpdated();
  };

  const handleDeleteFrame = async (frame: ShotFrameRecord): Promise<void> => {
    if (!window.airDirector) return;
    try {
      await window.airDirector.deleteShotFrame(frame.id, true);
      await refreshShotFrames();
      await onShotUpdated();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const boundRelPath =
    activeSlot === 'scene_ref'
      ? shot.brief?.sceneRefRelPath ?? null
      : activeSlot === 'start'
        ? shot.brief?.startFrameRelPath ?? null
        : shot.brief?.endFrameRelPath ?? null;
  const boundFrameRecord = activeSlotFrames.find((f) => f.relPath === boundRelPath) ?? null;
  const boundPreviewUrl = buildShotFrameMediaUrl(
    projectId,
    boundRelPath,
    boundFrameRecord?.sha256,
    false
  );

  const sceneRefReady = isShotFrameRelPath(shot.brief?.sceneRefRelPath);
  const startUrl = buildShotFrameMediaUrl(projectId, shot.brief?.startFrameRelPath);
  const endUrl = buildShotFrameMediaUrl(projectId, shot.brief?.endFrameRelPath);

  const primaryDrawLabel =
    activeSlot === 'scene_ref'
      ? isZh
        ? '生成参考场景图'
        : 'Generate Scene Ref'
      : activeSlot === 'start'
        ? isZh
          ? '生成首帧'
          : 'Generate Start Frame'
        : startUrl
          ? isZh
            ? '由首帧派生尾帧'
            : 'Derive End Frame'
          : isZh
            ? '生成尾帧'
            : 'Generate End Frame';

  return (
    <aside
      className="flex w-[400px] xl:w-[440px] shrink-0 flex-col border-l"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      {/* Header */}
      <div
        className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-blue-400" />
          <span className="truncate text-xs font-semibold text-slate-100">
            {displayCode ? `${displayCode} · ` : ''}S{String(shot.shotNo).padStart(3, '0')} ·{' '}
            {isZh ? '镜头布景生成' : 'Shot Staging'}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title={isZh ? '关闭侧边栏' : 'Close Sidebar'}
          className="rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Target Slot Switcher: 参考场景 | 首帧 | 尾帧 */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="grid flex-1 grid-cols-3 rounded-lg border border-white/10 bg-[#0c1018] p-0.5 text-[11px]">
          {(
            [
              { id: 'scene_ref' as const, zh: '参考场景', en: 'Scene Ref', ready: sceneRefReady },
              { id: 'start' as const, zh: '首帧', en: 'Start', ready: Boolean(startUrl) },
              { id: 'end' as const, zh: '尾帧', en: 'End', ready: Boolean(endUrl) },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              disabled={generating}
              onClick={() => handleSwitchSlot(tab.id)}
              className={`inline-flex items-center justify-center gap-1 rounded-md py-1 font-medium transition ${
                activeSlot === tab.id
                  ? tab.id === 'scene_ref'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : tab.id === 'start'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>{isZh ? tab.zh : tab.en}</span>
              {tab.ready && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
        {/* Compute Node & Resolution */}
        <div className="flex items-center justify-between gap-2">
          {workstations.length > 0 ? (
            <select
              value={selectedWsId}
              disabled={generating}
              onChange={(e) => setSelectedWsId(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0e131d] px-2.5 py-1.5 text-[11px] text-slate-200 outline-none"
            >
              {workstations.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                  {w.gpuModel ? ` · ${w.gpuModel}` : ''}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-[11px] text-amber-300">
              {isZh ? '未启用算力节点' : 'No workstation'}
            </span>
          )}
          <div className="inline-flex shrink-0 items-center rounded-lg border border-white/10 bg-[#0e131d] p-0.5 text-[10px]">
            <button
              type="button"
              disabled={generating}
              onClick={() => setUpscale4k(false)}
              className={`rounded-md px-2 py-1 font-medium transition ${
                !upscale4k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              1080p
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => setUpscale4k(true)}
              className={`rounded-md px-2 py-1 font-medium transition ${
                upscale4k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              4K
            </button>
          </div>
        </div>

        {/* Conditioning Reference Inputs */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-[11px] font-medium text-slate-300">
              {isZh
                ? `生图参考 (${refs.length}/${MAX_REFS})`
                : `Inputs (${refs.length}/${MAX_REFS})`}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {(chapter?.storyline?.beats?.length ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => {
                    setShowRefPicker(false);
                    setShowStoryGuidePicker(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1f2b] px-2 py-0.5 text-[10px] text-slate-200 transition hover:border-amber-500/40 hover:bg-[#23293a] disabled:opacity-40"
                >
                  <PenTool className="h-3 w-3 text-amber-400" />
                  <span>{isZh ? '故事写实素描' : 'Story Sketches'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={generating}
                onClick={() => {
                  setShowStoryGuidePicker(false);
                  setShowRefPicker(true);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1f2b] px-2 py-0.5 text-[10px] text-slate-200 transition hover:border-blue-500/40 hover:bg-[#23293a] disabled:opacity-40"
              >
                <FolderOpen className="h-3 w-3 text-blue-400" />
                <span>{isZh ? '角色/空白场地' : 'Assets'}</span>
              </button>
              <button
                type="button"
                disabled={generating || refs.length >= MAX_REFS}
                onClick={() => void handlePickLocalRefFiles()}
                className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1f2b] px-2 py-0.5 text-[10px] text-slate-200 hover:bg-[#23293a] disabled:opacity-40"
              >
                <Upload className="h-3 w-3 text-emerald-400" />
                <span>{isZh ? '本地' : 'Local'}</span>
              </button>
            </div>
          </div>

          {refs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/12 bg-black/15 px-3 py-2.5 text-[10px] leading-relaxed text-slate-500">
              {isZh
                ? '可文生图直接绘制，或从故事素描/白模、角色定妆、空白场地添加 图1..图N 作为参考输入。'
                : 'Leave empty for text-to-image, or add Story Sketch/Clay, Character, or Blank Scene inputs.'}
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-1.5">
              {refs.map((r, idx) => (
                <div
                  key={r.id}
                  className="group relative overflow-hidden rounded-lg border border-white/10 bg-[#0b0e15]"
                >
                  <div className="aspect-video w-full bg-black/40">
                    {r.thumbUrl ? (
                      <img src={r.thumbUrl} alt={r.title} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-slate-600">
                        <ImagePlus className="h-3.5 w-3.5" />
                      </div>
                    )}
                  </div>
                  <span className="mono absolute left-1 top-1 rounded bg-black/75 px-1 text-[8px] font-semibold text-blue-200">
                    {isZh ? `图${idx + 1}` : `P${idx + 1}`}
                  </span>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => setRefs((prev) => prev.filter((item) => item.id !== r.id))}
                    className="absolute right-0.5 top-0.5 rounded bg-black/75 p-0.5 text-slate-300 opacity-0 transition hover:text-rose-300 group-hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                  <div className="truncate px-1 py-0.5 text-[8px] text-slate-400">{r.title}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Prompt Editor */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <label className="text-[11px] font-medium text-slate-300">
              {activeSlot === 'scene_ref'
                ? isZh
                  ? '参考场景提示词'
                  : 'Scene Reference Prompt'
                : activeSlot === 'start'
                  ? isZh
                    ? '首帧提示词'
                    : 'Start Frame Prompt'
                  : isZh
                    ? '尾帧提示词'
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
                    className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[9px] text-blue-300 hover:bg-blue-500/30"
                  >
                    +{isZh ? `图${idx + 1}` : `P${idx + 1}`}
                  </button>
                ))}
              </div>
            )}
          </div>
          <textarea
            ref={promptInputRef}
            rows={4}
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            onBlur={() => void savePromptDraftToShot()}
            placeholder={
              isZh
                ? '描述画面构图、人物站位、空间光影或改图指令…'
                : 'Describe composition, blocking, lighting, or edit instruction…'
            }
            className="w-full resize-none rounded-lg border border-white/10 bg-[#0d1119] px-2.5 py-2 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-1">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip.en}
                type="button"
                onClick={() => insertPromptSnippet(isZh ? chip.textZh : chip.textEn)}
                className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[9px] text-slate-300 hover:border-blue-500/40 hover:bg-blue-500/15 hover:text-blue-200"
              >
                + {isZh ? chip.zh : chip.en}
              </button>
            ))}
          </div>
        </div>

        {errorText && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span className="break-all">{errorText}</span>
          </div>
        )}

        {/* Generate Action Row */}
        <div className="flex items-center gap-2">
          {generating ? (
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>{isZh ? '取消生成' : 'Cancel'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={!promptDraft.trim() || workstations.length === 0}
                onClick={() => void handleGenerate(1)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-500 disabled:opacity-40"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>{primaryDrawLabel}</span>
              </button>
              <button
                type="button"
                disabled={!promptDraft.trim() || workstations.length === 0}
                onClick={() => void handleGenerate(2)}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/12 px-2.5 py-2 text-xs font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isZh ? '双 Seed' : '2-Seed'}</span>
              </button>
            </>
          )}
        </div>

        {/* Active Slot Preview */}
        <div className="space-y-2 border-t border-white/10 pt-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-300">
              {activeSlot === 'scene_ref'
                ? isZh
                  ? '当前参考场景图'
                  : 'Active Scene Ref'
                : activeSlot === 'start'
                  ? isZh
                    ? '当前首帧'
                    : 'Active Start Frame'
                  : isZh
                    ? '当前尾帧'
                    : 'Active End Frame'}
            </span>
            {boundFrameRecord && (
              <span className="mono text-[9px] text-slate-400">
                Seed {boundFrameRecord.seed}
                {boundFrameRecord.width ? ` · ${boundFrameRecord.width}×${boundFrameRecord.height}` : ''}
              </span>
            )}
          </div>

          <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black/50">
            {boundPreviewUrl ? (
              <>
                <img
                  src={boundPreviewUrl}
                  alt="Shot staging preview"
                  className="h-full w-full object-contain"
                />
                <button
                  type="button"
                  onClick={() => setLightboxUrl(boundPreviewUrl)}
                  className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-black/70 text-slate-200 hover:bg-black/90"
                  title={isZh ? '放大查看' : 'Zoom'}
                >
                  <Maximize2 className="h-3 w-3" />
                </button>
              </>
            ) : generating ? (
              <div className="flex flex-col items-center gap-2 px-4 text-center">
                <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                <span className="text-[11px] text-slate-200">
                  {progress?.message ?? (isZh ? '正在生成…' : 'Generating…')}
                </span>
                {progress && (
                  <div className="h-1.5 w-40 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-blue-500 transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1 px-4 text-center text-slate-500">
                <ImagePlus className="h-6 w-6 text-slate-600" />
                <span className="text-[10px]">
                  {isZh
                    ? '生成结果独立存于 02_frames/，与资产库分离'
                    : 'Saved exclusively in isolated 02_frames/'}
                </span>
              </div>
            )}

            {generating && boundPreviewUrl && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/65 backdrop-blur-[2px]">
                <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
                <span className="text-[11px] text-slate-100">
                  {progress?.message ?? (isZh ? '正在生成新版本…' : 'Generating…')}
                </span>
              </div>
            )}
          </div>

          {boundFrameRecord && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={generating}
                onClick={() => handleUseFrameAsPrimaryRef(boundFrameRecord)}
                className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-blue-500/35 bg-blue-500/12 px-2.5 py-1 text-[11px] font-medium text-blue-200 hover:bg-blue-500/25 disabled:opacity-45"
              >
                <RefreshCw className="h-3 w-3" />
                <span>{isZh ? '以此图为图1改图' : 'Refine as P1'}</span>
              </button>
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleUnbindCurrent()}
                className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-400 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-45"
              >
                {isZh ? '解绑' : 'Unbind'}
              </button>
            </div>
          )}
        </div>

        {/* Isolated Version Strip for THIS Shot + Slot */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>{isZh ? '本镜已生成版本（点击切换绑定）' : 'Shot Versions (click to bind)'}</span>
            <span className="mono">{activeSlotFrames.length}</span>
          </div>
          {activeSlotFrames.length > 0 ? (
            <div className="grid grid-cols-3 gap-1.5">
              {activeSlotFrames.map((frame) => {
                const isBound = boundRelPath === frame.relPath;
                const url = buildShotFrameMediaUrl(projectId, frame.relPath, frame.sha256);
                return (
                  <div
                    key={frame.id}
                    onClick={() => void handleBindFrame(frame)}
                    className={`group relative cursor-pointer overflow-hidden rounded-lg border transition ${
                      isBound
                        ? 'border-emerald-500 ring-1 ring-emerald-500/40'
                        : 'border-white/10 hover:border-blue-500/50'
                    }`}
                  >
                    <div className="relative aspect-video bg-black/50">
                      {url && (
                        <img
                          src={url}
                          alt={`Seed ${frame.seed}`}
                          className="h-full w-full object-cover"
                        />
                      )}
                      {isBound && (
                        <span className="absolute left-1 top-1 rounded bg-emerald-600 px-1 text-[8px] font-semibold text-white">
                          {isZh ? '当前' : 'On'}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteFrame(frame);
                        }}
                        className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded bg-black/75 text-slate-300 opacity-0 transition hover:bg-rose-600 hover:text-white group-hover:opacity-100"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                      </button>
                    </div>
                    <div className="mono truncate bg-[#0b0e15] px-1 py-0.5 text-[8px] text-slate-400">
                      #{frame.seed}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-white/10 py-2.5 text-center text-[10px] text-slate-500">
              {isZh ? '暂无已绘版本' : 'No versions yet'}
            </div>
          )}
        </div>

        {/* Compact Start <-> End Blink & Onion-Skin Check when both frames exist */}
        {activeSlot !== 'scene_ref' && startUrl && endUrl && (
          <div className="space-y-2 rounded-lg border border-indigo-500/30 bg-[#101420] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-200">
                <Eye className="h-3 w-3 text-indigo-400" />
                <span>{isZh ? '首尾帧对比' : 'Start ↔ End'}</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOnionOpacity(0);
                    setBlinkActive((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] transition ${
                    blinkActive
                      ? 'border-indigo-400 bg-indigo-600 text-white'
                      : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <Play className="h-2.5 w-2.5" />
                  <span>{blinkActive ? (isZh ? '停闪' : 'Stop') : isZh ? '闪切' : 'Blink'}</span>
                </button>
                <div className="flex items-center gap-1 text-[9px] text-slate-300">
                  <Layers className="h-3 w-3 text-slate-400" />
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={onionOpacity}
                    onChange={(e) => {
                      setBlinkActive(false);
                      setOnionOpacity(Number(e.target.value));
                    }}
                    className="w-16 accent-indigo-500"
                  />
                </div>
              </div>
            </div>
            <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black/60">
              <img
                src={blinkActive && blinkShowEnd ? endUrl : startUrl}
                alt="Start/End compare"
                className="h-full w-full object-contain"
              />
              {!blinkActive && onionOpacity > 0 && (
                <img
                  src={endUrl}
                  alt="End overlay"
                  style={{ opacity: onionOpacity / 100 }}
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
              )}
              <span className="mono absolute bottom-1.5 left-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[9px] text-white">
                {blinkActive ? (blinkShowEnd ? 'END' : 'START') : onionOpacity > 0 ? `${onionOpacity}% END` : 'START'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Story Realistic Sketches Picker Dialog */}
      <ModalDialog
        open={showStoryGuidePicker}
        onClose={() => setShowStoryGuidePicker(false)}
        closeLabel={isZh ? '关闭' : 'Close'}
        icon={<PenTool className="h-4 w-4 text-amber-400" />}
        title={isZh ? '选择故事写实素描参考' : 'Select Story Realistic Sketch Reference'}
        subtitle={
          isZh
            ? '点击节拍的图1（起幅）或图2（推进）写实素描即可加入参考输入，再次点击可取消选择。'
            : 'Click Frame 1 (Opening) or Frame 2 (Progression) sketch to attach as a conditioning input.'
        }
        panelClassName="flex max-h-[82vh] max-w-4xl flex-col"
        footer={
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-xs text-slate-400">
              {isZh
                ? `当前已选参考图：${refs.length} / ${MAX_REFS}`
                : `Selected inputs: ${refs.length} / ${MAX_REFS}`}
            </span>
            <button
              type="button"
              onClick={() => setShowStoryGuidePicker(false)}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500"
            >
              {isZh ? '完成' : 'Done'}
            </button>
          </div>
        }
      >
        <div className="flex-1 overflow-y-auto p-3.5">
          {(chapter?.storyline?.beats?.length ?? 0) === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 py-12 text-center text-xs text-slate-400">
              {isZh ? '当前场景暂无故事写实素描。' : 'No story realistic sketches yet.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(chapter?.storyline?.beats ?? []).map((beat) => {
                const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
                const sketch1Url = beat.sketchPngRelPath
                  ? makeRefThumbUrl(projectId, 'project', beat.sketchPngRelPath)
                  : null;
                const hasSketch1 = Boolean(sketch1Url || safeSvg);
                const sketch2Url = beat.sketch2PngRelPath
                  ? makeRefThumbUrl(projectId, 'project', beat.sketch2PngRelPath)
                  : null;
                const sketch1RefId = beat.sketchPngRelPath
                  ? `project:${beat.sketchPngRelPath}`
                  : null;
                const sketch2RefId = beat.sketch2PngRelPath
                  ? `project:${beat.sketch2PngRelPath}`
                  : null;
                const sketch1Added = Boolean(
                  sketch1RefId && refs.some((r) => r.id === sketch1RefId)
                );
                const sketch2Added = Boolean(
                  sketch2RefId && refs.some((r) => r.id === sketch2RefId)
                );
                const attachingSketch1 = attachingBeatKey === `${beat.id}:1`;
                return (
                  <div
                    key={beat.id}
                    className="space-y-2 rounded-lg border border-white/10 bg-[#111521] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="truncate text-xs font-medium text-slate-100">
                        <span className="mono mr-1.5 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300">
                          B{String(beat.beatNo).padStart(2, '0')}
                        </span>
                        {beat.title}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={
                          !hasSketch1 ||
                          attachingSketch1 ||
                          (!sketch1Added && refs.length >= MAX_REFS)
                        }
                        onClick={() => {
                          if (sketch1Added && sketch1RefId) {
                            setRefs((prev) => prev.filter((r) => r.id !== sketch1RefId));
                          } else {
                            void handleAttachStoryBeatVisual(beat, 1);
                          }
                        }}
                        className={`group overflow-hidden rounded-lg border text-left transition disabled:opacity-45 ${
                          sketch1Added
                            ? 'border-emerald-500 ring-1 ring-emerald-500/60'
                            : 'border-white/10 hover:border-blue-500/60'
                        }`}
                      >
                        <div className="relative aspect-video bg-[#f8f6f0]">
                          {sketch1Url ? (
                            <img
                              src={sketch1Url}
                              alt={`Beat ${beat.beatNo} sketch 1`}
                              className="h-full w-full object-cover"
                            />
                          ) : safeSvg ? (
                            <div
                              className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:block"
                              dangerouslySetInnerHTML={{ __html: safeSvg }}
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center bg-black/40 text-[10px] text-slate-500">
                              {isZh ? '未绘制图1' : 'No Frame 1'}
                            </div>
                          )}
                          {attachingSketch1 && (
                            <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                              <Loader2 className="h-4 w-4 animate-spin text-blue-300" />
                            </div>
                          )}
                          {sketch1Added && (
                            <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-center gap-1 bg-[#0a0d14] py-1.5 text-[11px] text-slate-200">
                          <PenTool className="h-3 w-3 text-blue-400" />
                          <span>
                            {sketch1Added
                              ? isZh
                                ? '已选图1'
                                : 'Frame 1 Selected'
                              : isZh
                                ? '图1 · 起幅'
                                : 'Frame 1'}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={!sketch2Url || (!sketch2Added && refs.length >= MAX_REFS)}
                        onClick={() => {
                          if (sketch2Added && sketch2RefId) {
                            setRefs((prev) => prev.filter((r) => r.id !== sketch2RefId));
                          } else {
                            void handleAttachStoryBeatVisual(beat, 2);
                          }
                        }}
                        className={`group overflow-hidden rounded-lg border text-left transition disabled:opacity-45 ${
                          sketch2Added
                            ? 'border-emerald-500 ring-1 ring-emerald-500/60'
                            : 'border-white/10 hover:border-sky-500/60'
                        }`}
                      >
                        <div className="relative aspect-video bg-black/40">
                          {sketch2Url ? (
                            <img
                              src={sketch2Url}
                              alt={`Beat ${beat.beatNo} sketch 2`}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center text-[10px] text-slate-500">
                              {isZh ? '未绘制图2' : 'No Frame 2'}
                            </div>
                          )}
                          {sketch2Added && (
                            <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-center gap-1 bg-[#0a0d14] py-1.5 text-[11px] text-slate-200">
                          <PenTool className="h-3 w-3 text-sky-400" />
                          <span>
                            {sketch2Added
                              ? isZh
                                ? '已选图2'
                                : 'Frame 2 Selected'
                              : isZh
                                ? '图2 · 推进'
                                : 'Frame 2'}
                          </span>
                        </div>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ModalDialog>

      {/* Project Resource Asset Picker Dialog */}
      <ModalDialog
        open={showRefPicker}
        onClose={() => setShowRefPicker(false)}
        closeLabel={isZh ? '关闭' : 'Close'}
        icon={<FolderOpen className="h-4 w-4 text-blue-400" />}
        title={isZh ? '选择角色 / 空白场地 / 道具参考图' : 'Select Character / Blank Scene / Prop References'}
        subtitle={
          isZh
            ? '仅作为本次布景生图的条件参考输入，不会与镜头独立存储目录（02_frames/）混用。'
            : 'Used strictly as conditioning inputs for staging generation (isolated from 02_frames/).'
        }
        panelClassName="flex max-h-[82vh] max-w-4xl flex-col"
        footer={
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-xs text-slate-400">
              {isZh
                ? `当前已选参考图：${refs.length} / ${MAX_REFS}`
                : `Selected inputs: ${refs.length} / ${MAX_REFS}`}
            </span>
            <button
              type="button"
              onClick={() => setShowRefPicker(false)}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500"
            >
              {isZh ? '完成' : 'Done'}
            </button>
          </div>
        }
      >
        <div className="border-b border-white/8 px-4 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              autoFocus
              value={refPickerSearch}
              onChange={(e) => setRefPickerSearch(e.target.value)}
              placeholder={isZh ? '搜索角色定妆、空白场地、道具或文件名…' : 'Search characters, blank scenes, props…'}
              className="w-full rounded-lg border border-white/10 bg-[#11141b] py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-3.5">
          {imageProjectAssets.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 py-12 text-center text-xs text-slate-400">
              {isZh ? '没有匹配的项目图片资产。' : 'No matching image assets found.'}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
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
                    disabled={!added && refs.length >= MAX_REFS}
                    onClick={() => handleToggleProjectAssetRef(asset)}
                    className={`group flex flex-col overflow-hidden rounded-lg border text-left transition disabled:opacity-45 ${
                      added
                        ? 'border-emerald-500 ring-1 ring-emerald-500/60'
                        : 'border-white/10 hover:border-blue-500/60'
                    }`}
                    style={{ background: 'var(--bg-card)' }}
                  >
                    <div className="relative aspect-video w-full overflow-hidden bg-black/30">
                      {url && (
                        <img
                          src={url}
                          alt={asset.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                        />
                      )}
                      {added && (
                        <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </div>
                    <div className="p-2">
                      <div className="truncate text-[11px] font-medium text-slate-100">
                        {asset.title}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-slate-500">
                        {asset.fileName}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </ModalDialog>

      {/* Fullscreen Lightbox */}
      {lightboxUrl && (
        <div
          className="dark-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-6xl overflow-hidden rounded-lg border border-white/15 bg-black"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxUrl}
              alt="Full preview"
              className="max-h-[88vh] w-auto object-contain"
            />
            <div className="absolute right-3 top-3 flex items-center gap-1.5">
              {boundRelPath && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await window.airDirector?.downloadAssetFile({
                      scope: 'project',
                      relPath: boundRelPath,
                      suggestedFileName: boundRelPath.split('/').pop(),
                    });
                    if (res?.saved) {
                      useAppStore.getState().setGlobalToast({
                        tone: 'ok',
                        text: isZh
                          ? `已保存到：${res.filePath ?? boundRelPath}`
                          : `Saved to: ${res.filePath ?? boundRelPath}`,
                      });
                    } else if (res?.error) {
                      useAppStore.getState().setGlobalToast({ tone: 'err', text: res.error });
                    }
                  }}
                  title={isZh ? '下载到本地' : 'Download'}
                  className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/75 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isZh ? '下载' : 'Download'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="rounded-lg border border-white/15 bg-black/75 p-1.5 text-white transition hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

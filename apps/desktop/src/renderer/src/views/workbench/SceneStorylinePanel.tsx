import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  ArrowRight,
  BookOpen,
  Bot,
  Camera,
  Check,
  Clock,
  Compass,
  Download,
  Eye,
  Film,
  Layers,
  Loader2,
  Maximize2,
  Pencil,
  PenTool,
  Quote,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Trees,
  Users,
  X,
} from 'lucide-react';
import {
  AGENT_CLI_PROVIDERS,
  buildBeatSketchRenderPrompt,
  buildChapterStorylinePrompt,
  buildStorylineBeatRefinePrompt,
  formatScriptBibleDocument,
  parseChapterStorylineOutput,
  parseStorylineBeatRefineOutput,
  sanitizeStorylineSvg,
  type AgentCliProvider,
  type ChapterRecord,
  type ChapterStorylineBeat,
  type ChapterStorylineDoc,
  type PresetId,
  type ShotRecord,
  type StorylineNeighborSceneSummary,
  type StorylineShotSummary,
  type WorkstationRecord,
} from '@airdirector/shared';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';
import { toThumbUrl } from '../../utils/mediaUrl';

type BeatBusyAction = 'frame1' | 'frame2' | 'refine';

interface SceneStorylinePanelProps {
  projectId: string;
  projectTitle: string;
  preset: PresetId;
  chapter: ChapterRecord | null;
  chapters: ChapterRecord[];
  displayCode: string;
  displayTitle: string;
  shots: ShotRecord[];
  isZh: boolean;
  onOpenShotEditor: (shotId: string, chapterId: string) => void;
  onChapterUpdated: (updated: ChapterRecord) => void;
}

function buildMediaUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string
): string | null {
  if (!relPath) return null;
  const encoded = relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  if (source === 'global_link') {
    return toThumbUrl(`airmedia://library/${encoded}`);
  }
  return toThumbUrl(`airmedia://project/${encodeURIComponent(projectId)}/${encoded}`);
}

function buildFullMediaUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string
): string | null {
  if (!relPath) return null;
  const encoded = relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  if (source === 'global_link') {
    return `airmedia://library/${encoded}`;
  }
  return `airmedia://project/${encodeURIComponent(projectId)}/${encoded}`;
}

/**
 * Legacy fallback: rasterizes a sanitized 16:9 SVG sketch into a PNG base64 payload
 * for older storyline beats created before fast GPU realistic sketches.
 */
export async function rasterizeSvgToBase64Png(
  safeSvg: string,
  width = 1280,
  height = 720
): Promise<string> {
  const normalizedSvg = safeSvg.replace(
    /<svg\b([^>]*)>/i,
    (_m, attrs: string) => `<svg ${attrs} width="${width}" height="${height}">`
  );
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalizedSvg)}`;

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('无法创建画布上下文以导出素描手稿 PNG'));
          return;
        }
        ctx.fillStyle = '#f8f6f0';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/png');
        resolve(dataUrl.replace(/^data:image\/png;base64,/i, ''));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    img.onerror = () => {
      reject(new Error('无法光栅化当前旧版素描手稿 SVG，请点击「重绘双图」重新生成'));
    };
    img.src = svgDataUrl;
  });
}

export function SceneStorylinePanel({
  projectId,
  projectTitle,
  preset,
  chapter,
  chapters,
  displayCode,
  displayTitle,
  shots,
  isZh,
  onOpenShotEditor,
  onChapterUpdated,
}: SceneStorylinePanelProps): React.JSX.Element {
  const defaultAgentId = useAppStore((s) => s.defaultAgentId);
  const promptSettings = useAppStore((s) => s.promptSettings);
  const globalTasks = useAppStore((s) => s.tasks);
  const storylineJobs = useAppStore((s) => s.storylineJobs);
  const storylineErrors = useAppStore((s) => s.storylineErrors);
  const storylineBeatRendering = useAppStore((s) => s.storylineBeatRendering);
  const setStorylineError = useAppStore((s) => s.setStorylineError);
  const setStorylineBeatRendering = useAppStore((s) => s.setStorylineBeatRendering);

  const chapterId = chapter?.id ?? '';
  const storedJob = chapterId ? (storylineJobs[chapterId] ?? null) : null;
  const activeRegistryTask = useMemo(() => {
    if (!chapterId) return null;
    const prefix = `storyline::${chapterId}::`;
    return (
      globalTasks.find(
        (t) =>
          t.kind === 'agent_cli' &&
          (t.status === 'queued' || t.status === 'running') &&
          ((storedJob && t.taskId === storedJob.runId) || t.taskId.startsWith(prefix))
      ) ?? null
    );
  }, [globalTasks, chapterId, storedJob]);

  const generating = Boolean(storedJob || activeRegistryTask);
  const activeRunId = storedJob?.runId ?? activeRegistryTask?.taskId ?? null;
  const errorText = chapterId ? (storylineErrors[chapterId] ?? null) : null;
  const setErrorText = (msg: string | null): void => {
    if (chapterId) setStorylineError(chapterId, msg);
  };

  const [selectedAgentId, setSelectedAgentId] = useState<AgentCliProvider>(
    storedJob?.agentId ?? defaultAgentId
  );
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [selectedWorkstationId, setSelectedWorkstationId] = useState('');
  const [directorNote, setDirectorNote] = useState('');

  // Per-beat active operation ('frame1' | 'frame2' | 'refine')
  const [beatActionByBeat, setBeatActionByBeat] = useState<Record<string, BeatBusyAction>>({});

  // Single-beat Agent CLI spatial blueprint + dual-frame refinement input state
  const [refiningBeatId, setRefiningBeatId] = useState<string | null>(null);
  const [refineInstruction, setRefineInstruction] = useState('');

  // Inline beat narrative edit state
  const [editingBeatId, setEditingBeatId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNarrative, setEditNarrative] = useState('');
  const [editDialogue, setEditDialogue] = useState('');
  const [savingBeat, setSavingBeat] = useState(false);

  // Lightbox preview for realistic story sketches
  const [lightbox, setLightbox] = useState<
    | { kind: 'svg'; svg: string; title: string; caption: string }
    | { kind: 'image'; url: string; relPath?: string; title: string; caption: string }
    | null
  >(null);

  useEffect(() => {
    setSelectedAgentId(storedJob?.agentId ?? defaultAgentId);
  }, [defaultAgentId, storedJob?.agentId]);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;
    let active = true;
    void bridge
      .listWorkstations()
      .then((list) => {
        if (!active) return;
        const enabled = list.filter((w) => w.enabled);
        setWorkstations(enabled);
        setSelectedWorkstationId((prev) => {
          if (prev && enabled.some((w) => w.id === prev)) return prev;
          return (enabled.find((w) => w.isDefault) ?? enabled[0])?.id ?? '';
        });
      })
      .catch(() => {
        if (!active) return;
        setWorkstations([]);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    setEditingBeatId(null);
    setRefiningBeatId(null);
    setRefineInstruction('');
  }, [chapter?.id]);

  const storyline: ChapterStorylineDoc | null = chapter?.storyline ?? null;

  const missingFrameTasks = useMemo(() => {
    if (!storyline) return [] as Array<{ beat: ChapterStorylineBeat; frameIndex: 1 | 2 }>;
    const items: Array<{ beat: ChapterStorylineBeat; frameIndex: 1 | 2 }> = [];
    for (const beat of storyline.beats) {
      if (!beat.sketchPngRelPath) items.push({ beat, frameIndex: 1 });
      if (!beat.sketch2PngRelPath) items.push({ beat, frameIndex: 2 });
    }
    return items;
  }, [storyline]);

  const shotByNumber = useMemo(() => {
    const map = new Map<number, ShotRecord>();
    shots.forEach((s, idx) => {
      map.set(s.shotNo, s);
      if (!map.has(idx + 1)) {
        map.set(idx + 1, s);
      }
    });
    return map;
  }, [shots]);

  const resolveWorkstationId = async (): Promise<string | null> => {
    if (selectedWorkstationId && workstations.some((w) => w.id === selectedWorkstationId)) {
      return selectedWorkstationId;
    }
    const bridge = window.airDirector;
    if (!bridge) return null;
    const enabled = (await bridge.listWorkstations().catch(() => [])).filter((w) => w.enabled);
    setWorkstations(enabled);
    const chosen = (enabled.find((w) => w.isDefault) ?? enabled[0])?.id ?? null;
    if (chosen) setSelectedWorkstationId(chosen);
    return chosen;
  };

  /**
   * Collects rich story + screenplay + spatial context for Agent CLI:
   * - Global Story Bible
   * - Linked script unit full text
   * - Neighboring script units' excerpts (story continuity before & after)
   * - Neighboring chapters' titles, continuity notes, synopsis & spatial blueprints
   */
  const gatherStoryContext = async (
    targetChapter: ChapterRecord
  ): Promise<{
    bibleExcerpt: string;
    scriptExcerpt: string;
    surroundingScriptExcerpt: string;
    neighborScenes: StorylineNeighborSceneSummary[];
  }> => {
    const bridge = window.airDirector;
    if (!bridge) {
      return {
        bibleExcerpt: '',
        scriptExcerpt: '',
        surroundingScriptExcerpt: '',
        neighborScenes: [],
      };
    }

    const scriptIndex = await bridge.getScriptIndex().catch(() => null);
    let bibleExcerpt = '';
    let scriptExcerpt = '';
    const surroundingParts: string[] = [];

    if (scriptIndex) {
      bibleExcerpt = formatScriptBibleDocument(scriptIndex.bible);
      const matchedIdx = scriptIndex.units.findIndex(
        (u) =>
          (targetChapter.sourceUnitId && u.id === targetChapter.sourceUnitId) ||
          (targetChapter.sourceUnitTitle &&
            (`${u.code} ${u.title}` === targetChapter.sourceUnitTitle ||
              u.title === targetChapter.sourceUnitTitle))
      );

      if (matchedIdx >= 0) {
        const matchedUnit = scriptIndex.units[matchedIdx]!;
        const content = await bridge.readScriptUnit(matchedUnit.id).catch(() => null);
        if (content) {
          scriptExcerpt =
            content.scriptText.trim() ||
            content.expandedText.trim() ||
            content.sourceText.trim();
        }
        const neighborUnitIndices: Array<{ idx: number; label: string }> = [];
        if (matchedIdx > 0) neighborUnitIndices.push({ idx: matchedIdx - 1, label: '前序章节' });
        if (matchedIdx < scriptIndex.units.length - 1) {
          neighborUnitIndices.push({ idx: matchedIdx + 1, label: '后续章节' });
        }
        for (const item of neighborUnitIndices) {
          const nu = scriptIndex.units[item.idx];
          if (!nu) continue;
          const nContent = await bridge.readScriptUnit(nu.id).catch(() => null);
          const nText =
            nContent?.scriptText.trim() ||
            nContent?.expandedText.trim() ||
            nContent?.sourceText.trim() ||
            '';
          if (nText) {
            surroundingParts.push(
              `[${item.label} · ${nu.code} ${nu.title}]\n${nText.slice(0, 1200)}`
            );
          }
        }
      }
    }

    const neighborScenes: StorylineNeighborSceneSummary[] = [];
    const chIdx = chapters.findIndex((c) => c.id === targetChapter.id);
    const pushNeighbor = (rel: 'prev' | 'next', c: ChapterRecord | undefined): void => {
      if (!c) return;
      const layoutHint = c.storyline?.beats
        .map((b) =>
          [b.sceneLayout, b.interiorFurnishings, b.exteriorLandscape].filter(Boolean).join(' / ')
        )
        .filter(Boolean)
        .slice(0, 2)
        .join('；');
      neighborScenes.push({
        relation: rel,
        code: c.code,
        title: c.title,
        continuityNote: c.continuityNote || undefined,
        synopsis: c.storyline?.synopsis || undefined,
        layoutHint: layoutHint || undefined,
      });
    };
    if (chIdx > 0) pushNeighbor('prev', chapters[chIdx - 1]);
    if (chIdx >= 0 && chIdx < chapters.length - 1) pushNeighbor('next', chapters[chIdx + 1]);

    return {
      bibleExcerpt,
      scriptExcerpt,
      surroundingScriptExcerpt: surroundingParts.join('\n\n'),
      neighborScenes,
    };
  };

  const persistBeatPatch = async (
    targetChapterId: string,
    fallbackDoc: ChapterStorylineDoc,
    beatId: string,
    patch: Partial<ChapterStorylineBeat>
  ): Promise<ChapterStorylineDoc | null> => {
    const bridge = window.airDirector;
    if (!bridge) return null;
    const latestChapter =
      useAppStore.getState().chapters.find((c) => c.id === targetChapterId) ?? chapter;
    const latestDoc = latestChapter?.storyline ?? fallbackDoc;
    if (!latestDoc || !latestDoc.beats.some((b) => b.id === beatId)) {
      return null;
    }

    const nextDoc: ChapterStorylineDoc = {
      ...latestDoc,
      beats: latestDoc.beats.map((b) => (b.id === beatId ? { ...b, ...patch } : b)),
    };
    const updated = await bridge.updateChapterStoryline(targetChapterId, nextDoc);
    if (updated) {
      const curState = useAppStore.getState();
      curState.setChapters(curState.chapters.map((c) => (c.id === updated.id ? updated : c)));
    }
    return nextDoc;
  };

  /**
   * Rapidly renders one realistic 16:9 story sketch frame (720p fastMode, 4 steps) via Tela H3-Image.
   * For Frame 2, automatically anchors on Frame 1 (`sketchPngRelPath`) as 图1 when available for
   * rock-solid architectural, furnishing, character, and drawing-style continuity.
   */
  const renderBeatFrameSketch = async (params: {
    targetChapterId: string;
    targetChapterCode: string;
    targetDisplayCode: string;
    targetDisplayTitle: string;
    doc: ChapterStorylineDoc;
    beat: ChapterStorylineBeat;
    frameIndex: 1 | 2;
    workstationId: string;
    frame1RelPathOverride?: string | null;
    silentToast?: boolean;
  }): Promise<string | null> => {
    const bridge = window.airDirector;
    if (!bridge) return null;
    const {
      targetChapterId,
      targetChapterCode,
      targetDisplayCode,
      targetDisplayTitle,
      doc,
      beat,
      frameIndex,
      workstationId,
      frame1RelPathOverride,
      silentToast,
    } = params;

    const key = `${targetChapterId}::${beat.id}`;
    if (useAppStore.getState().storylineBeatRendering[key]) return null;

    setStorylineBeatRendering(targetChapterId, beat.id, true);
    setBeatActionByBeat((prev) => ({
      ...prev,
      [beat.id]: frameIndex === 1 ? 'frame1' : 'frame2',
    }));

    try {
      const anchorFrame1RelPath =
        frameIndex === 2
          ? (frame1RelPathOverride ?? beat.sketchPngRelPath ?? null)
          : null;
      const hasFrame1Reference = Boolean(anchorFrame1RelPath);

      const latestPromptSettings = useAppStore.getState().promptSettings;
      const sketchSpec = buildBeatSketchRenderPrompt({
        chapterTitle: targetDisplayTitle,
        storyline: doc,
        beat,
        frameIndex,
        hasFrame1Reference,
        options: {
          promptSettings: latestPromptSettings,
          videoType: preset,
        },
      });

      const jobId = `sl-sketch-f${frameIndex}::${targetChapterId}::${beat.id}::${Date.now().toString(36)}`;
      const res = await bridge.generateAssetImg2Img({
        jobId,
        scope: 'project',
        workstationId,
        engine: 'tela',
        category: 'concept_drafts',
        storageTarget: 'story_sketches',
        prompt: sketchSpec.prompt,
        negativePrompt: sketchSpec.negativePrompt,
        references: anchorFrame1RelPath
          ? [{ kind: 'project', relPath: anchorFrame1RelPath }]
          : [],
        aspectRatio: '16:9',
        upscale4k: false,
        fastMode: true,
        steps: 4,
        title: `${targetDisplayCode} 写实素描 ${String(beat.beatNo).padStart(2, '0')}-${frameIndex} · ${beat.title}`,
        tags: [
          '故事素描',
          '写实素描',
          frameIndex === 1 ? '起幅' : '推进',
          targetDisplayCode.toLowerCase(),
        ],
        conceptMeta: {
          conceptRole: 'scene_sketch',
          conceptKey: `${targetChapterCode}_beat_${beat.beatNo}_f${frameIndex}`,
        },
      });

      await persistBeatPatch(
        targetChapterId,
        doc,
        beat.id,
        frameIndex === 1
          ? { sketchPngRelPath: res.relPath, sketchSvg: '' }
          : { sketch2PngRelPath: res.relPath }
      );

      if (!silentToast) {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已快速绘制节拍 ${String(beat.beatNo).padStart(2, '0')}「${beat.title}」图${frameIndex}写实素描。`
            : `Rendered realistic sketch frame ${frameIndex} for beat ${beat.beatNo}.`,
        });
      }
      return res.relPath;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      useAppStore.getState().setStorylineError(targetChapterId, msg);
      if (!silentToast) {
        useAppStore.getState().setGlobalToast({
          tone: 'err',
          text: isZh
            ? `节拍 ${String(beat.beatNo).padStart(2, '0')} 图${frameIndex}绘制失败：${msg}`
            : `Sketch frame ${frameIndex} failed for beat ${beat.beatNo}: ${msg}`,
        });
      }
      return null;
    } finally {
      useAppStore.getState().setStorylineBeatRendering(targetChapterId, beat.id, false);
      setBeatActionByBeat((prev) => {
        const next = { ...prev };
        delete next[beat.id];
        return next;
      });
    }
  };

  /**
   * Sequentially renders both Frame 1 (起幅) and Frame 2 (推进, anchored on Frame 1) for a beat.
   */
  const renderBeatDualSketches = async (params: {
    targetChapterId: string;
    targetChapterCode: string;
    targetDisplayCode: string;
    targetDisplayTitle: string;
    doc: ChapterStorylineDoc;
    beat: ChapterStorylineBeat;
    workstationId: string;
    silentToast?: boolean;
  }): Promise<number> => {
    let rendered = 0;
    const f1Path = await renderBeatFrameSketch({
      ...params,
      frameIndex: 1,
      silentToast: true,
    });
    if (f1Path) rendered += 1;

    const latestChapter = useAppStore
      .getState()
      .chapters.find((c) => c.id === params.targetChapterId);
    const latestDoc = latestChapter?.storyline;
    const latestBeat = latestDoc?.beats.find((b) => b.id === params.beat.id);
    if (!latestDoc || !latestBeat) return rendered;

    const f2Path = await renderBeatFrameSketch({
      ...params,
      doc: latestDoc,
      beat: latestBeat,
      frameIndex: 2,
      frame1RelPathOverride: f1Path ?? latestBeat.sketchPngRelPath,
      silentToast: true,
    });
    if (f2Path) rendered += 1;

    if (!params.silentToast && rendered > 0) {
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已完成节拍 ${String(params.beat.beatNo).padStart(2, '0')}「${params.beat.title}」双图写实素描（${rendered}/2）。`
          : `Rendered dual realistic sketches (${rendered}/2) for beat ${params.beat.beatNo}.`,
      });
    }
    return rendered;
  };

  /**
   * Sequentially queues fast dual-frame realistic sketch rendering across beats or missing frame slots.
   */
  const renderFrameTasksQueue = async (params: {
    targetChapterId: string;
    targetChapterCode: string;
    targetDisplayCode: string;
    targetDisplayTitle: string;
    tasks: Array<{ beatId: string; frameIndex: 1 | 2 }>;
    workstationId: string;
  }): Promise<void> => {
    let successCount = 0;
    for (const item of params.tasks) {
      const latestChapter = useAppStore
        .getState()
        .chapters.find((c) => c.id === params.targetChapterId);
      const latestDoc = latestChapter?.storyline;
      const latestBeat = latestDoc?.beats.find((b) => b.id === item.beatId);
      if (!latestDoc || !latestBeat) break;

      const relPath = await renderBeatFrameSketch({
        targetChapterId: params.targetChapterId,
        targetChapterCode: params.targetChapterCode,
        targetDisplayCode: params.targetDisplayCode,
        targetDisplayTitle: params.targetDisplayTitle,
        doc: latestDoc,
        beat: latestBeat,
        frameIndex: item.frameIndex,
        workstationId: params.workstationId,
        silentToast: true,
      });
      if (relPath) successCount += 1;
    }

    if (successCount > 0) {
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已完成「${params.targetDisplayTitle}」${successCount}/${params.tasks.length} 张故事写实素描绘制。`
          : `Rendered ${successCount}/${params.tasks.length} realistic story sketches for "${params.targetDisplayTitle}".`,
      });
    }
  };

  const handleRenderMissingSketches = async (): Promise<void> => {
    if (!chapter || !storyline || missingFrameTasks.length === 0) return;
    const wsId = await resolveWorkstationId();
    if (!wsId) {
      setErrorText(
        isZh
          ? '未找到可用的算力节点，请先在「设置 → 工作站」中启用算力节点。'
          : 'No enabled GPU workstation found. Enable one in Settings → Workstations.'
      );
      return;
    }
    setErrorText(null);
    useAppStore.getState().setGlobalToast({
      tone: 'ok',
      text: isZh
        ? `正在快速队列补绘 ${missingFrameTasks.length} 张缺失的故事写实素描…`
        : `Queueing ${missingFrameTasks.length} missing realistic story sketches...`,
    });
    void renderFrameTasksQueue({
      targetChapterId: chapter.id,
      targetChapterCode: chapter.code,
      targetDisplayCode: displayCode,
      targetDisplayTitle: displayTitle,
      tasks: missingFrameTasks.map((t) => ({ beatId: t.beat.id, frameIndex: t.frameIndex })),
      workstationId: wsId,
    });
  };

  const handleGenerateStoryline = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;

    const targetChapterId = chapter.id;
    const targetChapterCode = chapter.code;
    const targetDisplayCode = displayCode;
    const targetDisplayTitle = displayTitle;
    const targetAgentId = selectedAgentId;

    if (generating && activeRunId) {
      await Promise.allSettled([
        bridge.cancelAgentCliRun(activeRunId),
        bridge.cancelTask(activeRunId),
      ]);
      useAppStore.getState().setStorylineJob(targetChapterId, null);
      return;
    }

    const runId = `storyline::${targetChapterId}::${Date.now().toString(36)}`;
    const store = useAppStore.getState();
    store.setStorylineError(targetChapterId, null);
    store.setStorylineJob(targetChapterId, {
      runId,
      agentId: targetAgentId,
      chapterId: targetChapterId,
      displayCode: targetDisplayCode,
      displayTitle: targetDisplayTitle,
      startedAt: Date.now(),
    });

    try {
      const ctx = await gatherStoryContext(chapter);

      const shotSummaries: StorylineShotSummary[] = shots.map((s, idx) => {
        const shotNo = s.shotNo || idx + 1;
        const brief = s.brief;
        return {
          shotNo,
          title: s.title ?? `Shot ${String(shotNo).padStart(3, '0')}`,
          framing: brief?.framing,
          cameraMove: brief?.cameraMove,
          durationSec: brief?.durationSec,
          prompt: brief?.prompt,
          dialogue: brief?.dialogue,
          characterNames: brief?.characterNames,
          locationName: brief?.locationName,
        };
      });

      const prompt = buildChapterStorylinePrompt({
        projectTitle,
        preset,
        chapterCode: targetDisplayCode,
        chapterTitle: targetDisplayTitle,
        continuityNote: chapter.continuityNote,
        scriptExcerpt: ctx.scriptExcerpt,
        surroundingScriptExcerpt: ctx.surroundingScriptExcerpt,
        bibleExcerpt: ctx.bibleExcerpt,
        neighborScenes: ctx.neighborScenes,
        shots: shotSummaries,
        directorInstruction: directorNote,
        options: {
          promptSettings,
          videoType: preset,
          agentId: targetAgentId,
        },
      });

      const res = await bridge.runAgentCliTask({
        runId,
        agentId: targetAgentId,
        prompt,
        timeoutSec: 180,
      });

      const latestStore = useAppStore.getState();
      const jobStillActive = latestStore.storylineJobs[targetChapterId]?.runId === runId;
      if (res.cancelled || !jobStillActive) return;

      if (!res.ok) {
        throw new Error(
          res.error ||
            res.stderr?.trim() ||
            (isZh
              ? '智能体生成故事与空间蓝图失败，请检查「设置 → 智能体设置」中的默认 Agent 配置。'
              : 'Agent CLI failed to generate storyline blueprint. Check Settings → Agents.')
        );
      }

      const parsedDoc = parseChapterStorylineOutput(res.stdout, {
        agentId: targetAgentId,
        fallbackHeadline: `${targetDisplayCode} · ${targetDisplayTitle}`,
      });

      const updated = await bridge.updateChapterStoryline(targetChapterId, parsedDoc);
      if (updated) {
        const curState = useAppStore.getState();
        curState.setChapters(curState.chapters.map((c) => (c.id === updated.id ? updated : c)));
      }

      const curState = useAppStore.getState();
      if (curState.storylineJobs[targetChapterId]?.runId === runId) {
        curState.setStorylineJob(targetChapterId, null);
      }

      const wsId = await resolveWorkstationId();
      if (wsId) {
        const allTasks: Array<{ beatId: string; frameIndex: 1 | 2 }> = [];
        for (const beat of parsedDoc.beats) {
          allTasks.push({ beatId: beat.id, frameIndex: 1 });
          allTasks.push({ beatId: beat.id, frameIndex: 2 });
        }
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已通过 ${targetAgentId} 完成「${targetDisplayTitle}」蓝图（${parsedDoc.beats.length} 拍 × 2 图），正在快速绘制 ${allTasks.length} 张写实素描…`
            : `Generated ${parsedDoc.beats.length} beat blueprints via ${targetAgentId}. Rapidly rendering ${allTasks.length} realistic sketches...`,
        });
        void renderFrameTasksQueue({
          targetChapterId,
          targetChapterCode,
          targetDisplayCode,
          targetDisplayTitle,
          tasks: allTasks,
          workstationId: wsId,
        });
      } else {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已完成「${targetDisplayTitle}」故事与双图蓝图（共 ${parsedDoc.beats.length} 拍）。启用算力节点后可一键快速绘制写实素描。`
            : `Generated ${parsedDoc.beats.length} beat blueprints. Enable a workstation in Settings to render sketches.`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      useAppStore.getState().setStorylineError(targetChapterId, msg);
      useAppStore.getState().setGlobalToast({
        tone: 'err',
        text: isZh ? `故事与素描蓝图生成失败：${msg}` : `Storyline blueprint generation failed: ${msg}`,
      });
    } finally {
      const curState = useAppStore.getState();
      if (curState.storylineJobs[targetChapterId]?.runId === runId) {
        curState.setStorylineJob(targetChapterId, null);
      }
    }
  };

  const handleDirectRenderSingleFrame = async (
    beat: ChapterStorylineBeat,
    frameIndex: 1 | 2
  ): Promise<void> => {
    if (!chapter || !storyline) return;
    const wsId = await resolveWorkstationId();
    if (!wsId) {
      setErrorText(
        isZh
          ? '未找到可用的算力节点，请先在「设置 → 工作站」中启用算力节点。'
          : 'No enabled GPU workstation found. Enable one in Settings → Workstations.'
      );
      return;
    }
    setStorylineError(chapter.id, null);
    await renderBeatFrameSketch({
      targetChapterId: chapter.id,
      targetChapterCode: chapter.code,
      targetDisplayCode: displayCode,
      targetDisplayTitle: displayTitle,
      doc: storyline,
      beat,
      frameIndex,
      workstationId: wsId,
    });
  };

  const handleDirectRenderDualFrames = async (beat: ChapterStorylineBeat): Promise<void> => {
    if (!chapter || !storyline) return;
    const wsId = await resolveWorkstationId();
    if (!wsId) {
      setErrorText(
        isZh
          ? '未找到可用的算力节点，请先在「设置 → 工作站」中启用算力节点。'
          : 'No enabled GPU workstation found. Enable one in Settings → Workstations.'
      );
      return;
    }
    setStorylineError(chapter.id, null);
    await renderBeatDualSketches({
      targetChapterId: chapter.id,
      targetChapterCode: chapter.code,
      targetDisplayCode: displayCode,
      targetDisplayTitle: displayTitle,
      doc: storyline,
      beat,
      workstationId: wsId,
    });
  };

  /**
   * Single-beat Agent CLI spatial blueprint + dual-frame refinement followed by fast dual-frame re-render.
   */
  const handleRefineBeatSketch = async (
    beat: ChapterStorylineBeat,
    beatIndex: number
  ): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || !storyline) return;
    const key = `${chapter.id}::${beat.id}`;
    if (useAppStore.getState().storylineBeatRendering[key]) return;

    const targetChapterId = chapter.id;
    const targetChapterCode = chapter.code;
    const targetDisplayCode = displayCode;
    const targetDisplayTitle = displayTitle;

    setStorylineError(targetChapterId, null);
    setStorylineBeatRendering(targetChapterId, beat.id, true);
    setBeatActionByBeat((prev) => ({ ...prev, [beat.id]: 'refine' }));

    let refinedDoc: ChapterStorylineDoc | null = null;
    let refinedBeat: ChapterStorylineBeat | null = null;

    try {
      const ctx = await gatherStoryContext(chapter);
      const prompt = buildStorylineBeatRefinePrompt({
        projectTitle,
        preset,
        chapterCode: targetDisplayCode,
        chapterTitle: targetDisplayTitle,
        storyline,
        beatIndex,
        bibleExcerpt: ctx.bibleExcerpt,
        scriptExcerpt: ctx.scriptExcerpt,
        adjustmentInstruction: refineInstruction,
        options: {
          promptSettings,
          videoType: preset,
          agentId: selectedAgentId,
        },
      });

      const runId = `sl-refine::${targetChapterId}::${beat.id}::${Date.now().toString(36)}`;
      const res = await bridge.runAgentCliTask({
        runId,
        agentId: selectedAgentId,
        prompt,
        timeoutSec: 150,
      });
      if (res.cancelled) return;
      if (!res.ok) {
        throw new Error(
          res.error ||
            res.stderr?.trim() ||
            (isZh ? '单拍空间蓝图精修失败' : 'Single-beat spatial refinement failed')
        );
      }

      const patch = parseStorylineBeatRefineOutput(res.stdout);
      const updatedDoc = await persistBeatPatch(targetChapterId, storyline, beat.id, {
        ...(patch.sceneLayout ? { sceneLayout: patch.sceneLayout } : {}),
        ...(patch.interiorFurnishings ? { interiorFurnishings: patch.interiorFurnishings } : {}),
        ...(patch.exteriorLandscape ? { exteriorLandscape: patch.exteriorLandscape } : {}),
        ...(patch.characterBlocking ? { characterBlocking: patch.characterBlocking } : {}),
        ...(patch.perspectiveSpec ? { perspectiveSpec: patch.perspectiveSpec } : {}),
        ...(patch.cameraViewpoint ? { cameraViewpoint: patch.cameraViewpoint } : {}),
        ...(patch.visualDirection ? { visualDirection: patch.visualDirection } : {}),
        ...(patch.illustrationPrompt ? { illustrationPrompt: patch.illustrationPrompt } : {}),
        ...(patch.illustrationPrompt2 ? { illustrationPrompt2: patch.illustrationPrompt2 } : {}),
        ...(patch.imageCaption ? { imageCaption: patch.imageCaption } : {}),
        ...(patch.imageCaption2 ? { imageCaption2: patch.imageCaption2 } : {}),
      });

      refinedDoc = updatedDoc;
      refinedBeat = updatedDoc?.beats.find((b) => b.id === beat.id) ?? null;

      setRefiningBeatId(null);
      setRefineInstruction('');
    } catch (err) {
      useAppStore
        .getState()
        .setStorylineError(targetChapterId, err instanceof Error ? err.message : String(err));
      return;
    } finally {
      useAppStore.getState().setStorylineBeatRendering(targetChapterId, beat.id, false);
      setBeatActionByBeat((prev) => {
        const next = { ...prev };
        delete next[beat.id];
        return next;
      });
    }

    if (refinedDoc && refinedBeat) {
      const wsId = await resolveWorkstationId();
      if (wsId) {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已更新节拍 ${String(beat.beatNo).padStart(2, '0')} 空间蓝图，正在快速重绘双图写实素描…`
            : `Updated beat ${beat.beatNo} spatial blueprint. Rapidly re-rendering dual sketches...`,
        });
        await renderBeatDualSketches({
          targetChapterId,
          targetChapterCode,
          targetDisplayCode,
          targetDisplayTitle,
          doc: refinedDoc,
          beat: refinedBeat,
          workstationId: wsId,
        });
      } else {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已更新节拍 ${String(beat.beatNo).padStart(2, '0')} 的空间蓝图（启用算力节点后可重绘双图素描）。`
            : `Updated spatial blueprint for beat ${beat.beatNo}.`,
        });
      }
    }
  };

  const handleStartEditBeat = (beat: ChapterStorylineBeat): void => {
    setEditingBeatId(beat.id);
    setEditTitle(beat.title);
    setEditNarrative(beat.narrative);
    setEditDialogue(beat.keyDialogue);
  };

  const handleSaveBeatEdit = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || !storyline || !editingBeatId || savingBeat) return;
    if (!editNarrative.trim()) return;
    setSavingBeat(true);
    try {
      const nextDoc: ChapterStorylineDoc = {
        ...storyline,
        beats: storyline.beats.map((b) =>
          b.id === editingBeatId
            ? {
                ...b,
                title: editTitle.trim() || b.title,
                narrative: editNarrative.trim(),
                keyDialogue: editDialogue.trim(),
              }
            : b
        ),
      };
      const updated = await bridge.updateChapterStoryline(chapter.id, nextDoc);
      if (updated) onChapterUpdated(updated);
      setEditingBeatId(null);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingBeat(false);
    }
  };

  const handleDeleteBeatSketchFrame = async (
    beat: ChapterStorylineBeat,
    frameIndex: 1 | 2
  ): Promise<void> => {
    if (!chapter || !storyline) return;
    const confirmed = window.confirm(
      isZh
        ? `确定删除节拍 ${String(beat.beatNo).padStart(2, '0')}「${beat.title}」的图${frameIndex}写实素描？将同时删除素描记录与本地图片文件。`
        : `Delete Frame ${frameIndex} sketch for beat ${beat.beatNo} "${beat.title}"? This removes both the record and the image file.`
    );
    if (!confirmed) return;

    try {
      await persistBeatPatch(
        chapter.id,
        storyline,
        beat.id,
        frameIndex === 1
          ? { sketchPngRelPath: null, sketchSvg: '' }
          : { sketch2PngRelPath: null }
      );
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已删除节拍 ${String(beat.beatNo).padStart(2, '0')} 图${frameIndex}写实素描及文件。`
          : `Deleted Frame ${frameIndex} sketch record and file for beat ${beat.beatNo}.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearStoryline = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;
    const sketchFileCount = (storyline?.beats ?? []).reduce(
      (sum, b) => sum + (b.sketchPngRelPath ? 1 : 0) + (b.sketch2PngRelPath ? 1 : 0),
      0
    );
    const confirmed = window.confirm(
      isZh
        ? `确定删除「${displayCode} · ${displayTitle}」的整个故事？${sketchFileCount > 0 ? `将同时永久删除关联的 ${sketchFileCount} 张场景素描记录与本地文件。` : '将清空当前场景的故事内容。'}`
        : `Delete the storyline for "${displayCode} · ${displayTitle}"?${sketchFileCount > 0 ? ` This will also permanently delete ${sketchFileCount} associated sketch record(s) and file(s).` : ''}`
    );
    if (!confirmed) return;

    try {
      const updated = await bridge.updateChapterStoryline(chapter.id, null);
      if (updated) onChapterUpdated(updated);
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已删除「${displayTitle}」故事及关联场景素描文件。`
          : `Deleted storyline and associated sketch files for "${displayTitle}".`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  if (!chapter) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-xs text-slate-400">
        <BookOpen className="mb-3 h-8 w-8 text-slate-600" />
        <p>
          {isZh
            ? '请先在左侧选择或创建一个场景，再结合故事与剧本快速生成每镜双图的故事写实素描。'
            : 'Select or create a scene on the left to generate dual-frame realistic story sketches.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
      {/* Storyline Generation Control Strip */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="w-36 shrink-0">
            <SelectMenu
              value={selectedAgentId}
              onChange={(v) => setSelectedAgentId(v as AgentCliProvider)}
              options={AGENT_CLI_PROVIDERS.map((id) => ({
                value: id,
                label:
                  id === 'dsh'
                    ? 'DeepSeek (dsh)'
                    : id === 'antigravity'
                      ? 'Antigravity'
                      : 'Codex',
              }))}
              ariaLabel={isZh ? '选择 Agent CLI' : 'Select Agent CLI'}
              triggerClassName="w-full justify-between rounded-md border border-white/10 bg-[#12161f] px-2.5 py-1 text-[11px] text-slate-200 hover:border-blue-500/45"
            />
          </div>
          {workstations.length > 0 && (
            <div className="w-36 shrink-0">
              <SelectMenu
                value={selectedWorkstationId}
                onChange={setSelectedWorkstationId}
                options={workstations.map((w) => ({
                  value: w.id,
                  label: w.name,
                }))}
                ariaLabel={isZh ? '选择绘图算力节点' : 'Select GPU workstation'}
                triggerClassName="w-full justify-between rounded-md border border-white/10 bg-[#12161f] px-2.5 py-1 text-[11px] text-slate-200 hover:border-blue-500/45"
              />
            </div>
          )}
          <input
            type="text"
            value={directorNote}
            onChange={(e) => setDirectorNote(e.target.value)}
            placeholder={
              isZh
                ? '可选：补充布局、视角、人物位置、室内陈设、外部景观或双图推进要求…'
                : 'Optional: layout, viewpoint, blocking, furnishings, exterior landscape, 2-frame pacing notes...'
            }
            className="min-w-[200px] flex-1 rounded-md border border-white/10 bg-[#11151e] px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-blue-500/50"
          />
        </div>

        {(storyline || generating) && (
          <div className="flex shrink-0 items-center gap-2">
            {storyline && !generating && missingFrameTasks.length > 0 && (
              <button
                type="button"
                onClick={() => void handleRenderMissingSketches()}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-200 transition hover:bg-blue-500/25"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {isZh
                    ? `补绘素描 (${missingFrameTasks.length})`
                    : `Render Missing (${missingFrameTasks.length})`}
                </span>
              </button>
            )}

            {storyline && !generating && (
              <button
                type="button"
                onClick={() => void handleClearStoryline()}
                title={isZh ? '清空当前场景故事手稿' : 'Clear storyline'}
                className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1f2b] px-2 py-1 text-[11px] text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleGenerateStoryline()}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-[11px] font-medium transition ${
                generating
                  ? 'border border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                  : 'bg-blue-600 text-white hover:bg-blue-500'
              }`}
            >
              {generating ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  <span>{isZh ? '停止生成' : 'Stop'}</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{isZh ? '重新生成故事与双图素描' : 'Regenerate Story & Sketches'}</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {errorText && (
          <div className="flex items-start justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorText}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorText(null)}
              className="shrink-0 text-rose-300/70 hover:text-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {generating && (
          <div className="flex items-center gap-3 rounded-lg border border-blue-500/35 bg-blue-500/10 px-4 py-3 text-xs text-blue-100">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-400" />
            <div className="space-y-0.5">
              <div className="font-medium">
                {isZh
                  ? `正在通过 ${selectedAgentId} 解析「${displayCode} · ${displayTitle}」故事蓝图与双图分镜…`
                  : `Analyzing story blueprint & dual-frame sketches for "${displayTitle}" via ${selectedAgentId}...`}
              </div>
              <div className="text-[11px] text-blue-300/80">
                {isZh
                  ? '深度研读故事与剧本上下文，合理规划空间布局、视角机位、人物位置、室内陈设、外部景观与透视关系，完成后将通过快速出图自动绘制每镜两张连贯写实素描。'
                  : 'Planning layout, viewpoint, blocking, furnishings, exterior landscape, and perspective, then rapidly rendering two realistic sketches per beat.'}
              </div>
            </div>
          </div>
        )}

        {!storyline ? (
          <div
            className="flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center"
            style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
          >
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/12 text-blue-400">
              <PenTool className="h-6 w-6" />
            </span>
            <h3 className="text-sm font-semibold text-slate-100">
              {isZh
                ? `为「${displayCode} · ${displayTitle}」生成故事写实素描（每镜双图）`
                : `Generate Dual Realistic Story Sketches for "${displayTitle}"`}
            </h3>
            <p className="mt-2 max-w-lg text-xs leading-relaxed text-slate-400">
              {isZh
                ? `由 Agent CLI 深度理解当前剧情${chapter.sourceUnitTitle ? `（关联《${chapter.sourceUnitTitle}》）` : ''}与前后场景上下文，合理规划空间布局、视角、人物位置、室内陈设、外部景观与透视关系，通过快速出图为每个镜头/节拍生成两张连贯写实素描（起幅 + 推进），将整个故事讲清楚。`
                : `Uses Agent CLI to understand full story and screenplay context, then rapidly renders two sequential realistic sketches (opening + progression) per shot/beat to tell the entire story clearly.`}
            </p>
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerateStoryline()}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-blue-500 disabled:opacity-50"
            >
              <PenTool className="h-4 w-4" />
              <span>{isZh ? '一键生成故事与双图素描' : 'Generate Story & Dual Sketches'}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            {/* Hero Treatment Card */}
            <article
              className="overflow-hidden rounded-lg border p-3.5 space-y-3"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono rounded bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-300">
                      {displayCode}
                    </span>
                    <span className="rounded bg-white/6 px-2 py-0.5 text-[10px] text-slate-300">
                      {isZh
                        ? `${storyline.beats.length} 拍 · 共 ${storyline.beats.length * 2} 张写实素描 · ${shots.length} 个镜头`
                        : `${storyline.beats.length} beats · ${storyline.beats.length * 2} sketches · ${shots.length} shots`}
                    </span>
                    {storyline.generatedByAgent && (
                      <span className="inline-flex items-center gap-1 rounded bg-white/6 px-2 py-0.5 text-[10px] text-slate-400">
                        <Bot className="h-3 w-3 text-blue-400" />
                        <span>{storyline.generatedByAgent}</span>
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg font-semibold tracking-tight text-slate-100">
                    {storyline.headline}
                  </h2>
                </div>
              </div>

              {storyline.synopsis && (
                <p className="text-xs leading-relaxed text-slate-300">{storyline.synopsis}</p>
              )}

              {/* Mood Arc Strip */}
              {storyline.moodArc.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                    {isZh ? '情绪弧光' : 'Mood Arc'}
                  </span>
                  {storyline.moodArc.map((step, i) => (
                    <div key={`${step}-${i}`} className="flex items-center gap-1.5">
                      <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-2.5 py-0.5 text-[11px] text-blue-200">
                        {step}
                      </span>
                      {i < storyline.moodArc.length - 1 && (
                        <ArrowRight className="h-3 w-3 text-slate-600" />
                      )}
                    </div>
                  ))}
                </div>
              )}

              {storyline.visualTone && (
                <div className="flex items-start gap-2 rounded-lg border border-white/8 bg-[#0e121a] px-3.5 py-2.5 text-[11px] text-slate-300">
                  <Camera className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <div>
                    <span className="font-medium text-slate-200">
                      {isZh ? '空间与光影基调：' : 'Spatial & Lighting Tone: '}
                    </span>
                    <span className="text-slate-400">{storyline.visualTone}</span>
                  </div>
                </div>
              )}
            </article>

            {/* Dual-Frame Realistic Story Sketch Beats */}
            <div className="space-y-5">
              {storyline.beats.map((beat, idx) => {
                const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
                const frame1ThumbUrl = buildMediaUrl(beat.sketchPngRelPath, 'local', projectId);
                const frame1FullUrl = buildFullMediaUrl(beat.sketchPngRelPath, 'local', projectId);
                const frame2ThumbUrl = buildMediaUrl(beat.sketch2PngRelPath, 'local', projectId);
                const frame2FullUrl = buildFullMediaUrl(beat.sketch2PngRelPath, 'local', projectId);

                const activeFrame1Task = globalTasks.some(
                  (t) =>
                    t.kind === 'asset_image' &&
                    (t.status === 'queued' || t.status === 'running') &&
                    t.taskId.startsWith(`sl-sketch-f1::${chapterId}::${beat.id}::`)
                );
                const activeFrame2Task = globalTasks.some(
                  (t) =>
                    t.kind === 'asset_image' &&
                    (t.status === 'queued' || t.status === 'running') &&
                    t.taskId.startsWith(`sl-sketch-f2::${chapterId}::${beat.id}::`)
                );
                const activeRefineTask = globalTasks.some(
                  (t) =>
                    t.kind === 'agent_cli' &&
                    (t.status === 'queued' || t.status === 'running') &&
                    t.taskId.startsWith(`sl-refine::${chapterId}::${beat.id}::`)
                );

                const busyAction = beatActionByBeat[beat.id];
                const isBusy =
                  Boolean(storylineBeatRendering[`${chapterId}::${beat.id}`]) ||
                  activeFrame1Task ||
                  activeFrame2Task ||
                  activeRefineTask;
                const isFrame1Busy = busyAction === 'frame1' || activeFrame1Task;
                const isFrame2Busy = busyAction === 'frame2' || activeFrame2Task;
                const isRefiningBusy = busyAction === 'refine' || activeRefineTask;

                const isEditing = editingBeatId === beat.id;
                const isRefining = refiningBeatId === beat.id;
                const hasSpatialSpecs = Boolean(
                  beat.sceneLayout ||
                    beat.interiorFurnishings ||
                    beat.exteriorLandscape ||
                    beat.characterBlocking ||
                    beat.perspectiveSpec ||
                    beat.cameraViewpoint
                );

                return (
                  <article
                    key={beat.id}
                    className="overflow-hidden rounded-lg border transition hover:border-blue-500/35"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-12">
                      {/* Dual 16:9 Realistic Story Sketches Column (Frame 1 + Frame 2) */}
                      <div className="flex flex-col justify-between gap-2.5 border-b border-white/8 bg-[#0b0f17] p-3 lg:col-span-5 lg:border-b-0 lg:border-r">
                        <div className="space-y-2.5">
                          {/* Frame 1: Opening / Establishing Realistic Sketch */}
                          <div className="overflow-hidden rounded-lg border border-white/10 bg-[#111622]">
                            <div className="relative aspect-video w-full overflow-hidden bg-[#111622]">
                              {frame1ThumbUrl ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    frame1FullUrl &&
                                    setLightbox({
                                      kind: 'image',
                                      url: frame1FullUrl,
                                      relPath: beat.sketchPngRelPath ?? undefined,
                                      title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（图1 · 起幅写实素描）`,
                                      caption:
                                        beat.imageCaption ||
                                        beat.cameraViewpoint ||
                                        beat.perspectiveSpec,
                                    })
                                  }
                                  className="group relative block h-full w-full overflow-hidden bg-[#f8f6f0] text-left"
                                  title={isZh ? '点击放大检视图1写实素描' : 'Click to inspect Frame 1'}
                                >
                                  <img
                                    src={frame1ThumbUrl}
                                    alt={`${beat.title} sketch 1`}
                                    loading="lazy"
                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                  />
                                  <span className="pointer-events-none absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-slate-900/65 text-white opacity-0 transition group-hover:opacity-100">
                                    <Maximize2 className="h-3.5 w-3.5" />
                                  </span>
                                </button>
                              ) : safeSvg ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightbox({
                                      kind: 'svg',
                                      svg: safeSvg,
                                      title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（旧版矢量线稿）`,
                                      caption: beat.imageCaption || beat.cameraViewpoint,
                                    })
                                  }
                                  className="group relative block h-full w-full overflow-hidden bg-[#f8f6f0] text-left"
                                >
                                  <div
                                    className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:block"
                                    dangerouslySetInnerHTML={{ __html: safeSvg }}
                                  />
                                </button>
                              ) : (
                                <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-slate-400">
                                  <PenTool className="h-5 w-5 text-blue-400/75" />
                                  <span className="text-[10px]">
                                    {isZh ? '图1 · 起幅写实素描待绘制' : 'Frame 1 realistic sketch pending'}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isBusy || generating}
                                    onClick={() => void handleDirectRenderSingleFrame(beat, 1)}
                                    className="inline-flex items-center gap-1 rounded-md border border-blue-500/45 bg-blue-500/15 px-2.5 py-1 text-[10px] font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-50"
                                  >
                                    <PenTool className="h-3 w-3" />
                                    <span>{isZh ? '快速绘制图1' : 'Render Frame 1'}</span>
                                  </button>
                                </div>
                              )}

                              {(isFrame1Busy || isRefiningBusy) && (
                                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-slate-950/75 px-4 text-center backdrop-blur-[2px]">
                                  <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
                                  <span className="text-[11px] font-medium text-slate-100">
                                    {isRefiningBusy
                                      ? isZh
                                        ? '正在精修空间蓝图与双图构图…'
                                        : 'Refining spatial blueprint…'
                                      : isZh
                                        ? '正在快速绘制图1写实素描…'
                                        : 'Fast-rendering Frame 1 sketch…'}
                                  </span>
                                </div>
                              )}

                              <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-slate-950/80 px-2 py-0.5 text-[10px] font-medium text-slate-100 backdrop-blur-md">
                                {isZh ? '图1 · 起幅' : 'Frame 1 · Open'}
                              </span>

                              <div className="absolute right-2 top-2 z-20 flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy || generating}
                                  onClick={() => void handleDirectRenderSingleFrame(beat, 1)}
                                  title={isZh ? '快速重绘图1写实素描' : 'Fast-redraw Frame 1'}
                                  className="inline-flex items-center gap-1 rounded-md bg-slate-950/80 px-1.5 py-0.5 text-[10px] text-slate-200 backdrop-blur-md transition hover:bg-blue-600 hover:text-white disabled:opacity-40"
                                >
                                  <RefreshCw className={`h-2.5 w-2.5 ${isFrame1Busy ? 'animate-spin' : ''}`} />
                                  <span>{isZh ? '重绘' : 'Redraw'}</span>
                                </button>
                                {(frame1ThumbUrl || safeSvg) && (
                                  <button
                                    type="button"
                                    disabled={isBusy || generating}
                                    onClick={() => void handleDeleteBeatSketchFrame(beat, 1)}
                                    title={isZh ? '删除图1素描记录与文件' : 'Delete Frame 1 sketch & file'}
                                    className="inline-flex items-center rounded-md bg-slate-950/80 p-1 text-slate-300 backdrop-blur-md transition hover:bg-rose-600 hover:text-white disabled:opacity-40"
                                  >
                                    <Trash2 className="h-2.5 w-2.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="border-t border-white/6 bg-[#0d121c] px-2.5 py-1.5 text-[10px] text-slate-300 truncate">
                              {beat.imageCaption ||
                                (isZh ? '起幅 · 空间建立与起始状态' : 'Opening · Establishing frame')}
                            </div>
                          </div>

                          {/* Frame 2: Progression / Dramatic Payoff Realistic Sketch */}
                          <div className="overflow-hidden rounded-lg border border-white/10 bg-[#111622]">
                            <div className="relative aspect-video w-full overflow-hidden bg-[#111622]">
                              {frame2ThumbUrl ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    frame2FullUrl &&
                                    setLightbox({
                                      kind: 'image',
                                      url: frame2FullUrl,
                                      relPath: beat.sketch2PngRelPath ?? undefined,
                                      title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（图2 · 推进写实素描）`,
                                      caption:
                                        beat.imageCaption2 ||
                                        beat.visualDirection ||
                                        beat.cameraViewpoint,
                                    })
                                  }
                                  className="group relative block h-full w-full overflow-hidden bg-[#f8f6f0] text-left"
                                  title={isZh ? '点击放大检视图2写实素描' : 'Click to inspect Frame 2'}
                                >
                                  <img
                                    src={frame2ThumbUrl}
                                    alt={`${beat.title} sketch 2`}
                                    loading="lazy"
                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                  />
                                  <span className="pointer-events-none absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-slate-900/65 text-white opacity-0 transition group-hover:opacity-100">
                                    <Maximize2 className="h-3.5 w-3.5" />
                                  </span>
                                </button>
                              ) : (
                                <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-slate-400">
                                  <PenTool className="h-5 w-5 text-sky-400/75" />
                                  <span className="text-[10px]">
                                    {isZh ? '图2 · 推进写实素描待绘制' : 'Frame 2 progression sketch pending'}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isBusy || generating}
                                    onClick={() => void handleDirectRenderSingleFrame(beat, 2)}
                                    className="inline-flex items-center gap-1 rounded-md border border-sky-500/45 bg-sky-500/15 px-2.5 py-1 text-[10px] font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                                  >
                                    <PenTool className="h-3 w-3" />
                                    <span>{isZh ? '快速绘制图2' : 'Render Frame 2'}</span>
                                  </button>
                                </div>
                              )}

                              {(isFrame2Busy || isRefiningBusy) && (
                                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-slate-950/75 px-4 text-center backdrop-blur-[2px]">
                                  <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                                  <span className="text-[11px] font-medium text-slate-100">
                                    {isRefiningBusy
                                      ? isZh
                                        ? '正在等待蓝图精修完成…'
                                        : 'Waiting for refined blueprint…'
                                      : isZh
                                        ? '正在承接图1快速绘制图2写实素描…'
                                        : 'Fast-rendering Frame 2 from Frame 1…'}
                                  </span>
                                </div>
                              )}

                              <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-slate-950/80 px-2 py-0.5 text-[10px] font-medium text-sky-200 backdrop-blur-md">
                                {isZh ? '图2 · 推进' : 'Frame 2 · Beat'}
                              </span>

                              <div className="absolute right-2 top-2 z-20 flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy || generating}
                                  onClick={() => void handleDirectRenderSingleFrame(beat, 2)}
                                  title={isZh ? '承接图1快速重绘图2写实素描' : 'Fast-redraw Frame 2'}
                                  className="inline-flex items-center gap-1 rounded-md bg-slate-950/80 px-1.5 py-0.5 text-[10px] text-slate-200 backdrop-blur-md transition hover:bg-sky-600 hover:text-white disabled:opacity-40"
                                >
                                  <RefreshCw className={`h-2.5 w-2.5 ${isFrame2Busy ? 'animate-spin' : ''}`} />
                                  <span>{isZh ? '重绘' : 'Redraw'}</span>
                                </button>
                                {frame2ThumbUrl && (
                                  <button
                                    type="button"
                                    disabled={isBusy || generating}
                                    onClick={() => void handleDeleteBeatSketchFrame(beat, 2)}
                                    title={isZh ? '删除图2素描记录与文件' : 'Delete Frame 2 sketch & file'}
                                    className="inline-flex items-center rounded-md bg-slate-950/80 p-1 text-slate-300 backdrop-blur-md transition hover:bg-rose-600 hover:text-white disabled:opacity-40"
                                  >
                                    <Trash2 className="h-2.5 w-2.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="border-t border-white/6 bg-[#0d121c] px-2.5 py-1.5 text-[10px] text-slate-300 truncate">
                              {beat.imageCaption2 ||
                                (isZh ? '推进 · 动作演变与关键细节揭示' : 'Progression · Action & detail reveal')}
                            </div>
                          </div>
                        </div>

                        {/* Beat Visual Action Bar */}
                        <div className="space-y-2 pt-0.5 text-[10px] text-slate-400">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy || generating}
                              onClick={() => void handleDirectRenderDualFrames(beat)}
                              className="inline-flex items-center gap-1 rounded-md border border-blue-500/35 bg-blue-500/12 px-2.5 py-1 text-[10px] font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-50"
                              title={
                                isZh
                                  ? '按当前六维空间蓝图快速重绘本拍两张连贯写实素描'
                                  : 'Rapidly re-render both realistic sketches from current blueprint'
                              }
                            >
                              {isFrame1Busy || isFrame2Busy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3 w-3" />
                              )}
                              <span>
                                {isFrame1Busy || isFrame2Busy
                                  ? isZh
                                    ? '快速绘图中…'
                                    : 'Rendering…'
                                  : isZh
                                    ? '重绘双图'
                                    : 'Redraw Both'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy || generating}
                              onClick={() => {
                                if (isRefining) {
                                  setRefiningBeatId(null);
                                } else {
                                  setRefiningBeatId(beat.id);
                                  setRefineInstruction('');
                                }
                              }}
                              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[10px] font-medium transition disabled:opacity-50 ${
                                isRefining
                                  ? 'border-sky-400/60 bg-sky-500/20 text-sky-100'
                                  : 'border-white/12 bg-white/[0.04] text-slate-200 hover:border-sky-500/40 hover:bg-sky-500/10'
                              }`}
                              title={
                                isZh
                                  ? '输入导演调整指令，由 Agent CLI 精修空间蓝图与双图叙事后自动快速重绘'
                                  : 'Refine spatial blueprint & 2-frame flow via Agent CLI and re-render'
                              }
                            >
                              {isRefiningBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <PenTool className="h-3 w-3" />
                              )}
                              <span>{isZh ? '调整构图' : 'Refine Layout'}</span>
                            </button>
                          </div>

                          {/* Single-Beat Spatial Blueprint Refinement Bar */}
                          {isRefining && (
                            <div className="space-y-1.5 rounded-lg border border-blue-500/30 bg-[#0e1420] p-2">
                              <input
                                type="text"
                                value={refineInstruction}
                                onChange={(e) => setRefineInstruction(e.target.value)}
                                placeholder={
                                  isZh
                                    ? '输入调整指令（如：图1全景展现窗外雨林，图2推近至书桌屏幕与手枪细节）…'
                                    : 'Adjustment note (e.g. Frame 1 wide showing pines, Frame 2 push-in on laptop & pistol)...'
                                }
                                className="w-full rounded border border-white/10 bg-[#0a0e16] px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-blue-500/50"
                              />
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setRefiningBeatId(null)}
                                  className="rounded px-2 py-0.5 text-[10px] text-slate-400 hover:bg-white/5"
                                >
                                  {isZh ? '取消' : 'Cancel'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRefineBeatSketch(beat, idx)}
                                  className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-0.5 text-[10px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                                >
                                  <PenTool className="h-2.5 w-2.5" />
                                  <span>{isZh ? '精修并重绘双图' : 'Refine & Redraw'}</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Narrative + 6-Dimension Spatial Blueprint Column */}
                      <div className="flex flex-col gap-2.5 p-3 lg:col-span-7">
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="mono text-[10px] font-semibold text-blue-400">
                                BEAT {String(beat.beatNo).padStart(2, '0')}
                              </span>
                              {beat.phase && (
                                <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-300">
                                  {beat.phase}
                                </span>
                              )}
                              {beat.emotionTag && (
                                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                                  {beat.emotionTag}
                                </span>
                              )}
                              {beat.durationHint && (
                                <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                                  <Clock className="h-2.5 w-2.5" />
                                  {beat.durationHint}
                                </span>
                              )}
                            </div>
                            {!isEditing && (
                              <h3 className="text-sm font-semibold text-slate-100">{beat.title}</h3>
                            )}
                          </div>

                          {!isEditing && (
                            <button
                              type="button"
                              onClick={() => handleStartEditBeat(beat)}
                              title={isZh ? '编辑本节拍故事文案' : 'Edit beat narrative'}
                              className="rounded-md p-1 text-slate-500 transition hover:bg-white/5 hover:text-slate-200"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="w-full rounded-lg border border-white/15 bg-[#0e121a] px-2.5 py-1.5 text-xs font-medium text-slate-100 outline-none focus:border-blue-500/60"
                            />
                            <textarea
                              rows={4}
                              value={editNarrative}
                              onChange={(e) => setEditNarrative(e.target.value)}
                              className="w-full resize-y rounded-lg border border-white/15 bg-[#0e121a] px-2.5 py-1.5 text-xs leading-relaxed text-slate-200 outline-none focus:border-blue-500/60"
                            />
                            <input
                              type="text"
                              value={editDialogue}
                              onChange={(e) => setEditDialogue(e.target.value)}
                              placeholder={isZh ? '关键对白（可选）' : 'Key dialogue (optional)'}
                              className="w-full rounded-lg border border-white/15 bg-[#0e121a] px-2.5 py-1.5 text-[11px] text-slate-200 outline-none focus:border-blue-500/60"
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingBeatId(null)}
                                className="rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-slate-400 hover:bg-white/5"
                              >
                                {isZh ? '取消' : 'Cancel'}
                              </button>
                              <button
                                type="button"
                                disabled={savingBeat || !editNarrative.trim()}
                                onClick={() => void handleSaveBeatEdit()}
                                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                              >
                                <Check className="h-3 w-3" />
                                <span>{isZh ? '保存' : 'Save'}</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="text-xs leading-6 text-slate-200 whitespace-pre-line">
                              {beat.narrative}
                            </p>

                            {beat.keyDialogue && (
                              <blockquote className="flex items-start gap-2 rounded-lg border-l-2 border-amber-400/70 bg-amber-500/[0.06] px-3 py-2 text-[11px] italic text-amber-100/90">
                                <Quote className="mt-0.5 h-3 w-3 shrink-0 text-amber-400/80" />
                                <span>{beat.keyDialogue}</span>
                              </blockquote>
                            )}
                          </>
                        )}

                        {/* 6-Dimension Story-Grounded Spatial Blueprint Grid */}
                        {hasSpatialSpecs && (
                          <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-white/8 bg-[#0e121a] p-3 text-[11px] sm:grid-cols-2">
                            {beat.cameraViewpoint && (
                              <div className="space-y-0.5">
                                <div className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-300">
                                  <Eye className="h-3 w-3" />
                                  <span>{isZh ? '视角与机位' : 'Camera Viewpoint'}</span>
                                </div>
                                <p className="leading-relaxed text-slate-300">
                                  {beat.cameraViewpoint}
                                </p>
                              </div>
                            )}
                            {beat.perspectiveSpec && (
                              <div className="space-y-0.5">
                                <div className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300">
                                  <Compass className="h-3 w-3" />
                                  <span>{isZh ? '透视关系' : 'Perspective'}</span>
                                </div>
                                <p className="leading-relaxed text-slate-300">
                                  {beat.perspectiveSpec}
                                </p>
                              </div>
                            )}
                            {beat.sceneLayout && (
                              <div className="space-y-0.5">
                                <div className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-300">
                                  <Layers className="h-3 w-3" />
                                  <span>{isZh ? '场景外观与布局' : 'Scene Layout'}</span>
                                </div>
                                <p className="leading-relaxed text-slate-300">{beat.sceneLayout}</p>
                              </div>
                            )}
                            {beat.characterBlocking && (
                              <div className="space-y-0.5">
                                <div className="inline-flex items-center gap-1 text-[10px] font-medium text-violet-300">
                                  <Users className="h-3 w-3" />
                                  <span>{isZh ? '人物站位与姿态' : 'Character Blocking'}</span>
                                </div>
                                <p className="leading-relaxed text-slate-300">
                                  {beat.characterBlocking}
                                </p>
                              </div>
                            )}
                            {beat.interiorFurnishings && (
                              <div className="space-y-0.5">
                                <div className="inline-flex items-center gap-1 text-[10px] font-medium text-cyan-300">
                                  <Armchair className="h-3 w-3" />
                                  <span>{isZh ? '室内陈设与道具' : 'Interior Furnishings'}</span>
                                </div>
                                <p className="leading-relaxed text-slate-300">
                                  {beat.interiorFurnishings}
                                </p>
                              </div>
                            )}
                            {beat.exteriorLandscape && (
                              <div className="space-y-0.5">
                                <div className="inline-flex items-center gap-1 text-[10px] font-medium text-indigo-300">
                                  <Trees className="h-3 w-3" />
                                  <span>{isZh ? '外部景观与窗外' : 'Exterior Landscape'}</span>
                                </div>
                                <p className="leading-relaxed text-slate-300">
                                  {beat.exteriorLandscape}
                                </p>
                              </div>
                            )}
                          </div>
                        )}

                        {beat.visualDirection && (
                          <div className="rounded-lg bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                            <span className="font-medium text-slate-300">
                              {isZh ? '运镜与光影声景：' : 'Camera & Sound: '}
                            </span>
                            {beat.visualDirection}
                          </div>
                        )}

                        {/* Linked Shots Footer */}
                        {beat.linkedShotNos.length > 0 && (
                          <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-white/6 pt-2.5">
                            <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                              <Film className="h-3 w-3" />
                              {isZh ? '关联镜头' : 'Shots'}
                            </span>
                            {beat.linkedShotNos.map((num) => {
                              const matchedShot = shotByNumber.get(num);
                              return matchedShot ? (
                                <button
                                  key={num}
                                  type="button"
                                  onClick={() => onOpenShotEditor(matchedShot.id, matchedShot.chapterId)}
                                  className="mono inline-flex items-center gap-1 rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-[10px] text-blue-300 transition hover:bg-blue-500/20"
                                >
                                  <span>Shot {String(num).padStart(3, '0')}</span>
                                  {matchedShot.title && (
                                    <span className="max-w-[110px] truncate font-sans text-slate-300">
                                      · {matchedShot.title}
                                    </span>
                                  )}
                                </button>
                              ) : (
                                <span
                                  key={num}
                                  className="mono rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-400"
                                >
                                  Shot {String(num).padStart(3, '0')}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Lightbox Modal for Full-Size Realistic Story Sketch Preview */}
      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="dark-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-lg border border-white/15 bg-[#0c1018] shadow-2xl"
          >
            <div className="absolute right-3 top-3 z-10 flex items-center gap-1.5">
              {lightbox.kind === 'image' && lightbox.relPath && (
                <button
                  type="button"
                  onClick={async () => {
                    const relPath = lightbox.relPath;
                    if (!relPath) return;
                    const res = await window.airDirector?.downloadAssetFile({
                      scope: 'project',
                      relPath,
                      suggestedFileName: relPath.split('/').pop(),
                    });
                    if (res?.saved) {
                      useAppStore.getState().setGlobalToast({
                        tone: 'ok',
                        text: isZh
                          ? `已保存到：${res.filePath ?? relPath}`
                          : `Saved to: ${res.filePath ?? relPath}`,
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
                onClick={() => setLightbox(null)}
                className="rounded-lg border border-white/15 bg-black/75 p-1.5 text-white transition hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {lightbox.kind === 'svg' ? (
              <div className="aspect-video max-h-[78vh] w-full bg-[#f8f6f0]">
                <div
                  className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:block"
                  dangerouslySetInnerHTML={{ __html: lightbox.svg }}
                />
              </div>
            ) : (
              <div className="flex items-center justify-center bg-black">
                <img
                  src={lightbox.url}
                  alt={lightbox.title}
                  className="max-h-[78vh] w-auto object-contain"
                />
              </div>
            )}
            <div className="border-t border-white/10 px-4 py-2.5">
              <div className="text-xs font-semibold text-slate-100">{lightbox.title}</div>
              {lightbox.caption && (
                <div className="mt-0.5 text-[11px] text-slate-400">{lightbox.caption}</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

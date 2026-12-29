import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  ArrowRight,
  BookOpen,
  Bot,
  Box,
  Camera,
  Check,
  Clock,
  Compass,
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
  buildBeatClayRenderPrompt,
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

type BeatVisualTab = 'sketch' | 'clay';
type BeatBusyAction = 'sketch' | 'refine' | 'clay';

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
 * for older storyline beats created before GPU image-model sketches.
 */
export async function rasterizeSvgToBase64Png(
  safeSvg: string,
  width = 1920,
  height = 1080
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
      reject(new Error('无法光栅化当前旧版素描手稿 SVG，请点击「重绘素描」重新生成'));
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

  // Per-beat active visual representation (defaults to 'sketch'; each beat can switch between 素描 and 白模)
  const [activeVisualTabByBeat, setActiveVisualTabByBeat] = useState<Record<string, BeatVisualTab>>(
    {}
  );

  // Per-beat operation status label ('sketch' | 'refine' | 'clay')
  const [beatActionByBeat, setBeatActionByBeat] = useState<Record<string, BeatBusyAction>>({});

  // Single-beat Agent CLI spatial blueprint refinement + sketch re-render input state
  const [refiningBeatId, setRefiningBeatId] = useState<string | null>(null);
  const [refineInstruction, setRefineInstruction] = useState('');

  // Inline beat narrative edit state
  const [editingBeatId, setEditingBeatId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNarrative, setEditNarrative] = useState('');
  const [editDialogue, setEditDialogue] = useState('');
  const [savingBeat, setSavingBeat] = useState(false);

  // Lightbox preview for Sketches and 3D Clay renders
  const [lightbox, setLightbox] = useState<
    | { kind: 'svg'; svg: string; title: string; caption: string }
    | { kind: 'image'; url: string; title: string; caption: string }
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
    setActiveVisualTabByBeat({});
  }, [chapter?.id]);

  const storyline: ChapterStorylineDoc | null = chapter?.storyline ?? null;

  const missingSketchBeats = useMemo(() => {
    if (!storyline) return [];
    return storyline.beats.filter((b) => !b.sketchPngRelPath);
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

  /**
   * Resolves an enabled GPU workstation ID for rendering storyboard sketches & 3D clay models.
   */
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
   * - Neighboring chapters' titles, continuity notes, synopsis & spatial layouts/furnishings/landscapes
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
    // Guard against stale async completion after storyline was cleared or regenerated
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
   * Renders a single beat's high-craft monochrome storyboard sketch PNG via the enabled GPU
   * workstation using the beat's 6-dimension story-grounded spatial blueprint.
   */
  const renderBeatSketchImage = async (params: {
    targetChapterId: string;
    targetChapterCode: string;
    targetDisplayCode: string;
    targetDisplayTitle: string;
    doc: ChapterStorylineDoc;
    beat: ChapterStorylineBeat;
    workstationId: string;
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
      workstationId,
      silentToast,
    } = params;

    const key = `${targetChapterId}::${beat.id}`;
    if (useAppStore.getState().storylineBeatRendering[key]) return null;

    setStorylineBeatRendering(targetChapterId, beat.id, true);
    setBeatActionByBeat((prev) => ({ ...prev, [beat.id]: 'sketch' }));

    try {
      const sketchSpec = buildBeatSketchRenderPrompt({
        chapterTitle: targetDisplayTitle,
        storyline: doc,
        beat,
      });

      const jobId = `sl-sketch::${targetChapterId}::${beat.id}::${Date.now().toString(36)}`;
      const res = await bridge.generateAssetImg2Img({
        jobId,
        scope: 'project',
        workstationId,
        engine: 'tela',
        category: 'concept_drafts',
        prompt: sketchSpec.prompt,
        negativePrompt: sketchSpec.negativePrompt,
        references: [],
        aspectRatio: '16:9',
        upscale4k: false,
        steps: 6,
        title: `${targetDisplayCode} 故事素描 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
        tags: ['故事素描', '场景素描', targetDisplayCode.toLowerCase()],
        conceptMeta: {
          conceptRole: 'scene_sketch',
          conceptKey: `${targetChapterCode}_beat_${beat.beatNo}_sketch`,
        },
      });

      await persistBeatPatch(targetChapterId, doc, beat.id, {
        sketchPngRelPath: res.relPath,
        sketchSvg: '',
      });

      if (!silentToast) {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已绘制节拍 ${String(beat.beatNo).padStart(2, '0')}「${beat.title}」素描图。`
            : `Rendered storyboard sketch for beat ${beat.beatNo}.`,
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
            ? `节拍 ${String(beat.beatNo).padStart(2, '0')} 素描图绘制失败：${msg}`
            : `Sketch render failed for beat ${beat.beatNo}: ${msg}`,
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
   * Sequentially queues GPU sketch rendering for a list of beats (avoiding DB write races while
   * keeping each beat's progress visible live on its card).
   */
  const renderBeatsSketchQueue = async (params: {
    targetChapterId: string;
    targetChapterCode: string;
    targetDisplayCode: string;
    targetDisplayTitle: string;
    doc: ChapterStorylineDoc;
    beats: ChapterStorylineBeat[];
    workstationId: string;
  }): Promise<void> => {
    let successCount = 0;
    for (const beat of params.beats) {
      // Stop if chapter storyline was cleared or replaced while queue was running
      const latestChapter = useAppStore
        .getState()
        .chapters.find((c) => c.id === params.targetChapterId);
      const latestDoc = latestChapter?.storyline;
      const latestBeat = latestDoc?.beats.find((b) => b.id === beat.id);
      if (!latestDoc || !latestBeat) break;

      const relPath = await renderBeatSketchImage({
        targetChapterId: params.targetChapterId,
        targetChapterCode: params.targetChapterCode,
        targetDisplayCode: params.targetDisplayCode,
        targetDisplayTitle: params.targetDisplayTitle,
        doc: latestDoc,
        beat: latestBeat,
        workstationId: params.workstationId,
        silentToast: true,
      });
      if (relPath) successCount += 1;
    }

    if (successCount > 0) {
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已完成「${params.targetDisplayTitle}」${successCount}/${params.beats.length} 拍素描图绘制。`
          : `Rendered ${successCount}/${params.beats.length} storyboard sketches for "${params.targetDisplayTitle}".`,
      });
    }
  };

  const handleRenderMissingSketches = async (): Promise<void> => {
    if (!chapter || !storyline || missingSketchBeats.length === 0) return;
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
        ? `正在为 ${missingSketchBeats.length} 个节拍队列绘制素描图…`
        : `Queueing storyboard sketch renders for ${missingSketchBeats.length} beats...`,
    });
    void renderBeatsSketchQueue({
      targetChapterId: chapter.id,
      targetChapterCode: chapter.code,
      targetDisplayCode: displayCode,
      targetDisplayTitle: displayTitle,
      doc: storyline,
      beats: missingSketchBeats,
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
      setActiveVisualTabByBeat({});

      // Clear Agent CLI storyline job immediately, then auto-queue GPU sketch renders for all beats
      const curState = useAppStore.getState();
      if (curState.storylineJobs[targetChapterId]?.runId === runId) {
        curState.setStorylineJob(targetChapterId, null);
      }

      const wsId = await resolveWorkstationId();
      if (wsId) {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已通过 ${targetAgentId} 完成「${targetDisplayTitle}」空间蓝图（共 ${parsedDoc.beats.length} 拍），正在自动绘制各拍素描图…`
            : `Generated ${parsedDoc.beats.length} beat blueprints via ${targetAgentId}. Auto-rendering storyboard sketches...`,
        });
        void renderBeatsSketchQueue({
          targetChapterId,
          targetChapterCode,
          targetDisplayCode,
          targetDisplayTitle,
          doc: parsedDoc,
          beats: parsedDoc.beats,
          workstationId: wsId,
        });
      } else {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已完成「${targetDisplayTitle}」故事与空间蓝图（共 ${parsedDoc.beats.length} 拍）。启用算力节点后可一键绘制素描图。`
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

  /**
   * Direct 1-click re-render of a single beat's storyboard sketch PNG from its current 6-dimension blueprint.
   */
  const handleDirectRenderBeatSketch = async (beat: ChapterStorylineBeat): Promise<void> => {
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
    setActiveVisualTabByBeat((prev) => ({ ...prev, [beat.id]: 'sketch' }));
    await renderBeatSketchImage({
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
   * Single-beat Agent CLI spatial blueprint refinement (layout, interior furnishings, exterior
   * landscape, character blocking, perspective, viewpoint) followed by automatic sketch re-render.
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
        ...(patch.imageCaption ? { imageCaption: patch.imageCaption } : {}),
        ...(patch.sketchSvg ? { sketchSvg: patch.sketchSvg } : {}),
      });

      refinedDoc = updatedDoc;
      refinedBeat = updatedDoc?.beats.find((b) => b.id === beat.id) ?? null;

      setActiveVisualTabByBeat((prev) => ({ ...prev, [beat.id]: 'sketch' }));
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

    // Automatically re-render the beat's storyboard sketch using the newly refined blueprint
    if (refinedDoc && refinedBeat) {
      const wsId = await resolveWorkstationId();
      if (wsId) {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已更新节拍 ${String(beat.beatNo).padStart(2, '0')} 空间蓝图，正在重绘素描图…`
            : `Updated beat ${beat.beatNo} spatial blueprint. Re-rendering sketch...`,
        });
        await renderBeatSketchImage({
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
            ? `已更新节拍 ${String(beat.beatNo).padStart(2, '0')} 的空间蓝图（启用算力节点后可重绘素描图）。`
            : `Updated spatial blueprint for beat ${beat.beatNo}.`,
        });
      }
    }
  };

  /**
   * Manually generates a cinema-grade 3D matte-grey clay white-model render for a beat via
   * img2img anchored on the beat's storyboard sketch (图1) + full 6-dimension spatial blueprint.
   */
  const handleGenerateBeatClay = async (beat: ChapterStorylineBeat): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || !storyline) return;
    const targetChapterId = chapter.id;
    const targetChapterCode = chapter.code;
    const targetDisplayCode = displayCode;
    const targetDisplayTitle = displayTitle;

    const key = `${targetChapterId}::${beat.id}`;
    if (useAppStore.getState().storylineBeatRendering[key]) return;

    const wsId = await resolveWorkstationId();
    if (!wsId) {
      setErrorText(
        isZh
          ? '未找到可用的算力节点，请先在「设置 → 工作站」中启用算力节点后再生成 3D 白模。'
          : 'No enabled GPU workstation found. Enable one in Settings → Workstations to generate 3D clay.'
      );
      return;
    }

    setStorylineError(targetChapterId, null);
    setStorylineBeatRendering(targetChapterId, beat.id, true);
    setBeatActionByBeat((prev) => ({ ...prev, [beat.id]: 'clay' }));

    try {
      // Ensure we have a sketch PNG anchor (use existing GPU sketch PNG; fallback-rasterize legacy SVG if needed)
      let sketchRelPath = beat.sketchPngRelPath ?? null;
      let sketchSha256: string | undefined;
      const sketchTitle = `${targetDisplayCode} 故事素描 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`;

      if (!sketchRelPath) {
        const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
        if (!safeSvg) {
          throw new Error(
            isZh
              ? '请先为本节拍绘制素描图，再基于素描图生成 3D 黏土白模。'
              : 'Generate the beat sketch first before deriving a 3D clay white-model.'
          );
        }
        const base64Png = await rasterizeSvgToBase64Png(safeSvg, 1920, 1080);
        const saved = await bridge.saveStorylineSketchPng({
          base64Png,
          fileName: `${targetChapterCode.toLowerCase()}_beat_${String(beat.beatNo).padStart(2, '0')}_sketch.png`,
          title: sketchTitle,
          tags: ['故事素描', '场景素描', targetDisplayCode.toLowerCase()],
          conceptKey: `${targetChapterCode}_beat_${beat.beatNo}_sketch`,
        });
        sketchRelPath = saved.relPath;
        sketchSha256 = saved.sha256;
        await persistBeatPatch(targetChapterId, storyline, beat.id, {
          sketchPngRelPath: saved.relPath,
        });
      }

      const claySpec = buildBeatClayRenderPrompt({
        chapterTitle: targetDisplayTitle,
        storyline,
        beat,
      });

      const jobId = `sl-clay::${targetChapterId}::${beat.id}::${Date.now().toString(36)}`;
      const clayResult = await bridge.generateAssetImg2Img({
        jobId,
        scope: 'project',
        workstationId: wsId,
        engine: 'tela',
        category: 'concept_drafts',
        prompt: claySpec.prompt,
        negativePrompt: claySpec.negativePrompt,
        references: [{ kind: 'project', relPath: sketchRelPath }],
        aspectRatio: '16:9',
        upscale4k: false,
        steps: 6,
        title: `${targetDisplayCode} 3D白模 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
        tags: ['故事白模', '3D白模', '白模预览', targetDisplayCode.toLowerCase()],
        conceptMeta: {
          conceptRole: 'scene_sketch',
          conceptKey: `${targetChapterCode}_beat_${beat.beatNo}_clay`,
          ...(sketchSha256 ? { derivedFromSha256: sketchSha256 } : {}),
          derivedFromTitle: sketchTitle,
          derivedFromRole: 'scene_sketch',
        },
      });

      await persistBeatPatch(targetChapterId, storyline, beat.id, {
        sketchPngRelPath: sketchRelPath,
        blenderClayRelPath: clayResult.relPath,
      });

      setActiveVisualTabByBeat((prev) => ({ ...prev, [beat.id]: 'clay' }));
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已基于素描图生成节拍 ${String(beat.beatNo).padStart(2, '0')}「${beat.title}」的 3D 黏土白模。`
          : `Generated 3D clay white-model for beat ${beat.beatNo}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      useAppStore.getState().setStorylineError(targetChapterId, msg);
      useAppStore.getState().setGlobalToast({
        tone: 'err',
        text: isZh ? `3D 白模生成失败：${msg}` : `3D clay generation failed: ${msg}`,
      });
    } finally {
      useAppStore.getState().setStorylineBeatRendering(targetChapterId, beat.id, false);
      setBeatActionByBeat((prev) => {
        const next = { ...prev };
        delete next[beat.id];
        return next;
      });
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

  const handleClearStoryline = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;
    const updated = await bridge.updateChapterStoryline(chapter.id, null);
    if (updated) onChapterUpdated(updated);
  };

  if (!chapter) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-xs text-slate-400">
        <BookOpen className="mb-3 h-8 w-8 text-slate-600" />
        <p>
          {isZh
            ? '请先在左侧选择或创建一个场景，再结合故事与剧本生成空间蓝图、素描图与 3D 白模。'
            : 'Select or create a scene on the left to generate story-grounded sketches and 3D clay models.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
      {/* Storyline Generation Control Strip */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5"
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
                ? '可选：补充布局、视角、人物位置、室内陈设、外部景观或透视要求…'
                : 'Optional: layout, viewpoint, blocking, furnishings, exterior landscape, perspective notes...'
            }
            className="min-w-[200px] flex-1 rounded-md border border-white/10 bg-[#11151e] px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-blue-500/50"
          />
        </div>

        {(storyline || generating) && (
          <div className="flex shrink-0 items-center gap-2">
            {storyline && !generating && missingSketchBeats.length > 0 && (
              <button
                type="button"
                onClick={() => void handleRenderMissingSketches()}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-200 transition hover:bg-blue-500/25"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {isZh
                    ? `补绘素描 (${missingSketchBeats.length})`
                    : `Render Missing (${missingSketchBeats.length})`}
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
                  <span>{isZh ? '重新生成故事与素描' : 'Regenerate Story & Sketches'}</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {errorText && (
          <div className="flex items-start justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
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
          <div className="flex items-center gap-3 rounded-xl border border-blue-500/35 bg-blue-500/10 px-4 py-3 text-xs text-blue-100">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-400" />
            <div className="space-y-0.5">
              <div className="font-medium">
                {isZh
                  ? `正在通过 ${selectedAgentId} 解析「${displayCode} · ${displayTitle}」故事与空间蓝图…`
                  : `Analyzing story & spatial blueprint for "${displayTitle}" via ${selectedAgentId}...`}
              </div>
              <div className="text-[11px] text-blue-300/80">
                {isZh
                  ? '深度研读故事正文、剧本与前后场景上下文，合理规划空间布局、视角机位、人物位置、室内陈设、外部景观与透视关系，完成后将自动队列绘制各拍专业手绘素描图。'
                  : 'Deriving layout, viewpoint, blocking, interior furnishings, exterior landscape, and perspective from story context, then auto-rendering storyboard sketches.'}
              </div>
            </div>
          </div>
        )}

        {!storyline ? (
          <div
            className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-8 py-12 text-center"
            style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
          >
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-500/30 bg-blue-500/12 text-blue-400">
              <PenTool className="h-6 w-6" />
            </span>
            <h3 className="text-sm font-semibold text-slate-100">
              {isZh
                ? `为「${displayCode} · ${displayTitle}」生成故事空间蓝图与素描图`
                : `Generate Story Blueprint & Sketches for "${displayTitle}"`}
            </h3>
            <p className="mt-2 max-w-lg text-xs leading-relaxed text-slate-400">
              {isZh
                ? `由 Agent CLI 深度理解当前剧情${chapter.sourceUnitTitle ? `（关联《${chapter.sourceUnitTitle}》）` : ''}与前后场景上下文，合理安排场景布局、视角机位、人物位置、室内陈设、外部景观与透视关系，自动绘制 16:9 专业手绘素描图，并可按拍手动派生高精度 3D 黏土白模，直接服务下游「布景」阶段。`
                : `Uses Agent CLI to understand full story and screenplay context—planning layout, viewpoint, character blocking, interior furnishings, exterior landscape, and perspective—then renders 16:9 storyboard sketches and optional 3D clay white-models for Staging.`}
            </p>
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerateStoryline()}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-blue-500 disabled:opacity-50"
            >
              <PenTool className="h-4 w-4" />
              <span>{isZh ? '一键生成故事与素描图' : 'Generate Story & Sketches'}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Hero Treatment Card */}
            <article
              className="overflow-hidden rounded-2xl border p-5 space-y-4"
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
                        ? `${storyline.beats.length} 拍分镜故事 · ${shots.length} 个镜头`
                        : `${storyline.beats.length} story beats · ${shots.length} shots`}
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
                <div className="flex items-start gap-2 rounded-xl border border-white/8 bg-[#0e121a] px-3.5 py-2.5 text-[11px] text-slate-300">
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

            {/* Story Beats with GPU Sketch + Sketch-Anchored 3D Clay + 6D Spatial Blueprint */}
            <div className="space-y-5">
              {storyline.beats.map((beat, idx) => {
                const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
                const sketchThumbUrl = buildMediaUrl(beat.sketchPngRelPath, 'local', projectId);
                const sketchFullUrl = buildFullMediaUrl(beat.sketchPngRelPath, 'local', projectId);
                const clayThumbUrl = buildMediaUrl(beat.blenderClayRelPath, 'local', projectId);
                const clayFullUrl = buildFullMediaUrl(beat.blenderClayRelPath, 'local', projectId);
                const hasAnySketch = Boolean(sketchThumbUrl || safeSvg);

                const effectiveTab: BeatVisualTab = activeVisualTabByBeat[beat.id] ?? 'sketch';

                const isBusy =
                  Boolean(storylineBeatRendering[`${chapterId}::${beat.id}`]) ||
                  globalTasks.some(
                    (t) =>
                      (t.kind === 'asset_image' || t.kind === 'agent_cli') &&
                      (t.status === 'queued' || t.status === 'running') &&
                      (t.taskId.startsWith(`sl-sketch::${chapterId}::${beat.id}::`) ||
                        t.taskId.startsWith(`sl-clay::${chapterId}::${beat.id}::`) ||
                        t.taskId.startsWith(`sl-refine::${chapterId}::${beat.id}::`))
                  );
                const busyAction = beatActionByBeat[beat.id];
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
                    className="overflow-hidden rounded-2xl border transition hover:border-blue-500/35"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-12">
                      {/* Visual Column (16:9 Storyboard Sketch & Sketch-Anchored 3D Clay) */}
                      <div className="relative flex flex-col justify-between border-b border-white/8 bg-[#0b0f17] lg:col-span-5 lg:border-b-0 lg:border-r">
                        <div className="relative aspect-video w-full overflow-hidden bg-[#111622]">
                          {effectiveTab === 'sketch' && sketchThumbUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                sketchFullUrl &&
                                setLightbox({
                                  kind: 'image',
                                  url: sketchFullUrl,
                                  title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（故事素描）`,
                                  caption:
                                    beat.imageCaption ||
                                    beat.perspectiveSpec ||
                                    beat.cameraViewpoint ||
                                    beat.visualDirection,
                                })
                              }
                              className="group relative block h-full w-full overflow-hidden bg-[#f8f6f0] text-left"
                              title={isZh ? '点击放大检视素描图细节与透视关系' : 'Click to inspect sketch'}
                            >
                              <img
                                src={sketchThumbUrl}
                                alt={`${beat.title} sketch`}
                                loading="lazy"
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                              />
                              <span className="pointer-events-none absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-slate-900/65 text-white opacity-0 transition group-hover:opacity-100">
                                <Maximize2 className="h-3.5 w-3.5" />
                              </span>
                            </button>
                          ) : effectiveTab === 'sketch' && safeSvg ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  kind: 'svg',
                                  svg: safeSvg,
                                  title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（旧版矢量线稿）`,
                                  caption:
                                    beat.imageCaption ||
                                    beat.perspectiveSpec ||
                                    beat.cameraViewpoint ||
                                    beat.visualDirection,
                                })
                              }
                              className="group relative block h-full w-full overflow-hidden bg-[#f8f6f0] text-left"
                              title={isZh ? '旧版矢量线稿，可点击下方「重绘素描」升级为手绘素描图' : 'Legacy vector sketch; click Redraw Sketch to upgrade'}
                            >
                              <div
                                className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:block"
                                dangerouslySetInnerHTML={{ __html: safeSvg }}
                              />
                              <span className="pointer-events-none absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-slate-900/65 text-white opacity-0 transition group-hover:opacity-100">
                                <Maximize2 className="h-3.5 w-3.5" />
                              </span>
                            </button>
                          ) : effectiveTab === 'clay' && clayThumbUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                clayFullUrl &&
                                setLightbox({
                                  kind: 'image',
                                  url: clayFullUrl,
                                  title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（3D 黏土白模）`,
                                  caption:
                                    beat.sceneLayout ||
                                    beat.perspectiveSpec ||
                                    beat.visualDirection,
                                })
                              }
                              className="group relative block h-full w-full overflow-hidden bg-[#141820]"
                            >
                              <img
                                src={clayThumbUrl}
                                alt={`${beat.title} 3D clay`}
                                loading="lazy"
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                              />
                              <span className="pointer-events-none absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md bg-slate-900/65 text-white opacity-0 transition group-hover:opacity-100">
                                <Maximize2 className="h-3.5 w-3.5" />
                              </span>
                            </button>
                          ) : effectiveTab === 'clay' ? (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#111622] p-4 text-center text-slate-400">
                              <Box className="h-6 w-6 text-amber-400/75" />
                              <span className="max-w-[260px] text-[10px] leading-relaxed">
                                {hasAnySketch
                                  ? isZh
                                    ? '本拍尚未生成 3D 白模，点击下方按钮基于当前素描图一键派生'
                                    : 'No 3D clay yet for this beat. Generate from the current sketch.'
                                  : isZh
                                    ? '请先绘制本拍素描图，再基于素描图派生 3D 白模'
                                    : 'Render the storyboard sketch first before generating 3D clay.'}
                              </span>
                              {hasAnySketch && (
                                <button
                                  type="button"
                                  disabled={isBusy || generating}
                                  onClick={() => void handleGenerateBeatClay(beat)}
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[10px] font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                                >
                                  {isBusy && busyAction === 'clay' ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Box className="h-3 w-3" />
                                  )}
                                  <span>{isZh ? '生成 3D 白模' : 'Generate 3D Clay'}</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#111622] p-4 text-center text-slate-400">
                              <PenTool className="h-6 w-6 text-blue-400/75" />
                              <span className="max-w-[260px] text-[10px] leading-relaxed">
                                {isZh
                                  ? '空间蓝图已就绪，点击下方按钮绘制专业手绘素描图'
                                  : 'Spatial blueprint is ready. Click below to render the storyboard sketch.'}
                              </span>
                              <button
                                type="button"
                                disabled={isBusy || generating}
                                onClick={() => void handleDirectRenderBeatSketch(beat)}
                                className="inline-flex items-center gap-1 rounded-md border border-blue-500/45 bg-blue-500/15 px-2.5 py-1 text-[10px] font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-50"
                              >
                                <PenTool className="h-3 w-3" />
                                <span>{isZh ? '绘制素描图' : 'Render Sketch'}</span>
                              </button>
                            </div>
                          )}

                          {/* Live busy overlay for active sketch / blueprint refinement / clay render */}
                          {isBusy && (
                            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-slate-950/75 px-4 text-center backdrop-blur-[2px]">
                              <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
                              <span className="text-[11px] font-medium text-slate-100">
                                {busyAction === 'clay'
                                  ? isZh
                                    ? '正在基于素描图渲染 3D 黏土白模…'
                                    : 'Rendering 3D clay model from sketch…'
                                  : busyAction === 'refine'
                                    ? isZh
                                      ? '正在通过 Agent CLI 精修空间蓝图…'
                                      : 'Refining spatial blueprint via Agent CLI…'
                                    : isZh
                                      ? '正在根据故事蓝图绘制手绘素描图…'
                                      : 'Rendering storyboard sketch from blueprint…'}
                              </span>
                            </div>
                          )}

                          {/* Top-left visual badge */}
                          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-slate-950/75 px-2 py-0.5 text-[10px] font-medium text-slate-100 backdrop-blur-md">
                            {effectiveTab === 'sketch'
                              ? isZh
                                ? '故事手绘素描'
                                : 'Storyboard Sketch'
                              : isZh
                                ? '3D 黏土白模'
                                : '3D Clay Model'}
                          </span>

                          {/* Top-right per-beat representation switcher: 素描 | 白模 */}
                          <div className="absolute right-2 top-2 z-20 flex items-center gap-1 rounded-md bg-slate-950/80 p-0.5 backdrop-blur-md">
                            <button
                              type="button"
                              onClick={() =>
                                setActiveVisualTabByBeat((prev) => ({
                                  ...prev,
                                  [beat.id]: 'sketch',
                                }))
                              }
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                                effectiveTab === 'sketch'
                                  ? 'bg-blue-600 text-white'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              {isZh ? '素描' : 'Sketch'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setActiveVisualTabByBeat((prev) => ({
                                  ...prev,
                                  [beat.id]: 'clay',
                                }))
                              }
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                                effectiveTab === 'clay'
                                  ? 'bg-amber-600 text-white'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              {isZh ? '白模' : 'Clay'}
                            </button>
                          </div>
                        </div>

                        {/* Visual Caption + Action Buttons */}
                        <div className="space-y-2 px-3 py-2.5 text-[10px] text-slate-400">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="truncate text-slate-300"
                              title={beat.imageCaption || beat.cameraViewpoint}
                            >
                              {beat.imageCaption ||
                                beat.cameraViewpoint ||
                                (isZh
                                  ? `节拍 ${String(beat.beatNo).padStart(2, '0')} 故事素描`
                                  : `Beat ${beat.beatNo} sketch`)}
                            </span>
                          </div>

                          {/* Action Buttons: Redraw Sketch | Refine Blueprint | Generate 3D Clay */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy || generating}
                              onClick={() => void handleDirectRenderBeatSketch(beat)}
                              className="inline-flex items-center gap-1 rounded-md border border-blue-500/35 bg-blue-500/12 px-2 py-1 text-[10px] font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-50"
                              title={
                                isZh
                                  ? '按当前六维空间蓝图立即重新绘制手绘素描图'
                                  : 'Re-render storyboard sketch from current blueprint'
                              }
                            >
                              {isBusy && busyAction === 'sketch' ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3 w-3" />
                              )}
                              <span>
                                {isBusy && busyAction === 'sketch'
                                  ? isZh
                                    ? '绘图中…'
                                    : 'Rendering…'
                                  : sketchThumbUrl
                                    ? isZh
                                      ? '重绘素描'
                                      : 'Redraw Sketch'
                                    : isZh
                                      ? '绘制素描'
                                      : 'Render Sketch'}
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
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition disabled:opacity-50 ${
                                isRefining
                                  ? 'border-sky-400/60 bg-sky-500/20 text-sky-100'
                                  : 'border-white/12 bg-white/[0.04] text-slate-200 hover:border-sky-500/40 hover:bg-sky-500/10'
                              }`}
                              title={
                                isZh
                                  ? '输入导演调整指令，由 Agent CLI 精修布局/陈设/外景/透视后自动重绘素描'
                                  : 'Refine spatial blueprint via Agent CLI and re-render sketch'
                              }
                            >
                              {isBusy && busyAction === 'refine' ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <PenTool className="h-3 w-3" />
                              )}
                              <span>{isZh ? '调整构图' : 'Refine Layout'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy || generating || !hasAnySketch}
                              onClick={() => void handleGenerateBeatClay(beat)}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-1 text-[10px] font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                              title={
                                isZh
                                  ? '以当前素描图为结构锚点，生成保持完整布局、陈设、外景与人体姿态的 3D 黏土白模'
                                  : 'Generate a sketch-anchored 3D matte-grey clay white-model'
                              }
                            >
                              {isBusy && busyAction === 'clay' ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Box className="h-3 w-3" />
                              )}
                              <span>
                                {isBusy && busyAction === 'clay'
                                  ? isZh
                                    ? '生成白模中…'
                                    : 'Building Clay…'
                                  : beat.blenderClayRelPath
                                    ? isZh
                                      ? '重绘白模'
                                      : 'Rebuild Clay'
                                    : isZh
                                      ? '生成白模'
                                      : 'Generate Clay'}
                              </span>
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
                                    ? '输入调整指令（如：改两点透视低机位，左侧补充整墙书架，窗外露出雨雾松林）…'
                                    : 'Adjustment note (e.g. lower 2-pt perspective, add walnut bookshelves, misty pines outside window)...'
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
                                  <span>{isZh ? '精修并重绘' : 'Refine & Redraw'}</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Narrative + 6-Dimension Spatial Blueprint Column */}
                      <div className="flex flex-col gap-3 p-4 lg:col-span-7">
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
                          <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-white/8 bg-[#0e121a] p-3 text-[11px] sm:grid-cols-2">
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

      {/* Lightbox Modal for Full-Size Sketch / 3D Clay Preview */}
      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-2xl border border-white/15 bg-[#0c1018] shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="absolute right-3 top-3 z-10 rounded-full bg-black/70 p-1.5 text-slate-200 hover:bg-black"
            >
              <X className="h-4 w-4" />
            </button>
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

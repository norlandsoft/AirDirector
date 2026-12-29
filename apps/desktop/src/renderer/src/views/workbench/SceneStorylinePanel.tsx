import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  Box,
  Camera,
  Check,
  Clock,
  Code2,
  Compass,
  Copy,
  Eye,
  Film,
  FolderOpen,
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
  Users,
  X,
} from 'lucide-react';
import {
  AGENT_CLI_PROVIDERS,
  buildBeat4kReferencePrompt,
  buildBeatBlenderClayScriptPrompt,
  buildBeatClayRenderPrompt,
  buildChapterStorylinePrompt,
  buildStorylineBeatRefinePrompt,
  extractBlenderPythonScript,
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
} from '@airdirector/shared';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';
import { toThumbUrl } from '../../utils/mediaUrl';

type BeatVisualTab = 'sketch' | 'clay' | 'ref4k';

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
 * Rasterizes a sanitized 16:9 storyboard line-art SVG to a crisp 1920x1080 PNG base64 payload
 * on drafting-paper white so it can be persisted as a content-addressed source asset for
 * downstream Blender clay rendering and 4K reference derivation.
 */
async function rasterizeSvgToBase64Png(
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
      reject(new Error('无法光栅化当前素描手稿 SVG，请尝试先重绘本节拍手稿'));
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
  const [directorNote, setDirectorNote] = useState('');

  // Scene-level story visual presentation mode: 'sketch' (素描) | 'clay' (白模)
  const [storyVisualMode, setStoryVisualMode] = useState<'sketch' | 'clay'>('sketch');
  const [runningMultiCam, setRunningMultiCam] = useState(false);
  const [runningAiMultiCam, setRunningAiMultiCam] = useState(false);
  const [batchingBeatClay, setBatchingBeatClay] = useState(false);

  // Per-beat active visual tab override (defaults to storyVisualMode)
  const [activeVisualTabByBeat, setActiveVisualTabByBeat] = useState<Record<string, BeatVisualTab>>(
    {}
  );

  // Per-beat operation status label (e.g. 'refine' | 'blender' | 'ref4k')
  const [beatActionByBeat, setBeatActionByBeat] = useState<
    Record<string, 'refine' | 'blender' | 'ref4k'>
  >({});

  // Single-beat Agent CLI sketch refinement input state
  const [refiningBeatId, setRefiningBeatId] = useState<string | null>(null);
  const [refineInstruction, setRefineInstruction] = useState('');

  // Inline beat narrative edit state
  const [editingBeatId, setEditingBeatId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNarrative, setEditNarrative] = useState('');
  const [editDialogue, setEditDialogue] = useState('');
  const [savingBeat, setSavingBeat] = useState(false);

  // Lightbox preview for SVG sketches, Blender clay renders, and 4K references
  const [lightbox, setLightbox] = useState<
    | { kind: 'svg'; svg: string; title: string; caption: string }
    | { kind: 'image'; url: string; title: string; caption: string }
    | null
  >(null);

  // Blender Python script viewer modal
  const [scriptModal, setScriptModal] = useState<{
    title: string;
    relPath: string;
    code: string;
  } | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);

  useEffect(() => {
    setSelectedAgentId(storedJob?.agentId ?? defaultAgentId);
  }, [defaultAgentId, storedJob?.agentId]);

  useEffect(() => {
    setEditingBeatId(null);
    setRefiningBeatId(null);
    setRefineInstruction('');
    setActiveVisualTabByBeat({});
  }, [chapter?.id]);

  const storyline: ChapterStorylineDoc | null = chapter?.storyline ?? null;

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
   * Collects rich story + context for Agent CLI:
   * - Global Story Bible
   * - Linked script unit full text
   * - Neighboring script units' excerpts (story continuity before & after)
   * - Neighboring chapters' titles, continuity notes, synopsis & spatial layouts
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
        // Pull preceding & following script units for spatial/narrative continuity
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
            surroundingParts.push(`[${item.label} · ${nu.code} ${nu.title}]\n${nText.slice(0, 1200)}`);
          }
        }
      }
    }

    const neighborScenes: StorylineNeighborSceneSummary[] = [];
    const chIdx = chapters.findIndex((c) => c.id === targetChapter.id);
    const pushNeighbor = (rel: 'prev' | 'next', c: ChapterRecord | undefined): void => {
      if (!c) return;
      const layoutHint = c.storyline?.beats
        .map((b) => b.sceneLayout)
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
   * Ensures the beat's sanitized SVG sketch is rasterized and stored in project_assets
   * (`concept_drafts`) so Blender clay & 4K reference derivations inherit its SHA-256 lineage.
   */
  const ensureBeatSketchPngAsset = async (
    beat: ChapterStorylineBeat,
    currentDoc: ChapterStorylineDoc
  ): Promise<{ relPath: string; sha256?: string; title: string }> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) {
      throw new Error('当前无可用项目上下文');
    }
    const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
    if (!safeSvg) {
      throw new Error(
        isZh
          ? '该节拍尚无有效素描线条手稿，请先通过 Agent CLI 绘制手稿。'
          : 'This beat has no valid sketch SVG yet. Generate or redraw the sketch first.'
      );
    }

    const base64Png = await rasterizeSvgToBase64Png(safeSvg, 1920, 1080);
    const saved = await bridge.saveStorylineSketchPng({
      base64Png,
      fileName: `${chapter.code.toLowerCase()}_beat_${String(beat.beatNo).padStart(2, '0')}_sketch.png`,
      title: `${displayCode} 素描手稿 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
      tags: ['故事线手稿', '素描线条图', displayCode.toLowerCase()],
      conceptKey: `${chapter.code}_beat_${beat.beatNo}_sketch`,
    });

    if (beat.sketchPngRelPath !== saved.relPath) {
      await persistBeatPatch(chapter.id, currentDoc, beat.id, {
        sketchPngRelPath: saved.relPath,
      });
    }
    return { relPath: saved.relPath, sha256: saved.sha256, title: saved.title };
  };

  const handleGenerateStoryline = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;

    const targetChapterId = chapter.id;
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
              ? '智能体绘制素描故事手稿失败，请检查「设置 → 智能体设置」中的默认 Agent 配置。'
              : 'Agent CLI failed to draw storyline sketches. Check Settings → Agents.')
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
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已通过 ${targetAgentId} 绘制「${targetDisplayTitle}」素描故事手稿（共 ${parsedDoc.beats.length} 拍）。`
          : `Drew ${parsedDoc.beats.length} storyline line-art sketches for "${targetDisplayTitle}" via ${targetAgentId}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      useAppStore.getState().setStorylineError(targetChapterId, msg);
      useAppStore.getState().setGlobalToast({
        tone: 'err',
        text: isZh ? `素描故事手稿绘制失败：${msg}` : `Sketch storyline generation failed: ${msg}`,
      });
    } finally {
      const curState = useAppStore.getState();
      if (curState.storylineJobs[targetChapterId]?.runId === runId) {
        curState.setStorylineJob(targetChapterId, null);
      }
    }
  };

  /**
   * Single-beat Agent CLI sketch redraw & perspective/layout refinement.
   */
  const handleRefineBeatSketch = async (
    beat: ChapterStorylineBeat,
    beatIndex: number
  ): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || !storyline) return;
    const key = `${chapter.id}::${beat.id}`;
    if (useAppStore.getState().storylineBeatRendering[key]) return;

    setStorylineError(chapter.id, null);
    setStorylineBeatRendering(chapter.id, beat.id, true);
    setBeatActionByBeat((prev) => ({ ...prev, [beat.id]: 'refine' }));

    try {
      const ctx = await gatherStoryContext(chapter);
      const prompt = buildStorylineBeatRefinePrompt({
        projectTitle,
        preset,
        chapterCode: displayCode,
        chapterTitle: displayTitle,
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

      const runId = `sl-refine::${chapter.id}::${beat.id}::${Date.now().toString(36)}`;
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
            (isZh ? '单拍手稿重绘失败' : 'Single-beat sketch refinement failed')
        );
      }

      const patch = parseStorylineBeatRefineOutput(res.stdout);
      await persistBeatPatch(chapter.id, storyline, beat.id, {
        ...(patch.sceneLayout ? { sceneLayout: patch.sceneLayout } : {}),
        ...(patch.characterBlocking ? { characterBlocking: patch.characterBlocking } : {}),
        ...(patch.perspectiveSpec ? { perspectiveSpec: patch.perspectiveSpec } : {}),
        ...(patch.cameraViewpoint ? { cameraViewpoint: patch.cameraViewpoint } : {}),
        ...(patch.visualDirection ? { visualDirection: patch.visualDirection } : {}),
        ...(patch.illustrationPrompt ? { illustrationPrompt: patch.illustrationPrompt } : {}),
        ...(patch.imageCaption ? { imageCaption: patch.imageCaption } : {}),
        sketchSvg: patch.sketchSvg,
        // Sketch changed, invalidate cached raster PNG so future clay/4K uses the new sketch
        sketchPngRelPath: null,
      });

      setActiveVisualTabByBeat((prev) => ({ ...prev, [beat.id]: 'sketch' }));
      setRefiningBeatId(null);
      setRefineInstruction('');
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已重绘节拍 ${String(beat.beatNo).padStart(2, '0')}「${beat.title}」的素描线条手稿与空间透视。`
          : `Redrew sketch & perspective for beat ${beat.beatNo}.`,
      });
    } catch (err) {
      useAppStore
        .getState()
        .setStorylineError(chapter.id, err instanceof Error ? err.message : String(err));
    } finally {
      useAppStore.getState().setStorylineBeatRendering(chapter.id, beat.id, false);
      setBeatActionByBeat((prev) => {
        const next = { ...prev };
        delete next[beat.id];
        return next;
      });
    }
  };

  /**
   * Generates a Blender 3D white-box clay blocking package from the beat's sketch:
   * 1. Rasterizes & saves the sketch PNG to `concept_drafts` (SHA-256 lineage).
   * 2. Agent CLI generates a runnable Blender `bpy` Python white-box script matching layout,
   *    character blocking, perspective, and camera viewpoint.
   * 3. Saves `.py` to `camera_designs` and runs local Blender if installed (`.blend` + clay PNG).
   * 4. If local Blender is not installed and a ComfyUI workstation is enabled, also renders a
   *    3D Blender-style matte-grey clay preview image anchored on the sketch PNG.
   */
  const handleGenerateBlenderClay = async (beat: ChapterStorylineBeat): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || !storyline) return;
    const key = `${chapter.id}::${beat.id}`;
    if (useAppStore.getState().storylineBeatRendering[key]) return;

    setStorylineError(chapter.id, null);
    setStorylineBeatRendering(chapter.id, beat.id, true);
    setBeatActionByBeat((prev) => ({ ...prev, [beat.id]: 'blender' }));

    try {
      // 1. Persist sketch PNG source asset
      const sketchAsset = await ensureBeatSketchPngAsset(beat, storyline);
      const ctx = await gatherStoryContext(chapter);

      // 2. Agent CLI generates runnable Blender Python white-box script
      const bpyPrompt = buildBeatBlenderClayScriptPrompt({
        projectTitle,
        preset,
        chapterCode: displayCode,
        chapterTitle: displayTitle,
        storyline,
        beat,
        bibleExcerpt: ctx.bibleExcerpt,
        scriptExcerpt: ctx.scriptExcerpt,
        options: {
          promptSettings,
          videoType: preset,
          agentId: selectedAgentId,
        },
      });

      const runId = `sl-bpy::${chapter.id}::${beat.id}::${Date.now().toString(36)}`;
      const res = await bridge.runAgentCliTask({
        runId,
        agentId: selectedAgentId,
        prompt: bpyPrompt,
        timeoutSec: 150,
      });
      if (res.cancelled) return;
      if (!res.ok) {
        throw new Error(
          res.error ||
            res.stderr?.trim() ||
            (isZh ? '生成 Blender 白模脚本失败' : 'Failed to generate Blender clay script')
        );
      }

      const pythonCode = extractBlenderPythonScript(res.stdout);
      const savedBlender = await bridge.saveStorylineBlenderScript({
        pythonCode,
        fileName: `${chapter.code.toLowerCase()}_beat_${String(beat.beatNo).padStart(2, '0')}_clay.py`,
        title: `${displayCode} 节拍 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
        tags: ['故事线白模', displayCode.toLowerCase()],
        derivedFromSha256: sketchAsset.sha256,
        derivedFromTitle: sketchAsset.title,
        runLocalBlender: true,
      });

      let clayImageRelPath = savedBlender.clayImageAsset?.relPath ?? null;
      let clayRenderNote = '';

      // 3. Fallback clay preview via ComfyUI (anchored on sketch PNG) when local Blender isn't installed
      if (!clayImageRelPath) {
        const workstations = (await bridge.listWorkstations().catch(() => [])).filter(
          (w) => w.enabled
        );
        const targetWs = workstations.find((w) => w.isDefault) ?? workstations[0];
        if (targetWs) {
          const claySpec = buildBeatClayRenderPrompt({
            chapterTitle: displayTitle,
            storyline,
            beat,
          });
          const jobId = `sl-clay::${chapter.id}::${beat.id}::${Date.now().toString(36)}`;
          const clayResult = await bridge.generateAssetImg2Img({
            jobId,
            scope: 'project',
            workstationId: targetWs.id,
            category: 'concept_drafts',
            prompt: claySpec.prompt,
            negativePrompt: claySpec.negativePrompt,
            references: [{ kind: 'project', relPath: sketchAsset.relPath }],
            aspectRatio: '16:9',
            upscale4k: true,
            title: `${displayCode} Blender 白模预览 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
            tags: ['blender白模', '白模预览', displayCode.toLowerCase()],
            conceptMeta: {
              conceptRole: 'scene_sketch',
              conceptKey: `${chapter.code}_beat_${beat.beatNo}_clay`,
              derivedFromSha256: sketchAsset.sha256,
              derivedFromTitle: sketchAsset.title,
              derivedFromRole: 'scene_sketch',
            },
          });
          clayImageRelPath = clayResult.relPath;
          clayRenderNote = isZh
            ? '（本机未检测到 Blender，已同步保存可运行 .py 白模脚本并基于手稿渲染 3D 白模预览图）'
            : ' (Local Blender not found; saved runnable .py script and rendered 3D clay preview from sketch)';
        } else {
          clayRenderNote = isZh
            ? '（本机未检测到 Blender 且无启用算力节点，已保存可直接在 Blender 中运行的 .py 白模脚本）'
            : ' (Saved runnable Blender .py white-box script; install Blender or enable a workstation to render preview)';
        }
      }

      await persistBeatPatch(chapter.id, storyline, beat.id, {
        sketchPngRelPath: sketchAsset.relPath,
        blenderScriptRelPath: savedBlender.scriptAsset.relPath,
        blenderBlendRelPath: savedBlender.blendAsset?.relPath ?? null,
        blenderClayRelPath: clayImageRelPath,
      });

      if (clayImageRelPath) {
        setActiveVisualTabByBeat((prev) => ({ ...prev, [beat.id]: 'clay' }));
      }

      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已生成节拍 ${String(beat.beatNo).padStart(2, '0')} 的 Blender 白模${savedBlender.blendAsset ? '（含 .py / .blend 与渲染图）' : clayRenderNote}。`
          : `Generated Blender clay white-box for beat ${beat.beatNo}${clayRenderNote}.`,
      });
    } catch (err) {
      useAppStore
        .getState()
        .setStorylineError(chapter.id, err instanceof Error ? err.message : String(err));
    } finally {
      useAppStore.getState().setStorylineBeatRendering(chapter.id, beat.id, false);
      setBeatActionByBeat((prev) => {
        const next = { ...prev };
        delete next[beat.id];
        return next;
      });
    }
  };

  /**
   * Generates a scene-level 6-camera Blender 3D white-box stage directly inside the Story tab (白模 mode).
   */
  const handleRunSceneMultiCamClay = async (customPythonCode?: string): Promise<void> => {
    if (!chapter || !window.airDirector) return;
    setErrorText(null);
    setRunningMultiCam(true);
    try {
      const sceneDescription =
        directorNote.trim() ||
        storyline?.visualTone?.trim() ||
        storyline?.synopsis?.trim() ||
        chapter.continuityNote?.trim() ||
        displayTitle;
      const res = await window.airDirector.runSceneBlenderMultiCam({
        chapterId: chapter.id,
        sceneTitle: displayTitle,
        sceneDescription,
        pythonCode: customPythonCode,
      });
      if (res.chapter) {
        onChapterUpdated(res.chapter);
      }
      if (res.blenderError) {
        setErrorText(res.blenderError);
      } else {
        useAppStore.getState().setGlobalToast({
          tone: 'ok',
          text: isZh
            ? `已生成本场 ${res.cameras.length} 机位 Blender 3D 场景白模`
            : `Rendered ${res.cameras.length} multi-camera Blender 3D clay plates.`,
        });
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningMultiCam(false);
    }
  };

  const handleAiGenerateSceneMultiCamClay = async (): Promise<void> => {
    if (!chapter || !window.airDirector) return;
    setErrorText(null);
    setRunningAiMultiCam(true);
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
      const sceneDesc =
        directorNote.trim() ||
        storyline?.visualTone?.trim() ||
        storyline?.synopsis?.trim() ||
        chapter.continuityNote?.trim() ||
        displayTitle;

      const prompt = [
        `请为影视场景「${displayTitle}」编写一段可直接由无头 Blender（3.x/4.x 通用）执行的 Python (bpy) 多机位 3D 白模脚本。`,
        `场景空间与剧情描述：${sceneDesc}`,
        shotSummaryLines ? `\n本场分镜与人物站位需求：\n${shotSummaryLines}` : '',
        '',
        '严格要求（仅输出一个 ```python ... ``` 代码块）：',
        '1. 从 `os.environ.get("AIRDIRECTOR_OUT_DIR", os.getcwd())` 读取输出目录。',
        '2. 使用 `bpy.ops.wm.read_factory_settings(use_empty=True)` 与 `scene.render.engine = "BLENDER_WORKBENCH"`（1920x1080 PNG 哑光白模，快速无头渲染）。',
        '3. 搭建真实比例的建筑空间壳体、门窗、家具道具，并在剧情对应位置放置带朝向指示的简化人体站位代理体块（Proxy Mannequins）。',
        '4. 严格遵守电影 180° 轴线规则，在同一 3D 场景同侧架设 6 台机位：`CAM_01_WIDE`（主全景 28mm, role="master_wide"）、`CAM_02_MED_TWO`（中景双人 35mm, role="ots"）、`CAM_03_OTS_A`（过肩A 50mm, role="ots"）、`CAM_04_OTS_B`（过肩反打B 50mm, role="reverse"）、`CAM_05_CU_A`（近景A 85mm, role="closeup"）、`CAM_06_CU_B`（近景B 85mm, role="closeup"）。',
        '5. 保存 `os.path.join(OUT_DIR, "scene.blend")`，渲染 6 张 `<id>.png`，并写入 `os.path.join(OUT_DIR, "cameras.json")` 格式 `{"cameras":[{"id":"CAM_01_WIDE","label":"主全景 (28mm)","role":"master_wide","lensMm":"28mm","fileName":"CAM_01_WIDE.png"}]}`。',
      ]
        .filter(Boolean)
        .join('\n');

      const runId = `blender-mc-${Date.now().toString(36)}`;
      const res = await window.airDirector.runAgentCliTask({
        runId,
        agentId: selectedAgentId,
        prompt,
        timeoutSec: 180,
      });
      if (!res.ok || !res.stdout?.trim()) {
        throw new Error(res.stderr || res.error || 'Agent 未返回有效的 Blender 白模脚本');
      }
      await handleRunSceneMultiCamClay(res.stdout);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningAiMultiCam(false);
    }
  };

  const handleBatchGenerateBeatClay = async (): Promise<void> => {
    if (!storyline || batchingBeatClay) return;
    const missing = storyline.beats.filter((b) => !b.blenderClayRelPath && sanitizeStorylineSvg(b.sketchSvg));
    const targets =
      missing.length > 0
        ? missing
        : storyline.beats.filter((b) => sanitizeStorylineSvg(b.sketchSvg));
    if (targets.length === 0) return;

    setBatchingBeatClay(true);
    try {
      for (const beat of targets) {
        await handleGenerateBlenderClay(beat);
      }
    } finally {
      setBatchingBeatClay(false);
    }
  };

  const handleSwitchStoryVisualMode = (mode: 'sketch' | 'clay'): void => {
    setStoryVisualMode(mode);
    setActiveVisualTabByBeat({});
  };

  /**
   * Derives a 4K cinematic reference image strictly anchored on the beat's line-art sketch
   * (and Blender clay render if already generated).
   */
  const handleGenerate4kReference = async (beat: ChapterStorylineBeat): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter || !storyline) return;
    const key = `${chapter.id}::${beat.id}`;
    if (useAppStore.getState().storylineBeatRendering[key]) return;

    setStorylineError(chapter.id, null);
    setStorylineBeatRendering(chapter.id, beat.id, true);
    setBeatActionByBeat((prev) => ({ ...prev, [beat.id]: 'ref4k' }));

    try {
      const workstations = (await bridge.listWorkstations().catch(() => [])).filter((w) => w.enabled);
      const targetWs = workstations.find((w) => w.isDefault) ?? workstations[0];
      if (!targetWs) {
        throw new Error(
          isZh
            ? '未找到可用的远程算力节点，请先在「设置 → 算力节点」中启用 ComfyUI 节点后再生成 4K 参考图。'
            : 'No enabled ComfyUI workstation found. Enable one in Settings → Workstations to generate 4K references.'
        );
      }

      const sketchAsset = await ensureBeatSketchPngAsset(beat, storyline);
      const refs: Array<{ kind: 'project'; relPath: string }> = [
        { kind: 'project', relPath: sketchAsset.relPath },
      ];
      const hasClayRef = Boolean(beat.blenderClayRelPath);
      if (beat.blenderClayRelPath) {
        refs.push({ kind: 'project', relPath: beat.blenderClayRelPath });
      }

      const ref4kSpec = buildBeat4kReferencePrompt({
        chapterTitle: displayTitle,
        storyline,
        beat,
        hasClayReference: hasClayRef,
      });

      const jobId = `sl-4k::${chapter.id}::${beat.id}::${Date.now().toString(36)}`;
      const result = await bridge.generateAssetImg2Img({
        jobId,
        scope: 'project',
        workstationId: targetWs.id,
        category: 'concept_drafts',
        prompt: ref4kSpec.prompt,
        negativePrompt: ref4kSpec.negativePrompt,
        references: refs,
        aspectRatio: '16:9',
        upscale4k: true,
        title: `${displayCode} 4K 参考图 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
        tags: ['故事线4k参考图', '4k', displayCode.toLowerCase()],
        conceptMeta: {
          conceptRole: 'scene_sketch',
          conceptKey: `${chapter.code}_beat_${beat.beatNo}_4k`,
          derivedFromSha256: sketchAsset.sha256,
          derivedFromTitle: sketchAsset.title,
          derivedFromRole: 'scene_sketch',
        },
      });

      await persistBeatPatch(chapter.id, storyline, beat.id, {
        sketchPngRelPath: sketchAsset.relPath,
        ref4kRelPath: result.relPath,
        imageRelPath: result.relPath,
        imageSource: 'local',
      });

      setActiveVisualTabByBeat((prev) => ({ ...prev, [beat.id]: 'ref4k' }));
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已基于素描手稿生成节拍 ${String(beat.beatNo).padStart(2, '0')} 的 ${result.upscaled4k ? '4K ' : ''}参考图。`
          : `Generated ${result.upscaled4k ? '4K ' : ''}reference image for beat ${beat.beatNo} from sketch.`,
      });
    } catch (err) {
      useAppStore
        .getState()
        .setStorylineError(chapter.id, err instanceof Error ? err.message : String(err));
    } finally {
      useAppStore.getState().setStorylineBeatRendering(chapter.id, beat.id, false);
      setBeatActionByBeat((prev) => {
        const next = { ...prev };
        delete next[beat.id];
        return next;
      });
    }
  };

  const handleViewBlenderScript = async (beat: ChapterStorylineBeat): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !beat.blenderScriptRelPath) return;
    try {
      const code = await bridge.readStorylineTextAsset(beat.blenderScriptRelPath);
      setCopiedScript(false);
      setScriptModal({
        title: `${displayCode} · Beat ${String(beat.beatNo).padStart(2, '0')} · ${beat.title} (Blender bpy)`,
        relPath: beat.blenderScriptRelPath,
        code,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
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
            ? '请先在左侧选择或创建一个场景，再通过 Agent CLI 绘制当前场景的素描故事手稿。'
            : 'Select or create a scene on the left to draw its storyline sketches via Agent CLI.'}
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
          {/* Presentation Mode Switcher: 素描 | 白模 */}
          <div className="inline-flex shrink-0 items-center rounded-md border border-white/10 bg-[#0d1119] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => handleSwitchStoryVisualMode('sketch')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-0.5 font-medium transition ${
                storyVisualMode === 'sketch'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <PenTool className="h-3 w-3" />
              <span>{isZh ? '素描' : 'Sketch'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchStoryVisualMode('clay')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-0.5 font-medium transition ${
                storyVisualMode === 'clay'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Box className="h-3 w-3" />
              <span>{isZh ? '白模' : '3D Clay'}</span>
            </button>
          </div>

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
          <input
            type="text"
            value={directorNote}
            onChange={(e) => setDirectorNote(e.target.value)}
            placeholder={
              isZh
                ? '可选：补充空间布局、人物站位、透视或视角要求（如：两点透视低机位、紧凑悬疑）…'
                : 'Optional: scene layout, blocking, perspective or camera angle notes...'
            }
            className="min-w-[200px] flex-1 rounded-md border border-white/10 bg-[#11151e] px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-blue-500/50"
          />
        </div>

        {(storyline || generating) && (
          <div className="flex shrink-0 items-center gap-2">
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

            {storyline && !generating && storyVisualMode === 'clay' && (
              <button
                type="button"
                disabled={batchingBeatClay}
                onClick={() => void handleBatchGenerateBeatClay()}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/45 bg-amber-500/15 px-3 py-1 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
              >
                {batchingBeatClay ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Box className="h-3.5 w-3.5" />
                )}
                <span>
                  {batchingBeatClay
                    ? isZh
                      ? '批量生成白模中…'
                      : 'Building Clay…'
                    : isZh
                      ? '批量生成节拍白模'
                      : 'Batch Beat Clay'}
                </span>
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
                  <span>{isZh ? '停止绘制' : 'Stop'}</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{isZh ? '重新绘制素描手稿' : 'Redraw Story Sketches'}</span>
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
                  ? `正在通过 ${selectedAgentId} 绘制「${displayCode} · ${displayTitle}」素描线条手稿…`
                  : `Drawing line-art storyline sketches for "${displayTitle}" via ${selectedAgentId}...`}
              </div>
              <div className="text-[11px] text-blue-300/80">
                {isZh
                  ? '基于故事正文、故事圣经与前后场景上下文推演场景外观布局、人物站位、透视关系与视角，直接绘制 16:9 素描线条图（后续可按需派生 Blender 白模与 4K 参考图）。'
                  : 'Deriving scene layout, character blocking, perspective, and camera angles from story & surrounding context into 16:9 line-art sketches.'}
              </div>
            </div>
          </div>
        )}

        {storyVisualMode === 'clay' && (
          <section
            className="rounded-2xl border p-4 space-y-3"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {(() => {
              const stageCams = chapter.storyline?.anchorPack?.blenderStage?.cameras ?? [];
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Box className="h-4 w-4 text-amber-400" />
                      <h3 className="text-xs font-semibold text-slate-100">
                        {isZh
                          ? `${displayCode} · 整场 Blender 3D 多机位白模`
                          : `${displayCode} · Scene Blender 3D Multi-Camera White-Box`}
                      </h3>
                      <span className="mono rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {stageCams.length} {isZh ? '机位' : 'cams'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={runningMultiCam || runningAiMultiCam}
                        onClick={() => void handleRunSceneMultiCamClay()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-45"
                      >
                        {runningMultiCam ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Box className="h-3.5 w-3.5" />
                        )}
                        <span>{isZh ? '快速生成 6 机位场景白模' : 'Render 6-Cam Clay'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={runningMultiCam || runningAiMultiCam}
                        onClick={() => void handleAiGenerateSceneMultiCamClay()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-45"
                      >
                        {runningAiMultiCam ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        <span>{isZh ? 'AI 按剧情定制 3D 白模' : 'AI Custom 3D Stage'}</span>
                      </button>
                    </div>
                  </div>

                  {stageCams.length > 0 ? (
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                      {stageCams.map((cam) => {
                        const url = buildMediaUrl(cam.clayRelPath, 'local', projectId);
                        const fullUrl = buildFullMediaUrl(cam.clayRelPath, 'local', projectId);
                        return (
                          <button
                            key={cam.id}
                            type="button"
                            onClick={() =>
                              fullUrl &&
                              setLightbox({
                                kind: 'image',
                                url: fullUrl,
                                title: `${displayCode} · ${cam.id} ${cam.label}`,
                                caption: `${cam.lensMm} · ${cam.role}`,
                              })
                            }
                            className="group overflow-hidden rounded-xl border border-white/10 bg-[#0d111a] text-left transition hover:border-amber-500/50"
                          >
                            <div className="relative aspect-video w-full bg-black/50">
                              {url ? (
                                <img
                                  src={url}
                                  alt={cam.label}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                />
                              ) : (
                                <div className="flex h-full items-center justify-center text-[10px] text-slate-600">
                                  {isZh ? '暂无白模' : 'None'}
                                </div>
                              )}
                              <span className="mono absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[9px] text-white">
                                {cam.lensMm}
                              </span>
                            </div>
                            <div className="truncate px-2 py-1.5 text-[10px] font-medium text-slate-200">
                              {cam.label}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-white/10 bg-black/15 px-4 py-3 text-[11px] text-slate-400">
                      {isZh
                        ? '本场尚未渲染整场多机位白模，可点击右上角快速生成 6 机位 3D 空间白模，或在下方逐拍生成单拍 Blender 白模。'
                        : 'No multi-camera 3D clay stage yet. Generate a 6-camera white-box above or build per-beat clay below.'}
                    </div>
                  )}
                </>
              );
            })()}
          </section>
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
                ? `为「${displayCode} · ${displayTitle}」绘制素描故事手稿`
                : `Draw Line-Art Story Sketches for "${displayTitle}"`}
            </h3>
            <p className="mt-2 max-w-lg text-xs leading-relaxed text-slate-400">
              {isZh
                ? `调用 Agent CLI 结合当前剧情${chapter.sourceUnitTitle ? `（关联《${chapter.sourceUnitTitle}》）` : ''}与前后场景上下文，直接绘制 16:9 素描线条手稿——重点推演合理的场景外观与空间布局、人物站位、透视关系与视角（无需高清写实图片）；手稿确认后，可单拍微调透视构图，或进一步生成 Blender 白模与 4K 参考图。`
                : `Use Agent CLI with full story and surrounding scene context to draw 16:9 line-art sketches focused on scene geometry, layout, character blocking, perspective, and viewpoint—then optionally derive Blender clay models and 4K reference frames.`}
            </p>
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerateStoryline()}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-blue-500 disabled:opacity-50"
            >
              <PenTool className="h-4 w-4" />
              <span>{isZh ? '一键绘制素描故事手稿' : 'Draw Line-Art Story Sketches'}</span>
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
                        ? `${storyline.beats.length} 拍素描手稿 · ${shots.length} 个镜头`
                        : `${storyline.beats.length} sketch beats · ${shots.length} shots`}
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

            {/* Illustrated Line-Art Sketch Beats Timeline */}
            <div className="relative space-y-5 pl-6 before:absolute before:bottom-4 before:left-2.5 before:top-4 before:w-px before:bg-white/10">
              {storyline.beats.map((beat, idx) => {
                const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
                const clayThumbUrl = buildMediaUrl(beat.blenderClayRelPath, 'local', projectId);
                const clayFullUrl = buildFullMediaUrl(beat.blenderClayRelPath, 'local', projectId);
                const effectiveRef4kPath = beat.ref4kRelPath ?? beat.imageRelPath;
                const ref4kThumbUrl = buildMediaUrl(
                  effectiveRef4kPath,
                  beat.imageSource ?? 'local',
                  projectId
                );
                const ref4kFullUrl = buildFullMediaUrl(
                  effectiveRef4kPath,
                  beat.imageSource ?? 'local',
                  projectId
                );

                const hasClay = Boolean(clayThumbUrl || beat.blenderScriptRelPath);
                const hasRef4k = Boolean(ref4kThumbUrl);

                const preferredTab: BeatVisualTab =
                  activeVisualTabByBeat[beat.id] ?? storyVisualMode;
                const effectiveTab: BeatVisualTab =
                  preferredTab === 'clay'
                    ? 'clay'
                    : preferredTab === 'ref4k' && ref4kThumbUrl
                      ? 'ref4k'
                      : safeSvg
                        ? 'sketch'
                        : clayThumbUrl
                          ? 'clay'
                          : ref4kThumbUrl
                            ? 'ref4k'
                            : storyVisualMode;

                const isBusy =
                  Boolean(storylineBeatRendering[`${chapterId}::${beat.id}`]) ||
                  globalTasks.some(
                    (t) =>
                      (t.kind === 'asset_image' || t.kind === 'agent_cli') &&
                      (t.status === 'queued' || t.status === 'running') &&
                      (t.taskId.startsWith(`sl-4k::${chapterId}::${beat.id}::`) ||
                        t.taskId.startsWith(`sl-clay::${chapterId}::${beat.id}::`) ||
                        t.taskId.startsWith(`sl-bpy::${chapterId}::${beat.id}::`) ||
                        t.taskId.startsWith(`sl-refine::${chapterId}::${beat.id}::`))
                  );
                const busyAction = beatActionByBeat[beat.id];
                const isEditing = editingBeatId === beat.id;
                const isRefining = refiningBeatId === beat.id;
                const hasSpatialSpecs = Boolean(
                  beat.sceneLayout ||
                    beat.characterBlocking ||
                    beat.perspectiveSpec ||
                    beat.cameraViewpoint
                );

                return (
                  <article
                    key={beat.id}
                    className="relative overflow-hidden rounded-2xl border transition hover:border-blue-500/35"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {/* Timeline Node Dot */}
                    <span className="mono absolute -left-[22px] top-6 flex h-5 w-5 items-center justify-center rounded-full border border-blue-500/60 bg-[#0d1119] text-[9px] font-bold text-blue-300">
                      {idx + 1}
                    </span>

                    <div className="grid grid-cols-1 lg:grid-cols-12">
                      {/* Visual Column (16:9 Line-Art Sketch + Blender Clay + 4K Reference) */}
                      <div className="relative flex flex-col justify-between border-b border-white/8 bg-[#0b0f17] lg:col-span-5 lg:border-b-0 lg:border-r">
                        <div className="relative aspect-video w-full overflow-hidden bg-[#f8f6f0]">
                          {effectiveTab === 'sketch' && safeSvg ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  kind: 'svg',
                                  svg: safeSvg,
                                  title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（素描手稿）`,
                                  caption:
                                    beat.imageCaption ||
                                    beat.perspectiveSpec ||
                                    beat.cameraViewpoint ||
                                    beat.visualDirection,
                                })
                              }
                              className="group relative block h-full w-full overflow-hidden bg-[#f8f6f0] text-left"
                              title={isZh ? '点击放大检视素描手稿与透视线条' : 'Click to zoom sketch'}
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
                                  title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（Blender 白模）`,
                                  caption: beat.sceneLayout || beat.perspectiveSpec || beat.visualDirection,
                                })
                              }
                              className="group relative block h-full w-full overflow-hidden bg-[#141820]"
                            >
                              <img
                                src={clayThumbUrl}
                                alt={`${beat.title} Blender clay`}
                                loading="lazy"
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                              />
                            </button>
                          ) : effectiveTab === 'ref4k' && ref4kThumbUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                ref4kFullUrl &&
                                setLightbox({
                                  kind: 'image',
                                  url: ref4kFullUrl,
                                  title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}（4K 参考图）`,
                                  caption: beat.imageCaption || beat.visualDirection,
                                })
                              }
                              className="group relative block h-full w-full overflow-hidden bg-[#0a0e16]"
                            >
                              <img
                                src={ref4kThumbUrl}
                                alt={`${beat.title} 4K reference`}
                                loading="lazy"
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                              />
                            </button>
                          ) : effectiveTab === 'clay' ? (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#111622] p-4 text-center text-slate-400">
                              <Box className="h-6 w-6 text-amber-400/75" />
                              <span className="max-w-[260px] text-[10px] leading-relaxed">
                                {isZh
                                  ? '本拍尚未生成 Blender 白模预览，点击下方按钮立即生成'
                                  : 'No Blender 3D clay yet for this beat.'}
                              </span>
                              {safeSvg && (
                                <button
                                  type="button"
                                  disabled={isBusy || generating}
                                  onClick={() => void handleGenerateBlenderClay(beat)}
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[10px] font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                                >
                                  {isBusy && busyAction === 'blender' ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Box className="h-3 w-3" />
                                  )}
                                  <span>{isZh ? '生成本拍 Blender 白模' : 'Build Beat Clay'}</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#111622] p-4 text-center text-slate-400">
                              <PenTool className="h-6 w-6 text-slate-500" />
                              <span className="max-w-[260px] text-[10px] leading-relaxed">
                                {isZh
                                  ? '暂无素描线条手稿，点击下方「重绘手稿」由 Agent CLI 绘制'
                                  : 'No line-art sketch yet. Click Redraw Sketch to generate via Agent CLI.'}
                              </span>
                            </div>
                          )}

                          {/* Top-left visual badge */}
                          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-slate-950/75 px-2 py-0.5 text-[10px] font-medium text-slate-100 backdrop-blur-md">
                            {effectiveTab === 'sketch'
                              ? isZh
                                ? '素描线条手稿'
                                : 'Line-Art Sketch'
                              : effectiveTab === 'clay'
                                ? isZh
                                  ? 'Blender 白模'
                                  : 'Blender Clay'
                                : isZh
                                  ? '4K 参考图'
                                  : '4K Reference'}
                          </span>

                          {/* Top-right view mode switcher when derived outputs exist */}
                          {(hasClay || hasRef4k) && (
                            <div className="absolute right-2 top-2 flex items-center gap-1 rounded-md bg-slate-950/80 p-0.5 backdrop-blur-md">
                              {safeSvg && (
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
                                  {isZh ? '手稿' : 'Sketch'}
                                </button>
                              )}
                              {clayThumbUrl && (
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
                              )}
                              {ref4kThumbUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActiveVisualTabByBeat((prev) => ({
                                      ...prev,
                                      [beat.id]: 'ref4k',
                                    }))
                                  }
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                                    effectiveTab === 'ref4k'
                                      ? 'bg-violet-600 text-white'
                                      : 'text-slate-300 hover:text-white'
                                  }`}
                                >
                                  {isZh ? '4K图' : '4K'}
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Visual Caption + Downstream Derivation Actions */}
                        <div className="space-y-2 px-3 py-2.5 text-[10px] text-slate-400">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="truncate text-slate-300"
                              title={beat.imageCaption || beat.cameraViewpoint}
                            >
                              {beat.imageCaption ||
                                beat.cameraViewpoint ||
                                (isZh
                                  ? `节拍 ${String(beat.beatNo).padStart(2, '0')} 素描手稿`
                                  : `Beat ${beat.beatNo} sketch`)}
                            </span>
                            {beat.blenderScriptRelPath && (
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleViewBlenderScript(beat)}
                                  className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200 transition hover:bg-amber-500/20"
                                  title={isZh ? '查看或复制 Blender Python 白模脚本' : 'View Blender bpy script'}
                                >
                                  <Code2 className="h-2.5 w-2.5" />
                                  <span>.py</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void window.airDirector?.revealProjectAssetFile(
                                      beat.blenderBlendRelPath ?? beat.blenderScriptRelPath!
                                    )
                                  }
                                  className="inline-flex items-center rounded border border-white/10 bg-white/5 p-0.5 text-slate-300 transition hover:border-amber-500/40 hover:text-amber-200"
                                  title={isZh ? '在 Finder 中定位白模文件' : 'Reveal Blender file'}
                                >
                                  <FolderOpen className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Action Buttons: Redraw Sketch | Blender Clay | 4K Reference */}
                          <div className="flex flex-wrap items-center gap-1.5">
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
                                  ? 'border-blue-400/60 bg-blue-500/20 text-blue-100'
                                  : 'border-blue-500/35 bg-blue-500/12 text-blue-200 hover:bg-blue-500/25'
                              }`}
                            >
                              {isBusy && busyAction === 'refine' ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <PenTool className="h-3 w-3" />
                              )}
                              <span>
                                {isBusy && busyAction === 'refine'
                                  ? isZh
                                    ? '重绘中…'
                                    : 'Redrawing…'
                                  : isZh
                                    ? '重绘手稿'
                                    : 'Redraw Sketch'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy || generating || !safeSvg}
                              onClick={() => void handleGenerateBlenderClay(beat)}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-1 text-[10px] font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                              title={
                                isZh
                                  ? '基于素描手稿生成可运行的 Blender 白模脚本（.py）与 3D 白模预览'
                                  : 'Generate runnable Blender white-box .py script & clay preview from sketch'
                              }
                            >
                              {isBusy && busyAction === 'blender' ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Box className="h-3 w-3" />
                              )}
                              <span>
                                {isBusy && busyAction === 'blender'
                                  ? isZh
                                    ? '生成白模中…'
                                    : 'Building Clay…'
                                  : beat.blenderScriptRelPath
                                    ? isZh
                                      ? '重建 Blender 白模'
                                      : 'Rebuild Clay'
                                    : isZh
                                      ? 'Blender 白模'
                                      : 'Blender Clay'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy || generating || !safeSvg}
                              onClick={() => void handleGenerate4kReference(beat)}
                              className="inline-flex items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/12 px-2 py-1 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
                              title={
                                isZh
                                  ? '严格继承素描手稿的布局、人物位置与透视视角，生成 4K 参考图'
                                  : 'Generate a 4K reference frame locked to this sketch layout & perspective'
                              }
                            >
                              {isBusy && busyAction === 'ref4k' ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Sparkles className="h-3 w-3" />
                              )}
                              <span>
                                {isBusy && busyAction === 'ref4k'
                                  ? isZh
                                    ? '生成 4K 中…'
                                    : 'Rendering 4K…'
                                  : hasRef4k
                                    ? isZh
                                      ? '重绘 4K 参考图'
                                      : 'Re-render 4K'
                                    : isZh
                                      ? '4K 参考图'
                                      : '4K Reference'}
                              </span>
                            </button>
                          </div>

                          {/* Single-Beat Sketch Refinement Bar */}
                          {isRefining && (
                            <div className="space-y-1.5 rounded-lg border border-blue-500/30 bg-[#0e1420] p-2">
                              <input
                                type="text"
                                value={refineInstruction}
                                onChange={(e) => setRefineInstruction(e.target.value)}
                                placeholder={
                                  isZh
                                    ? '输入调整指令（如：改两点透视低机位，人物移至右侧窗前）…'
                                    : 'Adjustment note (e.g. lower camera, 2-point perspective, move character near window)...'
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
                                  <span>{isZh ? 'Agent CLI 重绘' : 'Redraw via CLI'}</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Narrative + Spatial/Perspective Blueprint Column */}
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

                        {/* Spatial, Blocking, Perspective & Viewpoint Blueprint Grid */}
                        {hasSpatialSpecs && (
                          <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/8 bg-[#0e121a] p-2.5 text-[11px] sm:grid-cols-2">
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

      {/* Lightbox Modal for Full-Size Sketch / Clay / 4K Preview */}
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

      {/* Blender Python White-Box Script Modal */}
      {scriptModal && (
        <div
          onClick={() => setScriptModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0d111a] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-slate-100">
                  {scriptModal.title}
                </div>
                <div className="mono mt-0.5 truncate text-[10px] text-slate-400">
                  {scriptModal.relPath}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(scriptModal.code);
                    setCopiedScript(true);
                    setTimeout(() => setCopiedScript(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                >
                  {copiedScript ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedScript ? (isZh ? '已复制' : 'Copied') : isZh ? '复制脚本' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void window.airDirector?.revealProjectAssetFile(scriptModal.relPath)
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 text-[11px] text-amber-200 hover:bg-amber-500/20"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? '在 Finder 显示' : 'Reveal'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setScriptModal(null)}
                  className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="border-b border-white/8 bg-amber-500/[0.06] px-4 py-2 text-[11px] text-amber-200/90">
              {isZh
                ? '在 Blender 中打开 Scripting 工作区运行此脚本，或执行：'
                : 'Run in Blender Scripting workspace or via CLI: '}
              <code className="mono ml-1 rounded bg-black/40 px-1.5 py-0.5 text-[10px] text-amber-100">
                blender --background --python {scriptModal.relPath.split('/').pop()} -- --blend-out
                scene.blend --render-out clay.png
              </code>
            </div>
            <pre className="mono flex-1 overflow-auto p-4 text-[11px] leading-relaxed text-slate-200">
              <code>{scriptModal.code}</code>
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

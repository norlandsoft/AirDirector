import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  Camera,
  Check,
  Clock,
  Film,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Quote,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  AGENT_CLI_PROVIDERS,
  buildChapterStorylinePrompt,
  formatScriptBibleDocument,
  parseChapterStorylineOutput,
  sanitizeStorylineSvg,
  type AgentCliProvider,
  type ChapterRecord,
  type ChapterStorylineBeat,
  type ChapterStorylineDoc,
  type PresetId,
  type ShotRecord,
  type StorylineAssetCandidate,
  type StorylineShotSummary,
} from '@airdirector/shared';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';
import { toThumbUrl } from '../../utils/mediaUrl';

interface SceneStorylinePanelProps {
  projectId: string;
  projectTitle: string;
  preset: PresetId;
  chapter: ChapterRecord | null;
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

export function SceneStorylinePanel({
  projectId,
  projectTitle,
  preset,
  chapter,
  displayCode,
  displayTitle,
  shots,
  isZh,
  onOpenShotEditor,
  onChapterUpdated,
}: SceneStorylinePanelProps): React.JSX.Element {
  const defaultAgentId = useAppStore((s) => s.defaultAgentId);
  const promptSettings = useAppStore((s) => s.promptSettings);
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);

  const [selectedAgentId, setSelectedAgentId] = useState<AgentCliProvider>(defaultAgentId);
  const [directorNote, setDirectorNote] = useState('');
  const [generating, setGenerating] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Per-beat visual mode override (allows toggling between matched/AI image and SVG sketch when both exist)
  const [preferSketchByBeat, setPreferSketchByBeat] = useState<Record<string, boolean>>({});
  const [renderingBeatIds, setRenderingBeatIds] = useState<Record<string, boolean>>({});
  const [batchRenderingImages, setBatchRenderingImages] = useState(false);

  // Inline beat narrative edit state
  const [editingBeatId, setEditingBeatId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNarrative, setEditNarrative] = useState('');
  const [editDialogue, setEditDialogue] = useState('');
  const [savingBeat, setSavingBeat] = useState(false);

  // Lightbox preview for beat images
  const [lightbox, setLightbox] = useState<{ url: string; title: string; caption: string } | null>(
    null
  );

  useEffect(() => {
    setSelectedAgentId(defaultAgentId);
  }, [defaultAgentId]);

  useEffect(() => {
    setErrorText(null);
    setEditingBeatId(null);
    setPreferSketchByBeat({});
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

  const handleGenerateStoryline = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return;

    if (generating && activeRunId) {
      cancelledRef.current = true;
      await bridge.cancelAgentCliRun(activeRunId);
      setGenerating(false);
      setActiveRunId(null);
      return;
    }

    cancelledRef.current = false;
    setErrorText(null);
    const runId = `storyline-${chapter.id.slice(-8)}-${Date.now().toString(36)}`;
    setActiveRunId(runId);
    setGenerating(true);

    try {
      // 1. Gather linked script unit + Story Bible + project visual assets
      const [scriptIndex, projectAssetsRes] = await Promise.all([
        bridge.getScriptIndex().catch(() => null),
        bridge.queryProjectAssets({ format: 'image' }).catch(() => null),
      ]);

      let bibleExcerpt = '';
      let scriptExcerpt = '';
      if (scriptIndex) {
        bibleExcerpt = formatScriptBibleDocument(scriptIndex.bible);
        const matchedUnit =
          (chapter.sourceUnitId
            ? scriptIndex.units.find((u) => u.id === chapter.sourceUnitId)
            : undefined) ??
          (chapter.sourceUnitTitle
            ? scriptIndex.units.find(
                (u) =>
                  `${u.code} ${u.title}` === chapter.sourceUnitTitle ||
                  u.title === chapter.sourceUnitTitle
              )
            : undefined);
        if (matchedUnit) {
          const content = await bridge.readScriptUnit(matchedUnit.id).catch(() => null);
          if (content) {
            scriptExcerpt =
              content.scriptText.trim() ||
              content.expandedText.trim() ||
              content.sourceText.trim();
          }
        }
      }

      // 2. Build allowed relative paths & per-shot fallback images so Agent output is grounded
      const allowedRelPaths = new Map<string, 'local' | 'global_link'>();
      const shotFallbackImages = new Map<
        number,
        { relPath: string; source: 'local' | 'global_link'; caption?: string }
      >();

      const shotSummaries: StorylineShotSummary[] = shots.map((s, idx) => {
        const shotNo = s.shotNo || idx + 1;
        const brief = s.brief;
        let imageRelPath: string | null = null;
        let imageSource: 'local' | 'global_link' = 'local';
        let imageCaption = s.title ?? `Shot ${String(shotNo).padStart(3, '0')}`;

        if (brief?.startFrameRelPath) {
          imageRelPath = brief.startFrameRelPath;
          imageSource = brief.startFrameSource ?? 'local';
          allowedRelPaths.set(imageRelPath, imageSource);
        } else if (brief?.endFrameRelPath) {
          imageRelPath = brief.endFrameRelPath;
          imageSource = brief.endFrameSource ?? 'local';
          allowedRelPaths.set(imageRelPath, imageSource);
        } else if (brief?.referenceAssets && brief.referenceAssets.length > 0) {
          const firstImgRef = brief.referenceAssets.find(
            (r) => !/\.(wav|mp3|m4a|flac|ogg|aac)$/i.test(r.relPath)
          );
          if (firstImgRef) {
            imageRelPath = firstImgRef.relPath;
            imageSource = firstImgRef.source;
            imageCaption = firstImgRef.title;
            allowedRelPaths.set(imageRelPath, imageSource);
          }
        }

        if (brief?.referenceAssets) {
          for (const ref of brief.referenceAssets) {
            if (!/\.(wav|mp3|m4a|flac|ogg|aac)$/i.test(ref.relPath)) {
              allowedRelPaths.set(ref.relPath, ref.source);
            }
          }
        }

        if (imageRelPath) {
          shotFallbackImages.set(shotNo, {
            relPath: imageRelPath,
            source: imageSource,
            caption: imageCaption,
          });
        }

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
          imageRelPath,
          imageSource,
          imageCaption,
        };
      });

      const availableAssets: StorylineAssetCandidate[] = [];
      for (const asset of projectAssetsRes?.assets ?? []) {
        if (!asset.mimeType.startsWith('image/')) continue;
        allowedRelPaths.set(asset.relPath, asset.source);
        availableAssets.push({
          relPath: asset.relPath,
          source: asset.source,
          title: asset.title,
          category: asset.category,
          tags: asset.tags,
        });
      }

      // 3. Build prompt & call Agent CLI
      const prompt = buildChapterStorylinePrompt({
        projectTitle,
        preset,
        chapterCode: displayCode,
        chapterTitle: displayTitle,
        continuityNote: chapter.continuityNote,
        scriptExcerpt,
        bibleExcerpt,
        shots: shotSummaries,
        availableAssets,
        directorInstruction: directorNote,
        options: {
          promptSettings,
          videoType: preset,
          agentId: selectedAgentId,
        },
      });

      const res = await bridge.runAgentCliTask({
        runId,
        agentId: selectedAgentId,
        prompt,
        timeoutSec: 150,
      });

      if (res.cancelled || cancelledRef.current) return;
      if (!res.ok) {
        throw new Error(
          res.error ||
            res.stderr?.trim() ||
            (isZh
              ? '智能体生成故事线失败，请检查「设置 → 智能体设置」中的默认 Agent 配置。'
              : 'Agent CLI failed to generate storyline. Check Settings → Agents.')
        );
      }

      const parsedDoc = parseChapterStorylineOutput(res.stdout, {
        agentId: selectedAgentId,
        fallbackHeadline: `${displayCode} · ${displayTitle}`,
        allowedRelPaths,
        shotFallbackImages,
      });

      const updated = await bridge.updateChapterStoryline(chapter.id, parsedDoc);
      if (updated) {
        onChapterUpdated(updated);
      }
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已生成「${displayTitle}」图文故事线（共 ${parsedDoc.beats.length} 个故事节拍）。`
          : `Generated illustrated storyline for "${displayTitle}" (${parsedDoc.beats.length} beats).`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
      setActiveRunId(null);
    }
  };

  const renderBeatIllustration = async (
    beat: ChapterStorylineBeat,
    currentDoc: ChapterStorylineDoc
  ): Promise<ChapterStorylineDoc | null> => {
    const bridge = window.airDirector;
    if (!bridge || !chapter) return null;

    const workstations = (await bridge.listWorkstations().catch(() => [])).filter((w) => w.enabled);
    const targetWs = workstations.find((w) => w.isDefault) ?? workstations[0];
    if (!targetWs) {
      throw new Error(
        isZh
          ? '未找到可用的远程算力节点，请先在「设置 → 工作站」中启用 ComfyUI 节点后再生成高清配图。'
          : 'No enabled ComfyUI workstation found. Enable one in Settings → Workstations.'
      );
    }

    const promptText =
      beat.illustrationPrompt.trim() ||
      `${displayTitle}，${beat.title}：${beat.narrative.slice(0, 200)}。${beat.visualDirection}`.trim();

    const jobId = `sl-img-${beat.beatNo}-${Date.now().toString(36)}`;
    const result = await bridge.generateAssetImg2Img({
      jobId,
      scope: 'project',
      workstationId: targetWs.id,
      category: 'concept_drafts',
      prompt: promptText,
      negativePrompt: '文字水印, 字幕, 漫画分格边框, 模糊失焦, 畸形人物, text, watermark, subtitle, collage',
      references: [],
      aspectRatio: '16:9',
      upscale4k: false,
      title: `${displayCode} 故事配图 ${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
      tags: ['故事线配图', displayCode.toLowerCase()],
      conceptMeta: {
        conceptRole: 'scene_sketch',
        conceptKey: `${chapter.code}_beat_${beat.beatNo}`,
      },
    });

    const nextDoc: ChapterStorylineDoc = {
      ...currentDoc,
      beats: currentDoc.beats.map((b) =>
        b.id === beat.id
          ? {
              ...b,
              imageRelPath: result.relPath,
              imageSource: 'local',
              imageCaption: b.imageCaption || `${beat.title} · AI 场景配图`,
            }
          : b
      ),
    };
    const updated = await bridge.updateChapterStoryline(chapter.id, nextDoc);
    if (updated) {
      onChapterUpdated(updated);
    }
    setPreferSketchByBeat((prev) => ({ ...prev, [beat.id]: false }));
    return nextDoc;
  };

  const handleRenderSingleBeatImage = async (beat: ChapterStorylineBeat): Promise<void> => {
    if (!storyline || renderingBeatIds[beat.id]) return;
    setErrorText(null);
    setRenderingBeatIds((prev) => ({ ...prev, [beat.id]: true }));
    try {
      await renderBeatIllustration(beat, storyline);
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已为节拍 ${String(beat.beatNo).padStart(2, '0')}「${beat.title}」生成高清配图。`
          : `Generated illustration for beat ${beat.beatNo}.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setRenderingBeatIds((prev) => ({ ...prev, [beat.id]: false }));
    }
  };

  const handleBatchRenderMissingImages = async (): Promise<void> => {
    if (!storyline || batchRenderingImages) return;
    const targets = storyline.beats.filter((b) => !b.imageRelPath);
    if (targets.length === 0) return;

    setErrorText(null);
    setBatchRenderingImages(true);
    let latestDoc = storyline;
    try {
      for (const beat of targets) {
        setRenderingBeatIds((prev) => ({ ...prev, [beat.id]: true }));
        try {
          const next = await renderBeatIllustration(beat, latestDoc);
          if (next) latestDoc = next;
        } finally {
          setRenderingBeatIds((prev) => ({ ...prev, [beat.id]: false }));
        }
      }
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已为本场 ${targets.length} 个故事节拍补全高清配图。`
          : `Rendered ${targets.length} beat illustration(s).`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchRenderingImages(false);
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
            ? '请先在左侧选择或创建一个场景，再生成当前场景的图文故事线。'
            : 'Select or create a scene on the left to generate its illustrated storyline.'}
        </p>
      </div>
    );
  }

  const missingImageCount = storyline
    ? storyline.beats.filter((b) => !b.imageRelPath).length
    : 0;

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
          <input
            type="text"
            value={directorNote}
            onChange={(e) => setDirectorNote(e.target.value)}
            placeholder={
              isZh
                ? '可选：补充故事线风格或重点（如：悬疑紧凑、突出人物内心拉扯）…'
                : 'Optional: narrative tone or emphasis...'
            }
            className="min-w-[180px] flex-1 rounded-md border border-white/10 bg-[#11151e] px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-blue-500/50"
          />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {storyline && missingImageCount > 0 && (
            <button
              type="button"
              disabled={batchRenderingImages || generating}
              onClick={() => void handleBatchRenderMissingImages()}
              className="inline-flex items-center gap-1.5 rounded-md border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-[11px] font-medium text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
            >
              {batchRenderingImages ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              <span>
                {isZh
                  ? `AI 补全配图 (${missingImageCount})`
                  : `Render Missing Images (${missingImageCount})`}
              </span>
            </button>
          )}

          {storyline && !generating && (
            <button
              type="button"
              onClick={() => void handleClearStoryline()}
              title={isZh ? '清空当前场景故事线' : 'Clear storyline'}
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
            ) : storyline ? (
              <>
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{isZh ? '重新生成故事线' : 'Regenerate Storyline'}</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isZh ? '一键生成当前场景故事线' : 'Generate Scene Storyline'}</span>
              </>
            )}
          </button>
        </div>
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
                  ? `正在通过 ${selectedAgentId} 一次性编排「${displayCode} · ${displayTitle}」图文故事线…`
                  : `Generating illustrated storyline for "${displayTitle}" via ${selectedAgentId}...`}
              </div>
              <div className="text-[11px] text-blue-300/80">
                {isZh
                  ? `综合当前场景 ${shots.length} 个镜头、关联剧本与项目视觉资产，并同步绘制各节拍 16:9 电影分镜手稿。`
                  : `Synthesizing ${shots.length} shot(s), linked script, project visuals, and 16:9 storyboard sketches.`}
              </div>
            </div>
          </div>
        )}

        {!storyline ? (
          <div
            className="mx-auto flex max-w-2xl flex-col items-center justify-center rounded-2xl border border-dashed px-8 py-12 text-center"
            style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
          >
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-500/30 bg-blue-500/12 text-blue-400">
              <BookOpen className="h-6 w-6" />
            </span>
            <h3 className="text-sm font-semibold text-slate-100">
              {isZh
                ? `为「${displayCode} · ${displayTitle}」生成图文故事线`
                : `Create Illustrated Storyline for "${displayTitle}"`}
            </h3>
            <p className="mt-2 max-w-lg text-xs leading-relaxed text-slate-400">
              {isZh
                ? `调用 Agent CLI 一次性将当前场景（含 ${shots.length} 个镜头${chapter.sourceUnitTitle ? `、关联剧本《${chapter.sourceUnitTitle}》` : ''}与已有视觉素材）编排为图文并茂的故事节拍：自动匹配镜头首帧/资产图、同步绘制 16:9 分镜手稿，并支持单拍或整场一键生成高清 AI 配图。`
                : `Invoke Agent CLI to synthesize this scene (${shots.length} shots & visual assets) into an illustrated story-beat timeline with matched frames, 16:9 storyboard sketches, and optional HD AI art rendering.`}
            </p>
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerateStoryline()}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-blue-500 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              <span>{isZh ? '一键生成图文故事线' : 'Generate Illustrated Storyline'}</span>
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-5xl space-y-6">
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
                        ? `${storyline.beats.length} 个故事节拍 · ${shots.length} 个镜头`
                        : `${storyline.beats.length} beats · ${shots.length} shots`}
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
                      {isZh ? '视觉与声景基调：' : 'Visual & Sound Tone: '}
                    </span>
                    <span className="text-slate-400">{storyline.visualTone}</span>
                  </div>
                </div>
              )}
            </article>

            {/* Illustrated Beats Timeline */}
            <div className="relative space-y-5 pl-6 before:absolute before:bottom-4 before:left-2.5 before:top-4 before:w-px before:bg-white/10">
              {storyline.beats.map((beat, idx) => {
                const thumbUrl = buildMediaUrl(beat.imageRelPath, beat.imageSource, projectId);
                const fullUrl = buildFullMediaUrl(beat.imageRelPath, beat.imageSource, projectId);
                const safeSvg = sanitizeStorylineSvg(beat.sketchSvg);
                const showSketch =
                  (!thumbUrl && Boolean(safeSvg)) ||
                  (Boolean(thumbUrl) && Boolean(safeSvg) && Boolean(preferSketchByBeat[beat.id]));
                const isRenderingBeat = Boolean(renderingBeatIds[beat.id]);
                const isEditing = editingBeatId === beat.id;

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
                      {/* Visual Column (16:9 Illustrated Panel) */}
                      <div className="relative flex flex-col justify-between border-b border-white/8 bg-[#0b0f17] lg:col-span-5 lg:border-b-0 lg:border-r">
                        <div className="relative aspect-video w-full overflow-hidden bg-[#0a0e16]">
                          {showSketch ? (
                            <div
                              className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:object-cover"
                              dangerouslySetInnerHTML={{ __html: safeSvg }}
                            />
                          ) : thumbUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                fullUrl &&
                                setLightbox({
                                  url: fullUrl,
                                  title: `${String(beat.beatNo).padStart(2, '0')} · ${beat.title}`,
                                  caption: beat.imageCaption || beat.visualDirection,
                                })
                              }
                              className="group relative block h-full w-full overflow-hidden"
                            >
                              <img
                                src={thumbUrl}
                                alt={beat.title}
                                loading="lazy"
                                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                              />
                            </button>
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-slate-500">
                              <ImageIcon className="h-6 w-6 text-slate-600" />
                              <span className="line-clamp-3 max-w-[260px] text-[10px] leading-relaxed">
                                {beat.illustrationPrompt ||
                                  (isZh ? '暂无配图，点击下方生成高清场景插图' : 'No image yet')}
                              </span>
                            </div>
                          )}

                          {/* Top-left visual source badge */}
                          <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-medium text-slate-200 backdrop-blur-md">
                            {showSketch
                              ? isZh
                                ? '分镜手稿'
                                : 'Storyboard Sketch'
                              : thumbUrl
                                ? isZh
                                  ? '场景配图'
                                  : 'Visual Frame'
                                : isZh
                                  ? '待配图'
                                  : 'Unillustrated'}
                          </span>

                          {/* Toggle between real image and SVG sketch when both exist */}
                          {thumbUrl && safeSvg && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreferSketchByBeat((prev) => ({
                                  ...prev,
                                  [beat.id]: !prev[beat.id],
                                }))
                              }
                              className="absolute right-2.5 top-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[10px] text-slate-200 backdrop-blur-md transition hover:bg-blue-600/80"
                            >
                              {showSketch
                                ? isZh
                                  ? '看高清图'
                                  : 'Show Image'
                                : isZh
                                  ? '看手稿'
                                  : 'Show Sketch'}
                            </button>
                          )}
                        </div>

                        {/* Visual Footer Bar */}
                        <div className="flex items-center justify-between gap-2 px-3 py-2 text-[10px] text-slate-400">
                          <span className="truncate" title={beat.imageCaption || beat.illustrationPrompt}>
                            {beat.imageCaption ||
                              (isZh
                                ? `节拍 ${String(beat.beatNo).padStart(2, '0')} 视觉参考`
                                : `Beat ${beat.beatNo} visual`)}
                          </span>
                          <button
                            type="button"
                            disabled={isRenderingBeat || batchRenderingImages}
                            onClick={() => void handleRenderSingleBeatImage(beat)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/12 px-2 py-0.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
                          >
                            {isRenderingBeat ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Wand2 className="h-3 w-3" />
                            )}
                            <span>
                              {isRenderingBeat
                                ? isZh
                                  ? '绘图中…'
                                  : 'Rendering…'
                                : thumbUrl
                                  ? isZh
                                    ? '重绘配图'
                                    : 'Re-render'
                                  : isZh
                                    ? 'AI 生成配图'
                                    : 'Render Art'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Narrative Column (Story Prose + Dialogue + Cinematography + Linked Shots) */}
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

                        {beat.visualDirection && (
                          <div className="rounded-lg bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                            <span className="font-medium text-slate-300">
                              {isZh ? '视听与机位：' : 'Visual Direction: '}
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

      {/* Lightbox Modal for Full-Resolution Beat Illustration */}
      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] max-w-5xl overflow-hidden rounded-2xl border border-white/15 bg-[#0c1018] shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="absolute right-3 top-3 z-10 rounded-full bg-black/70 p-1.5 text-slate-200 hover:bg-black"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={lightbox.url}
              alt={lightbox.title}
              className="max-h-[78vh] w-auto object-contain"
            />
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

import { GENRE_PRESETS, type PresetId } from './presets.js';
import {
  ChapterStorylineDocSchema,
  DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
  type ChapterStorylineBeat,
  type ChapterStorylineDoc,
  type ShotFrameSlot,
} from './project.js';
import {
  getEffectiveAgentAdapter,
  getEffectiveVideoTypeGuidance,
  renderPromptTemplate,
  type PromptAgentScope,
  type PromptTemplateSettings,
  type PromptVideoTypeScope,
} from './prompts.js';

export interface StorylinePromptRenderOptions {
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
}

export interface StorylineShotSummary {
  shotNo: number;
  title: string;
  framing?: string;
  cameraMove?: string;
  durationSec?: number;
  prompt?: string;
  dialogue?: string;
  characterNames?: string[];
  locationName?: string;
}

export interface StorylineNeighborSceneSummary {
  relation: 'prev' | 'next';
  code: string;
  title: string;
  continuityNote?: string;
  synopsis?: string;
  layoutHint?: string;
}

const DISALLOWED_SVG_TAG_RE =
  /<\s*(script|foreignobject|iframe|object|embed|image|use|animate|set|feimage|audio|video|link|style|meta)\b[\s\S]*?(?:<\s*\/\s*\1\s*>|\/>)/gi;
const DISALLOWED_SVG_OPEN_OR_CLOSE_RE =
  /<\s*\/?\s*(script|foreignobject|iframe|object|embed|image|use|animate|set|feimage|audio|video|link|style|meta)\b[^>]*>/gi;
const EVENT_HANDLER_ATTR_RE = /\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const HREF_ATTR_RE = /\s+(?:xlink:)?href\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_URI_RE = /(?:javascript|vbscript|data)\s*:/gi;
const EXTERNAL_URL_FUNC_RE = /url\(\s*['"]?\s*(?:https?:|data:|\/\/)[^)]*\)/gi;

/**
 * Strictly sanitizes an Agent-generated storyboard sketch SVG so it can only contain
 * safe static vector geometry, patterns & gradients (zero script execution, zero external fetches).
 */
export function sanitizeStorylineSvg(rawSvg: string | null | undefined): string {
  if (!rawSvg || typeof rawSvg !== 'string') return '';
  const match = rawSvg.match(/<svg\b[\s\S]*?<\/svg>/i);
  if (!match) return '';

  let cleaned = match[0]
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(DISALLOWED_SVG_TAG_RE, '')
    .replace(DISALLOWED_SVG_OPEN_OR_CLOSE_RE, '')
    .replace(EVENT_HANDLER_ATTR_RE, '')
    .replace(HREF_ATTR_RE, '')
    .replace(DANGEROUS_URI_RE, '')
    .replace(EXTERNAL_URL_FUNC_RE, 'none')
    .trim();

  if (!/^<svg\b/i.test(cleaned) || !/<\/svg>$/i.test(cleaned)) {
    return '';
  }

  cleaned = cleaned.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    const stripped = attrs
      .replace(/\s+(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .trim();
    const hasViewBox = /\bviewBox\s*=/i.test(stripped);
    const hasXmlns = /\bxmlns\s*=/i.test(stripped);
    const parts = [
      hasXmlns ? '' : 'xmlns="http://www.w3.org/2000/svg"',
      hasViewBox ? '' : 'viewBox="0 0 640 360"',
      stripped,
    ].filter(Boolean);
    return `<svg ${parts.join(' ')}>`;
  });

  return cleaned.slice(0, 48000);
}

function extractStorylineJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('智能体返回内容为空');
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
  }
  throw new Error('未能从智能体输出中解析出合法的故事线 JSON 结构');
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export interface ParseStorylineOptions {
  agentId?: string;
  fallbackHeadline?: string;
}

/**
 * Parses, validates, and sanitizes Agent CLI output into a persistent `ChapterStorylineDoc`.
 * Story visuals are strictly Agent CLI line-art sketches grounded in story context:
 * all asset paths (`imageRelPath`, `sketchPngRelPath`, `blender*RelPath`, `ref4kRelPath`)
 * are forced to `null` until explicitly saved/derived by the user.
 */
export function parseChapterStorylineOutput(
  rawOutput: string,
  options?: ParseStorylineOptions
): ChapterStorylineDoc {
  const parsed = extractStorylineJson(rawOutput);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('故事线 JSON 顶层必须是对象');
  }
  const obj = parsed as Record<string, unknown>;
  const rawBeats = Array.isArray(obj.beats) ? obj.beats : [];

  const beats: ChapterStorylineBeat[] = [];
  rawBeats.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const e = entry as Record<string, unknown>;
    const narrative = cleanText(e.narrative, 4000);
    if (!narrative) return;

    const beatNo =
      typeof e.beatNo === 'number' && Number.isFinite(e.beatNo) && e.beatNo > 0
        ? Math.floor(e.beatNo)
        : idx + 1;
    const title = cleanText(e.title, 160) || `节拍 ${String(beatNo).padStart(2, '0')}`;
    const linkedShotNos = Array.isArray(e.linkedShotNos)
      ? Array.from(
          new Set(
            e.linkedShotNos
              .map((n) => (typeof n === 'number' && Number.isFinite(n) ? Math.floor(n) : 0))
              .filter((n) => n > 0)
          )
        ).slice(0, 32)
      : [];

    const sketchSvg = sanitizeStorylineSvg(typeof e.sketchSvg === 'string' ? e.sketchSvg : '');

    beats.push({
      id: cleanText(e.id, 128) || `beat-${String(beatNo).padStart(2, '0')}`,
      beatNo,
      title,
      phase: cleanText(e.phase, 48),
      emotionTag: cleanText(e.emotionTag, 64),
      durationHint: cleanText(e.durationHint, 64),
      narrative,
      visualDirection: cleanText(e.visualDirection, 1200),
      sceneLayout: cleanText(e.sceneLayout, 1200),
      interiorFurnishings: cleanText(e.interiorFurnishings, 1200),
      exteriorLandscape: cleanText(e.exteriorLandscape, 1200),
      characterBlocking: cleanText(e.characterBlocking, 1200),
      perspectiveSpec: cleanText(e.perspectiveSpec, 600),
      cameraViewpoint: cleanText(e.cameraViewpoint, 600),
      keyDialogue: cleanText(e.keyDialogue, 1000),
      linkedShotNos,
      illustrationPrompt: cleanText(e.illustrationPrompt, 2000),
      illustrationPrompt2: cleanText(e.illustrationPrompt2, 2000),
      imageRelPath: null,
      imageCaption: cleanText(e.imageCaption, 240),
      imageCaption2: cleanText(e.imageCaption2, 240),
      sketchSvg,
      sketchPngRelPath: null,
      sketch2PngRelPath: null,
      blenderScriptRelPath: null,
      blenderBlendRelPath: null,
      blenderClayRelPath: null,
      ref4kRelPath: null,
    });
  });

  if (beats.length === 0) {
    throw new Error('智能体未返回任何有效的故事节拍');
  }

  const moodArc = Array.isArray(obj.moodArc)
    ? obj.moodArc
        .map((m) => (typeof m === 'string' ? m.trim() : ''))
        .filter((m) => m.length > 0)
        .slice(0, 12)
    : [];

  return ChapterStorylineDocSchema.parse({
    version: '1.0',
    headline: cleanText(obj.headline, 200) || options?.fallbackHeadline || '场景故事线',
    synopsis: cleanText(obj.synopsis, 3000),
    moodArc,
    visualTone: cleanText(obj.visualTone, 800),
    beats,
    generatedByAgent: options?.agentId ?? '',
    generatedAt: new Date().toISOString(),
  });
}

export function buildChapterStorylinePrompt(params: {
  projectTitle: string;
  preset: PresetId;
  chapterCode: string;
  chapterTitle: string;
  continuityNote?: string;
  scriptExcerpt?: string;
  surroundingScriptExcerpt?: string;
  bibleExcerpt?: string;
  neighborScenes?: StorylineNeighborSceneSummary[];
  shots: StorylineShotSummary[];
  directorInstruction?: string;
  options?: StorylinePromptRenderOptions;
}): string {
  const presetMeta = GENRE_PRESETS[params.preset];
  const continuityTrimmed = params.continuityNote?.trim() ?? '';
  const continuityBlock = continuityTrimmed
    ? `本场连戏与光影说明：\n${continuityTrimmed}`
    : '';

  const scriptParts: string[] = [];
  if (params.bibleExcerpt?.trim()) {
    scriptParts.push(`【全局故事圣经摘要】\n${params.bibleExcerpt.trim().slice(0, 3500)}`);
  }
  if (params.neighborScenes && params.neighborScenes.length > 0) {
    const neighborLines = params.neighborScenes.map((n) => {
      const label = n.relation === 'prev' ? '上一场' : '下一场';
      const details = [
        n.continuityNote ? `连戏/光影：${n.continuityNote.slice(0, 160)}` : '',
        n.synopsis ? `剧情梗概：${n.synopsis.slice(0, 220)}` : '',
        n.layoutHint ? `已确立空间布局：${n.layoutHint.slice(0, 240)}` : '',
      ]
        .filter(Boolean)
        .join('；');
      return `- [${label}] ${n.code} · ${n.title}${details ? `（${details}）` : ''}`;
    });
    scriptParts.push(`【前后场景上下文（请保持建筑外观、空间方位与时间连戏一致）】\n${neighborLines.join('\n')}`);
  }
  if (params.surroundingScriptExcerpt?.trim()) {
    scriptParts.push(
      `【相邻章节剧情上下文】\n${params.surroundingScriptExcerpt.trim().slice(0, 2600)}`
    );
  }
  if (params.scriptExcerpt?.trim()) {
    scriptParts.push(`【当前场关联剧本/剧情正文】\n${params.scriptExcerpt.trim().slice(0, 8000)}`);
  }
  const scriptContextBlock = scriptParts.join('\n\n');

  const shotsContextBlock =
    params.shots.length === 0
      ? '（当前场景尚未创建具体镜头，请直接根据场景标题、前后文上下文、关联剧本与全局设定创作 4–6 个完整故事节拍与素描线条手稿）'
      : params.shots
          .map((s) => {
            const metaParts = [
              s.framing ? `景别:${s.framing}` : '',
              s.cameraMove ? `运镜:${s.cameraMove}` : '',
              s.durationSec ? `时长:${s.durationSec}s` : '',
              s.characterNames?.length ? `人物:${s.characterNames.join('/')}` : '',
              s.locationName ? `地点:${s.locationName}` : '',
            ].filter(Boolean);
            const lines = [
              `- Shot ${String(s.shotNo).padStart(3, '0')}「${s.title}」${metaParts.length ? ` (${metaParts.join(' · ')})` : ''}`,
              s.prompt ? `  画面构想：${s.prompt.replace(/@\{\{[^|}]+\|([^}]+)\}\}/g, '$1').slice(0, 260)}` : '',
              s.dialogue ? `  对白：${s.dialogue.slice(0, 180)}` : '',
            ].filter(Boolean);
            return lines.join('\n');
          })
          .join('\n');

  const directorInstructionBlock = params.directorInstruction?.trim()
    ? `【导演特别要求】\n${params.directorInstruction.trim()}`
    : '';

  return renderPromptTemplate(
    'storyboard_scene_storyline',
    {
      projectTitle: params.projectTitle.trim() || '未命名项目',
      videoTypeLabel: presetMeta.label,
      chapterHeader: `${params.chapterCode} · ${params.chapterTitle}`,
      continuityBlock,
      scriptContextBlock,
      shotsContextBlock,
      directorInstructionBlock,
    },
    {
      settings: params.options?.promptSettings,
      videoType: params.options?.videoType ?? params.preset,
      agentId: params.options?.agentId,
    }
  );
}

export interface StorylineBeatRefinePatch {
  sceneLayout?: string;
  interiorFurnishings?: string;
  exteriorLandscape?: string;
  characterBlocking?: string;
  perspectiveSpec?: string;
  cameraViewpoint?: string;
  visualDirection?: string;
  illustrationPrompt?: string;
  illustrationPrompt2?: string;
  imageCaption?: string;
  imageCaption2?: string;
  sketchSvg?: string;
}

export function buildStorylineBeatRefinePrompt(params: {
  projectTitle: string;
  preset: PresetId;
  chapterCode: string;
  chapterTitle: string;
  storyline: ChapterStorylineDoc;
  beatIndex: number;
  bibleExcerpt?: string;
  scriptExcerpt?: string;
  adjustmentInstruction: string;
  options?: StorylinePromptRenderOptions;
}): string {
  const presetMeta = GENRE_PRESETS[params.preset];
  const beat = params.storyline.beats[params.beatIndex];
  if (!beat) {
    throw new Error('目标故事节拍不存在');
  }

  const storyParts = [
    `【本场故事线总览】\n主标题：${params.storyline.headline}`,
    params.storyline.synopsis ? `本场梗概：${params.storyline.synopsis}` : '',
    params.storyline.visualTone ? `空间与光影基调：${params.storyline.visualTone}` : '',
    params.bibleExcerpt?.trim()
      ? `【全局故事圣经】\n${params.bibleExcerpt.trim().slice(0, 2400)}`
      : '',
    params.scriptExcerpt?.trim()
      ? `【本场关联剧本正文】\n${params.scriptExcerpt.trim().slice(0, 4500)}`
      : '',
  ].filter(Boolean);

  const neighborLines: string[] = [];
  const prevBeat = params.beatIndex > 0 ? params.storyline.beats[params.beatIndex - 1] : null;
  const nextBeat =
    params.beatIndex < params.storyline.beats.length - 1
      ? params.storyline.beats[params.beatIndex + 1]
      : null;

  if (prevBeat) {
    neighborLines.push(
      `[上一节拍 Beat ${String(prevBeat.beatNo).padStart(2, '0')} · ${prevBeat.title}]`,
      `剧情：${prevBeat.narrative}`,
      prevBeat.sceneLayout ? `场景布局：${prevBeat.sceneLayout}` : '',
      prevBeat.interiorFurnishings ? `室内陈设：${prevBeat.interiorFurnishings}` : '',
      prevBeat.exteriorLandscape ? `外部景观：${prevBeat.exteriorLandscape}` : '',
      prevBeat.characterBlocking ? `人物位置：${prevBeat.characterBlocking}` : '',
      prevBeat.cameraViewpoint ? `视角：${prevBeat.cameraViewpoint}` : ''
    );
  }
  if (nextBeat) {
    neighborLines.push(
      `[下一节拍 Beat ${String(nextBeat.beatNo).padStart(2, '0')} · ${nextBeat.title}]`,
      `剧情：${nextBeat.narrative}`,
      nextBeat.sceneLayout ? `场景布局：${nextBeat.sceneLayout}` : '',
      nextBeat.interiorFurnishings ? `室内陈设：${nextBeat.interiorFurnishings}` : '',
      nextBeat.exteriorLandscape ? `外部景观：${nextBeat.exteriorLandscape}` : '',
      nextBeat.characterBlocking ? `人物位置：${nextBeat.characterBlocking}` : '',
      nextBeat.cameraViewpoint ? `视角：${nextBeat.cameraViewpoint}` : ''
    );
  }
  const neighborBeatsBlock = neighborLines.filter(Boolean).length
    ? `【相邻节拍上下文（保持空间、陈设、外景与人物方位连戏）】\n${neighborLines.filter(Boolean).join('\n')}`
    : '';

  const currentBeatBlock = [
    `Beat ${String(beat.beatNo).padStart(2, '0')} · ${beat.title} (${beat.phase || '节拍'})`,
    `剧情叙事：${beat.narrative}`,
    beat.keyDialogue ? `关键对白：${beat.keyDialogue}` : '',
    beat.sceneLayout ? `既有场景外观与布局：${beat.sceneLayout}` : '',
    beat.interiorFurnishings ? `既有室内陈设与道具：${beat.interiorFurnishings}` : '',
    beat.exteriorLandscape ? `既有外部景观与窗外视野：${beat.exteriorLandscape}` : '',
    beat.characterBlocking ? `既有人物站位与姿态：${beat.characterBlocking}` : '',
    beat.perspectiveSpec ? `既有透视关系：${beat.perspectiveSpec}` : '',
    beat.cameraViewpoint ? `既有视角与机位：${beat.cameraViewpoint}` : '',
    beat.visualDirection ? `既有视听与运镜：${beat.visualDirection}` : '',
    beat.illustrationPrompt ? `既有图1（起幅）构图描述：${beat.illustrationPrompt}` : '',
    beat.illustrationPrompt2 ? `既有图2（推进/落幅）构图描述：${beat.illustrationPrompt2}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const instruction =
    params.adjustmentInstruction.trim() ||
    '请根据剧情和前后文上下文进一步优化场景外观布局、室内陈设与道具、外部景观视野、人物站位姿态、透视灭点关系与视角构图，并输出更新后的素描画面描述。';

  return renderPromptTemplate(
    'storyboard_beat_sketch_refine',
    {
      projectTitle: params.projectTitle.trim() || '未命名项目',
      videoTypeLabel: presetMeta.label,
      chapterHeader: `${params.chapterCode} · ${params.chapterTitle}`,
      storyContextBlock: storyParts.join('\n\n'),
      neighborBeatsBlock,
      currentBeatBlock,
      adjustmentInstruction: instruction,
    },
    {
      settings: params.options?.promptSettings,
      videoType: params.options?.videoType ?? params.preset,
      agentId: params.options?.agentId,
    }
  );
}

export function parseStorylineBeatRefineOutput(rawOutput: string): StorylineBeatRefinePatch {
  const parsed = extractStorylineJson(rawOutput);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('单拍手稿精修返回的 JSON 无效');
  }
  const e = parsed as Record<string, unknown>;
  const sketchSvg = sanitizeStorylineSvg(typeof e.sketchSvg === 'string' ? e.sketchSvg : '');
  const patch: StorylineBeatRefinePatch = {
    sceneLayout: cleanText(e.sceneLayout, 1200) || undefined,
    interiorFurnishings: cleanText(e.interiorFurnishings, 1200) || undefined,
    exteriorLandscape: cleanText(e.exteriorLandscape, 1200) || undefined,
    characterBlocking: cleanText(e.characterBlocking, 1200) || undefined,
    perspectiveSpec: cleanText(e.perspectiveSpec, 600) || undefined,
    cameraViewpoint: cleanText(e.cameraViewpoint, 600) || undefined,
    visualDirection: cleanText(e.visualDirection, 1200) || undefined,
    illustrationPrompt: cleanText(e.illustrationPrompt, 2000) || undefined,
    illustrationPrompt2: cleanText(e.illustrationPrompt2, 2000) || undefined,
    imageCaption: cleanText(e.imageCaption, 240) || undefined,
    imageCaption2: cleanText(e.imageCaption2, 240) || undefined,
    ...(sketchSvg ? { sketchSvg } : {}),
  };

  const hasAnySpatialUpdate = Boolean(
    patch.sceneLayout ||
      patch.interiorFurnishings ||
      patch.exteriorLandscape ||
      patch.characterBlocking ||
      patch.perspectiveSpec ||
      patch.cameraViewpoint ||
      patch.illustrationPrompt ||
      patch.illustrationPrompt2 ||
      patch.sketchSvg
  );
  if (!hasAnySpatialUpdate) {
    throw new Error('智能体未返回有效的空间蓝图或素描构图更新内容');
  }
  return patch;
}

const UNSAFE_BLENDER_PY_RE =
  /\b(?:subprocess|os\.system|os\.popen|os\.remove|os\.unlink|shutil\.rmtree|urllib|requests|http\.client|socket|__import__|eval\s*\(|exec\s*\()/i;

/**
 * Extracts and validates an Agent-generated Blender `bpy` Python white-box script.
 * Rejects scripts attempting shell execution, filesystem deletion, or network I/O.
 */
export function extractBlenderPythonScript(rawOutput: string): string {
  const trimmed = rawOutput.trim();
  if (!trimmed) {
    throw new Error('智能体未返回 Blender 白模脚本内容');
  }
  const fenced = trimmed.match(/```(?:python|py)?\s*([\s\S]*?)```/i);
  const code = (fenced?.[1] ?? trimmed).trim();

  if (!/\bimport\s+bpy\b|\bfrom\s+bpy\b/.test(code)) {
    throw new Error('生成的 Blender 脚本缺少 `import bpy`，无法作为有效 Blender 白模脚本运行');
  }
  if (UNSAFE_BLENDER_PY_RE.test(code)) {
    throw new Error('检测到 Blender 脚本包含受限系统命令或网络调用，出于安全原因已拦截');
  }
  return `${code.slice(0, 120000)}\n`;
}

export function buildBeatBlenderClayScriptPrompt(params: {
  projectTitle: string;
  preset: PresetId;
  chapterCode: string;
  chapterTitle: string;
  storyline: ChapterStorylineDoc;
  beat: ChapterStorylineBeat;
  bibleExcerpt?: string;
  scriptExcerpt?: string;
  options?: StorylinePromptRenderOptions;
}): string {
  const storyParts = [
    `本场主标题：${params.storyline.headline}`,
    params.storyline.synopsis ? `本场梗概：${params.storyline.synopsis}` : '',
    params.storyline.visualTone ? `空间与光影基调：${params.storyline.visualTone}` : '',
    params.bibleExcerpt?.trim()
      ? `故事圣经摘要：${params.bibleExcerpt.trim().slice(0, 1800)}`
      : '',
    params.scriptExcerpt?.trim()
      ? `本场剧情摘录：${params.scriptExcerpt.trim().slice(0, 2600)}`
      : '',
  ].filter(Boolean);

  const beatBlueprintBlock = [
    `Beat ${String(params.beat.beatNo).padStart(2, '0')} · ${params.beat.title}`,
    `剧情叙事：${params.beat.narrative}`,
    params.beat.sceneLayout ? `场景外观与空间布局：${params.beat.sceneLayout}` : '',
    params.beat.interiorFurnishings ? `室内陈设与剧情道具：${params.beat.interiorFurnishings}` : '',
    params.beat.exteriorLandscape ? `外部景观与窗外视野：${params.beat.exteriorLandscape}` : '',
    params.beat.characterBlocking ? `人物位置与姿态：${params.beat.characterBlocking}` : '',
    params.beat.perspectiveSpec ? `透视关系：${params.beat.perspectiveSpec}` : '',
    params.beat.cameraViewpoint ? `机位视角与焦段：${params.beat.cameraViewpoint}` : '',
    params.beat.visualDirection ? `光影与构图说明：${params.beat.visualDirection}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const safeSvg = sanitizeStorylineSvg(params.beat.sketchSvg);
  const sketchSvgExcerpt = safeSvg
    ? safeSvg.slice(0, 9000)
    : '（无 SVG 源码，请严格按上方场景布局、人物站位、透视关系与视角参数构建 3D 白模）';

  const vt = params.options?.videoType ?? params.preset;
  const guidanceText =
    vt !== 'default'
      ? getEffectiveVideoTypeGuidance(params.options?.promptSettings, vt).scriptGuidance.trim()
      : '';
  const agentId = params.options?.agentId;
  const adapterText =
    agentId && agentId !== 'default'
      ? getEffectiveAgentAdapter(params.options?.promptSettings, agentId).trim()
      : '';

  const base = [
    '你是资深影视 Previz 技术美术与 Blender Python (`bpy`) 3D 场景白模搭建专家。',
    '请根据下方故事上下文与本节拍的空间布局、室内陈设、外部景观、人物站位、透视关系与机位视角，编写一份完整、零外部资产依赖、可在 Blender 3.6+/4.x 中直接运行的 Python (`bpy`) 白模搭建脚本。',
    '',
    `项目名称：${params.projectTitle.trim() || '未命名项目'} · 当前场景：${params.chapterCode} · ${params.chapterTitle}`,
    storyParts.join('\n'),
    guidanceText ? `视频类型适配：${guidanceText}` : '',
    '',
    '【本节拍空间、陈设、外景、人物、透视与视角蓝本】',
    beatBlueprintBlock,
    '',
    '【参考线索】',
    sketchSvgExcerpt,
    '',
    '要求：纯 `bpy` + `mathutils` + 标准库（严禁 `os`/`subprocess`/`socket`/`urllib`/`requests`），创建主摄像机 `Story_Camera` 与统一中性灰哑光黏土白模材质，内置 `--blend-out` 与 `--render-out` 命令行参数支持，直接输出完整 Python 源码。',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return adapterText ? `${base}\n\n${adapterText}` : base;
}

export const DEFAULT_BEAT_SKETCH_NEGATIVE_PROMPT =
  '色彩, 彩色上色, 霓虹色, 渐变彩光, 照片写实色彩, 文字标注, 英文标签, 中文文字, 尺寸线, 标注箭头, 视平线文字, 灭点符号, 水印, 签名, 漫画分格, 对话框, 火柴人, 简笔画小人, 积木人偶, 几何体机器人, 空荡毛坯房, 透视错乱, 畸形手足, 模糊失焦, color, colorful, photorealistic color, text labels, annotations, arrows, dimension lines, HL VP text, watermark, signature, comic panels, speech bubbles, stick figure, primitive geometric mannequin, bare empty box room, bad perspective, deformed anatomy, blurry';

export const DEFAULT_BEAT_CLAY_NEGATIVE_PROMPT =
  '彩色, 写实色彩, 彩色皮肤, 彩妆, 贴图花纹, 铅笔线条, 碳笔排线, 素描纸纹, 文字标注, 英文标签, 尺寸线, 视平线虚线, 水印, 漫画分格, 球棍机器人, 火柴人, 简陋方块人偶, 空荡毛坯房, 模糊失焦, 畸形人物, color, colorful, photorealistic textures, pencil lines, cross-hatching, paper grain, text labels, watermark, dashed guide lines, primitive sphere cylinder robot mannequin, stick figure, bare empty cube room, blurry, bad anatomy';

/**
 * Builds a realistic cinematic storyboard concept sketch prompt strictly grounded in the beat's
 * story-derived 6-dimension spatial blueprint via `storyboard_beat_sketch_render`.
 * Supports dual-frame storytelling per beat:
 * - `frameIndex = 1`: opening / establishing realistic sketch
 * - `frameIndex = 2`: progression / payoff realistic sketch (optionally anchored on Frame 1 as 图1)
 */
export function buildBeatSketchRenderPrompt(params: {
  chapterTitle: string;
  storyline: ChapterStorylineDoc;
  beat: ChapterStorylineBeat;
  frameIndex?: 1 | 2;
  hasFrame1Reference?: boolean;
  options?: StorylinePromptRenderOptions;
}): { prompt: string; negativePrompt: string } {
  const { beat, storyline } = params;
  const frameIndex = params.frameIndex ?? 1;
  const isFrame2 = frameIndex === 2;

  const frame1Overview =
    beat.illustrationPrompt.trim() ||
    `${params.chapterTitle}，${beat.title}（起幅建立）：${beat.narrative.slice(0, 220)}`;
  const frame2Overview =
    beat.illustrationPrompt2.trim() ||
    `${params.chapterTitle}，${beat.title}（剧情推进与关键细节聚焦）：${beat.narrative.slice(0, 220)}${beat.keyDialogue ? `；关键对白情境：${beat.keyDialogue.slice(0, 100)}` : ''}`;

  const continuityPrefix =
    isFrame2 && params.hasFrame1Reference
      ? '严格延续图1的建筑空间格局、室内陈设、窗外景观、人物外貌服饰与手绘素描质感，在此基础上推进构图与剧情动作：'
      : '';

  const frameDirective = isFrame2
    ? `本拍推进落幅画面：${frame2Overview}`
    : `本拍起幅建立画面：${frame1Overview}`;

  const cameraAndPerspective = [
    beat.cameraViewpoint ? `视角与机位：${beat.cameraViewpoint}` : '',
    beat.perspectiveSpec ? `透视纵深：${beat.perspectiveSpec}` : '',
  ]
    .filter(Boolean)
    .join('；');

  const spatialEnvironment = [
    beat.sceneLayout ? `建筑格局：${beat.sceneLayout}` : '',
    beat.interiorFurnishings ? `室内陈设与剧情道具：${beat.interiorFurnishings}` : '',
    beat.exteriorLandscape ? `外部景观视野：${beat.exteriorLandscape}` : '',
  ]
    .filter(Boolean)
    .join('；');

  const characterBlockingLine = beat.characterBlocking
    ? `人物站位与姿态：${beat.characterBlocking}。`
    : '';

  const lightingAndTone = [
    beat.visualDirection ? `光影与氛围：${beat.visualDirection}` : '',
    storyline.visualTone ? `本场基调：${storyline.visualTone}` : '',
  ]
    .filter(Boolean)
    .join('；');

  const prompt = renderPromptTemplate(
    'storyboard_beat_sketch_render',
    {
      continuityPrefix,
      frameDirective,
      cameraAndPerspective: cameraAndPerspective ? `${cameraAndPerspective}。` : '',
      spatialEnvironment: spatialEnvironment ? `${spatialEnvironment}。` : '',
      characterBlockingLine,
      lightingAndTone: lightingAndTone ? `${lightingAndTone}。` : '',
    },
    {
      settings: params.options?.promptSettings,
      videoType: params.options?.videoType ?? 'default',
      agentId: 'default',
    }
  );

  return {
    prompt,
    negativePrompt: DEFAULT_BEAT_SKETCH_NEGATIVE_PROMPT,
  };
}

export type ShotStagingDraftIntent = 'create' | 'edit' | 'derive_end';

/**
 * Builds a structured 16:9 shot staging prompt via `storyboard_shot_frame_draft` for
 * `ShotStagingSidebar` (Tela MiniMax-H3-Image: reference scene, start frame, end frame, or local edit).
 */
export function buildShotStagingDraftPrompt(params: {
  slot: ShotFrameSlot;
  intent: ShotStagingDraftIntent;
  shotSummary: string;
  framingHint?: string;
  opticalStyleSuffix?: string;
  isZh?: boolean;
  options?: StorylinePromptRenderOptions;
}): string {
  const isZh = params.isZh ?? true;
  const { slot, intent } = params;

  if (intent === 'edit') {
    const slotRule = isZh
      ? '严格保持图1的场景空间布局、光影色温、焦段透视与人物五官服装完全一致，仅按以下要求精准局部微调：'
      : 'Strictly preserve the exact scene architecture, lighting, focal perspective, and character identity from <Picture 1>, modifying only:';
    return renderPromptTemplate(
      'storyboard_shot_frame_draft',
      {
        slotRule,
        framingHint: '',
        shotSummary: params.shotSummary.trim(),
        opticalStyleSuffix: '',
      },
      {
        settings: params.options?.promptSettings,
        videoType: params.options?.videoType ?? 'default',
        agentId: 'default',
      }
    );
  }

  const slotRule =
    slot === 'end'
      ? isZh
        ? '16:9 电影实拍尾帧定格画面：严格承接图1（本镜首帧）的场景空间、背景陈设、机位透视、色温布光与人物外貌服装，自然推进至本镜动作收尾后的最终姿态、道具落位与神态：'
        : '16:9 cinematic closing end-frame still: strictly preserve the room, background props, lighting, camera perspective, and character identity from <Picture 1> (start frame), advancing naturally to the closing pose and prop state:'
      : slot === 'scene_ref'
        ? isZh
          ? '16:9 电影实拍镜头布景参考单帧：严格复用参考图中的场地建筑结构、光影色温与人物造型特征，清晰呈现本镜统一焦段构图、空间纵深与真实光影融合。'
          : '16:9 cinematic live-action scene reference still: preserve architectural layout, lighting palette, and character identity from bound references with unified focal perspective and authentic light integration.'
        : isZh
          ? '16:9 电影实拍首帧定格单帧：严格继承参考图中的场地光影色温与人物外貌服装，精准落位本镜起始时刻的人物站姿、视线方向与道具状态。'
          : '16:9 cinematic live-action opening start-frame still: preserve bound scene lighting and character wardrobe/identity while staging exact opening blocking, gaze, and prop placement.';

  const cleanFraming = params.framingHint?.trim() ?? '';
  const framingHint = cleanFraming
    ? isZh
      ? `景别与机位：${cleanFraming}。`
      : `Framing & Lens: ${cleanFraming}. `
    : '';

  const opticalStyleSuffix = (
    params.opticalStyleSuffix?.trim() || DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX
  ).trim();

  return renderPromptTemplate(
    'storyboard_shot_frame_draft',
    {
      slotRule,
      framingHint,
      shotSummary: params.shotSummary.trim(),
      opticalStyleSuffix,
    },
    {
      settings: params.options?.promptSettings,
      videoType: params.options?.videoType ?? 'default',
      agentId: 'default',
    }
  );
}

/**
 * Builds an img2img prompt that transforms a beat's high-craft storyboard sketch (图1)
 * into a cinema-grade 3D neutral-grey matte clay white-box previz render preserving exact
 * architecture, interior furnishings, exterior landscape massing, character blocking,
 * perspective, and camera angle.
 */
export function buildBeatClayRenderPrompt(params: {
  chapterTitle: string;
  storyline: ChapterStorylineDoc;
  beat: ChapterStorylineBeat;
}): { prompt: string; negativePrompt: string } {
  const { beat, storyline } = params;
  const parts = [
    '【高精度 3D 电影预演白模渲染 · 严格继承图1素描手稿的空间布局、室内陈设、外部景观、人物姿态、透视关系与机位视角】',
    '严格锁定图1电影分镜素描中的全部建筑结构、门窗比例、室内家具与剧情道具摆放、窗外景观体块层次、人物站位姿态、视平线高度与透视灭点（严禁改变构图、机位焦段、人物动作或删减陈设细节）；完全去除铅笔素描线条、排线纹理与纸面底纹，转化为干净立体的电影级 3D 中性浅灰哑光黏土白模渲染（Untextured 3D Matte Light-Grey Clay / White-Box Previz Render in Blender Cycles / Octane）：',
    beat.cameraViewpoint ? `机位与焦段：${beat.cameraViewpoint}` : '',
    beat.perspectiveSpec ? `透视关系：${beat.perspectiveSpec}` : '',
    beat.sceneLayout ? `场景建筑结构：${beat.sceneLayout}` : '',
    beat.interiorFurnishings ? `室内陈设与道具白模：${beat.interiorFurnishings}` : '',
    beat.exteriorLandscape ? `外部景观与窗外体块层次：${beat.exteriorLandscape}` : '',
    beat.characterBlocking ? `写实雕塑级人物白模位置与姿态（保持真实人体解剖比例、自然发型大块面与衣物褶皱，严禁退化为球棍机器人或方块人偶）：${beat.characterBlocking}` : '',
    '材质与布光：全部建筑墙面、精致家具道具、窗外景致体块与写实雕塑级人物均采用统一纯色无纹理中性浅灰/象牙白哑光黏土材质（Uniform Matte Neutral Light-Grey Clay），无色彩、无贴图花纹、无写实皮肤着色；采用电影级 3D 全局漫射布光、细腻环境光遮蔽（Ambient Occlusion）、清晰接触阴影与符合剧情方向的柔和主光透射，真实呈现三维体块纵深、空间尺度与剧情感。',
    beat.visualDirection ? `主光与空间层次参考：${beat.visualDirection}` : '',
    storyline.visualTone ? `本场光影基调参考：${storyline.visualTone}` : '',
  ].filter(Boolean);

  return {
    prompt: parts.join('。'),
    negativePrompt: DEFAULT_BEAT_CLAY_NEGATIVE_PROMPT,
  };
}

/**
 * Builds a 4K cinematic reference image prompt anchored on the beat's sketch (图1)
 * and optional 3D clay render (图2), converting the structural blueprint into a 4K film frame.
 */
export function buildBeat4kReferencePrompt(params: {
  chapterTitle: string;
  storyline: ChapterStorylineDoc;
  beat: ChapterStorylineBeat;
  hasClayReference: boolean;
}): { prompt: string; negativePrompt: string } {
  const { beat, storyline, hasClayReference } = params;
  const refLock = hasClayReference
    ? '严格遵循图1（素描线条手稿）与图2（3D 黏土白模）所确立的建筑外观、空间布局、室内陈设、外部景观、人物站位姿态、透视灭点与机位视角（严禁改变构图、透视角度或移动人物/大件物体位置）'
    : '严格遵循图1（素描线条手稿）所确立的建筑外观、空间布局、室内陈设、外部景观、人物站位姿态、透视灭点与机位视角（严禁改变构图、透视角度或移动人物/大件物体位置）';

  const storyDesc =
    beat.illustrationPrompt.trim() ||
    `${params.chapterTitle}，${beat.title}：${beat.narrative.slice(0, 240)}`;

  const parts = [
    `【4K 电影级视觉参考图 · 由手稿结构精准转化为写实电影静帧】`,
    `${refLock}；完全去除所有素描线条、铅笔排线、辅助虚线、灰白黏土材质与任何文字标注，渲染为高质感电影实拍级 4K 画面。`,
    `剧情与画面内容：${storyDesc}`,
    beat.sceneLayout ? `场景建筑与格局：${beat.sceneLayout}` : '',
    beat.interiorFurnishings ? `室内陈设与剧情道具：${beat.interiorFurnishings}` : '',
    beat.exteriorLandscape ? `外部景观与窗外视野：${beat.exteriorLandscape}` : '',
    beat.characterBlocking ? `人物位置与动作状态：${beat.characterBlocking}` : '',
    beat.cameraViewpoint ? `镜头视角：${beat.cameraViewpoint}` : '',
    beat.visualDirection ? `光影与氛围：${beat.visualDirection}` : '',
    storyline.visualTone ? `全片视觉基调：${storyline.visualTone}` : '',
    '真实自然的建筑与织物材质肌理、电影级 3:1 光比与空气纵深感、人物体态自然舒展且手足结构准确、无塑料光泽与过度锐化。',
  ].filter(Boolean);

  return {
    prompt: parts.join('；'),
    negativePrompt:
      '素描线条, 铅笔线稿, 辅助虚线, 灰白黏土, 白模石膏, 文字标注, 字幕, 水印, 漫画分格边框, 视角错乱, 透视畸变, 畸形手足, 模糊失焦, sketch lines, wireframe, clay render, text labels, watermark, subtitle, collage, bad anatomy',
  };
}

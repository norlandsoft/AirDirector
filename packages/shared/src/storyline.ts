import { GENRE_PRESETS, type PresetId } from './presets.js';
import {
  ChapterStorylineDocSchema,
  type ChapterStorylineBeat,
  type ChapterStorylineDoc,
} from './project.js';
import {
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
      characterBlocking: cleanText(e.characterBlocking, 1200),
      perspectiveSpec: cleanText(e.perspectiveSpec, 600),
      cameraViewpoint: cleanText(e.cameraViewpoint, 600),
      keyDialogue: cleanText(e.keyDialogue, 1000),
      linkedShotNos,
      illustrationPrompt: cleanText(e.illustrationPrompt, 2000),
      imageRelPath: null,
      imageCaption: cleanText(e.imageCaption, 240),
      sketchSvg,
      sketchPngRelPath: null,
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
  characterBlocking?: string;
  perspectiveSpec?: string;
  cameraViewpoint?: string;
  visualDirection?: string;
  illustrationPrompt?: string;
  imageCaption?: string;
  sketchSvg: string;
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
      prevBeat.characterBlocking ? `人物位置：${prevBeat.characterBlocking}` : '',
      prevBeat.cameraViewpoint ? `视角：${prevBeat.cameraViewpoint}` : ''
    );
  }
  if (nextBeat) {
    neighborLines.push(
      `[下一节拍 Beat ${String(nextBeat.beatNo).padStart(2, '0')} · ${nextBeat.title}]`,
      `剧情：${nextBeat.narrative}`,
      nextBeat.sceneLayout ? `场景布局：${nextBeat.sceneLayout}` : '',
      nextBeat.characterBlocking ? `人物位置：${nextBeat.characterBlocking}` : '',
      nextBeat.cameraViewpoint ? `视角：${nextBeat.cameraViewpoint}` : ''
    );
  }
  const neighborBeatsBlock = neighborLines.filter(Boolean).length
    ? `【相邻节拍上下文（保持空间与人物方位连戏）】\n${neighborLines.filter(Boolean).join('\n')}`
    : '';

  const currentBeatBlock = [
    `Beat ${String(beat.beatNo).padStart(2, '0')} · ${beat.title} (${beat.phase || '节拍'})`,
    `剧情叙事：${beat.narrative}`,
    beat.keyDialogue ? `关键对白：${beat.keyDialogue}` : '',
    beat.sceneLayout ? `既有场景外观与布局：${beat.sceneLayout}` : '',
    beat.characterBlocking ? `既有人物站位：${beat.characterBlocking}` : '',
    beat.perspectiveSpec ? `既有透视关系：${beat.perspectiveSpec}` : '',
    beat.cameraViewpoint ? `既有视角与机位：${beat.cameraViewpoint}` : '',
    beat.visualDirection ? `既有视听与运镜：${beat.visualDirection}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const instruction =
    params.adjustmentInstruction.trim() ||
    '请根据剧情和前后文上下文进一步优化场景外观与空间布局、人物站位、透视灭点关系与视角构图，并重绘精细的 16:9 素描线条手稿。';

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
  if (!sketchSvg) {
    throw new Error('智能体未返回有效的素描线条手稿 SVG');
  }
  return {
    sceneLayout: cleanText(e.sceneLayout, 1200) || undefined,
    characterBlocking: cleanText(e.characterBlocking, 1200) || undefined,
    perspectiveSpec: cleanText(e.perspectiveSpec, 600) || undefined,
    cameraViewpoint: cleanText(e.cameraViewpoint, 600) || undefined,
    visualDirection: cleanText(e.visualDirection, 1200) || undefined,
    illustrationPrompt: cleanText(e.illustrationPrompt, 2000) || undefined,
    imageCaption: cleanText(e.imageCaption, 240) || undefined,
    sketchSvg,
  };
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
  return `${code.slice(0, 64000)}\n`;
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

  return renderPromptTemplate(
    'storyboard_beat_blender_clay',
    {
      projectTitle: params.projectTitle.trim() || '未命名项目',
      chapterHeader: `${params.chapterCode} · ${params.chapterTitle}`,
      storyContextBlock: storyParts.join('\n'),
      beatBlueprintBlock,
      sketchSvgExcerpt,
    },
    {
      settings: params.options?.promptSettings,
      videoType: params.options?.videoType ?? params.preset,
      agentId: params.options?.agentId,
    }
  );
}

/**
 * Builds an img2img prompt that transforms a rasterized beat line-art sketch (图1)
 * into a 3D Blender-style neutral-grey matte clay white-box render preserving exact
 * architecture, layout, character blocking, perspective, and camera angle.
 */
export function buildBeatClayRenderPrompt(params: {
  chapterTitle: string;
  storyline: ChapterStorylineDoc;
  beat: ChapterStorylineBeat;
}): { prompt: string; negativePrompt: string } {
  const { beat, storyline } = params;
  const parts = [
    '【Blender 3D 场景与人物白模渲染 · 严格继承图1素描手稿的空间布局、人物位置、透视关系与机位视角】',
    '严格保留图1素描线条手稿中的建筑外形、门窗家具位置、前中后景纵深、人物站位姿态、视平线高度与透视灭点（严禁改变构图、机位角度或增删主要物体）；完全去除铅笔线条、虚线标注和纸面文字，转化为干净立体的 Blender 3D 中性浅灰哑光黏土白模渲染（Untextured 3D Clay / White-Box Previz Render in Blender Cycles）：',
    beat.sceneLayout ? `场景空间结构：${beat.sceneLayout}` : '',
    beat.characterBlocking ? `人物白模位置与姿态：${beat.characterBlocking}` : '',
    beat.perspectiveSpec ? `透视关系：${beat.perspectiveSpec}` : '',
    beat.cameraViewpoint ? `机位与焦段：${beat.cameraViewpoint}` : '',
    `材质与布光：全部建筑墙面、家具道具与人物均采用统一纯色无纹理中性浅灰哑光白模材质（Uniform Matte Light-Grey Clay / Whitebox），无色彩、无贴图花纹、无写实皮肤材质；采用干净柔和的 3D 棚拍漫射主光、细腻环境光遮蔽（Ambient Occlusion）与清晰接触阴影，忠实呈现三维空间体块、透视比例与剧情主光方向。`,
    storyline.visualTone ? `主光方向参考：${storyline.visualTone}` : '',
  ].filter(Boolean);

  return {
    prompt: parts.join('。'),
    negativePrompt:
      '彩色, 写实色彩, 彩色皮肤, 贴图花纹, 铅笔线条, 素描纸纹, 文字标注, 尺寸线, 视平线虚线, 水印, 漫画分格, 模糊失焦, 畸形人物, color, colorful, photorealistic textures, pencil lines, text labels, watermark, dashed guide lines, blurry',
  };
}

/**
 * Builds a 4K cinematic reference image prompt anchored on the beat's rasterized sketch (图1)
 * and optional Blender clay render (图2), converting the structural blueprint into a 4K film frame.
 */
export function buildBeat4kReferencePrompt(params: {
  chapterTitle: string;
  storyline: ChapterStorylineDoc;
  beat: ChapterStorylineBeat;
  hasClayReference: boolean;
}): { prompt: string; negativePrompt: string } {
  const { beat, storyline, hasClayReference } = params;
  const refLock = hasClayReference
    ? '严格遵循图1（素描线条手稿）与图2（Blender 3D 白模）所确立的建筑外观、空间布局、家具陈设、人物站位姿态、透视灭点与机位视角（严禁改变构图、透视角度或移动人物/大件物体位置）'
    : '严格遵循图1（素描线条手稿）所确立的建筑外观、空间布局、家具陈设、人物站位姿态、透视灭点与机位视角（严禁改变构图、透视角度或移动人物/大件物体位置）';

  const storyDesc =
    beat.illustrationPrompt.trim() ||
    `${params.chapterTitle}，${beat.title}：${beat.narrative.slice(0, 240)}`;

  const parts = [
    `【4K 电影级视觉参考图 · 由手稿结构精准转化为写实电影静帧】`,
    `${refLock}；完全去除所有素描线条、铅笔排线、辅助虚线、灰白黏土材质与任何文字标注，渲染为高质感电影实拍级 4K 画面。`,
    `剧情与画面内容：${storyDesc}`,
    beat.sceneLayout ? `场景建筑与陈设：${beat.sceneLayout}` : '',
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

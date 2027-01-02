import {
  AssetConceptMetadataSchema,
  StoryVisualPlanSchema,
  type AssetAspectRatio,
  type AssetConceptMetadata,
  type CharacterClayLayout,
  type ConceptAssetRole,
  type PortraitSheetPanelPrompts,
  type StoryCharacterConcept,
  type StorySceneConcept,
  type StoryVisualPlan,
} from './assets.js';
import { GENRE_PRESETS, type PresetId } from './presets.js';
import {
  DEFAULT_CHARACTER_CLAY_NEGATIVE_PROMPT,
  DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_BASE_NEGATIVE_PROMPT,
  DEFAULT_SCENE_SKETCH_NEGATIVE_PROMPT,
  PORTRAIT_VIEW_PRESETS,
  getEffectiveAgentAdapter,
  getEffectiveVideoTypeGuidance,
  type PromptAgentScope,
  type PromptTemplateSettings,
  type PromptVideoTypeScope,
} from './prompts.js';

export interface ConceptPromptRenderOptions {
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
}

function mergeUniqueTerms(primary: string, fallback: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const chunk of [primary, fallback]) {
    for (const raw of chunk.split(/[,，\n]/)) {
      const term = raw.trim();
      if (!term) continue;
      const key = term.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(term);
    }
  }
  return out.join(', ');
}

export function extractJsonFromConceptOutput(raw: string): unknown {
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

  throw new Error('未能从智能体输出中解析出合法的 JSON 视觉清单');
}

function makeSlugKey(prefix: string, name: string, index: number): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  const num = String(index + 1).padStart(2, '0');
  return ascii ? `${prefix}_${num}_${ascii}` : `${prefix}_${num}`;
}

function cleanString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function cleanStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter((v) => v.length > 0)
    )
  ).slice(0, 32);
}

const VALID_RATIOS = new Set<AssetAspectRatio>([
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
]);

/**
 * Parses and normalizes Agent CLI output into a validated `StoryVisualPlan`.
 */
export function parseStoryVisualPlan(rawOutput: string): StoryVisualPlan {
  const parsed = extractJsonFromConceptOutput(rawOutput);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('视觉清单 JSON 格式无效');
  }
  const obj = parsed as Record<string, unknown>;
  const rawScenes = Array.isArray(obj.scenes) ? obj.scenes : [];
  const rawCharacters = Array.isArray(obj.characters) ? obj.characters : [];

  const scenes: StorySceneConcept[] = [];
  rawScenes.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const e = entry as Record<string, unknown>;
    const name = cleanString(e.name, 120);
    const layoutElements = cleanString(e.layoutElements, 1200);
    const eraStyle = cleanString(e.eraStyle, 160);
    const spaceType = cleanString(e.spaceType, 120);
    const cameraComposition = cleanString(e.cameraComposition, 400);
    const lightingHint = cleanString(e.lightingHint, 400);
    const sketchPrompt =
      cleanString(e.sketchPrompt, 4000) ||
      [spaceType, eraStyle, layoutElements, cameraComposition].filter(Boolean).join('，');
    if (!name || !sketchPrompt) return;
    const rawRatio = cleanString(e.aspectRatio, 16) as AssetAspectRatio;
    scenes.push({
      key: cleanString(e.key, 128) || makeSlugKey('scene', name, idx),
      name,
      sourceUnits: cleanStringArray(e.sourceUnits),
      spaceType,
      eraStyle,
      layoutElements,
      cameraComposition,
      lightingHint,
      sketchPrompt,
      aspectRatio: VALID_RATIOS.has(rawRatio) ? rawRatio : '16:9',
    });
  });

  const characters: StoryCharacterConcept[] = [];
  rawCharacters.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const e = entry as Record<string, unknown>;
    const name = cleanString(e.name, 120);
    const genderAge = cleanString(e.genderAge, 160);
    const heightBuild = cleanString(e.heightBuild, 300);
    const facialStructure = cleanString(e.facialStructure, 600);
    const hairSilhouette = cleanString(e.hairSilhouette, 400);
    const outfitSilhouette = cleanString(e.outfitSilhouette, 600);
    const clayPrompt =
      cleanString(e.clayPrompt, 4000) ||
      [genderAge, heightBuild, facialStructure, hairSilhouette, outfitSilhouette]
        .filter(Boolean)
        .join('，');
    if (!name || !clayPrompt) return;
    const rawTier = cleanString(e.roleTier, 32).toLowerCase();
    const roleTier: 'lead' | 'supporting' =
      rawTier === 'supporting' || rawTier === 'minor' || rawTier === 'secondary'
        ? 'supporting'
        : 'lead';
    const rawLayout = cleanString(e.clayLayout, 32);
    const clayLayout: CharacterClayLayout =
      rawLayout === 'single' || rawLayout === 'sheet_3zone'
        ? rawLayout
        : roleTier === 'lead'
          ? 'sheet_3zone'
          : 'single';
    characters.push({
      key: cleanString(e.key, 128) || makeSlugKey('char', name, idx),
      name,
      roleTier,
      clayLayout,
      sourceUnits: cleanStringArray(e.sourceUnits),
      genderAge,
      heightBuild,
      facialStructure,
      hairSilhouette,
      outfitSilhouette,
      clayPrompt,
    });
  });

  return StoryVisualPlanSchema.parse({ scenes, characters });
}

function formatLegacyGuidanceLine(
  domain: 'asset' | 'script',
  options?: ConceptPromptRenderOptions,
  fallbackVideoType: PromptVideoTypeScope = 'default'
): string {
  const vt = options?.videoType ?? fallbackVideoType;
  if (vt === 'default') return '';
  const g = getEffectiveVideoTypeGuidance(options?.promptSettings, vt);
  const text = (domain === 'asset' ? g.assetGuidance : g.scriptGuidance).trim();
  return text ? `视频类型适配：${text}` : '';
}

function appendLegacyAgentAdapter(body: string, options?: ConceptPromptRenderOptions): string {
  const agentId = options?.agentId;
  if (!agentId || agentId === 'default') return body.trim();
  const adapter = getEffectiveAgentAdapter(options?.promptSettings, agentId).trim();
  return adapter ? `${body.trim()}\n\n${adapter}` : body.trim();
}

export function buildStoryVisualPlanExtractPrompt(params: {
  projectTitle: string;
  preset: PresetId;
  bibleDocument: string;
  storyText: string;
  options?: ConceptPromptRenderOptions;
}): string {
  const presetMeta = GENRE_PRESETS[params.preset];
  const bibleTrimmed = params.bibleDocument.trim();
  const bibleBlock = bibleTrimmed
    ? `【全局故事圣经与角色设定】\n${bibleTrimmed.slice(0, 6000)}`
    : '';
  const storyClipped = params.storyText.trim().slice(0, 22000);
  const guidanceLine = formatLegacyGuidanceLine('script', params.options, params.preset);

  const body = [
    '你是资深影视美术指导与概念设计总监。请仔细阅读以下项目剧情/剧本资料，为前期视觉资产筹备提取「核心场景素描清单」与「主要人物白模清单」。',
    `项目名称：${params.projectTitle.trim() || '未命名项目'} · 题材：${presetMeta.label}`,
    guidanceLine,
    bibleBlock,
    '',
    '【剧情与剧本正文】',
    storyClipped,
    '',
    '请严格输出一个合法 JSON 对象（包含 `scenes` 与 `characters` 数组），不要输出额外解释或 Markdown 围栏。',
  ]
    .filter(Boolean)
    .join('\n');

  return appendLegacyAgentAdapter(body, params.options);
}

export function buildSceneSketchPrompt(params: {
  sceneName: string;
  sketchPrompt: string;
  aspectRatio?: AssetAspectRatio;
  cameraComposition?: string;
  lightingHint?: string;
  extraNegative?: string;
  options?: ConceptPromptRenderOptions;
}): { prompt: string; negativePrompt: string } {
  const aspectRatio = params.aspectRatio ?? '16:9';
  const cameraLine = params.cameraComposition?.trim()
    ? `透视与构图线索：${params.cameraComposition.trim()}。`
    : '';
  const lightingLine = params.lightingHint?.trim()
    ? `明暗体块与主光方向参考：${params.lightingHint.trim()}。`
    : '';
  const guidanceLine = formatLegacyGuidanceLine('asset', params.options, 'default');

  const prompt = [
    `【影视美术概念设计 · 纯黑白建筑与空间透视素描图（${aspectRatio} · 绝对无人物空景）】`,
    `场景主题：${params.sceneName.trim() || '未命名场景'}。`,
    `空间结构与陈设布局：${params.sketchPrompt.trim()}。`,
    cameraLine,
    lightingLine,
    '绘制规范：专业影视美术指导级黑白铅笔与细针管笔概念素描（Architectural Concept Sketch / Monochrome Graphite & Fine Ink Line-Art），绘制于干净浅米白/纯白素描纸面；严格准确的建筑两点/一点透视线、清晰的空间纵深前中后景层次、精准的家具/门窗/器物几何比例，仅以干净的黑白灰明暗排线与柔和铅笔素描体块交代主光方向和空间体积感；画面完全无人、无文字标注、无色彩填充。',
    guidanceLine,
  ]
    .filter(Boolean)
    .join('\n');

  const negativePrompt = mergeUniqueTerms(
    params.extraNegative ?? '',
    DEFAULT_SCENE_SKETCH_NEGATIVE_PROMPT
  );

  return { prompt, negativePrompt };
}

export function buildCharacterClayPrompt(params: {
  characterName: string;
  clayPrompt: string;
  aspectRatio?: AssetAspectRatio;
  viewFramingRule?: string;
  referencePrefix?: string;
  extraNegative?: string;
  isZh?: boolean;
  options?: ConceptPromptRenderOptions;
}): { prompt: string; negativePrompt: string } {
  const isZh = params.isZh ?? true;
  const aspectRatio = params.aspectRatio ?? '9:16';
  const viewFramingRule =
    params.viewFramingRule ??
    (isZh ? PORTRAIT_VIEW_PRESETS.full_front.framingRuleZh : PORTRAIT_VIEW_PRESETS.full_front.framingRuleEn);
  const guidanceLine = formatLegacyGuidanceLine('asset', params.options, 'default');

  const prompt = [
    `【影视角色概念雕塑 · 纯中性浅灰哑光黏土白模渲染（${aspectRatio} · Clay Render / Untextured 3D Sculpt Maquette）】`,
    `视角与构图锁定（单人单视角，严禁单图内生成多格分栏或文字）：${viewFramingRule}`,
    `${params.referencePrefix ?? ''}角色名称：${params.characterName.trim() || '未命名角色'}。体态、骨相与服饰廓形设定：${params.clayPrompt.trim()}。`,
    '材质与布光铁律：全身统一覆盖纯色无纹理的中性浅灰/象牙白哑光黏土雕塑材质，置于纯色均匀浅灰无缝影棚背景，采用柔和均匀的 3D 影棚漫射白光与细腻环境光遮蔽（Ambient Occlusion），清晰立体呈现头身比例、面部骨相起伏、发型大块面层次与衣物版型轮廓。',
    guidanceLine,
  ]
    .filter(Boolean)
    .join('\n');

  const negativePrompt = mergeUniqueTerms(
    params.extraNegative ?? '',
    `${DEFAULT_CHARACTER_CLAY_NEGATIVE_PROMPT}, ${DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT}`
  );

  return { prompt, negativePrompt };
}

/**
 * Builds synchronized 3-zone (4:3:3) neutral-grey clay sculpture prompts so a lead character's
 * clay model locks head/bust sculpt, headless front full-body silhouette, and 180° back silhouette
 * in one 4K 16:9 turnaround sheet.
 */
export function buildCharacterClaySheetPanelPrompts(params: {
  characterName: string;
  clayPrompt: string;
  extraNegative?: string;
  isZh?: boolean;
  options?: ConceptPromptRenderOptions;
}): PortraitSheetPanelPrompts {
  const isZh = params.isZh ?? true;
  const name = params.characterName.trim() || '未命名角色';
  const desc = params.clayPrompt.trim();

  const closeup = buildCharacterClayPrompt({
    characterName: name,
    clayPrompt: desc,
    aspectRatio: '3:4',
    viewFramingRule: isZh
      ? PORTRAIT_VIEW_PRESETS.closeup.framingRuleZh
      : PORTRAIT_VIEW_PRESETS.closeup.framingRuleEn,
    referencePrefix: '',
    isZh,
    options: params.options,
  });

  const fullFront = buildCharacterClayPrompt({
    characterName: name,
    clayPrompt: desc,
    aspectRatio: '9:16',
    viewFramingRule: isZh
      ? PORTRAIT_VIEW_PRESETS.full_front_headless.framingRuleZh
      : PORTRAIT_VIEW_PRESETS.full_front_headless.framingRuleEn,
    referencePrefix:
      '仅承接图1（中性灰黏土胸部以上白模）的颈肩比例、衣领轮廓与哑光灰黏土雕塑材质（严禁画出图1的头部与五官，头部完全位于画面上沿之外），完整延展为去头正面全身黏土白模；',
    isZh,
    options: params.options,
  });

  const fullBack = buildCharacterClayPrompt({
    characterName: name,
    clayPrompt: desc,
    aspectRatio: '9:16',
    viewFramingRule: isZh
      ? PORTRAIT_VIEW_PRESETS.full_back.framingRuleZh
      : PORTRAIT_VIEW_PRESETS.full_back.framingRuleEn,
    referencePrefix:
      '严格锁定图1（胸部以上白模）的后脑发型大块面与肩领结构，以及图2（去头正面全身白模）的头身比例、上下装廓形、裙裤长度、衣褶与鞋履体块，完全转向 180° 纯背面站立中性灰黏土白模（严禁回头露脸）；',
    isZh,
    options: params.options,
  });

  const baseNeg = mergeUniqueTerms(
    params.extraNegative ?? '',
    `${DEFAULT_CHARACTER_CLAY_NEGATIVE_PROMPT}, ${DEFAULT_PORTRAIT_BASE_NEGATIVE_PROMPT}`
  );

  return {
    closeup: closeup.prompt,
    fullFront: fullFront.prompt,
    fullBack: fullBack.prompt,
    negative: mergeUniqueTerms(baseNeg, DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT),
    negativeCloseup: mergeUniqueTerms(
      baseNeg,
      PORTRAIT_VIEW_PRESETS.closeup.extraNegative ?? ''
    ),
    negativeFullFront: mergeUniqueTerms(
      mergeUniqueTerms(baseNeg, DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT),
      PORTRAIT_VIEW_PRESETS.full_front_headless.extraNegative ?? ''
    ),
    negativeFullBack: mergeUniqueTerms(
      mergeUniqueTerms(baseNeg, DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT),
      PORTRAIT_VIEW_PRESETS.full_back.extraNegative ?? ''
    ),
  };
}

export function buildConceptToFinalDerivePrompt(params: {
  sourceRole: ConceptAssetRole;
  sourceTitle: string;
  sourcePromptHint?: string;
  isZh?: boolean;
  options?: ConceptPromptRenderOptions;
}): string {
  const isZh = params.isZh ?? true;
  const isSketch = params.sourceRole === 'scene_sketch';
  const targetTypeLabel = isSketch
    ? isZh
      ? '空白场景（无人物写实电影空景）'
      : 'Blank Scene (character-free cinematic environment)'
    : isZh
      ? '人物定妆照（真实五官妆造与服饰材质）'
      : 'Character Casting Portrait (realistic skin, makeup & wardrobe)';

  const deriveRule = isSketch
    ? isZh
      ? '严格保留图1黑白概念素描中的所有建筑结构、透视角度、门窗位置与核心家具陈设布局（严禁改变机位或凭空增删大件结构）；完全去除铅笔素描线条与纸张底纹，转化为高质感电影实景摄影，赋予真实自然的建筑材质（木/石/金属/织物肌理）、合理的环境光源方向、空气纵深感与统一电影色板；画面保持绝对无人空景，干净可用于后续多镜头参考。'
      : 'Strictly preserve all architecture, perspective, windows, doors, and furniture layout from the monochrome sketch in image 1 without altering camera angle; remove all sketch lines and paper texture to render a photorealistic cinematic film set with authentic materials, motivated lighting, atmospheric depth, and zero people.'
    : isZh
      ? '严格锁定图1中性灰黏土白模的头身比例、体态姿势、面部骨相轮廓、发型大块面层次以及上下装与鞋履剪裁廓形；完全去除灰白黏土石膏材质感，转化为真实电影演员定妆照，赋予自然雾面真实肤质与毛孔细节、生动自然的眉眼瞳色与克制写实妆容、自然分缕发丝以及真实高级的服装面料纹理与配饰质感。'
      : 'Strictly lock body proportions, posture, facial bone structure, hair silhouette, and garment tailoring from the neutral-grey clay model in image 1; replace clay material with photorealistic matte skin texture, natural eyes and restrained makeup, fine separated hair strands, and authentic woven wardrobe fabrics.';

  const cleanedHint = params.sourcePromptHint?.trim() ?? '';
  const sourceSummary = cleanedHint
    ? isZh
      ? `原剧情造型要点参考：${cleanedHint.slice(0, 320)}`
      : `Original concept reference notes: ${cleanedHint.slice(0, 320)}`
    : '';

  const guidanceLine = formatLegacyGuidanceLine('asset', params.options, 'default');
  return [
    `严格以图1（${params.sourceTitle.trim() || (isSketch ? '场景素描' : '人物白模')}）作为绝对构图与造型结构锚点，将其转化为电影级写实「${targetTypeLabel}」：`,
    deriveRule,
    sourceSummary,
    guidanceLine,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Parses concept/lineage metadata from a stored asset's `metadataJson` (with tag fallback).
 */
export function parseAssetConceptMeta(
  metadataJson?: string | null,
  tags?: readonly string[]
): AssetConceptMetadata | null {
  let raw: Record<string, unknown> = {};
  if (metadataJson) {
    try {
      const parsed = JSON.parse(metadataJson);
      if (parsed && typeof parsed === 'object') {
        raw = parsed as Record<string, unknown>;
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const candidate: Record<string, unknown> = {};
  if (raw.conceptRole === 'scene_sketch' || raw.conceptRole === 'character_clay') {
    candidate.conceptRole = raw.conceptRole;
  } else if (raw.sheetType === 'clay_3zone_4k') {
    candidate.conceptRole = 'character_clay';
  } else if (tags?.some((t) => t === '场景素描' || t === 'scene_sketch')) {
    candidate.conceptRole = 'scene_sketch';
  } else if (tags?.some((t) => t === '人物白模' || t === 'character_clay' || t === '三视图白模')) {
    candidate.conceptRole = 'character_clay';
  }

  if (typeof raw.conceptKey === 'string' && raw.conceptKey.trim()) {
    candidate.conceptKey = raw.conceptKey.trim();
  }
  if (raw.clayLayout === 'single' || raw.clayLayout === 'sheet_3zone') {
    candidate.clayLayout = raw.clayLayout;
  } else if (raw.sheetType === 'clay_3zone_4k') {
    candidate.clayLayout = 'sheet_3zone';
  }
  if (typeof raw.derivedFromSha256 === 'string' && raw.derivedFromSha256.trim()) {
    candidate.derivedFromSha256 = raw.derivedFromSha256.trim();
  }
  if (typeof raw.derivedFromTitle === 'string' && raw.derivedFromTitle.trim()) {
    candidate.derivedFromTitle = raw.derivedFromTitle.trim();
  }
  if (raw.derivedFromRole === 'scene_sketch' || raw.derivedFromRole === 'character_clay') {
    candidate.derivedFromRole = raw.derivedFromRole;
  }
  if (Array.isArray(raw.sourceScriptUnitIds)) {
    candidate.sourceScriptUnitIds = raw.sourceScriptUnitIds.filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
  }

  if (Object.keys(candidate).length === 0) return null;
  const parsed = AssetConceptMetadataSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

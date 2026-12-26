import type { AssetAspectRatio } from '@airdirector/shared';

export interface OptimizerReferenceMeta {
  id: string;
  title: string;
  fileName: string;
}

export interface ReversePromptItem {
  ref: string;
  summary: string;
  reversePrompt: string;
}

export interface PromptOptimizationResult {
  intentAnalysis: string;
  referenceBreakdown: Array<{ ref: string; summary: string }>;
  polishedPrompt: string;
  negativePrompt: string;
}

const CATEGORY_GUIDANCE: Record<string, { zh: string; en: string }> = {
  characters: {
    zh: '角色定妆/人物资产：重点刻画五官辨识度、发型细节、神态微表情、服装面料与剪裁、干净的轮廓光与立体受光，避免杂乱背景抢戏。',
    en: 'Character asset: emphasize facial identity, hairstyle, subtle expression, costume fabric & tailoring, clean rim/key lighting, uncluttered background.',
  },
  makeup: {
    zh: '角色定妆资产：强化面部特征、妆容质感、服装材质与造型细节，确保多镜头一致性可复用。',
    en: 'Character makeup/look asset: emphasize facial features, makeup texture, costume fabric and silhouette for cross-shot consistency.',
  },
  wardrobe: {
    zh: '服装造型资产：突出廓形剪裁、布料织纹、褶皱垂坠感、金属/皮革辅料细节与柔和布光。',
    en: 'Wardrobe asset: highlight garment silhouette, fabric weave, natural drapery, hardware details, and soft studio/cinematic lighting.',
  },
  props: {
    zh: '道具资产：聚焦物体造型结构、材质磨损/包浆细节、表面高光反射与空间尺度感。',
    en: 'Prop asset: focus on structural geometry, surface wear/patina, specular reflections, and realistic physical scale.',
  },
  props_wardrobe: {
    zh: '道具与服装资产：清晰呈现主体造型、材质肌理、做旧痕迹与受光层次。',
    en: 'Props & wardrobe asset: present clear silhouette, tactile materials, authentic wear, and directional lighting.',
  },
  locations: {
    zh: '场景/空镜资产：注重建筑与空间透视、前中后景层次、环境光方向、空气透视（雾气/尘埃/湿度）与整体电影色板。',
    en: 'Location/environment asset: emphasize spatial perspective, foreground/midground/background depth, directional ambient light, atmosphere, and cohesive film palette.',
  },
  blank_scenes: {
    zh: '空镜场景资产：突出干净无人物干扰的空间建筑结构、环境光线、材质反射与氛围质感。',
    en: 'Blank scene asset: clean character-free environment with strong architecture, natural lighting, reflections, and cinematic mood.',
  },
  camera_designs: {
    zh: '机位与构图设计：明确焦段透视（广角/中焦/长焦）、机位高度、三分法或引导线构图与景深关系。',
    en: 'Camera design: specify focal length perspective, camera height/angle, compositional lines, and depth of field.',
  },
};

function getCategoryHint(categoryId: string, isZh: boolean): string {
  const entry = CATEGORY_GUIDANCE[categoryId];
  if (!entry) {
    return isZh
      ? '影视级视觉资产：兼顾主体清晰度、材质真实感、自然光影与统一电影色调。'
      : 'Cinematic visual asset: balance subject clarity, authentic materials, natural lighting, and cohesive color grading.';
  }
  return isZh ? entry.zh : entry.en;
}

/**
 * Stage 1 (when references exist): Ask the Agent to inspect the attached reference images on disk
 * and produce structured visual reverse-prompts for each image.
 */
export function buildReferenceReversePromptInstruction(
  references: OptimizerReferenceMeta[],
  isZh: boolean
): string {
  const refList = references
    .map((r, idx) => `- 图${idx + 1} (${r.title || r.fileName}, 文件名: ${r.fileName})`)
    .join('\n');

  return [
    '你是资深影视视觉总监与图像反推提示词专家（Stage 1：参考图视觉反推）。',
    '请先读取文末 [ATTACHED_REFERENCE_IMAGE_FILES] 中列出的本地参考图文件，对每一张参考图进行精确的视觉反推分析。',
    '',
    '参考图清单：',
    refList,
    '',
    '请对每张图提取以下信息：',
    '1. 主体外观与关键特征（人物五官/年龄/发型/服饰材质配色，或场景建筑/道具结构）',
    '2. 景别、机位角度与空间构图',
    '3. 主光方向、色温、影调对比与整体色彩基调',
    '4. 一段精炼、可直接复用的画面反推提示词（reversePrompt）',
    '',
    `输出语言：${isZh ? '简体中文' : 'English'}。`,
    '请严格输出一个合法 JSON 对象（不要输出任何额外解释或 Markdown 围栏），结构如下：',
    '{',
    '  "items": [',
    '    {',
    '      "ref": "图1",',
    '      "summary": "25-60字核心视觉特征摘要",',
    '      "reversePrompt": "60-150字精准画面反推描述"',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

/**
 * Stage 2 (when references exist): Combine Stage 1 reverse-prompts + user's natural language intent
 * to perform requirement analysis and synthesize a high-craft Qwen-Image 2.1 img2img prompt.
 */
export function buildReferenceSynthesisInstruction(params: {
  rawPrompt: string;
  references: OptimizerReferenceMeta[];
  reverseItems: ReversePromptItem[];
  aspectRatio: AssetAspectRatio;
  categoryId: string;
  isZh: boolean;
}): string {
  const { rawPrompt, references, reverseItems, aspectRatio, categoryId, isZh } = params;

  const reverseSection = references
    .map((r, idx) => {
      const refLabel = `图${idx + 1}`;
      const matched = reverseItems.find((it) => it.ref === refLabel) ?? reverseItems[idx];
      if (matched) {
        return [
          `### ${refLabel}（${r.title || r.fileName}）`,
          `- 视觉摘要：${matched.summary}`,
          `- 反推提示词：${matched.reversePrompt}`,
        ].join('\n');
      }
      return `### ${refLabel}（${r.title || r.fileName}）\n- （未提取到反推详情，请结合原图与文件名理解）`;
    })
    .join('\n\n');

  return [
    '你是资深影视摄影指导与 Qwen-Image 2.1 参考图生图提示词总架构师（Stage 2：综合分析与提示词重构）。',
    '请结合下方「参考图反推结果」与「用户的自然语言新需求」，深度分析用户意图，补全电影级视听细节，生成最终高质量生图提示词。',
    '',
    `目标画幅：${aspectRatio}`,
    `资产类型要求：${getCategoryHint(categoryId, isZh)}`,
    '',
    '【参考图反推分析】',
    reverseSection,
    '',
    '【用户自然语言需求】',
    rawPrompt.trim(),
    '',
    '重构铁律：',
    `1. 必须在 polishedPrompt 中明确使用「图1」至「图${references.length}」指代对应参考图，严禁编造不存在的图片编号。`,
    '2. 明确区分「必须严格保留的一致性锚点」（如参考图的人物五官/发型/关键结构/主体材质）与「根据新需求重构的变化项」（如新动作、新服装、新场景、新光影、新景别与氛围）。',
    '3. 若用户需求表述较口语化或简略，主动补全合理的摄影机位、光线方向（主光/轮廓光/环境反光）、表面材质肌理与电影色彩层次，使成图稳定高质。',
    '4. 美剧播映级光影与曝光铁律（除非用户明确要求极端暗调或高调）：白天室内采用约 3:1 电影光比、标准中间调曝光与干净微暖白平衡（人物面部受光清晰立体、暗面细节可读、背景略暗约 1 档，避免过曝发白或死黑欠曝）；夜间室内必须布置真实点亮的实用光源（吊灯/落地灯/台灯/灯带）照亮人物与环境层次，暗部扎实但绝不漆黑一团；若涉及首尾帧道具位移（如端起桌上杯子、放下手中笔），必须明确说明原位置已空出，严禁同一道具在原位与手中同时重复出现。',
    '5. 严防人物与背景「生硬叠加 / 抠图贴片感」（当同时引用人物参考图与空镜场景参考图时必须遵守）：严禁直接沿用广角空镜的正面平铺构图把人物硬贴在前景正中！必须声明仅复用场景参考图的装修材质、家具风格与光影基调，并重新架设统一焦段的电影机位（如 50mm/85mm 斜侧 45° 中近景），主动加入：① 前景虚化遮挡元素（过肩/桌角/杯子/灯罩边缘）建立前后景纵深；② 人物手臂/身体在桌面或沙发靠垫上的真实接触阴影与压痕褶皱；③ 来自同一光源方向的发丝/肩部环境光包裹（light wrap）与统一的光学浅景深过渡。',
    '6. 语言自然克制、画面感强，严禁堆砌“8k、杰作、超高清、最佳画质”等无效标签词。',
    `7. polishedPrompt 输出语言与用户输入保持一致（默认${isZh ? '简体中文' : 'English'}），字数 80–260 字；同时给出针对本画面定制的 concise negativePrompt（15–60 字）。`,
    '',
    '请严格输出一个合法 JSON 对象（不要输出额外说明或 Markdown 代码块）：',
    '{',
    '  "intentAnalysis": "2-3句简明需求分析与强化策略（说明保留了什么、重构了什么、补充了哪些光影/构图细节）",',
    '  "referenceBreakdown": [',
    '    { "ref": "图1", "summary": "提取并采纳的核心参考特征（20-45字）" }',
    '  ],',
    '  "polishedPrompt": "最终可直接用于生图的高质量完整提示词",',
    '  "negativePrompt": "精准负向排除词"',
    '}',
  ].join('\n');
}

/**
 * Text-to-Image optimization (no references): Analyze natural language intent and strengthen
 * into a structured, cinematic Qwen-Image 2.1 prompt.
 */
export function buildTextOptimizeInstruction(params: {
  rawPrompt: string;
  aspectRatio: AssetAspectRatio;
  categoryId: string;
  isZh: boolean;
}): string {
  const { rawPrompt, aspectRatio, categoryId, isZh } = params;
  return [
    '你是资深影视摄影指导与 Qwen-Image 2.1 文生图提示词架构师。',
    '用户给出了自然语言描述，请你先分析其真实视觉意图与缺失的画面维度，再重构为具象、电影感强、可直接高质量出图的专业提示词。',
    '',
    `目标画幅：${aspectRatio}`,
    `资产类型要求：${getCategoryHint(categoryId, isZh)}`,
    '',
    '【用户自然语言需求】',
    rawPrompt.trim(),
    '',
    '强化要求：',
    '1. 深入补全主体形态/材质细节、景别与构图（适配目标画幅）、主光/轮廓光/环境光方向、空间景深与空气感、电影色板与情绪氛围。',
    '2. 忠实于用户原意，不擅自篡改核心设定，只做合理的影视级具象化强化。',
    '3. 美剧播映级光影与曝光铁律（除非用户明确要求极端风格）：白天室内采用自然漫射侧天光 + 柔和环境补光（约 3:1 电影光比、标准中间调曝光、干净微暖白平衡，绝不过曝发白或欠曝发黑）；夜间室内必须明确点亮真实实用光源（吊灯/落地灯/台灯等）照亮主体面部与室内层次，暗部扎实可读不死黑，并与窗外冷蓝夜色形成自然冷暖呼应。',
    '4. 语言自然克制、逻辑连贯，严禁堆砌“8k、杰作、超高清、最佳画质”等无效标签词。',
    `5. polishedPrompt 输出语言与用户输入保持一致（默认${isZh ? '简体中文' : 'English'}），字数 80–260 字；同时给出针对本画面定制的 negativePrompt（15–60 字）。`,
    '',
    '请严格输出一个合法 JSON 对象（不要输出额外说明或 Markdown 代码块）：',
    '{',
    '  "intentAnalysis": "2-3句简明需求分析与视觉强化说明",',
    '  "referenceBreakdown": [],',
    '  "polishedPrompt": "最终高质量完整生图提示词",',
    '  "negativePrompt": "精准负向排除词"',
    '}',
  ].join('\n');
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const candidates: string[] = [trimmed];

  // Try fenced JSON block first
  const fenceMatch = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)\n```/i);
  if (fenceMatch?.[1]) {
    candidates.unshift(fenceMatch[1].trim());
  }

  // Try outermost { ... } slice
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export function cleanPlainPromptText(rawOutput: string): string {
  let text = rawOutput.trim();
  const fenced = text.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n```$/);
  if (fenced) {
    text = fenced[1].trim();
  }
  text = text
    .replace(/^(?:优化后的提示词|润色后的提示词|提示词|Polished Prompt|Prompt)\s*[:：]\s*/i, '')
    .trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith('“') && text.endsWith('”')) ||
    (text.startsWith('「') && text.endsWith('」'))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

export function parseReversePromptResult(
  rawOutput: string,
  references: OptimizerReferenceMeta[]
): ReversePromptItem[] {
  const obj = extractJsonObject(rawOutput);
  if (obj && Array.isArray(obj.items)) {
    const parsed: ReversePromptItem[] = [];
    for (let i = 0; i < obj.items.length; i += 1) {
      const entry = obj.items[i] as Record<string, unknown> | null;
      if (!entry || typeof entry !== 'object') continue;
      const ref =
        typeof entry.ref === 'string' && entry.ref.trim() ? entry.ref.trim() : `图${i + 1}`;
      const summary = typeof entry.summary === 'string' ? entry.summary.trim() : '';
      const reversePrompt =
        typeof entry.reversePrompt === 'string' ? entry.reversePrompt.trim() : summary;
      if (summary || reversePrompt) {
        parsed.push({ ref, summary: summary || reversePrompt.slice(0, 60), reversePrompt });
      }
    }
    if (parsed.length > 0) return parsed;
  }

  // Graceful fallback if Agent returned plain prose
  const fallbackText = cleanPlainPromptText(rawOutput);
  if (!fallbackText) return [];
  return references.map((r, idx) => ({
    ref: `图${idx + 1}`,
    summary: r.title || r.fileName,
    reversePrompt: idx === 0 ? fallbackText : `${r.title || r.fileName}`,
  }));
}

export function parseOptimizeResult(
  rawOutput: string,
  fallbackBreakdown: Array<{ ref: string; summary: string }> = []
): PromptOptimizationResult | null {
  const obj = extractJsonObject(rawOutput);
  if (obj) {
    const polished =
      typeof obj.polishedPrompt === 'string' ? cleanPlainPromptText(obj.polishedPrompt) : '';
    if (polished) {
      const intentAnalysis =
        typeof obj.intentAnalysis === 'string' ? obj.intentAnalysis.trim() : '';
      const negativePrompt =
        typeof obj.negativePrompt === 'string' ? obj.negativePrompt.trim() : '';
      const breakdown: Array<{ ref: string; summary: string }> = [];
      if (Array.isArray(obj.referenceBreakdown)) {
        for (const item of obj.referenceBreakdown) {
          if (item && typeof item === 'object') {
            const rec = item as Record<string, unknown>;
            if (typeof rec.ref === 'string' && typeof rec.summary === 'string' && rec.summary.trim()) {
              breakdown.push({ ref: rec.ref.trim(), summary: rec.summary.trim() });
            }
          }
        }
      }
      return {
        intentAnalysis,
        referenceBreakdown: breakdown.length > 0 ? breakdown : fallbackBreakdown,
        polishedPrompt: polished,
        negativePrompt,
      };
    }
  }

  // Graceful fallback to plain text
  const plain = cleanPlainPromptText(rawOutput);
  if (!plain) return null;
  return {
    intentAnalysis: '',
    referenceBreakdown: fallbackBreakdown,
    polishedPrompt: plain,
    negativePrompt: '',
  };
}

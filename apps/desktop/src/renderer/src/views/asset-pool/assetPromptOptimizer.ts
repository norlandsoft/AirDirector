import {
  DEFAULT_HAND_POSTURE_NEGATIVE_PROMPT,
  DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_BASE_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_NEGATIVE_PROMPT,
  DRAMA_DERIVE_VIEW_IDS,
  PORTRAIT_SHEET_4K_SPEC,
  PORTRAIT_VIEW_PRESETS,
  PORTRAIT_VIEW_PRESET_IDS,
  isCharacterPortraitCategory,
  renderPromptTemplate,
  type AssetAspectRatio,
  type PortraitSheetPanelPrompts,
  type PortraitViewPresetId,
  type PromptAgentScope,
  type PromptTemplateSettings,
  type PromptVideoTypeScope,
} from '@airdirector/shared';

export {
  DEFAULT_HAND_POSTURE_NEGATIVE_PROMPT,
  DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_BASE_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_NEGATIVE_PROMPT,
  DRAMA_DERIVE_VIEW_IDS,
  PORTRAIT_SHEET_4K_SPEC,
  PORTRAIT_VIEW_PRESETS,
  PORTRAIT_VIEW_PRESET_IDS,
  isCharacterPortraitCategory,
  type PortraitSheetPanelPrompts,
  type PortraitViewPresetId,
};

/**
 * Merges two comma-separated negative prompt strings while preserving order and deduplicating terms.
 */
export function mergeNegativePrompts(primary: string, fallback: string): string {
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

export interface AssetPromptRenderOptions {
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
}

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
    zh: '角色定妆/人物资产：重点刻画五官辨识度、发型细节、神态微表情、舒展挺拔的演员体态（沉肩修长颈线、头身比例自然）、纤细精准的五指手部与稳实美观的脚踝鞋履/足部细节、服装面料剪裁及干净立体受光，避免杂乱背景抢戏。',
    en: 'Character asset: emphasize facial identity, hairstyle, subtle expression, graceful poised posture (dropped shoulders, balanced proportions), slender anatomically accurate five-finger hands and grounded well-formed ankles/feet/footwear, costume fabric & tailoring, and clean lighting.',
  },
  makeup: {
    zh: '角色定妆资产：强化面部特征、妆容质感、舒展优雅体态、精准纤细的手部与稳实脚部/鞋履比例及服装材质细节，确保多镜头一致性可复用。',
    en: 'Character makeup/look asset: emphasize facial features, makeup texture, graceful posture, accurate slender hands and grounded feet/footwear, and costume fabric for cross-shot consistency.',
  },
  wardrobe: {
    zh: '服装造型资产：突出廓形剪裁、布料织纹、褶皱垂坠感、金属/皮革辅料细节与柔和布光；若由模特或角色上身展示，务必保持优雅舒展体态、自然纤细的五指手部与稳实贴地且结构精准的脚部/鞋履。',
    en: 'Wardrobe asset: highlight garment silhouette, fabric weave, natural drapery, hardware details, and soft lighting; when worn by a person, maintain poised posture, accurate slender five-finger hands, and grounded anatomically accurate feet/footwear.',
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
  isZh: boolean,
  options?: AssetPromptRenderOptions
): string {
  const refList = references
    .map((r, idx) => `- 图${idx + 1} (${r.title || r.fileName}, 文件名: ${r.fileName})`)
    .join('\n');

  return renderPromptTemplate(
    'asset_ref_reverse',
    {
      refList,
      outputLanguage: isZh ? '简体中文' : 'English',
    },
    {
      settings: options?.promptSettings,
      videoType: options?.videoType,
      agentId: options?.agentId,
    }
  );
}

function formatReverseSection(
  references: OptimizerReferenceMeta[],
  reverseItems: ReversePromptItem[]
): string {
  return references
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
}

function shiftUserRefTokens(text: string, offset: number): string {
  if (!offset || offset <= 0) return text;
  return text
    .replace(/<image\s*([1-9]\d*)>/gi, (_m, n: string) => `<image${Number(n) + offset}>`)
    .replace(/<Picture\s*([1-9]\d*)>/gi, (_m, n: string) => `<Picture ${Number(n) + offset}>`)
    .replace(/图片\s*([1-9]\d*)/g, (_m, n: string) => `图片${Number(n) + offset}`)
    .replace(/图\s*([1-9]\d*)/g, (_m, n: string) => `图${Number(n) + offset}`);
}

const CLOSEUP_EXCLUDE_CLAUSE_RE =
  /(?:双臂|手臂|手型|手指|五指|双手|左手|右手|腕表|手表|手链|手镯|戒指|腰部|高腰|束入|腰带|铅笔裙|半身裙|长裙|短裙|裙摆|裙子|长裤|短裤|牛仔裤|西装裤|下装|裤型|裤子|腿部|双腿|小腿|大腿|膝盖|及膝|过膝|脚踝|脚背|足弓|脚掌|脚趾|五趾|双足|赤足|鞋履|高跟鞋|中跟鞋|低跟鞋|单鞋|皮鞋|凉鞋|靴子|运动鞋|休闲鞋|平底鞋|鞋型|身形匀称|全身|full[\s-]?body|head[\s-]?to[\s-]?toe|arms?\b|hands?\b|fingers?\b|wrist|watch\b|waist\b|skirt|trousers|pants|jeans|legs?\b|knees?\b|ankles?\b|feet\b|foot\b|toes?\b|shoes?\b|heels?\b|boots?\b|sandals?\b|footwear)/i;

const CLOSEUP_KEEP_CLAUSE_RE =
  /(?:脸|五官|眉|眼|瞳|鼻|唇|妆|肤|发|耳|项链|锁骨|颈|肩|领口|衬衫|上衣|西装外套|外套|针织|毛衣|风衣|大衣|眼镜|面容|神情|表情|背景|棚拍|光比|质感|face|facial|eyes?\b|hair|earring|necklace|collar|blouse|shirt|makeup|skin)/i;

const SIDE_EXCLUDE_CLAUSE_RE =
  /(?:小腿|膝盖|及膝|过膝|脚踝|脚背|足弓|脚掌|脚趾|五趾|双足|赤足|鞋履|高跟鞋|中跟鞋|低跟鞋|单鞋|皮鞋|凉鞋|靴子|运动鞋|休闲鞋|平底鞋|鞋型|踩地|地面接触|全身照|calves?\b|knees?\b|ankles?\b|feet\b|foot\b|toes?\b|shoes?\b|heels?\b|boots?\b|sandals?\b|footwear|floor shadow|head[\s-]?to[\s-]?toe)/i;

const FOOT_OR_CROP_NEG_TERM_RE =
  /(?:裁切脚部|脚底悬空|鞋尖|畸形脚|脚掌|脚趾|多趾|粘连脚趾|脚踝|悬空脚|鞋|双腿交叉|cropped feet|cut off shoes|deformed feet|malformed toes|extra toes|fused toes|twisted ankles|floating feet|floating above floor|mismatched shoes|crossed legs)/i;

const HAND_NEG_TERM_RE =
  /(?:畸形手|手掌|手指|多指|缺指|粘连手指|粗短手指|手腕|摊手|deformed hands|malformed fingers|extra fingers|missing fingers|fused fingers|twisted wrists)/i;

function filterNegativePromptTerms(
  neg: string,
  predicate: (term: string) => boolean
): string {
  return neg
    .split(/[,，\n]/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && predicate(t))
    .join(', ');
}

/**
 * Scopes a unified full-character description so lower-body / footwear / hand tokens
 * never force Qwen-Image 2.1 to zoom out on tight close-up or 45° half-body panels.
 */
export function scopePromptForPortraitPanel(
  rawPrompt: string,
  panel: 'closeup' | 'side' | 'full'
): string {
  const trimmed = rawPrompt.trim();
  if (!trimmed || panel === 'full') return trimmed;

  const sentences = trimmed
    .split(/([。；;！？!\n]+)/)
    .filter((s) => s.length > 0);
  const keptSentences: string[] = [];

  for (let i = 0; i < sentences.length; i += 2) {
    const sentence = sentences[i] ?? '';
    const sep = sentences[i + 1] ?? '';
    const clauses = sentence
      .split(/([，,])/)
      .filter((c) => c.length > 0);
    const keptClauses: string[] = [];

    for (let j = 0; j < clauses.length; j += 2) {
      const clause = (clauses[j] ?? '').trim();
      if (!clause) continue;
      if (panel === 'closeup') {
        const hasExcluded = CLOSEUP_EXCLUDE_CLAUSE_RE.test(clause);
        if (hasExcluded) {
          // If a mixed clause mentions both top/necklace/earrings AND watch/skirt/shoes, trim only the lower-body/hand tail when safe
          if (CLOSEUP_KEEP_CLAUSE_RE.test(clause)) {
            const stripped = clause
              .replace(/[与和及、]\s*(?:左手|右手)?[^，。；]*?(?:腕表|手表|手链|手镯|铅笔裙|半身裙|长裙|短裙|长裤|短裤|鞋履|高跟鞋|中跟鞋|低跟鞋|单鞋|凉鞋|靴子)[^，。；]*/g, '')
              .replace(/配[^，。；]*?(?:鞋|靴|凉鞋|高跟鞋|中跟鞋|单鞋)[^，。；]*/g, '')
              .replace(/束入[^，。；]*?(?:裙|裤)[^，。；]*/g, '')
              .trim();
            if (stripped && !CLOSEUP_EXCLUDE_CLAUSE_RE.test(stripped)) {
              keptClauses.push(stripped);
            }
          }
          continue;
        }
        keptClauses.push(clause);
      } else {
        // panel === 'side' (head to upper-thigh: keep top, waist/skirt, arms, hands, watch; strip ankles/feet/shoes)
        if (SIDE_EXCLUDE_CLAUSE_RE.test(clause)) {
          const stripped = clause
            .replace(/[，,、与和及]?\s*配[^，。；]*?(?:鞋|靴|凉鞋|高跟鞋|中跟鞋|低跟鞋|单鞋)[^，。；]*/g, '')
            .replace(/[，,、与和及]?\s*脚穿[^，。；]*/g, '')
            .trim();
          if (stripped && !SIDE_EXCLUDE_CLAUSE_RE.test(stripped)) {
            keptClauses.push(stripped);
          }
          continue;
        }
        keptClauses.push(clause);
      }
    }

    if (keptClauses.length > 0) {
      const joiner = /[a-zA-Z]/.test(keptClauses[0]) && !/[\u4e00-\u9fff]/.test(keptClauses[0]) ? ', ' : '，';
      keptSentences.push(`${keptClauses.join(joiner)}${sep || '。'}`);
    }
  }

  const scoped = keptSentences.join('').replace(/[，,]+([。；;！？!])/g, '$1').trim();
  return scoped.length >= 12 ? scoped : trimmed;
}

/**
 * Builds the synchronized 3-panel prompts for 1-click 4K 16:9 strict-zone casting sheet generation:
 * - Panel 1 (`closeup`, 2:3): uses original user refs `[userRef1..k]` directly, scoped to head/neck/shoulders/collar
 * - Panel 2 (`full`, 9:16): prepends `[panel1_closeup]` as `图1`, shifts user refs by +1, full head-to-toe prompt
 * - Panel 3 (`side`, 9:16): prepends `[panel1_closeup, panel2_full]` as `图1, 图2`, shifts user refs by +2, 55° half-body
 */
export function buildPortraitSheetPanelPrompts(params: {
  rawPrompt: string;
  referenceCount: number;
  existingNegativePrompt?: string;
  isZh?: boolean;
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
}): PortraitSheetPanelPrompts {
  const isZh = params.isZh ?? true;
  const trimmed = params.rawPrompt.trim();
  const baseUserDesc =
    trimmed ||
    (params.referenceCount > 0
      ? isZh
        ? '严格保持参考图中的人物五官骨相、发型妆容、服装款式与饰品细节完全一致'
        : 'Preserve exact character facial identity, hair, wardrobe, and accessories from the references'
      : '');

  const scopedCloseupDesc = scopePromptForPortraitPanel(baseUserDesc, 'closeup');
  const scopedSideDesc = scopePromptForPortraitPanel(baseUserDesc, 'side');

  // Panel 1 (Left Zone · Front Face Close-Up, 2:3) — uses user refs 1..k as-is
  const closeupRefPrefix =
    params.referenceCount > 0
      ? params.referenceCount === 1
        ? '仅继承图1人物的五官骨相、瞳色、发型、妆容、耳饰、项链与上衣领口，完全舍弃图1原有构图景别、全身布局、杂乱背景或多视角分栏，严格重构为单人头肩面部特写；'
        : `仅继承图1至图${params.referenceCount}中定义的人物面部五官、发型、耳饰、项链与上衣领口，完全舍弃原图全身布局、杂乱背景或多视角分栏，严格重构为单人头肩面部特写；`
      : '';
  const closeup = renderPromptTemplate(
    'asset_portrait_direct',
    {
      aspectRatio: '2:3',
      viewFramingRule: isZh
        ? PORTRAIT_VIEW_PRESETS.closeup.framingRuleZh
        : PORTRAIT_VIEW_PRESETS.closeup.framingRuleEn,
      referencePrefix: closeupRefPrefix,
      rawPrompt: scopedCloseupDesc,
    },
    { settings: params.promptSettings, videoType: params.videoType, agentId: 'default' }
  );

  // Panel 2 (Right Zone · Full-Body Front, 9:16) — 图1 is freshly locked Close-up anchor; user refs shift +1
  const fullRefPrefix =
    params.referenceCount > 0
      ? `严格锁定图1（正面面部特写基准）的五官、瞳色、发型、耳饰、项链与领口完全一致，同时严格承接图2至图${Math.min(6, params.referenceCount + 1)}中的完整上下装剪裁、腕表饰品与鞋履定义，延展为头脚完整入画的正面全身站立照；`
      : '严格锁定图1（正面面部特写基准）的五官、瞳色、发型、耳饰、项链与领口完全一致，完整延展为头脚完整入画的正面全身站立定妆照；';
  const full = renderPromptTemplate(
    'asset_portrait_direct',
    {
      aspectRatio: '9:16',
      viewFramingRule: isZh
        ? PORTRAIT_VIEW_PRESETS.full_front.framingRuleZh
        : PORTRAIT_VIEW_PRESETS.full_front.framingRuleEn,
      referencePrefix: fullRefPrefix,
      rawPrompt: shiftUserRefTokens(baseUserDesc, 1),
    },
    { settings: params.promptSettings, videoType: params.videoType, agentId: 'default' }
  );

  // Panel 3 (Center Zone · 45° Side Profile, 9:16) — 图1 is Close-up, 图2 is Full-Body; user refs shift +2
  const sideRefPrefix =
    params.referenceCount > 0
      ? `严格锁定图1（正面面部特写）的五官与发型、图2（正面全身）的上衣与下装材质剪裁及腕表饰品（同时尊重图3至图${Math.min(6, params.referenceCount + 2)}的造型细节），完全脱离正面全身机位，重新构图为身体与头部向画面右侧转约55°的清晰三分之四侧颜半身照（仅拍到头顶至大腿中上部）；`
      : '严格锁定图1（正面面部特写）的五官、发型、耳饰与项链，以及图2（正面全身）的完整上装、腰部下装与腕表配饰，完全脱离正面全身机位，重新构图为身体与头部向画面右侧转约55°的清晰三分之四侧颜半身照（仅拍到头顶至大腿中上部）；';
  const side = renderPromptTemplate(
    'asset_portrait_direct',
    {
      aspectRatio: '9:16',
      viewFramingRule: isZh
        ? PORTRAIT_VIEW_PRESETS.side_45.framingRuleZh
        : PORTRAIT_VIEW_PRESETS.side_45.framingRuleEn,
      referencePrefix: sideRefPrefix,
      rawPrompt: shiftUserRefTokens(scopedSideDesc, 2),
    },
    { settings: params.promptSettings, videoType: params.videoType, agentId: 'default' }
  );

  const userNeg = params.existingNegativePrompt?.trim() ?? '';
  const userNegNoFoot = filterNegativePromptTerms(userNeg, (t) => !FOOT_OR_CROP_NEG_TERM_RE.test(t));
  const userNegCloseup = filterNegativePromptTerms(userNegNoFoot, (t) => !HAND_NEG_TERM_RE.test(t));

  const negativeCloseup = mergeNegativePrompts(
    userNegCloseup,
    `${DEFAULT_PORTRAIT_BASE_NEGATIVE_PROMPT}, 耸肩缩颈, 驼背, hunched shoulders, ${PORTRAIT_VIEW_PRESETS.closeup.extraNegative ?? ''}`
  );
  const negativeSide = mergeNegativePrompts(
    userNegNoFoot,
    `${DEFAULT_PORTRAIT_BASE_NEGATIVE_PROMPT}, ${DEFAULT_HAND_POSTURE_NEGATIVE_PROMPT}, ${PORTRAIT_VIEW_PRESETS.side_45.extraNegative ?? ''}`
  );
  const negativeFull = mergeNegativePrompts(
    userNeg,
    `${DEFAULT_PORTRAIT_NEGATIVE_PROMPT}, ${PORTRAIT_VIEW_PRESETS.full_front.extraNegative ?? ''}`
  );

  return {
    closeup,
    full,
    side,
    negative: negativeFull,
    negativeCloseup,
    negativeFull,
    negativeSide,
  };
}

/**
 * Direct casting portrait prompt completion (used automatically when category is `makeup` / `characters`
 * and the user clicks Generate directly without running AI Enhance first).
 */
export function buildPortraitDirectPrompt(params: {
  rawPrompt: string;
  aspectRatio?: AssetAspectRatio;
  viewPreset?: PortraitViewPresetId;
  referenceCount: number;
  existingNegativePrompt?: string;
  isZh?: boolean;
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
}): { prompt: string; negativePrompt: string; aspectRatio: AssetAspectRatio } {
  const viewId: PortraitViewPresetId = params.viewPreset ?? 'half_front';
  const viewDef = PORTRAIT_VIEW_PRESETS[viewId];
  const aspectRatio = params.aspectRatio ?? viewDef.recommendedAspectRatio;
  const isZh = params.isZh ?? true;

  const trimmedRaw = params.rawPrompt.trim();
  const effectiveRaw =
    trimmedRaw ||
    (params.referenceCount > 0
      ? isZh
        ? viewDef.defaultDeriveInstructionZh
        : viewDef.defaultDeriveInstructionEn
      : '');

  const referencePrefix =
    params.referenceCount > 0
      ? params.referenceCount === 1
        ? '严格保持图1人物五官骨相、发型、妆容与服装配饰核心辨识度，完全舍弃图1原有杂乱背景或多视角分栏，按指定视角重构为单一连续标准定妆照。'
        : `严格依据图1至图${params.referenceCount}保持人物身份与指定造型锚点，完全舍弃参考图原有杂乱背景或多视角分栏，按指定视角重构为单一连续标准定妆照。`
      : '';

  const prompt = renderPromptTemplate(
    'asset_portrait_direct',
    {
      aspectRatio,
      viewFramingRule: isZh ? viewDef.framingRuleZh : viewDef.framingRuleEn,
      referencePrefix,
      rawPrompt: effectiveRaw,
    },
    {
      settings: params.promptSettings,
      videoType: params.videoType,
      agentId: 'default',
    }
  );

  const defaultNeg = viewDef.extraNegative
    ? `${DEFAULT_PORTRAIT_NEGATIVE_PROMPT}, ${viewDef.extraNegative}`
    : DEFAULT_PORTRAIT_NEGATIVE_PROMPT;

  const negativePrompt = params.existingNegativePrompt?.trim()
    ? params.existingNegativePrompt.trim()
    : defaultNeg;

  return { prompt, negativePrompt, aspectRatio };
}

/**
 * Casting portrait AI Enhance (no references): builds the Agent CLI instruction for `asset_portrait_text`.
 */
export function buildPortraitTextOptimizeInstruction(params: {
  rawPrompt: string;
  aspectRatio?: AssetAspectRatio;
  viewPreset?: PortraitViewPresetId;
  isZh: boolean;
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
}): string {
  const viewId: PortraitViewPresetId = params.viewPreset ?? 'half_front';
  const viewDef = PORTRAIT_VIEW_PRESETS[viewId];
  const aspectRatio = params.aspectRatio ?? viewDef.recommendedAspectRatio;
  return renderPromptTemplate(
    'asset_portrait_text',
    {
      aspectRatio,
      viewFramingRule: params.isZh ? viewDef.framingRuleZh : viewDef.framingRuleEn,
      rawPrompt: params.rawPrompt.trim(),
      outputLanguage: params.isZh ? '简体中文' : 'English',
    },
    {
      settings: params.promptSettings,
      videoType: params.videoType,
      agentId: params.agentId,
    }
  );
}

/**
 * Casting portrait AI Enhance (with references): Stage 2 instruction for `asset_portrait_ref`.
 */
export function buildPortraitReferenceSynthesisInstruction(params: {
  rawPrompt: string;
  references: OptimizerReferenceMeta[];
  reverseItems: ReversePromptItem[];
  aspectRatio?: AssetAspectRatio;
  viewPreset?: PortraitViewPresetId;
  isZh: boolean;
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
}): string {
  const viewId: PortraitViewPresetId = params.viewPreset ?? 'half_front';
  const viewDef = PORTRAIT_VIEW_PRESETS[viewId];
  const aspectRatio = params.aspectRatio ?? viewDef.recommendedAspectRatio;
  const effectiveRaw =
    params.rawPrompt.trim() ||
    (params.isZh ? viewDef.defaultDeriveInstructionZh : viewDef.defaultDeriveInstructionEn);

  return renderPromptTemplate(
    'asset_portrait_ref',
    {
      aspectRatio,
      viewFramingRule: params.isZh ? viewDef.framingRuleZh : viewDef.framingRuleEn,
      reverseSection: formatReverseSection(params.references, params.reverseItems),
      rawPrompt: effectiveRaw,
      referenceCount: String(params.references.length),
      outputLanguage: params.isZh ? '简体中文' : 'English',
    },
    {
      settings: params.promptSettings,
      videoType: params.videoType,
      agentId: params.agentId,
    }
  );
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
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
}): string {
  const { rawPrompt, references, reverseItems, aspectRatio, categoryId, isZh } = params;

  return renderPromptTemplate(
    'asset_ref_synthesis',
    {
      aspectRatio,
      categoryHint: getCategoryHint(categoryId, isZh),
      reverseSection: formatReverseSection(references, reverseItems),
      rawPrompt: rawPrompt.trim(),
      referenceCount: String(references.length),
      outputLanguage: isZh ? '简体中文' : 'English',
    },
    {
      settings: params.promptSettings,
      videoType: params.videoType,
      agentId: params.agentId,
    }
  );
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
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
}): string {
  const { rawPrompt, aspectRatio, categoryId, isZh } = params;
  return renderPromptTemplate(
    'asset_text_optimize',
    {
      aspectRatio,
      categoryHint: getCategoryHint(categoryId, isZh),
      rawPrompt: rawPrompt.trim(),
      outputLanguage: isZh ? '简体中文' : 'English',
    },
    {
      settings: params.promptSettings,
      videoType: params.videoType,
      agentId: params.agentId,
    }
  );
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

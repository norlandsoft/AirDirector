import {
  GENRE_PRESETS,
  SCRIPT_PRESET_PROFILES,
  StoryboardImportPayloadSchema,
  buildScreenplayFormatSpecGuide,
  formatScreenplay,
  formatScriptBibleDocument,
  getScreenplayCodePrefix,
  parseScreenplay,
  renderPromptTemplate,
  type ExpansionDimension,
  type ExpansionIntensity,
  type PresetId,
  type ProjectScriptIndexV2,
  type PromptAgentScope,
  type PromptTemplateSettings,
  type PromptVideoTypeScope,
  type ScreenplayVoiceoverPolicy,
  type ScriptBible,
  type ScriptUnitMeta,
  type StoryboardImportPayload,
} from '@airdirector/shared';

export interface ScriptPromptRenderOptions {
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
}

function formatBiblePromptBlock(bible: ScriptBible): string {
  const doc = formatScriptBibleDocument(bible).trim();
  return doc ? `全局设定（全片共享，请严格遵循）：\n${doc}` : '';
}

export const EXPANSION_DIMENSION_LABELS: Record<
  ExpansionDimension,
  { zh: string; en: string; promptHint: string }
> = {
  sensory_env: {
    zh: '环境与感官细节',
    en: 'Sensory & Environment',
    promptHint: '补充光影、天气、声音、气味、材质与空间氛围描写，为后续影视画面奠定视觉质感',
  },
  psychology: {
    zh: '心理活动与潜台词',
    en: 'Inner Psychology',
    promptHint: '深入刻画人物内心的纠结、回忆、动机、情绪暗涌与未说出口的潜台词',
  },
  action_micro: {
    zh: '动作与微表情',
    en: 'Actions & Micro-expressions',
    promptHint: '用具体的肢体停顿、眼神回避、呼吸变化与道具细节放大情绪张力',
  },
  dialogue: {
    zh: '对白丰满度',
    en: 'Richer Dialogue',
    promptHint: '将概括性转述展开为自然、有性格、有交锋感的人物真实对话',
  },
  examples_logic: {
    zh: '案例与逻辑展开',
    en: 'Examples & Logic',
    promptHint: '补充通俗类比、具体案例、分步推导与常见误区拆解，让内容扎实易懂',
  },
  hooks_pacing: {
    zh: '节奏与情绪钩子',
    en: 'Hooks & Pacing',
    promptHint: '强化开篇钩子、信息递进节奏、悬念反转与结尾情绪落点',
  },
};

export function extractJsonFromAgentOutput(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('智能体返回内容为空');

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

  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return JSON.parse(trimmed.slice(firstBracket, lastBracket + 1));
  }

  throw new Error('未能从智能体输出中解析出合法的 JSON 结构');
}

export function buildStoryBibleExtractPrompt(
  projectTitle: string,
  preset: PresetId,
  excerptText: string,
  options?: ScriptPromptRenderOptions
): string {
  const presetMeta = GENRE_PRESETS[preset];
  const clipped = excerptText.slice(0, 12000);
  return renderPromptTemplate(
    'script_story_bible',
    {
      projectTitle: projectTitle || '未命名',
      videoTypeLabel: presetMeta.label,
      excerptText: clipped,
    },
    {
      settings: options?.promptSettings,
      videoType: options?.videoType ?? preset,
      agentId: options?.agentId,
    }
  );
}

export function buildAiChapterSplitPrompt(
  rawText: string,
  options?: ScriptPromptRenderOptions
): string {
  const clipped = rawText.slice(0, 24000);
  return renderPromptTemplate(
    'script_chapter_split',
    {
      rawText: clipped,
    },
    {
      settings: options?.promptSettings,
      videoType: options?.videoType,
      agentId: options?.agentId,
    }
  );
}

export function buildSmartSegmentPrompt(
  paragraphs: string[],
  projectTitle: string,
  options?: ScriptPromptRenderOptions
): string {
  const totalChars = paragraphs.reduce((sum, p) => sum + p.length, 0);
  const perParaLimit = totalChars > 24000 ? Math.max(120, Math.floor(24000 / Math.max(1, paragraphs.length))) : 2000;
  const numbered = paragraphs
    .map((p, idx) => {
      const preview =
        p.length > perParaLimit
          ? `${p.slice(0, Math.floor(perParaLimit * 0.65))} …… ${p.slice(-Math.floor(perParaLimit * 0.35))}`
          : p;
      return `[P${idx + 1}] ${preview}`;
    })
    .join('\n\n');

  return renderPromptTemplate(
    'script_smart_segment',
    {
      paragraphCount: String(paragraphs.length),
      projectLine: projectTitle.trim() ? `\n项目名称：${projectTitle.trim()}` : '',
      numberedParagraphs: numbered,
    },
    {
      settings: options?.promptSettings,
      videoType: options?.videoType,
      agentId: options?.agentId,
    }
  );
}

export function resolveSmartSegments(
  paragraphs: string[],
  rawSegments: Array<{ title?: unknown; startParagraph?: unknown; endParagraph?: unknown }>
): Array<{ title: string; text: string }> {
  const total = paragraphs.length;
  if (total === 0) return [];

  const normalized = rawSegments
    .map((item, idx) => {
      const start = Math.max(1, Math.min(total, Math.floor(Number(item.startParagraph) || 0)));
      const end = Math.max(start, Math.min(total, Math.floor(Number(item.endParagraph) || start)));
      const rawTitle = String(item.title ?? '')
        .replace(/^(?:第[一二三四五六七八九十百\d]+[章节段幕集场]\s*[:：\-—.\s]*|\d+\s*[.、:：\-—]\s*)/, '')
        .trim();
      return {
        title: rawTitle || `第 ${idx + 1} 段`,
        start,
        end,
      };
    })
    .filter((s) => s.start >= 1 && s.start <= total)
    .sort((a, b) => a.start - b.start);

  if (normalized.length === 0) return [];

  // Ensure contiguous, lossless coverage of 1..total
  const result: Array<{ title: string; text: string }> = [];
  let cursor = 1;
  for (let i = 0; i < normalized.length; i++) {
    const seg = normalized[i]!;
    const segStart = cursor;
    const isLast = i === normalized.length - 1;
    const nextStart = !isLast ? normalized[i + 1]!.start : total + 1;
    const segEnd = isLast
      ? total
      : Math.max(segStart, Math.min(total, Math.min(seg.end, Math.max(segStart, nextStart - 1))));

    if (segStart > total) break;
    const text = paragraphs.slice(segStart - 1, segEnd).join('\n\n').trim();
    if (text) {
      result.push({ title: seg.title, text });
    }
    cursor = segEnd + 1;
  }

  // If trailing paragraphs remain, append to last segment
  if (cursor <= total && result.length > 0) {
    const tail = paragraphs.slice(cursor - 1).join('\n\n').trim();
    if (tail) {
      const last = result[result.length - 1]!;
      last.text = `${last.text}\n\n${tail}`;
    }
  }

  return result;
}

export interface ChapterExpandPromptInput {
  index: ProjectScriptIndexV2;
  preset: PresetId;
  unit: ScriptUnitMeta;
  currentText: string;
  prevSummaries: Array<{ code: string; title: string; summary: string }>;
  prevTailText: string;
  nextPreview: string;
  dimensions: ExpansionDimension[];
  intensity: ExpansionIntensity;
  faithfulToSource: boolean;
  customInstruction: string;
  promptSettings?: PromptTemplateSettings;
  agentId?: PromptAgentScope;
}

export function buildChapterExpandPrompt(input: ChapterExpandPromptInput): string {
  const presetMeta = GENRE_PRESETS[input.preset];
  const profile = SCRIPT_PRESET_PROFILES[input.preset];
  const intensityGuide: Record<ExpansionIntensity, string> = {
    light: '轻度润色扩写（篇幅约原文 1.2–1.5 倍），优化文笔、补足关键细节与心理过渡',
    standard: '标准深度扩写（篇幅约原文 1.8–2.5 倍），充分展开环境细节、人物心理活动、动作神态与对话层次',
    deep: '电影级细腻扩写（篇幅约原文 2.5–3.5 倍），像文学电影小说一样精雕细琢每一处感官、内心潜台词与情绪推进',
  };

  const dimLines = input.dimensions.map(
    (d) => `- ${EXPANSION_DIMENSION_LABELS[d].zh}：${EXPANSION_DIMENSION_LABELS[d].promptHint}`
  );

  const rollingLines = input.prevSummaries
    .filter((s) => s.summary.trim())
    .map((s) => `- ${s.code}《${s.title}》：${s.summary.trim()}`);

  const contextBlocks = [
    formatBiblePromptBlock(input.index.bible),
    rollingLines.length > 0 ? `前情提要（保持人设与伏笔连贯）：\n${rollingLines.join('\n')}` : '',
    input.prevTailText.trim()
      ? `上一章结尾衔接参考（承接语气与场景，不要重复写）：\n${input.prevTailText.slice(-360)}`
      : '',
    input.nextPreview.trim()
      ? `下一章开头预告（避免抢跑或写重后续剧情）：\n${input.nextPreview.slice(0, 200)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const requirementsBlock = [
    `1. 扩写幅度：${intensityGuide[input.intensity]}。`,
    dimLines.length > 0 ? `2. 重点强化以下维度：\n${dimLines.join('\n')}` : '',
    input.faithfulToSource
      ? '3. 忠实度铁律：严格忠于原著核心情节走向、人物关系与结局，严禁擅自删改关键事件或凭空引入未设定的重要角色。'
      : '3. 允许在保持主题一致的前提下适度补充过渡桥段以增强戏剧张力。',
    input.customInstruction.trim() ? `4. 导演特别指令：${input.customInstruction.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return renderPromptTemplate(
    'script_chapter_expand',
    {
      unitHeader: `${profile.unitLabelZh}：${input.unit.code} ${input.unit.title}`,
      projectHeader: `项目名称：${input.index.title || '未命名'} · 题材：${presetMeta.label}`,
      contextBlocks,
      currentText: input.currentText,
      requirementsBlock,
    },
    {
      settings: input.promptSettings,
      videoType: input.preset,
      agentId: input.agentId,
    }
  );
}

export function buildSelectionExpandPrompt(input: {
  index: ProjectScriptIndexV2;
  unit: ScriptUnitMeta;
  fullText: string;
  selectedText: string;
  dimensions: ExpansionDimension[];
  customInstruction: string;
  preset?: PresetId;
  promptSettings?: PromptTemplateSettings;
  agentId?: PromptAgentScope;
}): string {
  const dimLines = input.dimensions.map(
    (d) => `- ${EXPANSION_DIMENSION_LABELS[d].zh}：${EXPANSION_DIMENSION_LABELS[d].promptHint}`
  );
  return renderPromptTemplate(
    'script_selection_expand',
    {
      unitTitle: `${input.unit.code} ${input.unit.title}`,
      bibleBlock: formatBiblePromptBlock(input.index.bible),
      fullTextPreview: input.fullText.slice(0, 4000),
      selectedText: input.selectedText,
      dimLines: dimLines.join('\n'),
      customInstructionLine: input.customInstruction.trim()
        ? `补充指令：${input.customInstruction.trim()}`
        : '',
    },
    {
      settings: input.promptSettings,
      videoType: input.preset ?? 'default',
      agentId: input.agentId,
    }
  );
}

export function buildScreenplayConvertPrompt(input: {
  index: ProjectScriptIndexV2;
  preset: PresetId;
  unit: ScriptUnitMeta;
  storyText: string;
  prevSummaries: Array<{ code: string; title: string; summary: string }>;
  voiceoverPolicy: ScreenplayVoiceoverPolicy;
  customInstruction: string;
  promptSettings?: PromptTemplateSettings;
  agentId?: PromptAgentScope;
}): string {
  const presetMeta = GENRE_PRESETS[input.preset];
  const rollingLines = input.prevSummaries
    .filter((s) => s.summary.trim())
    .map((s) => `- ${s.code}《${s.title}》：${s.summary.trim()}`);

  const presetFormatGuide = buildScreenplayFormatSpecGuide(input.preset, {
    voiceoverPolicy: input.voiceoverPolicy,
  });

  const contextBlocks = [
    formatBiblePromptBlock(input.index.bible),
    rollingLines.length > 0 ? `前情提要：\n${rollingLines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return renderPromptTemplate(
    'script_screenplay_convert',
    {
      unitTitle: `${input.unit.code} ${input.unit.title}`,
      projectHeader: `项目名称：${input.index.title || '未命名'} · 题材：${presetMeta.label}（${presetMeta.aspectRatio}，${presetMeta.fps}fps）`,
      contextBlocks,
      storyText: input.storyText,
      presetFormatGuide,
      customInstructionLine: input.customInstruction.trim()
        ? `导演补充要求：${input.customInstruction.trim()}`
        : '',
    },
    {
      settings: input.promptSettings,
      videoType: input.preset,
      agentId: input.agentId,
    }
  );
}

export function buildScriptPolishPrompt(input: {
  index: ProjectScriptIndexV2;
  unit: ScriptUnitMeta;
  scriptText: string;
  customInstruction: string;
  preset?: PresetId;
  promptSettings?: PromptTemplateSettings;
  agentId?: PromptAgentScope;
}): string {
  return renderPromptTemplate(
    'script_polish',
    {
      unitTitle: `${input.unit.code} ${input.unit.title}`,
      bibleBlock: formatBiblePromptBlock(input.index.bible),
      scriptText: input.scriptText,
      customInstructionLine: input.customInstruction.trim()
        ? `导演补充要求：${input.customInstruction.trim()}`
        : '',
    },
    {
      settings: input.promptSettings,
      videoType: input.preset ?? 'default',
      agentId: input.agentId,
    }
  );
}

export function buildScriptStressTestPrompt(input: {
  index: ProjectScriptIndexV2;
  unit: ScriptUnitMeta;
  storyText: string;
  scriptText: string;
  preset?: PresetId;
  promptSettings?: PromptTemplateSettings;
  agentId?: PromptAgentScope;
}): string {
  return renderPromptTemplate(
    'script_stress_test',
    {
      unitTitle: `${input.unit.code} ${input.unit.title}`,
      storyCompareBlock: input.storyText.trim()
        ? `对照原著故事：\n${input.storyText.slice(0, 6000)}`
        : '',
      scriptText: input.scriptText,
    },
    {
      settings: input.promptSettings,
      videoType: input.preset ?? 'default',
      agentId: input.agentId,
    }
  );
}

export function buildSummarySnippet(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > 220 ? `${cleaned.slice(0, 220)}…` : cleaned;
}

export interface UnitForStoryboard {
  unit: ScriptUnitMeta;
  storyText: string;
  scriptText: string;
}

export function buildLocalStoryboardFromUnits(
  items: UnitForStoryboard[],
  styleNotes: string,
  defaultCodePrefix: string,
  preset: PresetId = 'film'
): StoryboardImportPayload {
  const usedCodes = new Set<string>();
  const styleSuffix = styleNotes.trim() ? `，风格：${styleNotes.trim()}` : '';
  const chapters: StoryboardImportPayload['chapters'] = [];

  for (const item of items) {
    const source = (item.scriptText.trim() || item.storyText.trim()).trim();
    if (!source) continue;

    const { document } = parseScreenplay(source, {
      preset,
      defaultCodePrefix,
    });

    for (const scene of document.scenes) {
      let code = `${item.unit.code}_${scene.code}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28) || `${defaultCodePrefix}${chapters.length + 1}`;
      let dup = 2;
      while (usedCodes.has(code)) {
        code = `${code.slice(0, 24)}_${dup}`;
        dup += 1;
      }
      usedCodes.add(code);

      const locationLabel = [scene.venue, scene.location].filter(Boolean).join(' · ') || scene.title;
      const continuityParts = [
        scene.setting && scene.timeOfDay ? `${scene.setting} / ${scene.timeOfDay}` : scene.setting || scene.timeOfDay,
        scene.weatherLight,
        scene.ambience ? `环境音：${scene.ambience}` : '',
        styleNotes.trim(),
      ].filter(Boolean);

      const shotBlocks = scene.blocks.filter(
        (b) => b.type === 'visual' || b.type === 'action' || b.type === 'dialogue' || b.type === 'broll'
      );
      const effectiveBlocks =
        shotBlocks.length > 0 ? shotBlocks : [{ type: 'visual' as const, text: scene.title }];

      const shots = effectiveBlocks.map((block, sIdx) => {
        const isDialogue = block.type === 'dialogue';
        const dialogue = isDialogue ? block.text.trim() : undefined;
        const characterNames = isDialogue && block.character && block.character !== '旁白'
          ? [block.character]
          : scene.characters.length > 0
            ? scene.characters
            : undefined;
        const clean = block.text.replace(/\s+/g, ' ').trim();
        const titleSnippet = clean.slice(0, 24) + (clean.length > 24 ? '…' : '');
        const lightContext = scene.weatherLight ? `，${scene.weatherLight}` : '';
        const locationContext = locationLabel ? `${locationLabel}，` : '';
        const promptBase = isDialogue
          ? `${locationContext}${block.character ?? '角色'}${block.parenthetical ? `（${block.parenthetical}）` : ''}说「${clean}」`
          : `${locationContext}${clean}`;

        return {
          shotNo: sIdx + 1,
          title: titleSnippet || `镜头 ${sIdx + 1}`,
          framing: sIdx === 0 ? 'WS' : isDialogue ? 'CU' : 'MS',
          cameraMove: sIdx === 0 ? '缓慢推进' : '平稳跟拍',
          durationSec: scene.durationSec ? Math.max(3, Math.min(10, scene.durationSec)) : isDialogue ? 5 : 4,
          ...(dialogue ? { dialogue } : {}),
          ...(characterNames && characterNames.length > 0 ? { characterNames } : {}),
          locationName: locationLabel.slice(0, 40),
          prompt: `${promptBase}${lightContext}${styleSuffix}`.slice(0, 3800),
          shootMode: 'ingredients' as const,
          motionStrength: 0.5,
        };
      });

      chapters.push({
        code,
        title: scene.title.slice(0, 180),
        ...(continuityParts.length > 0 ? { continuityNote: continuityParts.join('；').slice(0, 1000) } : {}),
        shots,
      });
    }
  }

  if (chapters.length === 0) {
    throw new Error('所选章节暂无可用剧本或故事正文，请先撰写或导入内容。');
  }

  return StoryboardImportPayloadSchema.parse({ chapters });
}

export function buildAiStoryboardPrompt(
  index: ProjectScriptIndexV2,
  items: UnitForStoryboard[],
  preset: PresetId,
  options?: ScriptPromptRenderOptions
): string {
  const prefix = getScreenplayCodePrefix(preset);
  const combined = items
    .map((item) => {
      const raw = item.scriptText.trim() || item.storyText.trim();
      const parsed = parseScreenplay(raw, { preset, defaultCodePrefix: prefix });
      const normalized =
        parsed.document.scenes.length > 0 ? formatScreenplay(parsed.document, { preset }) : raw;
      return `=== ${item.unit.code}：${item.unit.title} ===\n${normalized}`;
    })
    .join('\n\n');

  return renderPromptTemplate(
    'script_storyboard_convert',
    {
      projectHeader: `项目名称：${index.title || '未命名'} · 题材：${GENRE_PRESETS[preset].label}`,
      bibleBlock: formatBiblePromptBlock(index.bible),
      combinedScript: combined,
      codePrefix: prefix,
    },
    {
      settings: options?.promptSettings,
      videoType: options?.videoType ?? preset,
      agentId: options?.agentId,
    }
  );
}

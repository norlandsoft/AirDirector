import { z } from 'zod';
import { PosixRelPathSchema } from './project.js';
import type { PresetId } from './presets.js';

export const ScriptStructureModeSchema = z.enum(['episodic', 'segmented', 'reel']);
export type ScriptStructureMode = z.infer<typeof ScriptStructureModeSchema>;

export const UnitStoryStatusSchema = z.enum(['empty', 'raw', 'expanded', 'locked']);
export type UnitStoryStatus = z.infer<typeof UnitStoryStatusSchema>;

export const UnitScriptStatusSchema = z.enum(['empty', 'draft', 'stale', 'locked']);
export type UnitScriptStatus = z.infer<typeof UnitScriptStatusSchema>;

export const ExpansionDimensionSchema = z.enum([
  'sensory_env',
  'psychology',
  'action_micro',
  'dialogue',
  'examples_logic',
  'hooks_pacing',
]);
export type ExpansionDimension = z.infer<typeof ExpansionDimensionSchema>;

export const ExpansionIntensitySchema = z.enum(['light', 'standard', 'deep']);
export type ExpansionIntensity = z.infer<typeof ExpansionIntensitySchema>;

export const ScreenplayVoiceoverPolicySchema = z.enum(['visual_first', 'allow_vo']);
export type ScreenplayVoiceoverPolicy = z.infer<typeof ScreenplayVoiceoverPolicySchema>;

export interface ScriptPresetProfile {
  preset: PresetId;
  defaultStructure: ScriptStructureMode;
  supportsChaptersByDefault: boolean;
  codePrefix: string;
  unitLabelZh: string;
  unitLabelEn: string;
  storyStageLabelZh: string;
  storyStageLabelEn: string;
  scriptStageLabelZh: string;
  scriptStageLabelEn: string;
  defaultDimensions: ExpansionDimension[];
  chapterAdviceZh: string;
  chapterAdviceEn: string;
}

export const SCRIPT_PRESET_PROFILES: Record<PresetId, ScriptPresetProfile> = {
  film: {
    preset: 'film',
    defaultStructure: 'episodic',
    supportsChaptersByDefault: true,
    codePrefix: 'CH',
    unitLabelZh: '章节',
    unitLabelEn: 'Chapter',
    storyStageLabelZh: '故事工坊',
    storyStageLabelEn: 'Story Studio',
    scriptStageLabelZh: '影视剧本',
    scriptStageLabelEn: 'Screenplay',
    defaultDimensions: ['sensory_env', 'psychology', 'action_micro', 'dialogue'],
    chapterAdviceZh: '影视短剧/小说改编强烈建议按章节管理：1 故事章映射 1 剧本章（内含多个 SC 场次），便于连贯扩写与增量渲染。',
    chapterAdviceEn: 'Chapters strongly recommended: each story chapter maps to a screenplay chapter with scenes (SC01...).',
  },
  podcast: {
    preset: 'podcast',
    defaultStructure: 'segmented',
    supportsChaptersByDefault: true,
    codePrefix: 'SEG',
    unitLabelZh: '议题段落',
    unitLabelEn: 'Topic Segment',
    storyStageLabelZh: '素材提纲',
    storyStageLabelEn: 'Topic Draft',
    scriptStageLabelZh: '访谈台本',
    scriptStageLabelEn: 'Podcast Script',
    defaultDimensions: ['examples_logic', 'dialogue', 'hooks_pacing'],
    chapterAdviceZh: '播客访谈建议按议题分段（开场/核心议题/交锋/总结），便于转成带说话人与 B-Roll 空镜提示的台本。',
    chapterAdviceEn: 'Split by discussion topics for clearer speaker cues and B-Roll gap planning.',
  },
  tutorial: {
    preset: 'tutorial',
    defaultStructure: 'segmented',
    supportsChaptersByDefault: true,
    codePrefix: 'SEC',
    unitLabelZh: '知识小节',
    unitLabelEn: 'Section',
    storyStageLabelZh: '知识原稿',
    storyStageLabelEn: 'Lesson Draft',
    scriptStageLabelZh: '教学讲稿',
    scriptStageLabelEn: 'Lesson Script',
    defaultDimensions: ['examples_logic', 'hooks_pacing'],
    chapterAdviceZh: '知识教程强烈建议按知识点划分小节，后续局部修改某个知识点只需重编对应小节。',
    chapterAdviceEn: 'Split by learning sections so local updates never require redoing the full tutorial.',
  },
  vlog: {
    preset: 'vlog',
    defaultStructure: 'segmented',
    supportsChaptersByDefault: true,
    codePrefix: 'SEG',
    unitLabelZh: '行程段落',
    unitLabelEn: 'Segment',
    storyStageLabelZh: '游记素材',
    storyStageLabelEn: 'Vlog Notes',
    scriptStageLabelZh: '拍摄脚本',
    scriptStageLabelEn: 'Shooting Script',
    defaultDimensions: ['sensory_env', 'psychology', 'hooks_pacing'],
    chapterAdviceZh: 'Vlog 推荐按行程或时间线轻量分段（短于 5 分钟也可保持单篇）。',
    chapterAdviceEn: 'Light segments by itinerary or timeline work best; short vlogs can stay single-unit.',
  },
  ad: {
    preset: 'ad',
    defaultStructure: 'reel',
    supportsChaptersByDefault: false,
    codePrefix: 'REEL',
    unitLabelZh: '节拍篇',
    unitLabelEn: 'Reel',
    storyStageLabelZh: '创意初稿',
    storyStageLabelEn: 'Creative Brief',
    scriptStageLabelZh: '节拍脚本',
    scriptStageLabelEn: 'Beat Script',
    defaultDimensions: ['sensory_env', 'hooks_pacing', 'action_micro'],
    chapterAdviceZh: '单条短视频/广告默认不分章，直接按节拍（Hook → 痛点 → 反转/卖点 → CTA）撰写；如需多集连载可随时切换多章模式。',
    chapterAdviceEn: 'Single short videos and ads work best as one flat beat sheet; toggle multi-chapter anytime.',
  },
  nature: {
    preset: 'nature',
    defaultStructure: 'reel',
    supportsChaptersByDefault: false,
    codePrefix: 'REEL',
    unitLabelZh: '企划组',
    unitLabelEn: 'Reel',
    storyStageLabelZh: '主题企划',
    storyStageLabelEn: 'Concept Notes',
    scriptStageLabelZh: '镜头企划',
    scriptStageLabelEn: 'Shot Script',
    defaultDimensions: ['sensory_env', 'hooks_pacing'],
    chapterAdviceZh: '风光影像默认单篇直达镜头序列；跨地貌拍摄时可按需开启多组模式。',
    chapterAdviceEn: 'Nature reels default to a single flat sequence; enable groups when covering multiple regions.',
  },
};

export const ScriptBibleSchema = z.object({
  document: z.string().max(28000).default(''),
  logline: z.string().max(2000).default(''),
  styleNotes: z.string().max(2000).default(''),
  charactersNote: z.string().max(12000).default(''),
  worldNotes: z.string().max(12000).default(''),
});
export type ScriptBible = z.infer<typeof ScriptBibleSchema>;

export function formatScriptBibleDocument(bible: Partial<ScriptBible>): string {
  const doc = bible.document?.trim() ?? '';
  if (doc) return bible.document ?? '';
  const sections: string[] = [];
  if (bible.logline?.trim()) {
    sections.push(`## 故事梗概\n${bible.logline.trim()}`);
  }
  if (bible.styleNotes?.trim()) {
    sections.push(`## 视觉风格与基调\n${bible.styleNotes.trim()}`);
  }
  if (bible.charactersNote?.trim()) {
    sections.push(`## 人物与核心设定\n${bible.charactersNote.trim()}`);
  }
  if (bible.worldNotes?.trim()) {
    sections.push(`## 世界观与背景约束\n${bible.worldNotes.trim()}`);
  }
  return sections.join('\n\n');
}

export function parseScriptBibleDocument(rawDocument: string): ScriptBible {
  const document = rawDocument.trim().slice(0, 28000);
  const buckets = {
    logline: [] as string[],
    styleNotes: [] as string[],
    charactersNote: [] as string[],
    worldNotes: [] as string[],
  };
  let currentKey: keyof typeof buckets | null = null;

  for (const line of document.split(/\r?\n/)) {
    const headingMatch = line.match(/^#{1,3}\s*(.+?)\s*$/);
    if (headingMatch) {
      const heading = headingMatch[1]!.toLowerCase();
      if (/梗概|logline|主线|简介/.test(heading)) {
        currentKey = 'logline';
        continue;
      }
      if (/风格|基调|style|tone|视觉|色调/.test(heading)) {
        currentKey = 'styleNotes';
        continue;
      }
      if (/人物|角色|character|场景/.test(heading)) {
        currentKey = 'charactersNote';
        continue;
      }
      if (/世界观|背景|约束|规则|world|rule/.test(heading)) {
        currentKey = 'worldNotes';
        continue;
      }
      currentKey = null;
      continue;
    }
    if (currentKey) {
      buckets[currentKey].push(line);
    }
  }

  return {
    document,
    logline: buckets.logline.join('\n').trim().slice(0, 2000),
    styleNotes: buckets.styleNotes.join('\n').trim().slice(0, 2000),
    charactersNote: buckets.charactersNote.join('\n').trim().slice(0, 12000),
    worldNotes: buckets.worldNotes.join('\n').trim().slice(0, 12000),
  };
}

export const ScriptImportRecordSchema = z.object({
  id: z.string().min(1).max(64),
  fileName: z.string().min(1).max(260),
  relPath: PosixRelPathSchema,
  sha256: z.string().min(16).max(128),
  encoding: z.string().max(32).default('utf-8'),
  charCount: z.number().int().nonnegative().default(0),
  importedAt: z.string(),
});
export type ScriptImportRecord = z.infer<typeof ScriptImportRecordSchema>;

export const ScriptUnitMetaSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  code: z.string().min(1).max(32).regex(/^[a-zA-Z0-9_-]+$/),
  title: z.string().min(1).max(200),
  sortOrder: z.number().int().nonnegative(),
  sourceRelPath: PosixRelPathSchema.nullable().default(null),
  sourceSha256: z.string().nullable().default(null),
  sourceCharCount: z.number().int().nonnegative().default(0),
  expandedRelPath: PosixRelPathSchema.nullable().default(null),
  storyHash: z.string().nullable().default(null),
  storySummary: z.string().max(2000).default(''),
  storyStatus: UnitStoryStatusSchema.default('empty'),
  storyCharCount: z.number().int().nonnegative().default(0),
  scriptVersion: z.number().int().positive().default(1),
  scriptRelPath: PosixRelPathSchema.nullable().default(null),
  derivedFromStoryHash: z.string().nullable().default(null),
  scriptStatus: UnitScriptStatusSchema.default('empty'),
  scriptCharCount: z.number().int().nonnegative().default(0),
  estimatedDurationSec: z.number().int().nonnegative().default(0),
  updatedAt: z.string(),
});
export type ScriptUnitMeta = z.infer<typeof ScriptUnitMetaSchema>;

export const ProjectScriptIndexV2Schema = z.object({
  schemaVersion: z.literal('2.0').default('2.0'),
  structureMode: ScriptStructureModeSchema.default('episodic'),
  title: z.string().max(200).default(''),
  bible: ScriptBibleSchema.default({}),
  imports: z.array(ScriptImportRecordSchema).default([]),
  units: z.array(ScriptUnitMetaSchema).default([]),
  updatedAt: z.string().default(''),
});
export type ProjectScriptIndexV2 = z.infer<typeof ProjectScriptIndexV2Schema>;

export interface ScriptUnitContent {
  unitId: string;
  sourceText: string;
  expandedText: string;
  scriptText: string;
  scriptVersions: number[];
}

export interface ImportedTextFilePayload {
  fileName: string;
  text: string;
  encoding: string;
  sha256: string;
  relPath: string;
  charCount: number;
  importRecord: ScriptImportRecord;
}

export interface SplitChapterDraft {
  title: string;
  text: string;
  charCount: number;
}

export const SaveScriptIndexPatchSchema = z.object({
  title: z.string().max(200).optional(),
  structureMode: ScriptStructureModeSchema.optional(),
  bible: ScriptBibleSchema.partial().optional(),
});
export type SaveScriptIndexPatch = z.infer<typeof SaveScriptIndexPatchSchema>;

export const SaveUnitContentInputSchema = z.object({
  unitId: z.string().min(1).max(64),
  field: z.enum(['source', 'expanded', 'script']),
  content: z.string().max(500000),
  storySummary: z.string().max(2000).optional(),
});
export type SaveUnitContentInput = z.infer<typeof SaveUnitContentInputSchema>;

export const CreateScriptUnitInputSchema = z.object({
  title: z.string().min(1).max(200),
  insertAfterId: z.string().max(64).optional(),
  sourceText: z.string().max(500000).optional(),
});
export type CreateScriptUnitInput = z.infer<typeof CreateScriptUnitInputSchema>;

export const UpdateScriptUnitMetaInputSchema = z.object({
  unitId: z.string().min(1).max(64),
  title: z.string().min(1).max(200).optional(),
  storySummary: z.string().max(2000).optional(),
});
export type UpdateScriptUnitMetaInput = z.infer<typeof UpdateScriptUnitMetaInputSchema>;

export const CommitSplitUnitsInputSchema = z.object({
  mode: z.enum(['replace', 'append']),
  units: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        sourceText: z.string().max(500000),
      })
    )
    .min(1)
    .max(200),
  importRecords: z.array(ScriptImportRecordSchema).optional(),
});
export type CommitSplitUnitsInput = z.infer<typeof CommitSplitUnitsInputSchema>;

export const LockUnitInputSchema = z.object({
  unitId: z.string().min(1).max(64),
  stage: z.enum(['story', 'script']),
  locked: z.boolean(),
});
export type LockUnitInput = z.infer<typeof LockUnitInputSchema>;

export const MergeUnitsInputSchema = z.object({
  firstUnitId: z.string().min(1).max(64),
  secondUnitId: z.string().min(1).max(64),
});
export type MergeUnitsInput = z.infer<typeof MergeUnitsInputSchema>;

export const SplitUnitInputSchema = z.object({
  unitId: z.string().min(1).max(64),
  stage: z.enum(['story', 'script']),
  splitOffset: z.number().int().positive(),
  newTitle: z.string().min(1).max(200).optional(),
});
export type SplitUnitInput = z.infer<typeof SplitUnitInputSchema>;

export interface ExportShootingScriptResult {
  relPath: string;
  fileName: string;
  groupCount: number;
  shotCount: number;
}

export function countNonWhitespaceChars(text: string): number {
  return text.replace(/\s+/g, '').length;
}

export function estimateScriptDurationSec(scriptText: string): number {
  const chars = countNonWhitespaceChars(scriptText);
  if (chars <= 0) return 0;
  // ~180 Chinese/mixed script chars per minute ≈ 3 chars/sec
  return Math.max(5, Math.round(chars / 3));
}

export type ChapterSplitStrategy = 'auto' | 'single' | 'blank_lines' | 'char_limit';

export interface SplitChapterOptions {
  strategy?: ChapterSplitStrategy;
  maxCharsPerChapter?: number;
  fallbackTitle?: string;
}

const CHAPTER_HEADING_PATTERNS: RegExp[] = [
  // Chinese chapter headings: 第一章 雨夜, 第12回：重逢, 第 3 集 暗流, 序章 / 楔子 / 尾声
  /^(?:第\s*[零一二三四五六七八九十百千万两\d]+\s*[章回节集幕卷部篇]|序章|序幕|楔子|引子|尾声|番外)(?:[\s：:·\-—._、]+.*)?$/i,
  // English chapter/episode/part headings
  /^(?:Chapter|Episode|Part|Act|Section)\s+\d+(?:[\s：:·\-—._]+.*)?$/i,
  /^(?:EP|CH|SC)\s*\d+(?:[\s：:·\-—._]+.*)?$/i,
  // Markdown top/second-level heading
  /^#{1,2}\s+\S.+$/,
];

const DIVIDER_LINE_REGEX = /^(?:-{3,}|\*{3,}|={3,}|—{2,})$/;

function isChapterHeadingLine(trimmedLine: string): boolean {
  if (!trimmedLine || trimmedLine.length > 80) return false;
  return CHAPTER_HEADING_PATTERNS.some((re) => re.test(trimmedLine));
}

function cleanHeadingTitle(raw: string): string {
  return raw.replace(/^#{1,3}\s+/, '').trim().slice(0, 180);
}

/**
 * Pure deterministic splitter for external novel / essay plain text (Gemini, Doubao, .txt, .md).
 * Runs identically in both Core (tests/backend) and Renderer (instant live preview).
 */
export function splitTextIntoChapters(
  rawText: string,
  options: SplitChapterOptions = {}
): SplitChapterDraft[] {
  const strategy = options.strategy ?? 'auto';
  const fallbackTitle = (options.fallbackTitle ?? '第一章').trim() || '第一章';
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();

  if (!normalized) return [];

  if (strategy === 'single') {
    return [
      {
        title: fallbackTitle,
        text: normalized,
        charCount: countNonWhitespaceChars(normalized),
      },
    ];
  }

  if (strategy === 'char_limit') {
    const target = Math.max(400, options.maxCharsPerChapter ?? 1800);
    const paragraphs = normalized
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const chunks: string[] = [];
    let current = '';
    for (const para of paragraphs) {
      if (current && countNonWhitespaceChars(current) + countNonWhitespaceChars(para) > target) {
        chunks.push(current.trim());
        current = para;
      } else {
        current = current ? `${current}\n\n${para}` : para;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks.map((chunk, idx) => ({
      title: `第${idx + 1}章`,
      text: chunk,
      charCount: countNonWhitespaceChars(chunk),
    }));
  }

  if (strategy === 'blank_lines') {
    const blocks = normalized
      .split(/\n{3,}/)
      .map((b) => b.trim())
      .filter(Boolean);
    if (blocks.length <= 1) {
      return [
        {
          title: fallbackTitle,
          text: normalized,
          charCount: countNonWhitespaceChars(normalized),
        },
      ];
    }
    return blocks.map((block, idx) => {
      const firstLine = block.split('\n')[0]?.trim() ?? '';
      const useFirstAsTitle = firstLine.length > 0 && firstLine.length <= 40 && block.includes('\n');
      const title = useFirstAsTitle ? cleanHeadingTitle(firstLine) : `第${idx + 1}段`;
      const body = useFirstAsTitle ? block.slice(block.indexOf('\n') + 1).trim() : block;
      return {
        title,
        text: body || block,
        charCount: countNonWhitespaceChars(body || block),
      };
    });
  }

  // 'auto' strategy: detect explicit chapter headings first, then divider lines
  const lines = normalized.split('\n');
  const headingIndices: number[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (isChapterHeadingLine(trimmed)) {
      headingIndices.push(i);
    }
  }

  if (headingIndices.length >= 1) {
    const drafts: SplitChapterDraft[] = [];

    // Check preface before first heading
    const firstIdx = headingIndices[0]!;
    if (firstIdx > 0) {
      const preText = lines.slice(0, firstIdx).join('\n').trim();
      const preChars = countNonWhitespaceChars(preText);
      // Only create a preface chapter if it has substantial prose (> 60 chars)
      if (preChars > 60) {
        drafts.push({
          title: '序言 / 引子',
          text: preText,
          charCount: preChars,
        });
      }
    }

    for (let h = 0; h < headingIndices.length; h += 1) {
      const startLine = headingIndices[h]!;
      const endLine = h + 1 < headingIndices.length ? headingIndices[h + 1]! : lines.length;
      const title = cleanHeadingTitle(lines[startLine]!.trim()) || `第${drafts.length + 1}章`;
      const body = lines.slice(startLine + 1, endLine).join('\n').trim();
      const text = body || title;
      drafts.push({
        title,
        text,
        charCount: countNonWhitespaceChars(text),
      });
    }

    return drafts.filter((d) => d.charCount > 0);
  }

  // Fallback inside 'auto': try explicit divider lines (--- / ***)
  const dividerBlocks: string[] = [];
  let buf: string[] = [];
  let foundDivider = false;
  for (const line of lines) {
    if (DIVIDER_LINE_REGEX.test(line.trim())) {
      foundDivider = true;
      const text = buf.join('\n').trim();
      if (text) dividerBlocks.push(text);
      buf = [];
    } else {
      buf.push(line);
    }
  }
  if (buf.length > 0) {
    const tail = buf.join('\n').trim();
    if (tail) dividerBlocks.push(tail);
  }

  if (foundDivider && dividerBlocks.length > 1) {
    return dividerBlocks.map((text, idx) => ({
      title: `第${idx + 1}章`,
      text,
      charCount: countNonWhitespaceChars(text),
    }));
  }

  // Otherwise keep as a single chapter cleanly
  return [
    {
      title: fallbackTitle,
      text: normalized,
      charCount: countNonWhitespaceChars(normalized),
    },
  ];
}

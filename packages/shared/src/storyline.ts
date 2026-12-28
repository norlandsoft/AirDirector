import { GENRE_PRESETS, type PresetId } from './presets.js';
import {
  ChapterStorylineDocSchema,
  PosixRelPathSchema,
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

export interface StorylineAssetCandidate {
  relPath: string;
  source: 'local' | 'global_link';
  title: string;
  category: string;
  tags?: string[];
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
  imageRelPath?: string | null;
  imageSource?: 'local' | 'global_link';
  imageCaption?: string;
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
 * safe static vector geometry & gradients (zero script execution, zero external fetches).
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

  // Ensure responsive viewBox and preserveAspectRatio without fixed huge pixel locks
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
  allowedRelPaths?: Map<string, 'local' | 'global_link'>;
  shotFallbackImages?: Map<
    number,
    { relPath: string; source: 'local' | 'global_link'; caption?: string }
  >;
}

/**
 * Parses, validates, and sanitizes Agent CLI output into a persistent `ChapterStorylineDoc`.
 * Enforces zero absolute paths / zero traversal, verifies matched asset paths against known assets,
 * and auto-attaches real shot frames/references when beats link to shots with existing imagery.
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

    // Validate agent-suggested asset path strictly (POSIX relative + must exist in allowed list when provided)
    let imageRelPath: string | null = null;
    let imageSource: 'local' | 'global_link' | undefined = undefined;
    let imageCaption = cleanText(e.imageCaption, 240);

    const rawRelPath = typeof e.imageRelPath === 'string' ? e.imageRelPath.trim() : '';
    if (rawRelPath && PosixRelPathSchema.safeParse(rawRelPath).success) {
      if (!options?.allowedRelPaths) {
        imageRelPath = rawRelPath;
        imageSource = e.imageSource === 'global_link' ? 'global_link' : 'local';
      } else if (options.allowedRelPaths.has(rawRelPath)) {
        imageRelPath = rawRelPath;
        imageSource = options.allowedRelPaths.get(rawRelPath);
      }
    }

    // Fallback: auto-attach real visual from the first linked shot that already has a frame/reference image
    if (!imageRelPath && options?.shotFallbackImages && linkedShotNos.length > 0) {
      for (const shotNo of linkedShotNos) {
        const hit = options.shotFallbackImages.get(shotNo);
        if (hit && PosixRelPathSchema.safeParse(hit.relPath).success) {
          imageRelPath = hit.relPath;
          imageSource = hit.source;
          if (!imageCaption && hit.caption) {
            imageCaption = hit.caption.slice(0, 240);
          }
          break;
        }
      }
    }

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
      keyDialogue: cleanText(e.keyDialogue, 1000),
      linkedShotNos,
      illustrationPrompt: cleanText(e.illustrationPrompt, 2000),
      imageRelPath,
      ...(imageSource ? { imageSource } : {}),
      imageCaption,
      sketchSvg,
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
  bibleExcerpt?: string;
  shots: StorylineShotSummary[];
  availableAssets?: StorylineAssetCandidate[];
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
    scriptParts.push(`【全局故事圣经摘要】\n${params.bibleExcerpt.trim().slice(0, 3000)}`);
  }
  if (params.scriptExcerpt?.trim()) {
    scriptParts.push(`【关联剧本/剧情正文】\n${params.scriptExcerpt.trim().slice(0, 8000)}`);
  }
  const scriptContextBlock = scriptParts.join('\n\n');

  const shotsContextBlock =
    params.shots.length === 0
      ? '（当前场景尚未创建具体镜头，请直接根据场景标题、关联剧本与全局设定创作 4–6 个完整故事节拍）'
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
              s.prompt ? `  画面描述：${s.prompt.replace(/@\{\{[^|}]+\|([^}]+)\}\}/g, '@$1').slice(0, 260)}` : '',
              s.dialogue ? `  对白：${s.dialogue.slice(0, 180)}` : '',
              s.imageRelPath ? `  已有配图：${s.imageRelPath}` : '',
            ].filter(Boolean);
            return lines.join('\n');
          })
          .join('\n');

  const assets = (params.availableAssets ?? []).slice(0, 24);
  const assetsContextBlock =
    assets.length > 0
      ? [
          '【项目已有视觉资产清单（仅可从中精确引用 relPath）】',
          ...assets.map(
            (a) =>
              `- relPath: "${a.relPath}" | 分类: ${a.category} | 标题: ${a.title}${a.tags?.length ? ` | 标签: ${a.tags.slice(0, 4).join(',')}` : ''}`
          ),
        ].join('\n')
      : '';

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
      assetsContextBlock,
      directorInstructionBlock,
    },
    {
      settings: params.options?.promptSettings,
      videoType: params.options?.videoType ?? params.preset,
      agentId: params.options?.agentId,
    }
  );
}

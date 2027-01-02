import {
  renderPromptTemplate,
  type PromptAgentScope,
  type PromptTemplateSettings,
} from './prompts.js';
import type { AgentCliReferenceFile } from './settings.js';
import type { ProjectAssetRecord } from './assets.js';
import type {
  ChapterRecord,
  ProjectSummary,
  ShootMode,
  ShotRecord,
  ShotReferenceAsset,
} from './project.js';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|flac|ogg|aac)$/i;
const TURNAROUND_RE =
  /三视图|多视角|三等分|定妆三视|turnaround|character\s*sheet|model\s*sheet|orthographic|three[- ]?view|front[,\s/]+side[,\s/]+back/i;
const PORTRAIT_3ZONE_RE = /三区4k定妆卡|三区定妆母版|定妆母版|portrait_3zone_4k|3zone_4k/i;
const CLOSEUP_PORTRAIT_RE = /面部特写|脸部特写|大特写|face\s*close[- ]?up|closeup|headshot/i;
const LIGHTING_MOOD_RE =
  /冷光|阴天|冷雾|铅灰|暖光|夕阳|黄昏|夜景|霓虹|雨夜|5600k|3200k|overcast|noir|fog|rain|sunset|warm|cool|daylight|night/i;
const EXPLICIT_MUSIC_RE =
  /配乐|背景音乐|bgm|music|score|piano|cello|violin|synth|soundtrack|钢琴|大提琴|提琴|旋律/i;
const EXPLICIT_DIALOGUE_RE =
  /[“"「『][^”"」』]{1,120}[”"」』]|<d>|说\s*[：:]|说道|轻声说|低声说|开口|台词|独白|旁白|\bsays?\b|\bspeaks?\b|\bwhispers?\b/i;

export interface H3OptimizeContext {
  project: ProjectSummary | null;
  chapter: ChapterRecord | null;
  shot: ShotRecord;
  prevShot: ShotRecord | null;
  nextShot: ShotRecord | null;
  /** Excerpt of the project script / matching chapter script for narrative context. */
  scriptExcerpt: string;
  /** Current editable fields from ShotEditorView (may include unsaved edits). */
  title: string;
  draftPrompt: string;
  durationSec: number;
  shootMode: ShootMode;
  referenceAssets: ShotReferenceAsset[];
  projectAssets: ProjectAssetRecord[];
  /** Optional isolated shot staged reference scene (`02_frames/...`) appended in ingredients mode. */
  sceneRefRelPath?: string | null;
  startFrameRelPath: string | null;
  startFrameSource?: 'local' | 'global_link';
  endFrameRelPath: string | null;
  endFrameSource?: 'local' | 'global_link';
  /** Optional extra director note for this optimization pass. */
  extraDirection?: string;
  isZh: boolean;
  /** Optional unified prompt settings & executing agent CLI for adaptation. */
  promptSettings?: PromptTemplateSettings;
  agentId?: PromptAgentScope;
}

export interface ShotReferenceDiagnostic {
  code: 'turnaround-sheet' | 'closeup-only-character' | 'scene-lighting-lock' | 'many-refs-downgrade';
  severity: 'info' | 'warn';
  titleZh: string;
  titleEn: string;
  detailZh: string;
  detailEn: string;
}

interface ParsedAssetMetaSummary {
  dimensions: string | null;
  promptSummary: string | null;
}

function parseAssetMetadataSummary(asset: ProjectAssetRecord | undefined): ParsedAssetMetaSummary {
  if (!asset?.metadataJson) {
    return { dimensions: null, promptSummary: null };
  }
  try {
    const raw = JSON.parse(asset.metadataJson) as Record<string, unknown>;
    const w = typeof raw.width === 'number' ? raw.width : null;
    const h = typeof raw.height === 'number' ? raw.height : null;
    const aspect = typeof raw.aspectRatio === 'string' ? raw.aspectRatio.trim() : '';
    const dimensions = w && h ? `${w}x${h}${aspect ? ` (${aspect})` : ''}` : aspect || null;

    const rawPrompt =
      (typeof raw.prompt === 'string' && raw.prompt.trim()) ||
      (typeof raw.normalizedPrompt === 'string' && raw.normalizedPrompt.trim()) ||
      '';
    const cleanedPrompt = rawPrompt.replace(/\s+/g, ' ').trim();
    const promptSummary = cleanedPrompt ? cleanedPrompt.slice(0, 220) : null;
    return { dimensions, promptSummary };
  } catch {
    return { dimensions: null, promptSummary: null };
  }
}

export function detectPortraitSheet3Zone(
  ref: ShotReferenceAsset,
  asset?: ProjectAssetRecord
): boolean {
  if (asset?.metadataJson) {
    try {
      const meta = JSON.parse(asset.metadataJson) as Record<string, unknown>;
      if (meta.sheetType === 'portrait_3zone_4k') return true;
    } catch {
      // ignore invalid JSON
    }
  }
  const haystack = [ref.title, ref.relPath, asset?.title ?? '', ...(asset?.tags ?? [])].join(' ');
  return PORTRAIT_3ZONE_RE.test(haystack);
}

export function detectTurnaroundSheet(
  ref: ShotReferenceAsset,
  asset?: ProjectAssetRecord
): boolean {
  if (detectPortraitSheet3Zone(ref, asset)) return false;
  const haystack = [
    ref.title,
    ref.relPath,
    asset?.title ?? '',
    ...(asset?.tags ?? []),
    parseAssetMetadataSummary(asset).promptSummary ?? '',
  ].join(' ');
  return TURNAROUND_RE.test(haystack);
}

/**
 * Collects local/global image reference files in exact `<Picture N>` order so vision-capable
 * Agent CLIs can actually inspect the reference images before writing the H3 prompt.
 */
export function collectOptimizationReferenceFiles(ctx: {
  shootMode: ShootMode;
  referenceAssets: ShotReferenceAsset[];
  sceneRefRelPath?: string | null;
  startFrameRelPath: string | null;
  startFrameSource?: 'local' | 'global_link';
  endFrameRelPath: string | null;
  endFrameSource?: 'local' | 'global_link';
}): AgentCliReferenceFile[] {
  const files: AgentCliReferenceFile[] = [];
  if (ctx.shootMode === 'ingredients') {
    let imgIdx = 0;
    for (const ref of ctx.referenceAssets) {
      if (!IMAGE_EXT_RE.test(ref.relPath)) continue;
      imgIdx += 1;
      if (imgIdx > 9) break;
      files.push({
        label: `<Picture ${imgIdx}> (${ref.role})`,
        scope: ref.source === 'global_link' ? 'global' : 'project',
        relPath: ref.relPath,
      });
    }
    if (ctx.sceneRefRelPath && imgIdx < 9) {
      imgIdx += 1;
      files.push({
        label: `<Picture ${imgIdx}> (scene)`,
        scope: 'project',
        relPath: ctx.sceneRefRelPath,
      });
    }
    return files;
  }

  let frameIdx = 0;
  if (ctx.startFrameRelPath) {
    frameIdx += 1;
    files.push({
      label: `<Picture ${frameIdx}> (Start Frame)`,
      scope: ctx.startFrameSource === 'global_link' ? 'global' : 'project',
      relPath: ctx.startFrameRelPath,
    });
  }
  if (ctx.endFrameRelPath) {
    frameIdx += 1;
    files.push({
      label: `<Picture ${frameIdx}> (End Frame)`,
      scope: ctx.endFrameSource === 'global_link' ? 'global' : 'project',
      relPath: ctx.endFrameRelPath,
    });
  }
  return files;
}

/**
 * Produces non-blocking pre-flight diagnostics for bound shot references so creators
 * know ahead of time about turnaround sheets, Ref2V lighting lock, or >6 ref downgrade.
 */
export function analyzeShotReferences(params: {
  shootMode: ShootMode;
  referenceAssets: ShotReferenceAsset[];
  projectAssets: ProjectAssetRecord[];
  chapterContinuityNote?: string | null;
  shotLightingNote?: string | null;
}): ShotReferenceDiagnostic[] {
  if (params.shootMode !== 'ingredients') return [];
  const diagnostics: ShotReferenceDiagnostic[] = [];

  const imageRefs = params.referenceAssets.filter((r) => IMAGE_EXT_RE.test(r.relPath));
  const turnaroundIdx: number[] = [];
  const characterRefs: Array<{ idx: number; isCloseup: boolean }> = [];
  let hasSceneRef = false;

  imageRefs.forEach((ref, idx) => {
    const proj = params.projectAssets.find((p) => p.sha256 === ref.sha256);
    if (ref.role === 'scene' || proj?.category === 'blank_scenes') {
      hasSceneRef = true;
    }
    const is3ZoneSheet = detectPortraitSheet3Zone(ref, proj);
    if (ref.role === 'character' || proj?.category === 'makeup') {
      const hay = [ref.title, ref.relPath, proj?.title ?? '', ...(proj?.tags ?? [])].join(' ');
      characterRefs.push({
        idx: idx + 1,
        isCloseup: !is3ZoneSheet && CLOSEUP_PORTRAIT_RE.test(hay),
      });
    }
    if (detectTurnaroundSheet(ref, proj)) {
      turnaroundIdx.push(idx + 1);
    }
  });

  if (characterRefs.length === 1 && characterRefs[0]!.isCloseup) {
    diagnostics.push({
      code: 'closeup-only-character',
      severity: 'warn',
      titleZh: `当前仅绑定了单张面部特写（图片${characterRefs[0]!.idx}）`,
      titleEn: `Only a single face close-up is bound (Picture ${characterRefs[0]!.idx})`,
      detailZh:
        'H3 实测单挂面部特写演全景/推拉镜头时易出现鼻翼阴影伪影与下装色偏；建议同时绑定「正面全身」或「正面七分半身」定妆照组成黄金双图（纯定机位面部特写镜头可忽略）。',
      detailEn:
        'Binding only a tight face close-up for wide/push-in shots can cause facial shadow artifacts and outfit drift in H3. Pair it with a full-body or 3/4 portrait (Golden Pair) unless this is a static close-up.',
    });
  }

  if (turnaroundIdx.length > 0) {
    const tags = turnaroundIdx.map((n) => `图片${n}`).join('、');
    const tagsEn = turnaroundIdx.map((n) => `Picture ${n}`).join(', ');
    diagnostics.push({
      code: 'turnaround-sheet',
      severity: 'warn',
      titleZh: `检测到角色三视图（${tags}）`,
      titleEn: `Turnaround sheet detected (${tagsEn})`,
      detailZh:
        '三视图会将单人压缩在窄分栏且常带冷灰棚拍背景，容易导致中近景发丝粘合、手部比例失真或人物明暗过渡生硬；强烈建议改用单人正面自然光定妆照，或在资产库裁切单视角后作为参考图。',
      detailEn:
        'Multi-view turnaround sheets compress the character into narrow studio panels, which can cause clumped hair, oversized hands, and harsh lighting transitions in medium/close shots. Prefer a single-view natural-light character photo.',
    });
  }

  const lightingText = `${params.chapterContinuityNote ?? ''} ${params.shotLightingNote ?? ''}`.trim();
  if (hasSceneRef && LIGHTING_MOOD_RE.test(lightingText)) {
    diagnostics.push({
      code: 'scene-lighting-lock',
      severity: 'info',
      titleZh: '场景参考图会强锁定画面色温与光影',
      titleEn: 'Scene reference strongly locks lighting & color temperature',
      detailZh:
        '参考生视频优先跟随场景参考图的真实打光；若需明显改冷/暖调以匹配章节氛围，建议先在资产库对场景图做一次重打光，而非仅靠文本硬改。',
      detailEn:
        'Ref2V strongly follows the bound scene image lighting. To shift color temperature dramatically to match chapter mood, relight the scene reference first rather than relying on text alone.',
    });
  }

  if (imageRefs.length > 6) {
    diagnostics.push({
      code: 'many-refs-downgrade',
      severity: 'warn',
      titleZh: `当前已绑定 ${imageRefs.length} 张参考图（超过 6 张）`,
      titleEn: `${imageRefs.length} reference images bound (> 6)`,
      detailZh:
        '工作流会自动将参考图尺寸档从 max 降至 match 以防 32GB 显存溢出，建议精简至核心 2–4 张以获得最佳主体清晰度。',
      detailEn:
        'Workflow automatically drops ref_image_size from max to match for 32GB VRAM safety. Keeping 2–4 core references gives sharper subject fidelity.',
    });
  }

  return diagnostics;
}

/**
 * Replaces editor `@{{sha256|label}}` mention chips with readable `<Picture N>` / `<Video N>` / `<Audio N>`
 * tags before sending the draft prompt to the LLM Agent.
 */
export function resolveDraftMentionsForAgent(
  draft: string,
  referenceAssets: ShotReferenceAsset[]
): string {
  const tagBySha = new Map<string, string>();
  let imgIdx = 0;
  let vidIdx = 0;
  let audIdx = 0;
  for (const ref of referenceAssets) {
    if (IMAGE_EXT_RE.test(ref.relPath)) {
      tagBySha.set(ref.sha256, `<Picture ${++imgIdx}>`);
    } else if (VIDEO_EXT_RE.test(ref.relPath)) {
      tagBySha.set(ref.sha256, `<Video ${++vidIdx}>`);
    } else if (AUDIO_EXT_RE.test(ref.relPath)) {
      tagBySha.set(ref.sha256, `<Audio ${++audIdx}>`);
    } else {
      tagBySha.set(ref.sha256, `<Picture ${++imgIdx}>`);
    }
  }

  return draft.replace(/@\{\{([^|}]+)\|([^}]+)\}\}/g, (_full, rawSha: string, rawLabel: string) => {
    const tag = tagBySha.get(rawSha.trim());
    if (tag) return tag;
    const m = /(?:图片|图|Image|Picture)\s*([1-9]\d*)/i.exec(rawLabel.trim());
    if (m) return `<Picture ${m[1]}>`;
    return rawLabel.trim();
  });
}

function buildSecondTimelineTemplate(durationSec: number): string {
  const safeSec = Math.min(15, Math.max(3, Math.round(durationSec)));
  const rows: string[] = [];
  for (let s = 0; s < safeSec; s++) {
    rows.push(`${s}.00-${s + 1}.00s: ...`);
  }
  return rows.join('\n');
}

function buildKinematicPacingGuidance(durationSec: number): string {
  const safeSec = Math.min(15, Math.max(3, Math.round(durationSec)));
  const closingHold = safeSec >= 7 ? 2.0 : safeSec >= 5 ? 1.5 : 1.0;
  const actionDeadline = Math.max(1.5, Number((safeSec * 0.4).toFixed(1)));
  const middleEnd = Number(Math.max(actionDeadline + 1.0, safeSec - closingHold).toFixed(1));
  return [
    `MiniMax-H3 (especially 8-step turbo) exhibits ~0.5–1.5s kinematic inertia if 0.00-1.00s is written as frozen stillness. Budget this ${safeSec}s take realistically:`,
    `     • Opening (0.00-1.00s): Keep SPOKEN DIALOGUE silent, but for multi-beat physical actions (e.g., stand → turn → sit → gesture → speak), initiate the subtle weight shift / torso turn by 0.30-1.00s so motion does not lag behind.`,
    `     • Body Relocation / Posture Change (finish by ~${actionDeadline}s): Complete major movement (stepping, turning 25–35° obliquely, sitting down and settling) within the first ~35–45% of the take.`,
    `     • Core Gesture & Dialogue Window (~${actionDeadline}s–${middleEnd}s): Deliver key hand gestures and short spoken lines cleanly in the middle window with unhurried clarity.`,
    `     • Closing Settle Hold (final ${closingHold.toFixed(1)}s, ~${middleEnd}s–${safeSec}.00s): Guarantee a calm, complete visual settle (relaxed natural posture, calm smile/breath, camera easing to a stop) so the shot never cuts off abruptly.`,
  ].join('\n');
}

function detectPortraitSheetLayoutFromMeta(asset?: ProjectAssetRecord): 'v2_433' | 'legacy_375' {
  if (!asset?.metadataJson) return 'v2_433';
  try {
    const meta = JSON.parse(asset.metadataJson) as Record<string, unknown>;
    if (meta.layoutVersion === 'v2_433') return 'v2_433';
    const zones = meta.zones as Record<string, Record<string, unknown>> | undefined;
    if (zones?.center?.role === 'side_45_profile' || zones?.left?.width === 1440) {
      return 'legacy_375';
    }
  } catch {
    // ignore invalid JSON
  }
  return 'v2_433';
}

function formatReferenceCatalog(
  referenceAssets: ShotReferenceAsset[],
  projectAssets: ProjectAssetRecord[],
  sceneRefRelPath?: string | null
): {
  lines: string[];
  imageCount: number;
  hasVideo: boolean;
  hasAudio: boolean;
  hasTurnaroundSheet: boolean;
  hasPortraitSheet3Zone: boolean;
  portraitSheet3ZoneEntries: Array<{ idx: number; layout: 'v2_433' | 'legacy_375' }>;
  hasSceneRef: boolean;
} {
  const lines: string[] = [];
  let imgIdx = 0;
  let vidIdx = 0;
  let audIdx = 0;
  let hasTurnaroundSheet = false;
  let hasPortraitSheet3Zone = false;
  const portraitSheet3ZoneEntries: Array<{ idx: number; layout: 'v2_433' | 'legacy_375' }> = [];
  let hasSceneRef = false;

  for (const ref of referenceAssets) {
    const proj = projectAssets.find((p) => p.sha256 === ref.sha256);
    const meta = parseAssetMetadataSummary(proj);
    const details: string[] = [`role: ${ref.role}`];
    if (proj?.category) details.push(`category: ${proj.category}`);
    if (meta.dimensions) details.push(`size: ${meta.dimensions}`);
    details.push(`file: ${ref.relPath.split('/').pop()}`);
    if (proj?.tags?.length) details.push(`tags: ${proj.tags.join(', ')}`);

    if (IMAGE_EXT_RE.test(ref.relPath)) {
      if (imgIdx >= 9) continue;
      imgIdx += 1;
      const is3ZoneSheet = detectPortraitSheet3Zone(ref, proj);
      const isTurnaround = !is3ZoneSheet && detectTurnaroundSheet(ref, proj);
      const sheetLayout = is3ZoneSheet ? detectPortraitSheetLayoutFromMeta(proj) : 'v2_433';
      if (is3ZoneSheet) {
        hasPortraitSheet3Zone = true;
        portraitSheet3ZoneEntries.push({ idx: imgIdx, layout: sheetLayout });
      }
      if (isTurnaround) hasTurnaroundSheet = true;
      if (ref.role === 'scene' || proj?.category === 'blank_scenes') hasSceneRef = true;
      const flags = is3ZoneSheet
        ? sheetLayout === 'legacy_375'
          ? ' [4K 3-ZONE CHARACTER CASTING SHEET: LEFT ZONE (0-37.5%) = front face close-up & earrings/collar; CENTER ZONE (37.5-68.75%) = 45-degree side profile, jawline & hair drape; RIGHT ZONE (68.75-100%) = full-body front proportions, complete wardrobe, wrist accessories & footwear — discard composite layout and render ONE continuous living person]'
          : ' [4K 3-ZONE CHARACTER CASTING SHEET (4:3:3): LEFT ZONE (0-40%) = front chest-up close-up (sole crisp face identity anchor, hair, earrings, necklace, collar & upper chest); CENTER ZONE (40-70%) = uniform-height full-body front with Gaussian-blurred face mask (complete front wardrobe, arms/hands, wrist accessories, leg proportions & front footwear — ignore face blur); RIGHT ZONE (70-100%) = uniform-height full-body back (back hairstyle drape, rear garment tailoring & rear footwear) — discard composite layout and render ONE continuous living person]'
        : isTurnaround
          ? ' [MULTI-VIEW TURNAROUND SHEET: discard split lines/panels, render ONE continuous person]'
          : '';
      const desc = meta.promptSummary ? `\n  source_visual_hint: "${meta.promptSummary}"` : '';
      lines.push(`- <Picture ${imgIdx}>: "${ref.title}" (${details.join(' | ')})${flags}${desc}`);
    } else if (VIDEO_EXT_RE.test(ref.relPath)) {
      vidIdx += 1;
      lines.push(`- <Video ${vidIdx}>: "${ref.title}" (${details.join(' | ')})`);
    } else if (AUDIO_EXT_RE.test(ref.relPath)) {
      audIdx += 1;
      lines.push(`- <Audio ${audIdx}>: "${ref.title}" (${details.join(' | ')})`);
    } else {
      if (imgIdx >= 9) continue;
      imgIdx += 1;
      lines.push(`- <Picture ${imgIdx}>: "${ref.title}" (${details.join(' | ')})`);
    }
  }

  if (sceneRefRelPath && imgIdx < 9) {
    imgIdx += 1;
    hasSceneRef = true;
    lines.push(
      `- <Picture ${imgIdx}>: "Shot Reference Scene (Staging)" (role: scene | file: ${sceneRefRelPath.split('/').pop()})`
    );
  }

  return {
    lines,
    imageCount: imgIdx,
    hasVideo: vidIdx > 0,
    hasAudio: audIdx > 0,
    hasTurnaroundSheet,
    hasPortraitSheet3Zone,
    portraitSheet3ZoneEntries,
    hasSceneRef,
  };
}

function summarizeNeighborShot(label: string, shot: ShotRecord | null): string {
  if (!shot) return `${label}: (none)`;
  const parts: string[] = [
    `${label}: Shot ${String(shot.shotNo).padStart(3, '0')} "${shot.title ?? ''}"`,
  ];
  if (shot.brief?.durationSec) parts.push(`(${Math.round(shot.brief.durationSec)}s)`);
  if (shot.brief?.framing) parts.push(`[${shot.brief.framing}]`);
  if (shot.brief?.cameraMove) parts.push(`[${shot.brief.cameraMove}]`);
  const cleanPrompt = (shot.brief?.prompt ?? '')
    .replace(/@\{\{[^|}]+\|([^}]+)\}\}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanPrompt) parts.push(`— ${cleanPrompt.slice(0, 220)}`);
  if (shot.brief?.dialogue) parts.push(`| Dialogue: ${shot.brief.dialogue.slice(0, 120)}`);
  return parts.join(' ');
}

function hasExplicitMusicRequest(ctx: H3OptimizeContext): boolean {
  const combined = [
    ctx.draftPrompt,
    ctx.shot.brief?.audioNote ?? '',
    ctx.extraDirection ?? '',
  ].join(' ');
  return EXPLICIT_MUSIC_RE.test(combined);
}

function hasExplicitDialogueIntent(ctx: H3OptimizeContext): boolean {
  if (ctx.shot.brief?.dialogue?.trim()) return true;
  const combined = [ctx.draftPrompt, ctx.extraDirection ?? ''].join(' ');
  return EXPLICIT_DIALOGUE_RE.test(combined);
}

/**
 * Builds a comprehensive, visually grounded, story-aware Agent instruction that transforms
 * a shot brief into a production-grade MiniMax-H3 structured prompt following official &
 * community best practices for Ref2VA (`ingredients`) and FL2VA/I2VA/L2VA/T2VA (`frames`).
 */
export function buildH3OptimizationInstruction(ctx: H3OptimizeContext): string {
  const safeDuration = Math.min(15, Math.max(3, Math.round(ctx.durationSec || 5)));
  const durationFixed = safeDuration.toFixed(2);
  const brief = ctx.shot.brief ?? {};
  const draftClean = resolveDraftMentionsForAgent(ctx.draftPrompt, ctx.referenceAssets).trim();
  const refCatalog = formatReferenceCatalog(
    ctx.referenceAssets,
    ctx.projectAssets,
    ctx.shootMode === 'ingredients' ? ctx.sceneRefRelPath : null
  );
  const pacingGuide = buildKinematicPacingGuidance(safeDuration);
  const musicRequested = hasExplicitMusicRequest(ctx);
  const dialoguePresent = hasExplicitDialogueIntent(ctx);

  const hasStart = Boolean(ctx.startFrameRelPath);
  const hasEnd = Boolean(ctx.endFrameRelPath);
  const frameSubMode: 'flf2v' | 'i2v' | 'last' | 't2v' =
    hasStart && hasEnd ? 'flf2v' : hasStart ? 'i2v' : hasEnd ? 'last' : 't2v';

  const contextBlock: string[] = [
    '=== PROJECT & STORY CONTEXT ===',
    `Project: ${ctx.project?.title ?? 'Untitled'} (genre/preset: ${ctx.project?.preset ?? 'film'})`,
    ctx.chapter
      ? `Chapter / Scene: ${ctx.chapter.code} - ${ctx.chapter.title}`
      : 'Chapter / Scene: (unspecified)',
    ctx.chapter?.continuityNote?.trim()
      ? `Chapter Continuity Note (lighting / time / wardrobe / mood): ${ctx.chapter.continuityNote.trim()}`
      : '',
    ctx.scriptExcerpt.trim()
      ? `Script / Story Context:\n${ctx.scriptExcerpt.trim().slice(0, 2800)}`
      : '',
    '',
    '=== NEIGHBORING SHOTS (FOR CONTINUITY & PACING) ===',
    summarizeNeighborShot('Previous Shot', ctx.prevShot),
    summarizeNeighborShot('Next Shot', ctx.nextShot),
    '',
    '=== CURRENT SHOT PARAMETERS ===',
    `Shot Title: ${ctx.title || `Shot ${String(ctx.shot.shotNo).padStart(3, '0')}`}`,
    `Target Duration: ${safeDuration} seconds (${durationFixed}s)`,
    `Shoot Mode: ${ctx.shootMode === 'ingredients' ? 'Reference Mode (MiniMax-H3 Ref2VA)' : `Start/End Frame Mode (MiniMax-H3 ${frameSubMode.toUpperCase()})`}`,
    brief.framing ? `Framing: ${brief.framing}` : '',
    brief.cameraAngle ? `Camera Angle: ${brief.cameraAngle}` : '',
    brief.cameraMove ? `Camera Movement: ${brief.cameraMove}` : '',
    brief.lensMm ? `Lens: ${brief.lensMm}` : '',
    brief.lighting ? `Lighting Note: ${brief.lighting}` : '',
    brief.dialogue ? `Dialogue: ${brief.dialogue}` : '',
    brief.audioNote ? `Audio / Sound Note: ${brief.audioNote}` : '',
    brief.continuityNote ? `Shot Continuity Override: ${brief.continuityNote}` : '',
    brief.characterNames?.length ? `Characters: ${brief.characterNames.join(', ')}` : '',
    brief.locationName ? `Location: ${brief.locationName}` : '',
    brief.propNote ? `Props: ${brief.propNote}` : '',
  ].filter((line) => line !== '');

  if (ctx.shootMode === 'ingredients') {
    contextBlock.push(
      'Bound Reference Assets:',
      refCatalog.lines.length > 0
        ? refCatalog.lines.join('\n')
        : '- (No reference images bound yet; describe subjects directly without fabricating <Picture N> tags)'
    );
  } else {
    contextBlock.push(
      `Start Frame: ${ctx.startFrameRelPath ? `<Picture 1> (${ctx.startFrameRelPath.split('/').pop()})` : '(none)'}`,
      `End Frame: ${ctx.endFrameRelPath ? `${hasStart ? '<Picture 2>' : '<Picture 1>'} (${ctx.endFrameRelPath.split('/').pop()})` : '(none)'}`
    );
  }

  contextBlock.push(
    '',
    'User Current Draft Prompt:',
    draftClean ||
      '(empty — infer full visual & narrative shot design from Shot Title, Dialogue, and Story Context)'
  );

  if (ctx.extraDirection?.trim()) {
    contextBlock.push('', `Additional Director Instructions (HIGH PRIORITY):\n${ctx.extraDirection.trim()}`);
  }

  const timelineSkeleton = buildSecondTimelineTemplate(safeDuration);
  const videoType = ctx.project?.preset ?? 'default';

  if (ctx.shootMode === 'ingredients') {
    const v2SheetTags = refCatalog.portraitSheet3ZoneEntries
      .filter((e) => e.layout === 'v2_433')
      .map((e) => `<Picture ${e.idx}>`)
      .join(', ');
    const legacySheetTags = refCatalog.portraitSheet3ZoneEntries
      .filter((e) => e.layout === 'legacy_375')
      .map((e) => `<Picture ${e.idx}>`)
      .join(', ');

    const sheetRuleParts: string[] = [];
    if (v2SheetTags) {
      sheetRuleParts.push(
        [
          `   - STRICT 3-ZONE 4K CHARACTER SHEET MAPPING (${v2SheetTags}, 4:3:3): In \`subject_definitions:\`, explicitly attach the exact \`<Picture N>\` tag to EVERY zone mention (\`LEFT ZONE of <Picture N>\`, \`CENTER ZONE of <Picture N>\`, \`RIGHT ZONE of <Picture N>\`) and state that ONLY ONE continuous living person exists (zero duplicate instances, zero semi-transparent ghosts or background clones):`,
          `       • LEFT ZONE of ${v2SheetTags} (0-40%, Front Chest-Up Close-Up): extract exact front facial bone structure, eyes, brows, nose, lips, natural matte skin texture, front hairstyle, earrings, necklace, collar, and upper chest tailoring.`,
          `       • CENTER ZONE of ${v2SheetTags} (40-70%, Full-Body Front with Blurred Face Mask): extract exact head-to-toe body proportions, complete upper/lower front wardrobe, sleeves, wrist accessories/watch, and front footwear (face is intentionally Gaussian-blurred in this panel so face identity stays exclusively locked to LEFT ZONE — never render any blur on the living character).`,
          `       • RIGHT ZONE of ${v2SheetTags} (70-100%, Full-Body Back): extract exact back-of-head hairstyle drape, rear garment tailoring/cut, back silhouette, and rear footwear.`,
        ].join('\n')
      );
    }
    if (legacySheetTags) {
      sheetRuleParts.push(
        [
          `   - STRICT 3-ZONE 4K CHARACTER SHEET MAPPING (${legacySheetTags}): In \`subject_definitions:\`, explicitly extract character features by zone and discard the composite layout/divider lines so ONLY ONE continuous living person appears:`,
          `       • LEFT ZONE of ${legacySheetTags} (Front Face Close-Up): extract exact front facial bone structure, eyes, brows, nose, lips, natural matte skin texture, hair parting, earrings, and collar.`,
          `       • CENTER ZONE of ${legacySheetTags} (45-degree Side Profile): extract exact three-quarter side-profile nose bridge, cheekbones, jawline contour, flowing hair drape, and side sleeve/cuff tailoring.`,
          `       • RIGHT ZONE of ${legacySheetTags} (Full-Body Front): extract exact head-to-toe proportions, complete upper/lower wardrobe, wrist accessories/watch, and footwear (keep wardrobe and accessories strictly consistent from start to end).`,
        ].join('\n')
      );
    }

    const turnaroundRule = refCatalog.hasPortraitSheet3Zone
      ? sheetRuleParts.join('\n')
      : refCatalog.hasTurnaroundSheet
        ? '   - Multi-View Turnaround Sheet Cleanup: One or more character references are multi-panel turnaround sheets. Explicitly state in `subject_definitions:` that all panel dividers, multiple angles, and studio collage borders are discarded so ONLY ONE living person exists in continuous perspective, and keep subtle wardrobe/wrist accessories consistent from start to end (no suddenly appearing/disappearing watches or dark objects).'
        : '   - Keep wardrobe and accessories faithful and consistent throughout the entire take (no suddenly appearing/disappearing watches, bags, or dark objects).';

    const musicRule = musicRequested
      ? '8. `non_diegetic_music:`: The user requested score. Write 1–2 clear, audible sentences specifying instrumentation, tempo, and dynamics (avoid ultra-quiet wording that vanishes in generation).'
      : dialoguePresent
        ? '8. `non_diegetic_music:`: Output `N/A` (pure diegetic audio is strongly preferred on single dialogue/acting shots so speech clarity stays clean and background score can be unified across cuts in editing).'
        : '8. `non_diegetic_music:`: Output `N/A` unless cinematic underscore clearly enhances this silent establishing/atmospheric shot (if included, keep instrumentation concise and clearly audible).';

    return renderPromptTemplate(
      'video_h3_ingredients',
      {
        contextBlock: contextBlock.join('\n'),
        turnaroundRule,
        pacingGuide,
        safeDurationPadded: String(safeDuration).padStart(2, '0'),
        timelineSkeleton,
        musicRule,
      },
      {
        settings: ctx.promptSettings,
        videoType,
        agentId: ctx.agentId,
      }
    );
  }

  // Frames mode: FL2VA / I2VA / L2VA / T2VA
  let alignmentHeaderRule =
    'This shot has NO start/end frame bound (T2VA mode): omit the alignment header line and start directly with `integrated_multimodal_description:`.';
  if (frameSubMode === 'flf2v') {
    alignmentHeaderRule = [
      'Line 1 MUST be this EXACT verbatim frame-alignment line (followed by ONE blank line before `integrated_multimodal_description:`):',
      `How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the ${durationFixed}-second mark of the target video.`,
      '(If you use multiple [Shot N] cuts, replace `Shot 1` in Picture 2 with the final shot number `Shot N`.)',
    ].join('\n');
  } else if (frameSubMode === 'i2v') {
    alignmentHeaderRule = [
      'Line 1 MUST be this EXACT verbatim frame-alignment line (followed by ONE blank line before `integrated_multimodal_description:`):',
      'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.',
    ].join('\n');
  } else if (frameSubMode === 'last') {
    alignmentHeaderRule = [
      'Line 1 MUST be this EXACT verbatim frame-alignment line (followed by ONE blank line before `integrated_multimodal_description:`):',
      `How the reference pictures align with the target video — <Picture 1> (from [Shot 1]) aligns with the ${durationFixed}-second mark of the target video.`,
    ].join('\n');
  }

  const frameMusicRule = musicRequested
    ? '7. `non_diegetic_music:`: Write 1–2 clear, audible sentences specifying score instrumentation, tempo, and dynamics.'
    : dialoguePresent
      ? '7. `non_diegetic_music:`: Output `N/A` so dialogue stays clean and score can be unified across cuts in editing.'
      : '7. `non_diegetic_music:`: Output `N/A` unless score clearly elevates this silent shot.';

  return renderPromptTemplate(
    'video_h3_frames',
    {
      contextBlock: contextBlock.join('\n'),
      alignmentHeaderRule,
      pacingGuide,
      timelineSkeleton,
      frameMusicRule,
    },
    {
      settings: ctx.promptSettings,
      videoType,
      agentId: ctx.agentId,
    }
  );
}

/**
 * Strips Markdown fences, BOM, and any conversational preamble before the first
 * recognized MiniMax-H3 alignment header or section header.
 */
export function cleanH3OptimizerOutput(rawOutput: string): string {
  let text = String(rawOutput ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();

  const fenced = text.match(/```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n```/);
  if (fenced) {
    text = fenced[1].trim();
  } else {
    text = text.replace(/^```[a-zA-Z0-9_-]*\s*\n?/, '').replace(/\n?```$/, '').trim();
  }

  // Strip any accidental conversational preamble before the H3 header/section start
  const startMatch = text.match(
    /(?:^|\n)((?:How the reference pictures align with the target video|For the target video,\s*at 0\.00 seconds|subject_definitions:|integrated_multimodal_description:)[\s\S]*)$/
  );
  if (startMatch) {
    text = startMatch[1].trim();
  }

  return text;
}

/**
 * In `ingredients` mode, hydrates `<Picture N>` references back into interactive
 * `@{{sha256|图片N}}` mention chips so PromptAssetEditor renders hoverable thumbnails,
 * while `normalizeH3ReferenceTags` deterministically restores `<Picture N>` at execution time.
 */
export function hydrateH3PromptChips(
  h3Prompt: string,
  shootMode: ShootMode,
  referenceAssets: ShotReferenceAsset[],
  isZh: boolean
): string {
  if (shootMode !== 'ingredients' || referenceAssets.length === 0) {
    return h3Prompt;
  }

  const imageRefs = referenceAssets.filter((r) => IMAGE_EXT_RE.test(r.relPath));
  if (imageRefs.length === 0) return h3Prompt;

  return h3Prompt.replace(/<Picture\s*([1-9]\d*)>/gi, (full, numStr: string) => {
    const idx = Number(numStr) - 1;
    const ref = imageRefs[idx];
    if (!ref) return full;
    const label = `${isZh ? '图片' : 'Image'}${numStr}`;
    return `@{{${ref.sha256}|${label}}}`;
  });
}

export interface H3PromptValidation {
  ok: boolean;
  missingSections: string[];
  hasTimeline: boolean;
  outOfRangePictureTags: number[];
  unexpectedDialogueInSilentShot: boolean;
}

export function validateH3PromptStructure(
  text: string,
  shootMode: ShootMode,
  options?: {
    boundImageCount?: number;
    expectDialogue?: boolean;
  }
): H3PromptValidation {
  const required =
    shootMode === 'ingredients'
      ? [
          'subject_definitions:',
          'summary:',
          'retention_analysis:',
          'detailed_description:',
          'overall_soundscape:',
          'non_diegetic_music:',
        ]
      : ['integrated_multimodal_description:', 'overall_soundscape:', 'non_diegetic_music:'];

  const missingSections = required.filter((sec) => !new RegExp(`^${sec}`, 'm').test(text));
  const hasTimeline =
    /\d+\.\d{2}\s*-\s*\d+\.\d{2}s\s*:/.test(text) || /\d{2}:\d{2}\.\d{3}/.test(text);

  const outOfRangeSet = new Set<number>();
  if (typeof options?.boundImageCount === 'number' && options.boundImageCount >= 0) {
    const matches = text.matchAll(/<Picture\s*([1-9]\d*)>/gi);
    for (const m of matches) {
      const idx = Number(m[1]);
      if (idx > options.boundImageCount) {
        outOfRangeSet.add(idx);
      }
    }
  }
  const outOfRangePictureTags = Array.from(outOfRangeSet).sort((a, b) => a - b);

  const unexpectedDialogueInSilentShot =
    options?.expectDialogue === false && /<d>[\s\S]*?<\/d>/i.test(text);

  return {
    ok:
      missingSections.length === 0 &&
      outOfRangePictureTags.length === 0 &&
      !unexpectedDialogueInSilentShot,
    missingSections,
    hasTimeline,
    outOfRangePictureTags,
    unexpectedDialogueInSilentShot,
  };
}

/**
 * Returns true when `rawPrompt` is already formatted as a structured MiniMax-H3 prompt
 * for the given `shootMode` (e.g., legacy shots previously optimized manually), so the
 * background shoot optimizer avoids double-wrapping it.
 */
export function isAlreadyH3StructuredPrompt(
  rawPrompt: string,
  shootMode: ShootMode
): boolean {
  const trimmed = rawPrompt.trim();
  if (!trimmed) return false;
  const validation = validateH3PromptStructure(trimmed, shootMode);
  return validation.missingSections.length === 0;
}

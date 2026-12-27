import type {
  AgentCliReferenceFile,
  ChapterRecord,
  ProjectAssetRecord,
  ProjectSummary,
  ShootMode,
  ShotRecord,
  ShotReferenceAsset,
} from '@airdirector/shared';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|flac|ogg|aac)$/i;
const TURNAROUND_RE =
  /三视图|多视角|三等分|定妆三视|turnaround|character\s*sheet|model\s*sheet|orthographic|three[- ]?view|front[,\s/]+side[,\s/]+back/i;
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
  startFrameRelPath: string | null;
  startFrameSource?: 'local' | 'global_link';
  endFrameRelPath: string | null;
  endFrameSource?: 'local' | 'global_link';
  /** Optional extra director note for this optimization pass. */
  extraDirection?: string;
  isZh: boolean;
}

export interface ShotReferenceDiagnostic {
  code: 'turnaround-sheet' | 'scene-lighting-lock' | 'many-refs-downgrade';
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

export function detectTurnaroundSheet(
  ref: ShotReferenceAsset,
  asset?: ProjectAssetRecord
): boolean {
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
  let hasSceneRef = false;

  imageRefs.forEach((ref, idx) => {
    const proj = params.projectAssets.find((p) => p.sha256 === ref.sha256);
    if (ref.role === 'scene' || proj?.category === 'blank_scenes') {
      hasSceneRef = true;
    }
    if (detectTurnaroundSheet(ref, proj)) {
      turnaroundIdx.push(idx + 1);
    }
  });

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
    `     • Closing Settle Hold (final ${closingHold.toFixed(1)}s, ~${middleEnd}s–${safeSec}.00s): Guarantee a calm, complete visual settle (hands resting cleanly apart, closed-lip smile/breath, camera easing to a stop) so the shot never cuts off abruptly.`,
  ].join('\n');
}

function formatReferenceCatalog(
  referenceAssets: ShotReferenceAsset[],
  projectAssets: ProjectAssetRecord[]
): {
  lines: string[];
  imageCount: number;
  hasVideo: boolean;
  hasAudio: boolean;
  hasTurnaroundSheet: boolean;
  hasSceneRef: boolean;
} {
  const lines: string[] = [];
  let imgIdx = 0;
  let vidIdx = 0;
  let audIdx = 0;
  let hasTurnaroundSheet = false;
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
      imgIdx += 1;
      const isTurnaround = detectTurnaroundSheet(ref, proj);
      if (isTurnaround) hasTurnaroundSheet = true;
      if (ref.role === 'scene' || proj?.category === 'blank_scenes') hasSceneRef = true;
      const flags = isTurnaround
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
      imgIdx += 1;
      lines.push(`- <Picture ${imgIdx}>: "${ref.title}" (${details.join(' | ')})`);
    }
  }

  return {
    lines,
    imageCount: imgIdx,
    hasVideo: vidIdx > 0,
    hasAudio: audIdx > 0,
    hasTurnaroundSheet,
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
  const refCatalog = formatReferenceCatalog(ctx.referenceAssets, ctx.projectAssets);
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

  if (ctx.shootMode === 'ingredients') {
    const turnaroundRule = refCatalog.hasTurnaroundSheet
      ? '   - Multi-View Turnaround Sheet Cleanup: One or more character references are multi-panel turnaround sheets. Explicitly state in `subject_definitions:` that all panel dividers, multiple angles, and studio collage borders are discarded so ONLY ONE living person exists in continuous perspective, and keep subtle wardrobe/wrist accessories consistent from start to end (no suddenly appearing/disappearing watches or dark objects).'
      : '   - Keep wardrobe and accessories faithful and consistent throughout the entire take (no suddenly appearing/disappearing watches, bags, or dark objects).';

    const musicRule = musicRequested
      ? '8. `non_diegetic_music:`: The user requested score. Write 1–2 clear, audible sentences specifying instrumentation, tempo, and dynamics (avoid ultra-quiet wording that vanishes in generation).'
      : dialoguePresent
        ? '8. `non_diegetic_music:`: Output `N/A` (pure diegetic audio is strongly preferred on single dialogue/acting shots so speech clarity stays clean and background score can be unified across cuts in editing).'
        : '8. `non_diegetic_music:`: Output `N/A` unless cinematic underscore clearly enhances this silent establishing/atmospheric shot (if included, keep instrumentation concise and clearly audible).';

    return [
      'You are an award-winning Cinematographer, Film Director, and MiniMax-H3 (Ref2VA) Omni-Modal Prompt Architect.',
      'Your task is to inspect the bound reference images (if attached in `[ATTACHED_REFERENCE_IMAGE_FILES]`), understand the user draft prompt and story context below, and rewrite/elevate the shot into a cinema-grade, artifact-free, production-ready MiniMax-H3 Full-Reference (Ref2VA) prompt.',
      '',
      ...contextBlock,
      '',
      '=== MANDATORY MINIMAX-H3 (Ref2VA) FORMAT SPECIFICATION ===',
      'Output ONLY the following 6 sections in this exact order, with each section header on its own line ending with an English colon (`:`):',
      '',
      'subject_definitions:',
      'summary:',
      'retention_analysis:',
      'detailed_description:',
      'overall_soundscape:',
      'non_diegetic_music:',
      '',
      '=== CINEMATIC & H3 QUALITY-OPTIMIZATION RULES ===',
      '1. Visual Grounding, Soft Tonal Roll-off & Concise Token Budget (CRITICAL):',
      '   - If `[ATTACHED_REFERENCE_IMAGE_FILES]` are provided, INSPECT EVERY ATTACHED IMAGE BEFORE WRITING.',
      '   - In MiniMax-H3 Ref2VA, the bound scene reference `<Picture N>` strongly locks lighting, color temperature, and layout. Harmonize color temperature and landmarks with `<Picture N>` — NEVER impose conflicting exterior weather/color palettes from unrelated scenes unless explicitly instructed to relight.',
      '   - Soft Cinema Lighting & Natural Skin/Hair (PREVENT PLASTIC CG LOOK, CLUMPED HAIR & HARSH SHADOWS): Always describe **broad, soft, diffused ambient fill light with smooth, gradual highlight-to-shadow tonal roll-off across the face, cheeks, jaw, and neck, keeping open natural shadow detail and low-contrast photographic dynamic range** (NEVER harsh chiaroscuro, abrupt shadow cutoffs, or HDR over-contrast). Describe skin as natural matte photographic texture with fine pores, and hair as **soft, airy, naturally separated fine individual strands** (NEVER use plastic/glossy buzzwords like "luminous skin", "pearlescent sheen", or stacked "glowing" adjectives).',
      '   - Spatial Anchoring: Whenever the user specifies left/right placement or furniture interaction (e.g., "坐在沙发左边", "指另一边", "站在沙发前"), lock BOTH screen-space coordinates (`screen-left third`, `screen-right half`) AND 1–2 key visible landmarks from the scene reference (e.g., "in front of the left blue pillow, leaving the right seat open").',
      '   - Stay Concise (~280–420 words total): Because `<Picture N>` already supplies background props visually, keep each `<Subject N>` definition focused to 2–3 tight sentences and each 1-second beat to 1–2 crisp sentences. Over-listing every tiny background object dilutes character facial/hair fidelity.',
      '2. Language & Tag Fidelity (`<Picture N>` / `<Subject N>`):',
      '   - Write all 6 section bodies in precise, physically grounded English. Keep ALL spoken dialogue inside `<d>...</d>`, lyrics, and on-screen text in their ORIGINAL language (e.g., `<d>[中文] 原话台词</d>`).',
      '   - In `subject_definitions:`, map each bound `<Picture N>` to a unique `<Subject N>` (one person/location/prop per `<Subject N>`). Explicitly lock exact person count when characters appear (e.g., "EXACTLY ONE PERSON appears in the entire shot. Zero background extras, bystanders, or duplicate figures.").',
      turnaroundRule,
      '   - Never invent `<Picture N>` numbers beyond the Bound Reference Assets list.',
      '   - In `retention_analysis:`, list one line per tag using official H3 retention values (`fully_preserved`, `partially_preserved`, `attribute_transfer`, `weak_reference`; audio: `fully_copy`, `partially_copy`, `reference`). Characters and primary scene references MUST be `fully_preserved`.',
      '3. Anti-Artifact Hand Proportion, Prop & Anatomy Guardrails (CRITICAL FOR 8-STEP H3):',
      '   - Unless a handheld prop is explicitly scripted, mention ONCE in `subject_definitions:` that her/his **slender, naturally proportioned hands are completely empty (no phone, remote, bag, or dark object)** — do NOT obsessively repeat hand/finger/watch descriptions in every single second, as over-attending to hands in medium shots causes oversized, heavy-looking hands.',
      '   - Keep seated posture upright and relaxed (never leaning forward with hands pushed toward the lens on top of the front knees, which magnifies hand size in perspective). Use one brief, gentle, open-palm inviting gesture at waist/chest distance, then let hands rest loosely and naturally back near the hips/mid-thigh without overlapping or stacking fingers.',
      '   - When the user specifies subtle body turning (e.g. "微微侧身"), choreograph an unmistakable 25–35° oblique shoulder-and-hip pivot with natural weight transfer rather than a stiff straight-backward sit.',
      '4. `summary:`: Open with `[reference generation]` (add `+ audio reference` if `<Audio 1>` exists). Give a tight 1–2 sentence overview matching the true lighting and composition of the bound references.',
      '5. `detailed_description:` — Film-Grade Craft + Realistic Kinematic Timeline:',
      '   - Open with 2–3 sentences establishing exact photographic realism: lens focal length & natural optical depth, physical lighting matching the bound scene reference, real textures, and exact initial screen-space placement with comfortable foreground clearance.',
      '   - Camera Choreography: Design ONE cohesive, motivated primary camera movement per `[Shot N]` (movement type + amplitude + speed + start-to-end framing). Never combine conflicting camera moves. For static shots requested by the user, keep camera locked off.',
      `   - Pacing Discipline:\n${pacingGuide}`,
      '   - Include a strict SECOND-BY-SECOND TIMELINE covering EVERY second from 0.00s to the exact target duration:',
      `     [Single Continuous Take | 00:00.000-00:${String(safeDuration).padStart(2, '0')}.000] (or matching [Shot N] anchors)`,
      timelineSkeleton,
      '   - Every 1-second row MUST specify concrete, observable physical details: posture/weight shift, clean empty-hand trajectory, gaze direction, breathing/blink, fabric/light interaction, camera progression, and natural diegetic sound.',
      '6. Dialogue, Lip Control & Vocal Level Balance:',
      '   - ONLY include spoken dialogue if explicitly present in the draft prompt, dialogue field, or director note. NEVER invent dialogue for a silent shot.',
      '   - When dialogue exists: assign speaker IDs `(S1)`, `(S2)`, wrap exact original-language words in `<d>[中文] 原话</d>` ONLY ONCE at the start second inside the middle window (never inside 0.00-1.00s or the final closing hold). Keep mouth movement natural and restrained (gentle 5mm aperture, relaxed facial muscles) and describe vocal delivery as a **gentle, soft-spoken indoor conversational voice balanced smoothly with the room ambience—never loud or abrupt**.',
      '   - When the shot is SILENT: NEVER use `(S1)` or `<d>`, and NEVER repeat negative speech phrases like "no dialogue" / "not speaking" / "lips closed" repeatedly (H3 may hallucinate speech).',
      '7. `overall_soundscape:`: Write 1–3 grounded English sentences describing a **natural, steady, softly present** indoor/location room tone and gentle realistic physical foley (soft footsteps, light fabric rustle, gentle upholstery settle). AVOID stacking extreme silence adjectives (`barely perceptible`, `ultra-low`, `whisper-light`, `near-silent`) that crush the ambient floor to dead silence and cause harsh vocal volume jumps. Never write `N/A` or `no sound`.',
      musicRule,
      '9. NO negative prompt section, NO resolution/FPS/model names, NO explanations, NO Markdown code fences. Output ONLY the 6 raw sections ready for direct MiniMax-H3 execution.',
    ].join('\n');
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

  return [
    'You are an award-winning Cinematographer, Film Director, and MiniMax-H3 (FL2VA / I2VA) Omni-Modal Prompt Architect.',
    'Your task is to inspect the attached start/end frame image(s) (if provided in `[ATTACHED_REFERENCE_IMAGE_FILES]`), understand the story and dramatic subtext below, and rewrite/elevate the shot into a cinema-grade, artifact-free MiniMax-H3 Frame-Aligned video prompt.',
    '',
    ...contextBlock,
    '',
    '=== MANDATORY MINIMAX-H3 FRAME-ALIGNED FORMAT SPECIFICATION ===',
    alignmentHeaderRule,
    '',
    'Then output ONLY these 3 sections in exact order, each header on its own line ending with an English colon (`:`):',
    '',
    'integrated_multimodal_description:',
    'overall_soundscape:',
    'non_diegetic_music:',
    '',
    '=== CINEMATIC & H3 QUALITY-OPTIMIZATION RULES ===',
    '1. Visual Grounding & Language:',
    '   - If `[ATTACHED_REFERENCE_IMAGE_FILES]` are provided, INSPECT EVERY ATTACHED FRAME IMAGE BEFORE WRITING. Match exact lighting direction, color temperature, wardrobe, props, and framing to the real frame image(s).',
    '   - Write cinematography, lighting, motion, and soundscape in precise, physically grounded English. Keep ALL spoken dialogue inside `<d>...</d>`, lyrics, and on-screen text in their ORIGINAL language (e.g., `<d>[中文] 原话台词</d>`).',
    '2. Frame Anchoring, Anti-Artifact Guardrails & Trajectory:',
    '   - Start frame `<Picture 1>` MUST match 0.00s exactly (lighting, lens, costume, spatial position).',
    '   - End frame (if bound) MUST be reached smoothly and organically without arriving prematurely; keep hands empty unless a prop is visible/scripted, and avoid intricate hand-over-hand overlaps that cause finger distortion.',
    '   - Default to a single continuous shot `[Shot 1]`. Do NOT include `subject_definitions:`, `retention_analysis:`, `<Subject N>`, or `negative:` sections in Frame mode.',
    '3. Film-Grade Detail, Camera Choreography & Realistic Pacing:',
    '   - Open `[Shot 1]` with concrete photographic realism matching the frame image(s) and ONE cohesive, motivated primary camera move.',
    `   - Pacing Discipline:\n${pacingGuide}`,
    '4. Strict Second-by-Second Timeline:',
    '   - Inside `integrated_multimodal_description:`, after the opening `[Shot 1]` setup paragraph, write a continuous second-by-second timeline covering EVERY second from 0.00s to the exact target duration:',
    timelineSkeleton,
    '   - Every 1-second row MUST describe observable physical action (initiation, contact, motion, settle), gaze/micro-expressions, lighting/atmosphere, camera progression, and natural diegetic sound.',
    '5. Dialogue & Audio Balance (CRITICAL FOR H3):',
    '   - ONLY include spoken dialogue if explicitly present in the shot brief/draft/dialogue field. Assign speaker ID `(S1)`/`(S2)` and wrap exact original-language words in `<d>[中文] 原话</d>` ONCE inside the middle window, keeping 0.00-1.00s and the closing settle hold silent. Describe vocal delivery as soft, natural indoor conversational volume smoothly balanced with room ambience.',
    '   - For SILENT shots: never include `<d>` or `(S1)` and never repeat negative speech words ("no dialogue", "not speaking") that trigger phantom speech.',
    '6. `overall_soundscape:`: 1–3 grounded English sentences of natural, steady, softly present environmental ambience & gentle physical foley (avoid extreme-silence wording that drops the floor to dead silence before speech; never write `N/A` or `no sound`).',
    frameMusicRule,
    '8. NO negative prompt section, NO resolution/FPS/model names, NO explanations, NO Markdown code fences. Output ONLY the exact alignment header (when frames exist) + blank line + 3 raw sections.',
  ].join('\n');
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

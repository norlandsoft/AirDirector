import type {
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
  endFrameRelPath: string | null;
  /** Optional extra director note for this optimization pass. */
  extraDirection?: string;
  isZh: boolean;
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

function formatReferenceCatalog(
  referenceAssets: ShotReferenceAsset[],
  projectAssets: ProjectAssetRecord[]
): { lines: string[]; imageCount: number; hasVideo: boolean; hasAudio: boolean } {
  const lines: string[] = [];
  let imgIdx = 0;
  let vidIdx = 0;
  let audIdx = 0;

  for (const ref of referenceAssets) {
    const proj = projectAssets.find((p) => p.sha256 === ref.sha256);
    const tags = proj?.tags?.length ? ` | tags: ${proj.tags.join(', ')}` : '';
    if (IMAGE_EXT_RE.test(ref.relPath)) {
      imgIdx += 1;
      lines.push(`- <Picture ${imgIdx}>: "${ref.title}" (role: ${ref.role}, file: ${ref.relPath.split('/').pop()}${tags})`);
    } else if (VIDEO_EXT_RE.test(ref.relPath)) {
      vidIdx += 1;
      lines.push(`- <Video ${vidIdx}>: "${ref.title}" (role: ${ref.role}, file: ${ref.relPath.split('/').pop()}${tags})`);
    } else if (AUDIO_EXT_RE.test(ref.relPath)) {
      audIdx += 1;
      lines.push(`- <Audio ${audIdx}>: "${ref.title}" (role: ${ref.role}, file: ${ref.relPath.split('/').pop()}${tags})`);
    } else {
      imgIdx += 1;
      lines.push(`- <Picture ${imgIdx}>: "${ref.title}" (role: ${ref.role}, file: ${ref.relPath.split('/').pop()}${tags})`);
    }
  }

  return { lines, imageCount: imgIdx, hasVideo: vidIdx > 0, hasAudio: audIdx > 0 };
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

/**
 * Builds a comprehensive, story-aware Agent instruction that transforms a shot brief
 * into a production-grade MiniMax-H3 structured prompt following official & community
 * best practices for Ref2VA (`ingredients`) and FL2VA/I2VA/L2VA/T2VA (`frames`).
 */
export function buildH3OptimizationInstruction(ctx: H3OptimizeContext): string {
  const safeDuration = Math.min(15, Math.max(3, Math.round(ctx.durationSec || 5)));
  const durationFixed = safeDuration.toFixed(2);
  const brief = ctx.shot.brief ?? {};
  const draftClean = resolveDraftMentionsForAgent(ctx.draftPrompt, ctx.referenceAssets).trim();
  const refCatalog = formatReferenceCatalog(ctx.referenceAssets, ctx.projectAssets);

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
    draftClean || '(empty — infer full visual & narrative shot design from Shot Title, Dialogue, and Story Context)'
  );

  if (ctx.extraDirection?.trim()) {
    contextBlock.push('', `Additional Director Instructions:\n${ctx.extraDirection.trim()}`);
  }

  const timelineSkeleton = buildSecondTimelineTemplate(safeDuration);

  if (ctx.shootMode === 'ingredients') {
    return [
      'You are an award-winning Cinematographer, Film Director, and MiniMax-H3 (Ref2VA) Omni-Modal Prompt Architect.',
      'Your task is to deeply understand the story, dramatic subtext, visual continuity, and bound reference assets below, and rewrite/elevate the shot into a cinema-grade, production-ready MiniMax-H3 Full-Reference (Ref2VA) prompt.',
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
      '=== CINEMATIC & H3 BEST-PRACTICE RULES ===',
      '1. Language: Write all 6 section bodies in precise, evocative, physically grounded English (MiniMax-H3 follows English cinematography & timeline instructions most reliably). Keep ALL spoken dialogue inside `<d>...</d>`, lyrics, and on-screen text in their ORIGINAL language (e.g., `<d>[中文] 原话台词</d>`).',
      '2. Reference Tag Fidelity (`<Picture N>` / `<Subject N>`):',
      '   - In `subject_definitions:`, map each bound `<Picture N>` to a unique `<Subject N>` (one person/location/prop per `<Subject N>`; never merge two actors into one `<Subject N>`). Explicitly lock exact person count when characters appear (e.g., "EXACTLY ONE PERSON appears..." or "EXACTLY TWO PEOPLE appear... Zero background extras or duplicate figures.").',
      '   - Never invent `<Picture N>` numbers that are not listed in Bound Reference Assets.',
      '   - In `retention_analysis:`, list one line per tag using official H3 retention values (`fully_preserved`, `partially_preserved`, `attribute_transfer`, `weak_reference`; audio: `fully_copy`, `partially_copy`, `reference`). Characters MUST be `fully_preserved` (exact facial bone structure, eyes, hairstyle, wardrobe).',
      '3. `summary:`: Open with `[reference generation]` (add `+ audio reference` if `<Audio 1>` exists). Give a tight 1–2 sentence overview of the shot, subject action, lighting atmosphere, and camera language.',
      '4. `detailed_description:` — Film-Grade Craft + Strict Second-by-Second Timeline:',
      '   - Open with 2–3 sentences establishing exact photographic realism: lens focal length & perspective (e.g., 35mm anamorphic or 50mm prime, natural optical depth), physical lighting design (key light direction, color temperature in Kelvin/tone, soft fill vs hard rim light, practical sources, specular highlights, atmospheric mist/haze, shadow contrast), environment textures, and initial composition matching story continuity.',
      '   - Camera Choreography: Design ONE cohesive, motivated primary camera movement per `[Shot N]` specifying movement type + amplitude + speed + start-to-end framing (e.g., "slow, steady dolly push-in at low speed from wide establishing shot to medium-wide"). Never combine conflicting camera moves. For static shots requested by the user, keep camera locked off. For multi-person dialogue (unless locked-off), you may choreograph 2–3 motivated `[Shot N]` cuts (`[Shot 2] At 00:03.000, the shot cuts to...`) respecting the 180° axis rule.',
      '   - After the narrative overview paragraph(s), include a strict SECOND-BY-SECOND TIMELINE covering EVERY second from 0.00s to the exact target duration:',
      `     [Single Continuous Take | 00:00.000-00:${String(safeDuration).padStart(2, '0')}.000] (or matching [Shot N] anchors)`,
      timelineSkeleton,
      '   - Every 1-second row MUST specify concrete, observable physical details: posture/weight shift, hand/finger micro-motion, gaze direction, breathing/blink, fabric/fog/light drift, camera progression, and diegetic sound.',
      '5. Dialogue, Lip Control & Active Listening (CRITICAL FOR H3 AUDIO-VIDEO SYNC):',
      '   - ONLY include spoken dialogue if the shot brief, draft prompt, or dialogue field explicitly has spoken lines. NEVER invent dialogue for a silent shot.',
      '   - When dialogue exists: assign speaker IDs `(S1)`, `(S2)` (e.g., `<Subject 1> (S1)`), wrap exact original-language lines in `<d>[中文] 原话</d>` ONLY ONCE at the start second; subsequent seconds write `continues the same line` plus body/gaze/hand micro-actions. Leave 0.00-1.00s and the final 1.00s as silent opening/closing holds with relaxed closed lips. Keep mouth movement natural and restrained (gentle 5mm aperture, relaxed facial muscles, no exaggerated shouting unless explicitly scripted). Any on-screen listener MUST have continuous subtle active-listening micro-reactions (blinking, gaze tracking, slight brow tension, breathing).',
      '   - When the shot is SILENT (no dialogue): NEVER use `(S1)` or `<d>`, and NEVER write negative speech/mouth phrases like "no dialogue", "not speaking", "lips closed" repeatedly (H3 can misinterpret them and hallucinate speech!). Describe natural resting composure once and fill every second with atmospheric/physical motion.',
      '6. `overall_soundscape:`: Write 1–4 grounded English sentences describing continuous environmental ambience & subtle physical foley matching the story location (e.g., cold Pacific coastal wind brushing glass, distant mist humidity, quiet room tone). NEVER write `N/A` or `no sound` on silent shots — always anchor a subtle, realistic low-level ambient sound bed so H3 does not fill silence with phantom voices.',
      '7. `non_diegetic_music:`: Write 1–2 concise sentences specifying cinematic score instrumentation, tempo, and dynamics tailored to the dramatic mood (or `N/A` if pure diegetic realism fits best).',
      '8. NO negative prompt section, NO resolution/FPS/model names, NO explanations, NO Markdown code fences. Output ONLY the 6 raw sections ready for direct MiniMax-H3 execution.',
    ].join('\n');
  }

  // Frames mode: FL2VA / I2VA / L2VA / T2VA
  let alignmentHeaderRule = 'This shot has NO start/end frame bound (T2VA mode): omit the alignment header line and start directly with `integrated_multimodal_description:`.';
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

  return [
    'You are an award-winning Cinematographer, Film Director, and MiniMax-H3 (FL2VA / I2VA) Omni-Modal Prompt Architect.',
    'Your task is to deeply understand the story, dramatic subtext, visual continuity, and bound start/end frame(s) below, and rewrite/elevate the shot into a cinema-grade, production-ready MiniMax-H3 Frame-Aligned video prompt.',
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
    '=== CINEMATIC & H3 BEST-PRACTICE RULES ===',
    '1. Language: Write descriptive cinematography, lighting, motion, and soundscape in precise, physically grounded English. Keep ALL spoken dialogue inside `<d>...</d>`, lyrics, and on-screen text in their ORIGINAL language (e.g., `<d>[中文] 原话台词</d>`).',
    '2. Frame Anchoring & Trajectory:',
    '   - Start frame `<Picture 1>` MUST match 0.00s exactly (style, lighting, lens, costume, framing).',
    '   - End frame (if bound) MUST be reached smoothly and organically at the final second without arriving prematurely; hold the final 1.00s cleanly in settle.',
    '   - Default to a single continuous shot `[Shot 1]` smoothly interpolating from start to end.',
    '   - Do NOT include `subject_definitions:`, `retention_analysis:`, `<Subject N>`, or `negative:` sections in Frame mode.',
    '3. Film-Grade Detail, Lighting & Camera Choreography:',
    '   - Open `[Shot 1]` with concrete photographic realism: lens focal length & depth perspective, physical light sources/direction/color temperature/shadow contrast, material textures, and atmospheric elements (fog, dust motes, rain, reflections).',
    '   - Design ONE cohesive, motivated primary camera move (type + amplitude + speed + start-to-end framing) that organically bridges the start frame to the end frame (unless static/locked-off is requested).',
    '4. Strict Second-by-Second Timeline:',
    '   - Inside `integrated_multimodal_description:`, after the opening `[Shot 1]` setup paragraph, write a continuous second-by-second timeline covering EVERY second from 0.00s to the exact target duration:',
    timelineSkeleton,
    '   - Every 1-second row MUST describe observable physical action (initiation, contact, motion, settle), gaze/micro-expressions, lighting/atmosphere shifts, camera progression, and diegetic sound.',
    '5. Dialogue & Audio Rules (CRITICAL FOR H3):',
    '   - ONLY include spoken dialogue if explicitly present in the shot brief/draft/dialogue field. Assign speaker ID `(S1)`/`(S2)` and wrap exact original-language words in `<d>[中文] 原话</d>` ONCE at the start second between 1.00s and (duration - 1.00s), keeping 0.00-1.00s and the final 1.00s silent with natural resting posture.',
    '   - For SILENT shots: never include `<d>` or `(S1)` and never repeat negative speech words ("no dialogue", "not speaking") that trigger phantom speech.',
    '6. `overall_soundscape:`: 1–4 grounded English sentences of environmental ambience & physical foley (always provide a subtle low-level room tone/ambient bed for silent shots rather than `N/A` or `no sound`).',
    '7. `non_diegetic_music:`: 1–2 concise sentences specifying score instrumentation, tempo, and dynamics, or `N/A`.',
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
}

export function validateH3PromptStructure(
  text: string,
  shootMode: ShootMode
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
  const hasTimeline = /\d+\.\d{2}\s*-\s*\d+\.\d{2}s\s*:/.test(text) || /\d{2}:\d{2}\.\d{3}/.test(text);

  return {
    ok: missingSections.length === 0,
    missingSections,
    hasTimeline,
  };
}

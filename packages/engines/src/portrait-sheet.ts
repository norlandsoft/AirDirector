import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PORTRAIT_SHEET_4K_SPEC } from '@airdirector/shared';

const execFileAsync = promisify(execFile);

function resolveFfmpegBin(customPath?: string): string {
  if (customPath && fs.existsSync(customPath)) return customPath;
  for (const candidate of ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg']) {
    if (candidate === 'ffmpeg' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'ffmpeg';
}

/**
 * Shifts all `图N` / `图片N` / `<imageN>` / `<Picture N>` references in a user prompt by `+offset`.
 * Used when prepending freshly generated anchor panels (e.g. Close-up anchor as `<image1>`) ahead
 * of user-attached face/wardrobe/accessory reference images so every user tag stays exact.
 */
export function shiftImageReferenceTokens(prompt: string, offset: number): string {
  if (!offset || offset <= 0) return prompt;
  return prompt
    .replace(/<image\s*([1-9]\d*)>/gi, (_m, n: string) => `<image${Number(n) + offset}>`)
    .replace(/<Picture\s*([1-9]\d*)>/gi, (_m, n: string) => `<Picture ${Number(n) + offset}>`)
    .replace(/图片\s*([1-9]\d*)/g, (_m, n: string) => `图片${Number(n) + offset}`)
    .replace(/图\s*([1-9]\d*)/g, (_m, n: string) => `图${Number(n) + offset}`);
}

/**
 * Stitches 3 freshly generated high-res portrait panels into a single strict 3-zone 4K 16:9 (3840x2160)
 * character casting sheet using local FFmpeg parameter arrays (zero shell interpolation):
 * - Left Zone   (x=0..1440,    w=1440, h=2160): Front Face Close-Up (2:3)
 * - Center Zone (x=1440..2640, w=1200, h=2160): 45° Side Profile (9:16)
 * - Right Zone  (x=2640..3840, w=1200, h=2160): Full-Body Front (9:16)
 */
export async function stitchPortraitSheet4k(
  panels: {
    leftCloseup: Buffer;
    centerSide: Buffer;
    rightFull: Buffer;
  },
  options?: { ffmpegPath?: string }
): Promise<Buffer> {
  const ffmpeg = resolveFfmpegBin(options?.ffmpegPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-portrait-stitch-'));
  try {
    const leftPath = path.join(tmpDir, 'left_closeup.png');
    const centerPath = path.join(tmpDir, 'center_side.png');
    const rightPath = path.join(tmpDir, 'right_full.png');
    const outPath = path.join(tmpDir, 'sheet_4k_3zone.jpg');

    fs.writeFileSync(leftPath, panels.leftCloseup);
    fs.writeFileSync(centerPath, panels.centerSide);
    fs.writeFileSync(rightPath, panels.rightFull);

    const { left, center, right } = PORTRAIT_SHEET_4K_SPEC.zones;
    const filter = [
      `[0:v]scale=${left.width}:${left.height}:force_original_aspect_ratio=increase,crop=${left.width}:${left.height}[l]`,
      `[1:v]scale=${center.width}:${center.height}:force_original_aspect_ratio=increase,crop=${center.width}:${center.height}[c]`,
      `[2:v]scale=${right.width}:${right.height}:force_original_aspect_ratio=increase,crop=${right.width}:${right.height}[r]`,
      `[l][c][r]hstack=inputs=3,drawbox=x=${left.width - 1}:y=0:w=2:h=${left.height}:color=0x9a9a9a@0.45:t=fill,drawbox=x=${left.width + center.width - 1}:y=0:w=2:h=${left.height}:color=0x9a9a9a@0.45:t=fill`,
    ].join(';');

    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        leftPath,
        '-i',
        centerPath,
        '-i',
        rightPath,
        '-filter_complex',
        filter,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        outPath,
      ],
      { timeout: 60_000 }
    );

    return fs.readFileSync(outPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export interface CroppedSheetZonePanel {
  suffix: string;
  role: 'face_closeup' | 'side_45_profile' | 'full_body_front' | 'sheet_1080p';
  data: Buffer;
  mimeType: 'image/jpeg';
}

/**
 * Extracts clean native-scale zone panels from a 4K 16:9 3-zone character casting sheet for
 * artifact-free MiniMax-H3 V78 Ref2VA execution:
 * - `'all3'` (<= 6 total refs): crops Left (1152x1728), Center (1080x1920), Right (1080x1920)
 * - `'pair2'` (2-character shots <= 6 refs): crops Left Close-up + Right Full-Body (Golden Pair)
 * - `'downscale1080p'` (crowded 3+ character shots): downscales full 3-zone sheet to safe 1920x1080
 */
export async function splitPortraitSheet4kZones(
  sheetBuffer: Buffer,
  mode: 'all3' | 'pair2' | 'downscale1080p',
  options?: { ffmpegPath?: string }
): Promise<CroppedSheetZonePanel[]> {
  const ffmpeg = resolveFfmpegBin(options?.ffmpegPath);
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `ad-portrait-split-${crypto.randomUUID().slice(0, 6)}-`)
  );
  try {
    const inPath = path.join(tmpDir, 'sheet.jpg');
    fs.writeFileSync(inPath, sheetBuffer);

    if (mode === 'downscale1080p') {
      const outPath = path.join(tmpDir, 'sheet_1080p.jpg');
      await execFileAsync(
        ffmpeg,
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          inPath,
          '-vf',
          'scale=1920:1080:force_original_aspect_ratio=decrease',
          '-frames:v',
          '1',
          '-q:v',
          '2',
          outPath,
        ],
        { timeout: 30_000 }
      );
      return [
        {
          suffix: 'sheet1080p',
          role: 'sheet_1080p',
          data: fs.readFileSync(outPath),
          mimeType: 'image/jpeg',
        },
      ];
    }

    const { left, center, right } = PORTRAIT_SHEET_4K_SPEC.zones;
    // Trim 2px inward at zone borders so subtle divider lines never enter cropped H3 panels
    const crops: Array<{
      suffix: string;
      role: 'face_closeup' | 'side_45_profile' | 'full_body_front';
      vf: string;
    }> = [
      {
        suffix: 'left_closeup',
        role: 'face_closeup',
        vf: `crop=${left.width - 2}:${left.height}:${left.x}:0,scale=1152:1728`,
      },
      ...(mode === 'all3'
        ? [
            {
              suffix: 'center_side',
              role: 'side_45_profile' as const,
              vf: `crop=${center.width - 4}:${center.height}:${center.x + 2}:0,scale=1080:1920`,
            },
          ]
        : []),
      {
        suffix: 'right_full',
        role: 'full_body_front',
        vf: `crop=${right.width - 2}:${right.height}:${right.x + 2}:0,scale=1080:1920`,
      },
    ];

    const panels: CroppedSheetZonePanel[] = [];
    for (const c of crops) {
      const outPath = path.join(tmpDir, `${c.suffix}.jpg`);
      await execFileAsync(
        ffmpeg,
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          inPath,
          '-vf',
          c.vf,
          '-frames:v',
          '1',
          '-q:v',
          '2',
          outPath,
        ],
        { timeout: 30_000 }
      );
      panels.push({
        suffix: c.suffix,
        role: c.role,
        data: fs.readFileSync(outPath),
        mimeType: 'image/jpeg',
      });
    }
    return panels;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export interface SheetExpansionPlanEntry {
  origIndex: number; // 1-based original <Picture N>
  newIndices: number[]; // 1-based expanded <Picture M> slots
  mode: 'passthrough' | 'all3' | 'pair2';
}

/**
 * Computes optimal per-sheet expansion plan keeping total H3 V78 references <= 6 (so `max` resolution stays active).
 */
export function planPortraitSheetExpansion(isSheetFlags: boolean[]): SheetExpansionPlanEntry[] {
  const sheetCount = isSheetFlags.filter(Boolean).length;
  const nonSheetCount = isSheetFlags.length - sheetCount;
  let sheetMode: 'all3' | 'pair2' | 'passthrough' = 'passthrough';
  if (sheetCount > 0) {
    if (nonSheetCount + sheetCount * 3 <= 6) {
      sheetMode = 'all3';
    } else if (nonSheetCount + sheetCount * 2 <= 6) {
      sheetMode = 'pair2';
    } else {
      sheetMode = 'passthrough';
    }
  }

  const plan: SheetExpansionPlanEntry[] = [];
  let cursor = 1;
  for (let i = 0; i < isSheetFlags.length; i += 1) {
    const origIndex = i + 1;
    if (isSheetFlags[i] && sheetMode === 'all3') {
      plan.push({ origIndex, newIndices: [cursor, cursor + 1, cursor + 2], mode: 'all3' });
      cursor += 3;
    } else if (isSheetFlags[i] && sheetMode === 'pair2') {
      plan.push({ origIndex, newIndices: [cursor, cursor + 1], mode: 'pair2' });
      cursor += 2;
    } else {
      plan.push({ origIndex, newIndices: [cursor], mode: 'passthrough' });
      cursor += 1;
    }
  }
  return plan;
}

/**
 * Rewrites a normalized H3 prompt (`<Picture 1>`..`<Picture N>`) when one or more 4K 3-zone
 * character sheets are transparently split into clean native-scale panels before H3 submission.
 */
export function rewriteH3PromptForExpandedSheets(
  normalizedPrompt: string,
  plan: SheetExpansionPlanEntry[]
): string {
  const hasExpansion = plan.some((e) => e.mode !== 'passthrough');
  if (!hasExpansion) return normalizedPrompt;

  // Stage 1: temporarily tokenize all `<Picture N>` so shifting never collides
  let text = normalizedPrompt.replace(
    /<Picture\s*([1-9]\d*)>/gi,
    (_m, n: string) => `__AD_PIC_${n}__`
  );

  // Stage 2: expand retention_analysis lines for split sheets
  for (const entry of plan) {
    if (entry.mode === 'passthrough') continue;
    const token = `__AD_PIC_${entry.origIndex}__`;
    const retentionRe = new RegExp(`^(${token}\\s*:\\s*([^\\n]+))$`, 'gm');
    text = text.replace(retentionRe, (_full, _line, val: string) =>
      entry.newIndices.map((idx) => `<Picture ${idx}>: ${val.trim()}`).join('\n')
    );

    // Map explicit zone phrases directly to the exact cropped zone slot!
    if (entry.mode === 'all3') {
      const [leftIdx, centerIdx, rightIdx] = entry.newIndices;
      text = text.replace(
        new RegExp(`(?:LEFT\\s+(?:ZONE|THIRD)|左区)\\s*(?:of\\s*)?${token}`, 'gi'),
        `<Picture ${leftIdx}> (front face close-up)`
      );
      text = text.replace(
        new RegExp(`(?:CENTER\\s+(?:ZONE|THIRD)|中区)\\s*(?:of\\s*)?${token}`, 'gi'),
        `<Picture ${centerIdx}> (45-degree side profile)`
      );
      text = text.replace(
        new RegExp(`(?:RIGHT\\s+(?:ZONE|THIRD)|右区)\\s*(?:of\\s*)?${token}`, 'gi'),
        `<Picture ${rightIdx}> (full-body front)`
      );
      text = text.replace(
        new RegExp(token, 'g'),
        `<Picture ${leftIdx}>, <Picture ${centerIdx}>, and <Picture ${rightIdx}>`
      );
    } else if (entry.mode === 'pair2') {
      const [leftIdx, rightIdx] = entry.newIndices;
      text = text.replace(
        new RegExp(`(?:LEFT\\s+(?:ZONE|THIRD)|左区)\\s*(?:of\\s*)?${token}`, 'gi'),
        `<Picture ${leftIdx}> (front face close-up)`
      );
      text = text.replace(
        new RegExp(`(?:CENTER\\s+(?:ZONE|THIRD)|中区)\\s*(?:of\\s*)?${token}`, 'gi'),
        `<Picture ${leftIdx}> and <Picture ${rightIdx}>`
      );
      text = text.replace(
        new RegExp(`(?:RIGHT\\s+(?:ZONE|THIRD)|右区)\\s*(?:of\\s*)?${token}`, 'gi'),
        `<Picture ${rightIdx}> (full-body front)`
      );
      text = text.replace(
        new RegExp(token, 'g'),
        `<Picture ${leftIdx}> and <Picture ${rightIdx}>`
      );
    }
  }

  // Stage 3: restore remaining passthrough tokens with their shifted new index
  for (const entry of plan) {
    if (entry.mode !== 'passthrough') continue;
    const token = `__AD_PIC_${entry.origIndex}__`;
    text = text.replace(new RegExp(token, 'g'), `<Picture ${entry.newIndices[0]}>`);
  }

  // Fallback for any out-of-plan token
  text = text.replace(/__AD_PIC_(\d+)__/g, '<Picture $1>');

  return text;
}

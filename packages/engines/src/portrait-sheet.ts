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

export type PortraitSheetLayoutVersion = 'v2_433' | 'legacy_375';

const LEGACY_375_ZONES = {
  left: { x: 0, width: 1440, height: 2160 },
  center: { x: 1440, width: 1200, height: 2160 },
  right: { x: 2640, width: 1200, height: 2160 },
} as const;

/**
 * Infers whether a saved 4K 3-zone casting sheet uses the current 4:3:3 layout (`v2_433`)
 * or the legacy 37.5/31.25/31.25 layout (`legacy_375`) from its asset metadata JSON.
 */
export function detectPortraitSheetLayout(metadataJson?: string | null): PortraitSheetLayoutVersion {
  if (!metadataJson) return 'v2_433';
  try {
    const meta = JSON.parse(metadataJson) as Record<string, unknown>;
    if (meta.layoutVersion === 'v2_433') return 'v2_433';
    const zones = meta.zones as Record<string, Record<string, unknown>> | undefined;
    if (zones?.center?.role === 'side_45_profile' || zones?.left?.width === 1440) {
      return 'legacy_375';
    }
  } catch {
    // default to current layout
  }
  return 'v2_433';
}

/**
 * Stitches 3 freshly generated high-res portrait panels into a single strict 4:3:3 3-zone 4K 16:9 (3840x2160)
 * character casting sheet using local FFmpeg parameter arrays (zero shell interpolation):
 * - Left Zone   (x=0..1536,    w=1536, h=2160, 40%): Front Chest-Up Close-Up (3:4)
 * - Center Zone (x=1536..2688, w=1152, h=2160, 30%): Full-Body Front without Head (9:16)
 * - Right Zone  (x=2688..3840, w=1152, h=2160, 30%): Full-Body Back (9:16)
 */
export async function stitchPortraitSheet4k(
  panels: {
    leftCloseup: Buffer;
    centerFullFront: Buffer;
    rightFullBack: Buffer;
  },
  options?: { ffmpegPath?: string }
): Promise<Buffer> {
  const ffmpeg = resolveFfmpegBin(options?.ffmpegPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-portrait-stitch-'));
  try {
    const leftPath = path.join(tmpDir, 'left_closeup.png');
    const centerPath = path.join(tmpDir, 'center_full_front.png');
    const rightPath = path.join(tmpDir, 'right_full_back.png');
    const outPath = path.join(tmpDir, 'sheet_4k_3zone.jpg');

    fs.writeFileSync(leftPath, panels.leftCloseup);
    fs.writeFileSync(centerPath, panels.centerFullFront);
    fs.writeFileSync(rightPath, panels.rightFullBack);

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
  role:
    | 'chest_closeup'
    | 'full_body_front_headless'
    | 'full_body_back'
    | 'face_closeup'
    | 'side_45_profile'
    | 'full_body_front'
    | 'sheet_1080p';
  data: Buffer;
  mimeType: 'image/jpeg';
}

/**
 * Extracts clean native-scale zone panels from a 4K 16:9 3-zone character casting sheet for
 * artifact-free MiniMax-H3 V78 Ref2VA execution:
 * - Current 4:3:3 (`v2_433`):
 *   - `'all3'` (<= 6 total refs): Left Chest-Up (1216x1712), Center Full-Body Front headless (1024x1920), Right Full-Body Back (1024x1920)
 *   - `'pair2'` (2-character shots <= 6 refs): Left Chest-Up + Center Full-Body Front (Golden Pair)
 *   - `'downscale1080p'` (crowded 3+ character shots): downscales full 3-zone sheet to safe 1920x1080
 * - Legacy (`legacy_375`): preserves 1440/1200/1200 crop coordinates for previously saved sheets.
 */
export async function splitPortraitSheet4kZones(
  sheetBuffer: Buffer,
  mode: 'all3' | 'pair2' | 'downscale1080p',
  options?: { ffmpegPath?: string; layout?: PortraitSheetLayoutVersion }
): Promise<CroppedSheetZonePanel[]> {
  const ffmpeg = resolveFfmpegBin(options?.ffmpegPath);
  const layout: PortraitSheetLayoutVersion = options?.layout ?? 'v2_433';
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

    type CropSpec = {
      suffix: string;
      role: CroppedSheetZonePanel['role'];
      vf: string;
    };

    let crops: CropSpec[];
    if (layout === 'legacy_375') {
      const { left, center, right } = LEGACY_375_ZONES;
      crops = [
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
    } else {
      const { left, center, right } = PORTRAIT_SHEET_4K_SPEC.zones;
      // Trim 2px inward at zone borders so subtle divider lines never enter cropped H3 panels
      crops = [
        {
          suffix: 'left_closeup',
          role: 'chest_closeup',
          vf: `crop=${left.width - 2}:${left.height}:${left.x}:0,scale=1216:1712`,
        },
        {
          suffix: 'center_full_front',
          role: 'full_body_front_headless',
          vf: `crop=${center.width - 4}:${center.height}:${center.x + 2}:0,scale=1024:1920`,
        },
        ...(mode === 'all3'
          ? [
              {
                suffix: 'right_full_back',
                role: 'full_body_back' as const,
                vf: `crop=${right.width - 2}:${right.height}:${right.x + 2}:0,scale=1024:1920`,
              },
            ]
          : []),
      ];
    }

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
  layout?: PortraitSheetLayoutVersion;
}

/**
 * Computes optimal per-sheet expansion plan keeping total H3 V78 references <= 6 (so `max` resolution stays active).
 */
export function planPortraitSheetExpansion(
  isSheetFlags: boolean[],
  layouts?: Array<PortraitSheetLayoutVersion | undefined>
): SheetExpansionPlanEntry[] {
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
    const layout = layouts?.[i];
    if (isSheetFlags[i] && sheetMode === 'all3') {
      plan.push({
        origIndex,
        newIndices: [cursor, cursor + 1, cursor + 2],
        mode: 'all3',
        ...(layout ? { layout } : {}),
      });
      cursor += 3;
    } else if (isSheetFlags[i] && sheetMode === 'pair2') {
      plan.push({
        origIndex,
        newIndices: [cursor, cursor + 1],
        mode: 'pair2',
        ...(layout ? { layout } : {}),
      });
      cursor += 2;
    } else {
      plan.push({
        origIndex,
        newIndices: [cursor],
        mode: 'passthrough',
        ...(layout ? { layout } : {}),
      });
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
    const isLegacy = entry.layout === 'legacy_375';
    const token = `__AD_PIC_${entry.origIndex}__`;
    const retentionRe = new RegExp(`^(${token}\\s*:\\s*([^\\n]+))$`, 'gm');
    text = text.replace(retentionRe, (_full, _line, val: string) =>
      entry.newIndices.map((idx) => `<Picture ${idx}>: ${val.trim()}`).join('\n')
    );

    // Map explicit zone phrases directly to the exact cropped zone slot!
    if (entry.mode === 'all3') {
      const [leftIdx, centerIdx, rightIdx] = entry.newIndices;
      if (isLegacy) {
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
      } else {
        text = text.replace(
          new RegExp(`(?:LEFT\\s+(?:ZONE|THIRD)|左区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${leftIdx}> (front chest-up close-up)`
        );
        text = text.replace(
          new RegExp(`(?:CENTER\\s+(?:ZONE|THIRD)|中区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${centerIdx}> (full-body front, neck down)`
        );
        text = text.replace(
          new RegExp(`(?:RIGHT\\s+(?:ZONE|THIRD)|右区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${rightIdx}> (full-body back)`
        );
      }
      text = text.replace(
        new RegExp(token, 'g'),
        `<Picture ${leftIdx}>, <Picture ${centerIdx}>, and <Picture ${rightIdx}>`
      );
    } else if (entry.mode === 'pair2') {
      const [firstIdx, secondIdx] = entry.newIndices;
      if (isLegacy) {
        text = text.replace(
          new RegExp(`(?:LEFT\\s+(?:ZONE|THIRD)|左区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${firstIdx}> (front face close-up)`
        );
        text = text.replace(
          new RegExp(`(?:CENTER\\s+(?:ZONE|THIRD)|中区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${firstIdx}> and <Picture ${secondIdx}>`
        );
        text = text.replace(
          new RegExp(`(?:RIGHT\\s+(?:ZONE|THIRD)|右区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${secondIdx}> (full-body front)`
        );
      } else {
        text = text.replace(
          new RegExp(`(?:LEFT\\s+(?:ZONE|THIRD)|左区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${firstIdx}> (front chest-up close-up)`
        );
        text = text.replace(
          new RegExp(`(?:CENTER\\s+(?:ZONE|THIRD)|中区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${secondIdx}> (full-body front, neck down)`
        );
        text = text.replace(
          new RegExp(`(?:RIGHT\\s+(?:ZONE|THIRD)|右区)\\s*(?:of\\s*)?${token}`, 'gi'),
          `<Picture ${firstIdx}> and <Picture ${secondIdx}>`
        );
      }
      text = text.replace(
        new RegExp(token, 'g'),
        `<Picture ${firstIdx}> and <Picture ${secondIdx}>`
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

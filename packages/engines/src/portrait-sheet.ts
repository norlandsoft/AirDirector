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

function resolveFfprobeBin(customFfmpegPath?: string): string {
  if (customFfmpegPath) {
    const sibling = path.join(path.dirname(customFfmpegPath), 'ffprobe');
    if (fs.existsSync(sibling)) return sibling;
  }
  for (const candidate of ['/opt/homebrew/bin/ffprobe', '/usr/local/bin/ffprobe', 'ffprobe']) {
    if (candidate === 'ffprobe' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'ffprobe';
}

const VISION_FACE_DETECT_JXA = `
function run(argv) {
  ObjC.import("Foundation");
  ObjC.import("Vision");
  var url = $.NSURL.fileURLWithPath(argv[0]);
  var req = $.VNDetectFaceRectanglesRequest.alloc.init;
  var handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $.NSDictionary.dictionary);
  var ok = handler.performRequestsError($.NSArray.arrayWithObject(req), null);
  var results = req.results;
  var faces = [];
  if (ok && results && results.count > 0) {
    for (var i = 0; i < results.count; i++) {
      var obs = results.objectAtIndex(i);
      var box = obs.boundingBox;
      faces.push({
        x: box.origin.x,
        y: box.origin.y,
        w: box.size.width,
        h: box.size.height,
        confidence: obs.confidence
      });
    }
  }
  return JSON.stringify(faces);
}
`;

export interface StudioSubjectBounds {
  srcW: number;
  srcH: number;
  topY: number;
  bottomY: number;
  centerX: number;
  bgHex: string;
}

export interface FaceBlurEllipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  source: 'vision' | 'subject_heuristic' | 'default_heuristic';
}

function medianNumber(values: number[]): number {
  if (values.length === 0) return 212;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');
}

async function probeImageDimensions(
  filePath: string,
  ffprobe: string
): Promise<{ width: number; height: number } | null> {
  try {
    const { stdout } = await execFileAsync(
      ffprobe,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=p=0',
        filePath,
      ],
      { timeout: 15_000 }
    );
    const [w, h] = stdout.trim().split(',').map(Number);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Measures the standing figure's vertical bounds `[topY, bottomY]` and horizontal center `centerX`
 * against a uniform studio seamless backdrop so front & back full-body panels can be normalized
 * to the exact same height and baseline.
 */
export async function measureStudioSubjectBounds(
  imagePath: string,
  options?: { ffmpegPath?: string }
): Promise<StudioSubjectBounds | null> {
  const ffmpeg = resolveFfmpegBin(options?.ffmpegPath);
  const ffprobe = resolveFfprobeBin(options?.ffmpegPath);
  const dims = await probeImageDimensions(imagePath, ffprobe);
  if (!dims) return null;

  const scanW = 270;
  const scanH = 480;
  let raw: Buffer;
  try {
    const { stdout } = await execFileAsync(
      ffmpeg,
      [
        '-v',
        'error',
        '-i',
        imagePath,
        '-vf',
        `scale=${scanW}:${scanH}:flags=area`,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ],
      { timeout: 20_000, encoding: 'buffer', maxBuffer: scanW * scanH * 3 + 4096 }
    );
    raw = stdout as unknown as Buffer;
  } catch {
    return null;
  }

  if (!Buffer.isBuffer(raw) || raw.length < scanW * scanH * 3) {
    return null;
  }

  // Sample top & bottom corner patches to model any subtle vertical studio lighting gradient
  const topR: number[] = [];
  const topG: number[] = [];
  const topB: number[] = [];
  const botR: number[] = [];
  const botG: number[] = [];
  const botB: number[] = [];

  const cornerSize = 12;
  for (let y = 0; y < cornerSize; y += 1) {
    for (let x = 0; x < cornerSize; x += 1) {
      for (const sx of [x, scanW - 1 - x]) {
        const ti = (y * scanW + sx) * 3;
        topR.push(raw[ti]!);
        topG.push(raw[ti + 1]!);
        topB.push(raw[ti + 2]!);

        const bi = ((scanH - 1 - y) * scanW + sx) * 3;
        botR.push(raw[bi]!);
        botG.push(raw[bi + 1]!);
        botB.push(raw[bi + 2]!);
      }
    }
  }

  const bgTop = [medianNumber(topR), medianNumber(topG), medianNumber(topB)] as const;
  const bgBot = [medianNumber(botR), medianNumber(botG), medianNumber(botB)] as const;

  const xMin = Math.round(scanW * 0.08);
  const xMax = Math.round(scanW * 0.92);
  const rowHasFg = new Uint8Array(scanH);
  const rowMeanX = new Float32Array(scanH);
  const rowFgCount = new Uint16Array(scanH);

  for (let y = 0; y < scanH; y += 1) {
    const t = y / (scanH - 1);
    const br = bgTop[0] + (bgBot[0] - bgTop[0]) * t;
    const bg = bgTop[1] + (bgBot[1] - bgTop[1]) * t;
    const bb = bgTop[2] + (bgBot[2] - bgTop[2]) * t;

    let count = 0;
    let sumX = 0;
    for (let x = xMin; x <= xMax; x += 1) {
      const idx = (y * scanW + x) * 3;
      const dist =
        Math.abs(raw[idx]! - br) + Math.abs(raw[idx + 1]! - bg) + Math.abs(raw[idx + 2]! - bb);
      if (dist > 34) {
        count += 1;
        sumX += x;
      }
    }
    rowFgCount[y] = count;
    if (count >= 4) {
      rowHasFg[y] = 1;
      rowMeanX[y] = sumX / count;
    }
  }

  // Find longest contiguous foreground vertical span (bridging tiny <= 6 row gaps)
  let bestStart = -1;
  let bestEnd = -1;
  let curStart = -1;
  let curEnd = -1;
  let gap = 0;

  for (let y = 0; y < scanH; y += 1) {
    if (rowHasFg[y]) {
      if (curStart === -1) curStart = y;
      curEnd = y;
      gap = 0;
    } else if (curStart !== -1) {
      gap += 1;
      if (gap > 6) {
        if (curEnd - curStart > bestEnd - bestStart) {
          bestStart = curStart;
          bestEnd = curEnd;
        }
        curStart = -1;
        curEnd = -1;
        gap = 0;
      }
    }
  }
  if (curStart !== -1 && curEnd - curStart > bestEnd - bestStart) {
    bestStart = curStart;
    bestEnd = curEnd;
  }

  if (bestStart < 0 || bestEnd <= bestStart) {
    return null;
  }

  const spanRatio = (bestEnd - bestStart) / scanH;
  // Ignore images with no clear full-body span or cropped at the top/bottom frame edge
  if (spanRatio < 0.38 || spanRatio > 0.985 || bestStart <= 3) {
    return null;
  }

  // Compute subject horizontal center from upper 30% of the figure (head & shoulders axis)
  const upperEnd = Math.min(bestEnd, bestStart + Math.max(12, Math.round((bestEnd - bestStart) * 0.3)));
  let weightedX = 0;
  let totalW = 0;
  for (let y = bestStart; y <= upperEnd; y += 1) {
    if (rowHasFg[y]) {
      weightedX += rowMeanX[y]! * rowFgCount[y]!;
      totalW += rowFgCount[y]!;
    }
  }
  const centerXScan = totalW > 0 ? weightedX / totalW : scanW / 2;

  const avgR = (bgTop[0] + bgBot[0]) / 2;
  const avgG = (bgTop[1] + bgBot[1]) / 2;
  const avgB = (bgTop[2] + bgBot[2]) / 2;

  return {
    srcW: dims.width,
    srcH: dims.height,
    topY: Math.round((bestStart / scanH) * dims.height),
    bottomY: Math.round((bestEnd / scanH) * dims.height),
    centerX: Math.round((centerXScan / scanW) * dims.width),
    bgHex: `${toHexByte(avgR)}${toHexByte(avgG)}${toHexByte(avgB)}`,
  };
}

/**
 * Normalizes a full-body studio portrait into exact `targetW x targetH` with uniform standing
 * height (`topY = 6.5%`, `bottomY = 94%`, subject height = `87.5%`) and seamless smeared studio margins.
 */
async function alignFullBodyPanelToUniformHeight(
  inputPath: string,
  outputPath: string,
  targetW: number,
  targetH: number,
  ffmpeg: string
): Promise<{ topY: number; bottomY: number; centerX: number } | null> {
  const bounds = await measureStudioSubjectBounds(inputPath, { ffmpegPath: ffmpeg });
  if (!bounds) {
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-vf',
        `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}`,
        '-frames:v',
        '1',
        outputPath,
      ],
      { timeout: 30_000 }
    );
    return null;
  }

  const targetTopY = Math.round(targetH * 0.065);
  const targetBottomY = Math.round(targetH * 0.94);
  const targetSubjectH = targetBottomY - targetTopY;
  const srcSubjectH = Math.max(1, bounds.bottomY - bounds.topY);
  const baseScale = targetH / bounds.srcH;
  const rawScale = targetSubjectH / srcSubjectH;
  const scaleFactor = Math.max(baseScale * 0.72, Math.min(baseScale * 1.48, rawScale));

  const scaledW = Math.max(16, Math.round(bounds.srcW * scaleFactor));
  const scaledH = Math.max(16, Math.round(bounds.srcH * scaleFactor));

  const desiredOffsetY = targetTopY - Math.round(bounds.topY * scaleFactor);
  const desiredOffsetX = Math.round(targetW / 2 - bounds.centerX * scaleFactor);

  // Clamp padding strictly below half-dimension so fillborders=mode=smear is always valid
  const maxPadX = Math.floor(targetW / 2) - 4;
  const maxPadY = Math.floor(targetH / 2) - 4;

  const offsetX = Math.max(
    targetW - scaledW - maxPadX,
    Math.min(maxPadX, desiredOffsetX)
  );
  const offsetY = Math.max(
    targetH - scaledH - maxPadY,
    Math.min(maxPadY, desiredOffsetY)
  );

  const cropX = Math.max(0, -offsetX);
  const cropY = Math.max(0, -offsetY);
  const padLeft = Math.max(0, offsetX);
  const padTop = Math.max(0, offsetY);
  const visW = Math.max(8, Math.min(scaledW - cropX, targetW - padLeft));
  const visH = Math.max(8, Math.min(scaledH - cropY, targetH - padTop));
  const padRight = Math.max(0, targetW - padLeft - visW);
  const padBottom = Math.max(0, targetH - padTop - visH);

  const filters = [
    `scale=${scaledW}:${scaledH}:flags=lanczos`,
    `crop=${visW}:${visH}:${cropX}:${cropY}`,
  ];
  if (padLeft > 0 || padRight > 0 || padTop > 0 || padBottom > 0) {
    filters.push(`pad=${targetW}:${targetH}:${padLeft}:${padTop}:color=0x${bounds.bgHex}`);
    const fbL = Math.min(padLeft, maxPadX);
    const fbR = Math.min(padRight, maxPadX);
    const fbT = Math.min(padTop, maxPadY);
    const fbB = Math.min(padBottom, maxPadY);
    if (fbL > 0 || fbR > 0 || fbT > 0 || fbB > 0) {
      filters.push(`fillborders=left=${fbL}:right=${fbR}:top=${fbT}:bottom=${fbB}:mode=smear`);
    }
  }

  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      inputPath,
      '-vf',
      filters.join(','),
      '-frames:v',
      '1',
      outputPath,
    ],
    { timeout: 30_000 }
  );

  return {
    topY: Math.round(bounds.topY * scaleFactor + offsetY),
    bottomY: Math.round(bounds.bottomY * scaleFactor + offsetY),
    centerX: Math.round(bounds.centerX * scaleFactor + offsetX),
  };
}

/**
 * Detects the face ellipse on an aligned full-body front panel using macOS Vision
 * (`VNDetectFaceRectanglesRequest`) via JXA, falling back cleanly to anatomical proportions
 * when Vision is unavailable or finds no face.
 */
export async function detectFaceEllipseOnPanel(
  panelPath: string,
  width: number,
  height: number,
  alignedSubject?: { topY: number; bottomY: number; centerX: number } | null
): Promise<FaceBlurEllipse> {
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync(
        'osascript',
        ['-l', 'JavaScript', '-e', VISION_FACE_DETECT_JXA, panelPath],
        { timeout: 10_000 }
      );
      const parsed = JSON.parse(stdout.trim()) as Array<{
        x: number;
        y: number;
        w: number;
        h: number;
        confidence?: number;
      }>;
      if (Array.isArray(parsed) && parsed.length > 0) {
        const candidates = parsed
          .map((box) => {
            const cx = (box.x + box.w / 2) * width;
            const cy = (1 - (box.y + box.h / 2)) * height;
            const area = box.w * box.h;
            return { box, cx, cy, area };
          })
          .filter((c) => c.cy > 0 && c.cy < height * 0.45 && c.area > 0.0005)
          .sort((a, b) => b.area - a.area);

        const best = candidates[0];
        if (best) {
          const rx = Math.max(36, Math.round(best.box.w * width * 0.64));
          const ry = Math.max(44, Math.round(best.box.h * height * 0.7));
          return {
            cx: Math.round(best.cx),
            cy: Math.round(best.cy),
            rx,
            ry,
            source: 'vision',
          };
        }
      }
    } catch {
      // Fall back cleanly to anatomical heuristic
    }
  }

  if (alignedSubject) {
    const subjH = Math.max(200, alignedSubject.bottomY - alignedSubject.topY);
    return {
      cx: Math.round(alignedSubject.centerX),
      cy: Math.round(alignedSubject.topY + subjH * 0.072),
      rx: Math.max(36, Math.round(subjH * 0.038)),
      ry: Math.max(44, Math.round(subjH * 0.05)),
      source: 'subject_heuristic',
    };
  }

  return {
    cx: Math.round(width * 0.5),
    cy: Math.round(height * 0.13),
    rx: Math.max(36, Math.round(width * 0.064)),
    ry: Math.max(44, Math.round(height * 0.044)),
    source: 'default_heuristic',
  };
}

/**
 * Applies a smooth feathered elliptical Gaussian blur mask over the detected face region
 * of the full-body front panel so downstream video models never treat it as a competing face reference.
 */
async function applyFaceGaussianBlurMask(
  inputPath: string,
  outputPath: string,
  width: number,
  height: number,
  ellipse: FaceBlurEllipse,
  ffmpeg: string
): Promise<void> {
  const sigma = Math.max(20, Math.round(Math.min(ellipse.rx, ellipse.ry) * 0.4));
  const mw = Math.max(64, Math.round(width / 4));
  const mh = Math.max(64, Math.round(height / 4));
  const mcx = (ellipse.cx / 4).toFixed(2);
  const mcy = (ellipse.cy / 4).toFixed(2);
  const mrx = Math.max(4, ellipse.rx / 4).toFixed(2);
  const mry = Math.max(4, ellipse.ry / 4).toFixed(2);

  const filterComplex = [
    `[0:v]format=rgb24,split[orig][toblur]`,
    `[toblur]gblur=sigma=${sigma}:steps=2[blurred]`,
    `color=c=black:s=${mw}x${mh},format=gray,geq=lum='clip(255*(1.18-hypot((X-${mcx})/${mrx},(Y-${mcy})/${mry}))/0.36,0,255)',scale=${width}:${height}:flags=bilinear,format=rgb24[mask]`,
    `[orig][blurred][mask]maskedmerge[out]`,
  ].join(';');

  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      inputPath,
      '-filter_complex',
      filterComplex,
      '-map',
      '[out]',
      '-frames:v',
      '1',
      outputPath,
    ],
    { timeout: 30_000 }
  );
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
 * - Center Zone (x=1536..2688, w=1152, h=2160, 30%): Uniform-Height Full-Body Front with Gaussian-blurred face mask (9:16)
 * - Right Zone  (x=2688..3840, w=1152, h=2160, 30%): Uniform-Height Full-Body Back (9:16)
 */
export async function stitchPortraitSheet4k(
  panels: {
    leftCloseup: Buffer;
    centerFullFront: Buffer;
    rightFullBack: Buffer;
  },
  options?: { ffmpegPath?: string; alignFullBodyHeight?: boolean; blurCenterFace?: boolean }
): Promise<Buffer> {
  const ffmpeg = resolveFfmpegBin(options?.ffmpegPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-portrait-stitch-'));
  try {
    const leftPath = path.join(tmpDir, 'left_closeup.png');
    const centerRawPath = path.join(tmpDir, 'center_full_front_raw.png');
    const rightRawPath = path.join(tmpDir, 'right_full_back_raw.png');
    const centerAlignedPath = path.join(tmpDir, 'center_full_front_aligned.png');
    const centerFinalPath = path.join(tmpDir, 'center_full_front_final.png');
    const rightAlignedPath = path.join(tmpDir, 'right_full_back_aligned.png');
    const outPath = path.join(tmpDir, 'sheet_4k_3zone.jpg');

    fs.writeFileSync(leftPath, panels.leftCloseup);
    fs.writeFileSync(centerRawPath, panels.centerFullFront);
    fs.writeFileSync(rightRawPath, panels.rightFullBack);

    const { left, center, right } = PORTRAIT_SHEET_4K_SPEC.zones;

    // Normalize both full-body front (Center) & back (Right) to exact uniform standing height
    let centerInputPath = centerRawPath;
    let rightInputPath = rightRawPath;
    let centerAlignedSubject: { topY: number; bottomY: number; centerX: number } | null = null;

    if (options?.alignFullBodyHeight !== false) {
      const [cSubj] = await Promise.all([
        alignFullBodyPanelToUniformHeight(
          centerRawPath,
          centerAlignedPath,
          center.width,
          center.height,
          ffmpeg
        ),
        alignFullBodyPanelToUniformHeight(
          rightRawPath,
          rightAlignedPath,
          right.width,
          right.height,
          ffmpeg
        ),
      ]);
      centerAlignedSubject = cSubj;
      centerInputPath = centerAlignedPath;
      rightInputPath = rightAlignedPath;
    }

    // Apply smooth elliptical Gaussian blur mask over the face of the Full-Body Front panel
    // so downstream video models never treat it as a competing face reference
    if (options?.blurCenterFace !== false) {
      if (centerInputPath === centerRawPath) {
        await execFileAsync(
          ffmpeg,
          [
            '-y',
            '-loglevel',
            'error',
            '-i',
            centerRawPath,
            '-vf',
            `scale=${center.width}:${center.height}:force_original_aspect_ratio=increase,crop=${center.width}:${center.height}`,
            '-frames:v',
            '1',
            centerAlignedPath,
          ],
          { timeout: 30_000 }
        );
        centerInputPath = centerAlignedPath;
      }
      const faceEllipse = await detectFaceEllipseOnPanel(
        centerInputPath,
        center.width,
        center.height,
        centerAlignedSubject
      );
      await applyFaceGaussianBlurMask(
        centerInputPath,
        centerFinalPath,
        center.width,
        center.height,
        faceEllipse,
        ffmpeg
      );
      centerInputPath = centerFinalPath;
    }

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
        centerInputPath,
        '-i',
        rightInputPath,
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
    | 'full_body_front_masked'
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
          role: 'full_body_front_masked',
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
          `<Picture ${centerIdx}> (full-body front outfit, face masked)`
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
          `<Picture ${secondIdx}> (full-body front outfit, face masked)`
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

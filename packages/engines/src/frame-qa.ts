import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ShotFrameQaResult } from '@airdirector/shared';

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

async function probeImageDims(
  imgPath: string,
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
        imgPath,
      ],
      { timeout: 10_000 }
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

async function readDownscaledRgb24(
  imgPath: string,
  w: number,
  h: number,
  ffmpeg: string
): Promise<Buffer | null> {
  try {
    const { stdout } = await execFileAsync(
      ffmpeg,
      [
        '-v',
        'error',
        '-i',
        imgPath,
        '-vf',
        `scale=${w}:${h}:flags=area`,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ],
      { timeout: 15_000, encoding: 'buffer', maxBuffer: w * h * 3 + 4096 }
    );
    const buf = stdout as unknown as Buffer;
    if (Buffer.isBuffer(buf) && buf.length >= w * h * 3) {
      return buf;
    }
  } catch {
    // ignore
  }
  return null;
}

const VISION_FACE_COUNT_JXA = `
function run(argv) {
  ObjC.import("Foundation");
  ObjC.import("Vision");
  var url = $.NSURL.fileURLWithPath(argv[0]);
  var req = $.VNDetectFaceRectanglesRequest.alloc.init;
  var handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $.NSDictionary.dictionary);
  var ok = handler.performRequestsError($.NSArray.arrayWithObject(req), null);
  var count = (ok && req.results) ? req.results.count : 0;
  return String(count);
}
`;

async function detectFaceCountMac(imgPath: string): Promise<number | null> {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await execFileAsync(
      'osascript',
      ['-l', 'JavaScript', '-e', VISION_FACE_COUNT_JXA, imgPath],
      { timeout: 10_000 }
    );
    const n = Number(stdout.trim());
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  } catch {
    return null;
  }
}

/**
 * Runs zero-cost local QA pre-check on a shot's start/end frame pair:
 * - Verifies 16:9 aspect ratio & HD+ resolution (>=1280x720)
 * - Measures outer-border background color/luma drift (`bgColorDrift` 0..100)
 * - Measures full-frame structural motion delta (`motionDelta` 0..100)
 * - Checks macOS Vision face presence consistency between start & end frames
 */
export async function analyzeShotFramePairQa(options: {
  startPath?: string | null;
  endPath?: string | null;
  ffmpegPath?: string;
  detectFaces?: boolean;
}): Promise<ShotFrameQaResult> {
  const ffmpeg = resolveFfmpegBin(options.ffmpegPath);
  const ffprobe = resolveFfprobeBin(options.ffmpegPath);
  const warnings: string[] = [];
  let hasFail = false;

  const checkAspect16x9 = (w: number, h: number): boolean => {
    if (w < 1280 || h < 720) return false;
    return Math.abs(w / h - 16 / 9) <= 0.05;
  };

  let startWidth: number | undefined;
  let startHeight: number | undefined;
  let startResolutionOk: boolean | undefined;
  let endWidth: number | undefined;
  let endHeight: number | undefined;
  let endResolutionOk: boolean | undefined;

  const hasStart = Boolean(options.startPath && fs.existsSync(options.startPath));
  const hasEnd = Boolean(options.endPath && fs.existsSync(options.endPath));

  if (!hasStart && !hasEnd) {
    return {
      checkedAt: new Date().toISOString(),
      overall: 'fail',
      warnings: ['尚未绑定首帧或尾帧文件，无法执行质检'],
    };
  }

  if (hasStart && options.startPath) {
    const dims = await probeImageDims(options.startPath, ffprobe);
    if (!dims) {
      hasFail = true;
      startResolutionOk = false;
      warnings.push('首帧无法解析图像尺寸或文件已损坏');
    } else {
      startWidth = dims.width;
      startHeight = dims.height;
      startResolutionOk = checkAspect16x9(dims.width, dims.height);
      if (!startResolutionOk) {
        warnings.push(
          `首帧尺寸为 ${dims.width}×${dims.height}（建议标准 16:9 高清 1920×1080，避免视频拉伸裁切）`
        );
      }
    }
  }

  if (hasEnd && options.endPath) {
    const dims = await probeImageDims(options.endPath, ffprobe);
    if (!dims) {
      hasFail = true;
      endResolutionOk = false;
      warnings.push('尾帧无法解析图像尺寸或文件已损坏');
    } else {
      endWidth = dims.width;
      endHeight = dims.height;
      endResolutionOk = checkAspect16x9(dims.width, dims.height);
      if (!endResolutionOk) {
        warnings.push(
          `尾帧尺寸为 ${dims.width}×${dims.height}（建议标准 16:9 高清 1920×1080，避免视频拉伸裁切）`
        );
      }
    }
  }

  let bgColorDrift: number | null = null;
  let motionDelta: number | null = null;

  if (hasStart && hasEnd && options.startPath && options.endPath) {
    const W = 160;
    const H = 90;
    const [rawA, rawB] = await Promise.all([
      readDownscaledRgb24(options.startPath, W, H, ffmpeg),
      readDownscaledRgb24(options.endPath, W, H, ffmpeg),
    ]);
    if (rawA && rawB) {
      let totalAbs = 0;
      const totalChannels = W * H * 3;
      let bgRA = 0;
      let bgGA = 0;
      let bgBA = 0;
      let bgRB = 0;
      let bgGB = 0;
      let bgBB = 0;
      let bgCount = 0;

      for (let y = 0; y < H; y++) {
        const isBorderY = y < 14;
        for (let x = 0; x < W; x++) {
          const isBorder = isBorderY || x < 16 || x >= W - 16;
          const idx = (y * W + x) * 3;
          const rA = rawA[idx]!;
          const gA = rawA[idx + 1]!;
          const bA = rawA[idx + 2]!;
          const rB = rawB[idx]!;
          const gB = rawB[idx + 1]!;
          const bB = rawB[idx + 2]!;
          totalAbs += Math.abs(rA - rB) + Math.abs(gA - gB) + Math.abs(bA - bB);
          if (isBorder) {
            bgRA += rA;
            bgGA += gA;
            bgBA += bA;
            bgRB += rB;
            bgGB += gB;
            bgBB += bB;
            bgCount += 1;
          }
        }
      }

      motionDelta = Number(((totalAbs / (totalChannels * 255)) * 100).toFixed(1));
      if (bgCount > 0) {
        const dR = Math.abs(bgRA / bgCount - bgRB / bgCount);
        const dG = Math.abs(bgGA / bgCount - bgGB / bgCount);
        const dB = Math.abs(bgBA / bgCount - bgBB / bgCount);
        bgColorDrift = Number((((dR + dG + dB) / (3 * 255)) * 100).toFixed(1));
      }

      if (bgColorDrift !== null && bgColorDrift > 12) {
        warnings.push(
          `首尾帧边缘背景色温/亮度漂移 ${bgColorDrift}%（>12%），疑似背景跳变或布光不一致`
        );
      }
      if (motionDelta < 1.5) {
        warnings.push(
          `首尾帧画面变化极微（${motionDelta}%），建议改为「单首帧 I2V」让表演更自然`
        );
      } else if (motionDelta > 38) {
        warnings.push(
          `首尾帧画面跨度较大（${motionDelta}%），5s 视频易出现中间帧形变，建议缩小动作跨度或拆镜`
        );
      }
    }
  }

  let faceCountStart: number | null = null;
  let faceCountEnd: number | null = null;
  if (options.detectFaces !== false) {
    const [fcStart, fcEnd] = await Promise.all([
      hasStart && options.startPath ? detectFaceCountMac(options.startPath) : Promise.resolve(null),
      hasEnd && options.endPath ? detectFaceCountMac(options.endPath) : Promise.resolve(null),
    ]);
    faceCountStart = fcStart;
    faceCountEnd = fcEnd;
    if (
      faceCountStart !== null &&
      faceCountEnd !== null &&
      Math.abs(faceCountStart - faceCountEnd) >= 2
    ) {
      warnings.push(
        `首帧检测到 ${faceCountStart} 张人脸，尾帧为 ${faceCountEnd} 张，请确认是否存在意外多/漏人物`
      );
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    overall: hasFail ? 'fail' : warnings.length > 0 ? 'warn' : 'pass',
    startWidth,
    startHeight,
    endWidth,
    endHeight,
    startResolutionOk,
    endResolutionOk,
    bgColorDrift,
    motionDelta,
    faceCountStart,
    faceCountEnd,
    warnings,
  };
}

import { spawn } from 'node:child_process';
import { DEFAULT_CLIP_COLOR_GRADE, type ClipColorGrade } from '@airdirector/shared';

export interface FrameColorStats {
  meanR: number;
  meanG: number;
  meanB: number;
  lumaMean: number;
  lumaStd: number;
  saturationMean: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Computes RGB / luma / contrast / saturation statistics from an RGB24 pixel buffer.
 */
export function analyzeRgb24ColorStats(rgb: Buffer): FrameColorStats {
  const pixelCount = Math.floor(rgb.length / 3);
  if (pixelCount <= 0) {
    return {
      meanR: 0.5,
      meanG: 0.5,
      meanB: 0.5,
      lumaMean: 0.5,
      lumaStd: 0.2,
      saturationMean: 0.3,
    };
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumY = 0;
  let sumY2 = 0;
  let sumSat = 0;

  for (let i = 0; i < pixelCount * 3; i += 3) {
    const r = rgb[i]! / 255;
    const g = rgb[i + 1]! / 255;
    const b = rgb[i + 2]! / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0.001 ? (maxC - minC) / maxC : 0;

    sumR += r;
    sumG += g;
    sumB += b;
    sumY += y;
    sumY2 += y * y;
    sumSat += sat;
  }

  const meanR = sumR / pixelCount;
  const meanG = sumG / pixelCount;
  const meanB = sumB / pixelCount;
  const lumaMean = sumY / pixelCount;
  const variance = Math.max(0, sumY2 / pixelCount - lumaMean * lumaMean);
  const lumaStd = Math.sqrt(variance);
  const saturationMean = sumSat / pixelCount;

  return { meanR, meanG, meanB, lumaMean, lumaStd, saturationMean };
}

/**
 * Samples a single frame (at `seekSec`, default 0.5s) from a local video or image via FFmpeg
 * into a compact 160x90 RGB24 buffer and computes its color statistics.
 */
export async function sampleMediaColorStats(
  fileAbsPath: string,
  seekSec = 0.5,
  ffmpegExecutable = 'ffmpeg'
): Promise<FrameColorStats> {
  const args = [
    '-v',
    'error',
    ...(seekSec > 0 && /\.(mp4|mov|mkv|webm)$/i.test(fileAbsPath)
      ? ['-ss', seekSec.toFixed(2)]
      : []),
    '-i',
    fileAbsPath,
    '-frames:v',
    '1',
    '-vf',
    'scale=160:90,format=rgb24',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    'pipe:1',
  ];

  const buf = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(ffmpegExecutable, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      const merged = Buffer.concat(chunks);
      if (code === 0 && merged.length >= 3) {
        resolve(merged);
      } else {
        reject(new Error(`Color stat probe failed (exit ${code}): ${stderr.slice(-200)}`));
      }
    });
  });

  return analyzeRgb24ColorStats(buf);
}

/**
 * Computes a gentle, film-safe primary color grade (`ClipColorGrade`) that aligns
 * `target` shot luminance, contrast, saturation, and white balance toward `reference`.
 */
export function computeAutoColorMatchGrade(
  reference: FrameColorStats,
  target: FrameColorStats
): ClipColorGrade {
  // Exposure delta (clamped gently to avoid clipping highlights/shadows)
  const exposure = Number(clamp((reference.lumaMean - target.lumaMean) * 0.75, -0.35, 0.35).toFixed(3));

  // Contrast ratio
  const contrastRatio = target.lumaStd > 0.02 ? reference.lumaStd / target.lumaStd : 1;
  const contrast = Number(clamp(1 + (contrastRatio - 1) * 0.55, 0.75, 1.35).toFixed(3));

  // Saturation ratio
  const satRatio = target.saturationMean > 0.03 ? reference.saturationMean / target.saturationMean : 1;
  const saturation = Number(clamp(1 + (satRatio - 1) * 0.6, 0.65, 1.45).toFixed(3));

  // White balance temperature (R - B warmth delta) & tint (G vs (R+B)/2 magenta-green delta)
  const refWarmth = reference.meanR - reference.meanB;
  const tgtWarmth = target.meanR - target.meanB;
  const temperature = Number(clamp((refWarmth - tgtWarmth) * 1.4, -0.45, 0.45).toFixed(3));

  const refTint = (reference.meanR + reference.meanB) * 0.5 - reference.meanG;
  const tgtTint = (target.meanR + target.meanB) * 0.5 - target.meanG;
  const tint = Number(clamp((refTint - tgtTint) * 1.4, -0.35, 0.35).toFixed(3));

  // Midtone gamma gently tracks brightness shift
  const gamma = Number(clamp(1 + exposure * 0.4, 0.8, 1.25).toFixed(3));

  return {
    ...DEFAULT_CLIP_COLOR_GRADE,
    exposure,
    contrast,
    saturation,
    temperature,
    tint,
    gamma,
  };
}

/**
 * Extracts real normalized [0..1] amplitude waveform peaks from any local audio/video file via FFmpeg.
 */
export async function extractAudioWaveformPeaks(
  fileAbsPath: string,
  bucketCount = 120,
  ffmpegExecutable = 'ffmpeg'
): Promise<number[]> {
  const safeBuckets = Math.max(16, Math.min(1024, Math.round(bucketCount)));
  const args = [
    '-v',
    'error',
    '-i',
    fileAbsPath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '2000',
    '-f',
    's16le',
    'pipe:1',
  ];

  const pcm = await new Promise<Buffer>((resolve) => {
    const child = spawn(ffmpegExecutable, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.on('error', () => resolve(Buffer.alloc(0)));
    child.on('close', () => resolve(Buffer.concat(chunks)));
  });

  const sampleCount = Math.floor(pcm.length / 2);
  if (sampleCount === 0) {
    return Array.from({ length: safeBuckets }, () => 0.05);
  }

  const samplesPerBucket = Math.max(1, Math.floor(sampleCount / safeBuckets));
  const rawPeaks: number[] = [];
  let maxPeak = 0.0001;

  for (let b = 0; b < safeBuckets; b += 1) {
    const start = b * samplesPerBucket;
    const end = b === safeBuckets - 1 ? sampleCount : Math.min(sampleCount, start + samplesPerBucket);
    let peak = 0;
    for (let s = start; s < end; s += 1) {
      const val = Math.abs(pcm.readInt16LE(s * 2)) / 32768;
      if (val > peak) peak = val;
    }
    rawPeaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  return rawPeaks.map((p) => Number(clamp(p / maxPeak, 0.04, 1).toFixed(3)));
}

import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { EXPORT_PROFILES, type ExportProfileId } from '@airdirector/shared';

export interface FfmpegProxyOptions {
  inputAbsPath: string;
  outputAbsPath: string;
  useVideoToolbox?: boolean;
}

export interface FfmpegSegmentOptions {
  inputAbsPath: string;
  outputAbsPath: string;
  profileId: ExportProfileId;
  useVideoToolbox?: boolean;
}

export interface FfmpegConcatOptions {
  concatListAbsPath: string;
  outputAbsPath: string;
}

export interface FfmpegAudioBalanceOptions {
  inputAbsPath: string;
  outputAbsPath: string;
}

/**
 * Default H3 take audio filter chain:
 * Gently tames sudden high vocal peaks (above -22 dB) without lifting low-level
 * room tone / silent-shot noise floors (makeup=1, no loudnorm gain-up).
 */
export const DEFAULT_TAKE_AUDIO_BALANCE_FILTER =
  'acompressor=threshold=-22dB:ratio=2.5:attack=15:release=180:knee=6:makeup=1,alimiter=limit=-8dB:attack=5:release=80:level=disabled';

/**
 * Builds parameter-array args for 720p H.264 proxy generation (4 Mbps, short GOP -g 15).
 * Always passed to `spawn(..., args, { shell: false })` to prevent command injection.
 */
export function buildProxyArgs(opts: FfmpegProxyOptions): string[] {
  const codec = opts.useVideoToolbox === false ? 'libx264' : 'h264_videotoolbox';
  return [
    '-y',
    '-i',
    opts.inputAbsPath,
    '-vf',
    'scale=-2:720',
    '-c:v',
    codec,
    '-b:v',
    '4M',
    '-g',
    '15',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    opts.outputAbsPath,
  ];
}

/**
 * Builds parameter-array args for encoding a single chapter segment to a target export profile.
 */
export function buildChapterSegmentArgs(opts: FfmpegSegmentOptions): string[] {
  const profile = EXPORT_PROFILES[opts.profileId];
  const codec =
    opts.useVideoToolbox === false
      ? profile.videoCodec === 'hevc_videotoolbox'
        ? 'libx265'
        : 'libx264'
      : profile.videoCodec;

  return [
    '-y',
    '-i',
    opts.inputAbsPath,
    '-vf',
    `scale=${profile.width}:${profile.height}:force_original_aspect_ratio=decrease,pad=${profile.width}:${profile.height}:(ow-iw)/2:(oh-ih)/2`,
    '-r',
    String(profile.fps),
    '-c:v',
    codec,
    '-b:v',
    `${profile.videoBitrateMbps}M`,
    '-c:a',
    'aac',
    '-ar',
    String(profile.audioSampleRateHz),
    '-b:a',
    `${profile.audioBitrateKbps}k`,
    '-movflags',
    '+faststart',
    opts.outputAbsPath,
  ];
}

/**
 * Builds parameter-array args for lossless chapter concatenation via FFmpeg concat demuxer.
 */
export function buildConcatArgs(opts: FfmpegConcatOptions): string[] {
  return [
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    opts.concatListAbsPath,
    '-c',
    'copy',
    opts.outputAbsPath,
  ];
}

/**
 * Builds parameter-array args for lossless-video (`-c:v copy`) audio dynamic peak-taming
 * while preserving MP4 custom metadata tags (including ComfyUI workflow/prompt metadata).
 */
export function buildTakeAudioBalanceArgs(opts: FfmpegAudioBalanceOptions): string[] {
  return [
    '-y',
    '-i',
    opts.inputAbsPath,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0',
    '-map_metadata',
    '0',
    '-c:v',
    'copy',
    '-af',
    DEFAULT_TAKE_AUDIO_BALANCE_FILTER,
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+use_metadata_tags+faststart',
    opts.outputAbsPath,
  ];
}

/**
 * Applies gentle audio peak-taming in place on a freshly saved MP4 take using a sibling temp file.
 * Video stream and embedded MP4 tags are preserved losslessly; if ffmpeg is unavailable or the clip
 * has no audio stream, falls back cleanly without modifying the original file.
 */
export async function balanceTakeAudioFile(
  fileAbsPath: string,
  signal?: AbortSignal,
  executable = 'ffmpeg'
): Promise<{ balanced: boolean; reason?: string }> {
  if (!fileAbsPath.toLowerCase().endsWith('.mp4')) {
    return { balanced: false, reason: 'non-mp4' };
  }
  const tmpOut = `${fileAbsPath}.bal_${Date.now()}.mp4`;
  try {
    const args = buildTakeAudioBalanceArgs({
      inputAbsPath: fileAbsPath,
      outputAbsPath: tmpOut,
    });
    const res = await runFfmpegCommand(args, signal, executable);
    if (res.exitCode === 0 && fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 0) {
      fs.renameSync(tmpOut, fileAbsPath);
      return { balanced: true };
    }
    return { balanced: false, reason: `ffmpeg exit ${res.exitCode}` };
  } catch (err) {
    return {
      balanced: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      if (fs.existsSync(tmpOut)) {
        fs.rmSync(tmpOut, { force: true });
      }
    } catch {
      // ignore temp cleanup failure
    }
  }
}

export interface RunFfmpegResult {
  exitCode: number;
  stderr: string;
}

/**
 * Runs an external FFmpeg command strictly with `{ shell: false }` and AbortSignal support.
 */
export function runFfmpegCommand(
  args: string[],
  signal?: AbortSignal,
  executable = 'ffmpeg'
): Promise<RunFfmpegResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    const onAbort = (): void => {
      child.kill('SIGTERM');
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      resolve({ exitCode: code ?? -1, stderr });
    });
  });
}

export async function probeFfmpegAvailable(executable = 'ffmpeg'): Promise<{
  available: boolean;
  versionLine?: string;
  videoToolbox: boolean;
}> {
  return new Promise((resolve) => {
    const child = spawn(executable, ['-encoders'], { shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => {
      stdout += c.toString('utf8');
    });
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    child.on('error', () => {
      resolve({ available: false, videoToolbox: false });
    });
    child.on('close', (code) => {
      if (code !== 0) {
        resolve({ available: false, videoToolbox: false });
        return;
      }
      const versionLine = stderr.split('\n')[0]?.trim();
      resolve({
        available: true,
        versionLine,
        videoToolbox: stdout.includes('h264_videotoolbox'),
      });
    });
  });
}

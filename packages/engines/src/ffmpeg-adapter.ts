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

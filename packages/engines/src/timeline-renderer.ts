import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CLIP_COLOR_GRADE,
  EXPORT_PROFILES,
  type ClipColorGrade,
  type DeliverExportProgress,
  type DeliverExportResult,
  type EditTimelineDoc,
  type ExportProfileId,
  type SubtitleStyle,
  type TimelineAspectRatio,
  type TimelineAudioClip,
  type TimelineOverlayClip,
  type TimelineSubtitleCue,
  type TimelineVideoClip,
} from '@airdirector/shared';
import {
  RelativePathGuard,
  canonicalStringify,
  computeChapterContentHash,
  computeFileSha256,
  evaluateChapterCacheState,
  sha256String,
} from '@airdirector/core';
import {
  buildConcatArgs,
  probeFfmpegAvailable,
  runFfmpegCommand,
} from './ffmpeg-adapter.js';

export interface MediaStreamProbe {
  hasVideo: boolean;
  hasAudio: boolean;
  durationSec: number;
  width: number;
  height: number;
}

export async function probeMediaStreams(
  fileAbsPath: string,
  ffprobeExecutable = 'ffprobe'
): Promise<MediaStreamProbe> {
  return new Promise((resolve) => {
    const args = [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      '-show_format',
      fileAbsPath,
    ];
    const child = spawn(ffprobeExecutable, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.on('error', () => {
      resolve({ hasVideo: true, hasAudio: false, durationSec: 0, width: 0, height: 0 });
    });
    child.on('close', (code) => {
      if (code !== 0) {
        resolve({ hasVideo: true, hasAudio: false, durationSec: 0, width: 0, height: 0 });
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as {
          streams?: Array<{
            codec_type?: string;
            width?: number;
            height?: number;
            duration?: string;
          }>;
          format?: { duration?: string };
        };
        const streams = parsed.streams ?? [];
        const v = streams.find((s) => s.codec_type === 'video');
        const a = streams.find((s) => s.codec_type === 'audio');
        const dur =
          Number(parsed.format?.duration ?? v?.duration ?? a?.duration ?? 0) || 0;
        resolve({
          hasVideo: Boolean(v),
          hasAudio: Boolean(a),
          durationSec: dur,
          width: Number(v?.width ?? 0) || 0,
          height: Number(v?.height ?? 0) || 0,
        });
      } catch {
        resolve({ hasVideo: true, hasAudio: false, durationSec: 0, width: 0, height: 0 });
      }
    });
  });
}

/**
 * Splits arbitrary playback speed in [0.25, 4.0] into valid FFmpeg `atempo` filters (0.5..2.0 each).
 */
export function buildAtempoFilterChain(speed: number): string {
  const clamped = Math.min(4, Math.max(0.25, Number(speed) || 1));
  if (Math.abs(clamped - 1) < 0.001) return '';
  const filters: string[] = [];
  let rem = clamped;
  while (rem > 2.0) {
    filters.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.5) {
    filters.push('atempo=0.5');
    rem /= 0.5;
  }
  if (Math.abs(rem - 1) >= 0.001) {
    filters.push(`atempo=${rem.toFixed(4)}`);
  }
  return filters.join(',');
}

function hexColorToAss(hex: string, alpha01 = 1): string {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, 'f').slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  // ASS alpha: 00 is opaque, FF is transparent
  const aByte = Math.round((1 - Math.min(1, Math.max(0, alpha01))) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${aByte}${b}${g}${r}`;
}

function formatAssTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const cs = Math.floor((safe % 1000) / 10);
  const totalSec = Math.floor(safe / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Generates an ASS subtitle file faithfully matching the AssemblyView subtitle styling.
 */
export function buildAssSubtitles(
  cues: readonly TimelineSubtitleCue[],
  style: SubtitleStyle,
  videoWidth: number,
  videoHeight: number
): string {
  const scaleFactor = videoHeight / 1080;
  const fontSize = Math.max(16, Math.round((style.fontSize || 36) * scaleFactor));
  const alignment =
    style.positionY === 'top' ? 8 : style.positionY === 'middle' ? 5 : 2;
  const marginV = Math.round(videoHeight * 0.055);
  const primaryColor = hexColorToAss(style.textColor || '#ffffff', 1);
  const backColor = hexColorToAss('#000000', style.bgOpacity ?? 0.72);
  const borderStyle = (style.bgOpacity ?? 0.72) > 0.05 ? 3 : 1;

  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${videoWidth}`,
    `PlayResY: ${videoHeight}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,PingFang SC,${fontSize},${primaryColor},&H000000FF,${backColor},${backColor},0,0,0,0,100,100,0,0,${borderStyle},2,0,${alignment},40,40,${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const sorted = [...cues]
    .filter((c) => c.text.trim().length > 0 && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  for (const cue of sorted) {
    const escapedText = cue.text
      .replace(/\\/g, '\\\\')
      .replace(/\{/g, '\\{')
      .replace(/\}/g, '\\}')
      .replace(/\r?\n/g, '\\N');
    lines.push(
      `Dialogue: 0,${formatAssTimestamp(cue.startMs)},${formatAssTimestamp(cue.endMs)},Default,,0,0,0,,${escapedText}`
    );
  }
  return lines.join('\n') + '\n';
}

function escapeFfmpegFilterPath(absPath: string): string {
  return absPath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function mapXfadeTransition(type: TimelineVideoClip['transitionOut']['type']): string | null {
  switch (type) {
    case 'cross-dissolve':
      return 'fade';
    case 'dip-black':
      return 'fadeblack';
    case 'smooth-cut':
      return 'dissolve';
    default:
      return null;
  }
}

export interface ChapterRenderGroup {
  chapterId: string;
  chapterCode: string;
  chapterTitle: string;
  clips: Array<{
    clip: TimelineVideoClip;
    absPath: string;
    fileSha256: string;
    durationSec: number;
  }>;
  contentHash: string;
  cacheRelPath: string;
}

export interface RenderTimelineExportOptions {
  jobId: string;
  projectRoot: string;
  libraryRoot: string;
  timeline: EditTimelineDoc;
  profileId: ExportProfileId;
  outputFileName: string;
  aspectRatioOverride?: TimelineAspectRatio;
  letterbox239?: boolean;
  burnSubtitles?: boolean;
  normalizeLoudness?: boolean;
  forceReencodeAll?: boolean;
  interpolateFps?: boolean;
  chapterLookup: ReadonlyMap<
    string,
    { code: string; title: string; cacheHash: string | null; cacheRelPath: string | null }
  >;
  shotMediaFallback?: ReadonlyMap<string, { relPath: string; sha256: string }>;
  onChapterCacheUpdated?: (update: {
    chapterId: string;
    cacheRelPath: string;
    cacheHash: string;
  }) => Promise<void>;
  onProgress?: (progress: DeliverExportProgress) => void;
  signal?: AbortSignal;
  ffmpegExecutable?: string;
  ffprobeExecutable?: string;
}

export function resolveChapterRenderGroups(input: {
  projectRoot: string;
  timeline: EditTimelineDoc;
  profileId: ExportProfileId;
  aspectRatio?: TimelineAspectRatio;
  letterbox239: boolean;
  interpolateFps?: boolean;
  chapterLookup: ReadonlyMap<
    string,
    { code: string; title: string; cacheHash: string | null; cacheRelPath: string | null }
  >;
  shotMediaFallback?: ReadonlyMap<string, { relPath: string; sha256: string }>;
  clipShaLookup: ReadonlyMap<string, string>;
}): {
  groups: ChapterRenderGroup[];
  missingMediaClips: number;
  readyClips: number;
  estimatedDurationMs: number;
} {
  const {
    projectRoot,
    timeline,
    profileId,
    letterbox239,
    chapterLookup,
    shotMediaFallback,
    clipShaLookup,
  } = input;
  const resolvedAspectRatio: TimelineAspectRatio = input.aspectRatio ?? timeline.aspectRatio ?? '16:9';
  const interpolateFps = Boolean(input.interpolateFps);
  const aspectTag = resolvedAspectRatio.replace(':', 'x');
  const groups: ChapterRenderGroup[] = [];
  let missingMediaClips = 0;
  let readyClips = 0;
  let estimatedDurationMs = 0;

  let currentGroupKey: string | null = null;
  let currentClips: ChapterRenderGroup['clips'] = [];
  let currentMeta = { chapterId: 'unassigned', code: 'ch00', title: 'Sequence' };
  let groupOrdinal = 0;

  const flushGroup = (): void => {
    if (currentClips.length === 0) return;
    const safeCode = currentMeta.code.replace(/[^a-zA-Z0-9_-]/g, '_') || `ch${groupOrdinal}`;
    const cacheRelPath = RelativePathGuard.assertValidRelPath(
      `03_edit/segment_cache/${profileId}_${aspectTag}/${safeCode}_${groupOrdinal}.mp4`
    );
    const v1State = timeline.tracks.v1;
    const contentHash = computeChapterContentHash({
      exportProfile: profileId,
      shots: currentClips.map((c) => ({
        shotId: `${c.clip.id}:${c.clip.shotId ?? ''}`,
        approvedTakeSha256: c.fileSha256,
        inMs: c.clip.trimInMs,
        outMs: c.clip.trimOutMs,
      })),
      audioSliceHash: sha256String(
        canonicalStringify({
          v1Muted: v1State.muted,
          v1Volume: v1State.volume,
          letterbox239,
          aspectRatio: resolvedAspectRatio,
          interpolateFps,
          transforms: currentClips.map((c) => ({
            id: c.clip.id,
            speed: c.clip.speed,
            zoom: c.clip.zoom,
            opacity: c.clip.opacity,
            volume: c.clip.volume,
            colorGrade: c.clip.colorGrade ?? DEFAULT_CLIP_COLOR_GRADE,
            reframe: c.clip.reframe ?? null,
            tIn: c.clip.transitionIn,
            tOut: c.clip.transitionOut,
          })),
        })
      ),
      subtitleSliceHash: 'v1_base',
    });

    groups.push({
      chapterId: currentMeta.chapterId,
      chapterCode: currentMeta.code,
      chapterTitle: currentMeta.title,
      clips: currentClips,
      contentHash,
      cacheRelPath,
    });
    currentClips = [];
  };

  for (const clip of timeline.videoClips) {
    const fallback = clip.shotId ? shotMediaFallback?.get(clip.shotId) : undefined;
    const relPath = clip.mediaRelPath ?? fallback?.relPath ?? null;
    if (!relPath) {
      missingMediaClips += 1;
      continue;
    }
    let absPath: string;
    try {
      absPath = RelativePathGuard.resolveInsideProject(projectRoot, relPath);
    } catch {
      missingMediaClips += 1;
      continue;
    }
    if (!fs.existsSync(absPath)) {
      missingMediaClips += 1;
      continue;
    }

    const durSec = Math.max(0.1, (clip.trimOutMs - clip.trimInMs) / 1000 / Math.max(0.25, clip.speed));
    estimatedDurationMs += Math.round(durSec * 1000);
    readyClips += 1;

    const chId = clip.chapterId ?? 'unassigned';
    if (chId !== currentGroupKey) {
      flushGroup();
      groupOrdinal += 1;
      currentGroupKey = chId;
      const meta = chapterLookup.get(chId);
      currentMeta = {
        chapterId: chId,
        code: meta?.code ?? `seg${String(groupOrdinal).padStart(2, '0')}`,
        title: meta?.title ?? 'Sequence',
      };
    }

    const sha =
      clipShaLookup.get(relPath) ??
      fallback?.sha256 ??
      sha256String(`${relPath}:${fs.statSync(absPath).size}:${fs.statSync(absPath).mtimeMs}`);
    currentClips.push({
      clip,
      absPath,
      fileSha256: sha,
      durationSec: durSec,
    });
  }

  flushGroup();
  return { groups, missingMediaClips, readyClips, estimatedDurationMs };
}

export function resolveTargetDimensions(
  baseWidth: number,
  baseHeight: number,
  aspectRatio: TimelineAspectRatio = '16:9'
): { width: number; height: number } {
  if (aspectRatio === '9:16') {
    // Vertical 9:16 preserves height (e.g. 1080x1920 for 1080p, 2160x3840 for 4K)
    return { width: baseHeight, height: baseWidth };
  }
  if (aspectRatio === '1:1') {
    const side = Math.min(baseWidth, baseHeight);
    return { width: side, height: side };
  }
  return { width: baseWidth, height: baseHeight };
}

export function buildColorGradeFilters(
  grade: ClipColorGrade | undefined,
  projectRoot: string,
  libraryRoot: string
): string[] {
  if (!grade) return [];
  const filters: string[] = [];
  const exp = Number(grade.exposure ?? 0);
  const con = Number(grade.contrast ?? 1);
  const sat = Number(grade.saturation ?? 1);
  const gam = Number(grade.gamma ?? 1);
  const temp = Number(grade.temperature ?? 0);
  const tint = Number(grade.tint ?? 0);

  if (
    Math.abs(exp) >= 0.005 ||
    Math.abs(con - 1) >= 0.005 ||
    Math.abs(sat - 1) >= 0.005 ||
    Math.abs(gam - 1) >= 0.005
  ) {
    const brightness = Math.max(-0.5, Math.min(0.5, exp * 0.45)).toFixed(3);
    filters.push(
      `eq=brightness=${brightness}:contrast=${con.toFixed(3)}:saturation=${sat.toFixed(3)}:gamma=${gam.toFixed(3)}`
    );
  }

  if (Math.abs(temp) >= 0.005 || Math.abs(tint) >= 0.005) {
    const rs = Math.max(-0.5, Math.min(0.5, temp * 0.3 + tint * 0.15)).toFixed(3);
    const gs = Math.max(-0.5, Math.min(0.5, -tint * 0.25)).toFixed(3);
    const bs = Math.max(-0.5, Math.min(0.5, -temp * 0.3 + tint * 0.15)).toFixed(3);
    filters.push(`colorbalance=rs=${rs}:gs=${gs}:bs=${bs}:rm=${rs}:gm=${gs}:bm=${bs}`);
  }

  if (grade.lutRelPath && (grade.lutIntensity ?? 1) > 0.01) {
    const base = grade.lutSource === 'project' ? projectRoot : libraryRoot;
    try {
      const lutAbs = RelativePathGuard.resolveInsideProject(base, grade.lutRelPath);
      if (fs.existsSync(lutAbs)) {
        filters.push(`lut3d=file='${escapeFfmpegFilterPath(lutAbs)}'`);
      }
    } catch {
      // Ignore invalid LUT path defensively
    }
  }

  return filters;
}

function buildClipVideoFilter(
  clip: TimelineVideoClip,
  width: number,
  height: number,
  fps: number,
  letterbox239: boolean,
  projectRoot: string,
  libraryRoot: string,
  interpolateFps = false
): string {
  const filters: string[] = [];
  if (Math.abs(clip.speed - 1) >= 0.001) {
    filters.push(`setpts=PTS/${clip.speed.toFixed(4)}`);
  }

  const zoom = Math.min(3, Math.max(0.5, clip.zoom || 1));
  const panX = Math.max(-1, Math.min(1, clip.reframe?.panX ?? 0));
  const panY = Math.max(-1, Math.min(1, clip.reframe?.panY ?? 0));
  const needsCoverCrop = zoom > 1.001 || width <= height;

  if (needsCoverCrop) {
    const effZoom = Math.max(1, zoom);
    const scaledW = Math.max(2, Math.round((width * effZoom) / 2) * 2);
    const scaledH = Math.max(2, Math.round((height * effZoom) / 2) * 2);
    const xExpr = `max(0,min(iw-${width},(iw-${width})*${((panX + 1) * 0.5).toFixed(3)}))`;
    const yExpr = `max(0,min(ih-${height},(ih-${height})*${((panY + 1) * 0.5).toFixed(3)}))`;
    filters.push(
      `scale=${scaledW}:${scaledH}:force_original_aspect_ratio=increase`,
      `crop=${width}:${height}:'${xExpr}':'${yExpr}'`
    );
  } else if (Math.abs(zoom - 1) < 0.001) {
    filters.push(
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`
    );
  } else {
    const scaledW = Math.max(2, Math.round((width * zoom) / 2) * 2);
    const scaledH = Math.max(2, Math.round((height * zoom) / 2) * 2);
    filters.push(
      `scale=${scaledW}:${scaledH}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`
    );
  }

  // Primary color grade & optional 3D .cube LUT
  filters.push(...buildColorGradeFilters(clip.colorGrade, projectRoot, libraryRoot));

  if (clip.opacity < 0.999) {
    const alpha = Math.max(0, Math.min(1, clip.opacity)).toFixed(3);
    filters.push(`lutrgb=r='val*${alpha}':g='val*${alpha}':b='val*${alpha}'`);
  }

  if (letterbox239 && width > height) {
    const activeH = Math.round(width / 2.39);
    const barH = Math.max(0, Math.floor((height - activeH) / 2));
    if (barH > 0) {
      filters.push(
        `drawbox=x=0:y=0:w=iw:h=${barH}:color=black@1:t=fill`,
        `drawbox=x=0:y=ih-${barH}:w=iw:h=${barH}:color=black@1:t=fill`
      );
    }
  }

  if (interpolateFps && fps >= 50) {
    filters.push(
      `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`,
      'setsar=1',
      'format=yuv420p'
    );
  } else {
    filters.push(`fps=${fps}`, 'setsar=1', 'format=yuv420p');
  }
  return filters.join(',');
}

function resolveVideoCodec(
  profileCodec: 'h264_videotoolbox' | 'hevc_videotoolbox',
  useVideoToolbox: boolean
): string {
  if (useVideoToolbox) return profileCodec;
  return profileCodec === 'hevc_videotoolbox' ? 'libx265' : 'libx264';
}

/**
 * Renders an AirDirector EditTimelineDoc to a final MP4 inside `04_out/`
 * using chapter-level incremental segment caching + lossless concat + multi-track audio & subtitle finishing.
 */
export async function renderTimelineExport(
  opts: RenderTimelineExportOptions
): Promise<DeliverExportResult> {
  const startedAt = Date.now();
  const ffmpegExe = opts.ffmpegExecutable ?? 'ffmpeg';
  const ffprobeExe = opts.ffprobeExecutable ?? 'ffprobe';
  const profile = EXPORT_PROFILES[opts.profileId];
  const letterbox239 = Boolean(opts.letterbox239);
  const burnSubtitles = opts.burnSubtitles ?? true;
  const normalizeLoudness = opts.normalizeLoudness ?? true;
  const interpolateFps = Boolean(opts.interpolateFps);
  const resolvedAspectRatio: TimelineAspectRatio =
    opts.aspectRatioOverride ?? opts.timeline.aspectRatio ?? '16:9';

  const probe = await probeFfmpegAvailable(ffmpegExe);
  if (!probe.available) {
    throw new Error('本机未检测到可用的 FFmpeg，请先安装 FFmpeg 后再执行导出。');
  }
  const useVideoToolbox = probe.videoToolbox;
  const videoCodec = resolveVideoCodec(profile.videoCodec, useVideoToolbox);
  const { width: targetWidth, height: targetHeight } = resolveTargetDimensions(
    profile.width,
    profile.height,
    resolvedAspectRatio
  );

  // Build sha lookup for all referenced clips
  const clipShaLookup = new Map<string, string>();
  for (const clip of opts.timeline.videoClips) {
    const rel =
      clip.mediaRelPath ??
      (clip.shotId ? opts.shotMediaFallback?.get(clip.shotId)?.relPath : undefined);
    if (!rel || clipShaLookup.has(rel)) continue;
    try {
      const abs = RelativePathGuard.resolveInsideProject(opts.projectRoot, rel);
      if (fs.existsSync(abs)) {
        clipShaLookup.set(rel, await computeFileSha256(abs));
      }
    } catch {
      // handled in resolveChapterRenderGroups
    }
  }

  const { groups, readyClips, estimatedDurationMs } = resolveChapterRenderGroups({
    projectRoot: opts.projectRoot,
    timeline: opts.timeline,
    profileId: opts.profileId,
    aspectRatio: resolvedAspectRatio,
    letterbox239,
    interpolateFps,
    chapterLookup: opts.chapterLookup,
    shotMediaFallback: opts.shotMediaFallback,
    clipShaLookup,
  });

  if (readyClips === 0 || groups.length === 0) {
    throw new Error('时间线上没有可导出的视频素材，请先在拍摄页锁定镜头并排入时间线。');
  }

  const emitProgress = (
    phase: DeliverExportProgress['phase'],
    percent: number,
    message: string,
    extra?: { chapterCode?: string; reused: number; reencoded: number }
  ): void => {
    opts.onProgress?.({
      jobId: opts.jobId,
      phase,
      percent: Math.min(100, Math.max(0, Math.round(percent))),
      message,
      chapterCode: extra?.chapterCode,
      reusedChapters: extra?.reused ?? 0,
      reencodedChapters: extra?.reencoded ?? 0,
      totalChapters: groups.length,
    });
  };

  emitProgress('preparing', 2, `准备导出 ${profile.label}（共 ${groups.length} 个章节分段）...`, {
    reused: 0,
    reencoded: 0,
  });

  const tmpDirAbs = path.join(opts.projectRoot, '03_edit', `.export_tmp_${opts.jobId}`);
  fs.mkdirSync(tmpDirAbs, { recursive: true });

  const v1Track = opts.timeline.tracks.v1;
  const anyAudioSolo =
    opts.timeline.tracks.a1.solo ||
    opts.timeline.tracks.a2.solo ||
    opts.timeline.tracks.a3.solo ||
    Boolean(opts.timeline.tracks.a4?.solo);
  const v1AudioEnabled = !v1Track.muted && (!anyAudioSolo || v1Track.solo);

  let reusedChapters = 0;
  let reencodedChapters = 0;
  const chapterSegmentAbsPaths: string[] = [];

  try {
    for (let gIdx = 0; gIdx < groups.length; gIdx += 1) {
      if (opts.signal?.aborted) {
        throw new Error('导出已取消');
      }
      const group = groups[gIdx];
      const segAbsPath = RelativePathGuard.resolveInsideProject(
        opts.projectRoot,
        group.cacheRelPath
      );
      fs.mkdirSync(path.dirname(segAbsPath), { recursive: true });

      const storedMeta = opts.chapterLookup.get(group.chapterId);
      const cacheState = opts.forceReencodeAll
        ? 'reencode'
        : evaluateChapterCacheState(
            storedMeta?.cacheHash ?? null,
            group.contentHash,
            fs.existsSync(segAbsPath) && fs.statSync(segAbsPath).size > 0
          );

      if (cacheState === 'cached') {
        reusedChapters += 1;
        chapterSegmentAbsPaths.push(segAbsPath);
        const pct = 5 + ((gIdx + 1) / groups.length) * 65;
        emitProgress(
          'encoding_chapter',
          pct,
          `章节 ${group.chapterCode} 命中增量缓存，秒级跳过重编码`,
          { chapterCode: group.chapterCode, reused: reusedChapters, reencoded: reencodedChapters }
        );
        continue;
      }

      emitProgress(
        'encoding_chapter',
        5 + (gIdx / groups.length) * 65,
        `正在编码章节 ${group.chapterCode}（${group.clips.length} 个镜头）...`,
        { chapterCode: group.chapterCode, reused: reusedChapters, reencoded: reencodedChapters }
      );

      // Step A: normalize each clip in the chapter to exact profile specs + stereo 48kHz audio
      const normalizedClipFiles: Array<{
        absPath: string;
        durationSec: number;
        transitionOut: TimelineVideoClip['transitionOut'];
      }> = [];

      for (let cIdx = 0; cIdx < group.clips.length; cIdx += 1) {
        if (opts.signal?.aborted) throw new Error('导出已取消');
        const entry = group.clips[cIdx];
        const streamInfo = await probeMediaStreams(entry.absPath, ffprobeExe);
        const clipOutAbs = path.join(tmpDirAbs, `g${gIdx}_c${cIdx}.mp4`);
        const trimInSec = Math.max(0, entry.clip.trimInMs / 1000);
        const trimLenSec = Math.max(0.1, (entry.clip.trimOutMs - entry.clip.trimInMs) / 1000);
        const vFilter = buildClipVideoFilter(
          entry.clip,
          targetWidth,
          targetHeight,
          profile.fps,
          letterbox239,
          opts.projectRoot,
          opts.libraryRoot,
          interpolateFps
        );

        const args: string[] = [
          '-y',
          '-ss',
          trimInSec.toFixed(3),
          '-t',
          trimLenSec.toFixed(3),
          '-i',
          entry.absPath,
        ];

        const clipVol = v1AudioEnabled
          ? Math.max(0, Math.min(2, entry.clip.volume * v1Track.volume))
          : 0;

        if (streamInfo.hasAudio && clipVol > 0.001) {
          const aFilters: string[] = [];
          const atempo = buildAtempoFilterChain(entry.clip.speed);
          if (atempo) aFilters.push(atempo);
          if (Math.abs(clipVol - 1) >= 0.001) {
            aFilters.push(`volume=${clipVol.toFixed(3)}`);
          }
          aFilters.push(`aresample=${profile.audioSampleRateHz}`, 'aformat=channel_layouts=stereo');
          args.push(
            '-vf',
            vFilter,
            '-af',
            aFilters.join(','),
            '-map',
            '0:v:0',
            '-map',
            '0:a:0'
          );
        } else {
          // Synthesize exact-duration silent stereo track so concat/xfade never fail on silent clips
          const outDur = trimLenSec / Math.max(0.25, entry.clip.speed);
          args.push(
            '-f',
            'lavfi',
            '-t',
            outDur.toFixed(3),
            '-i',
            `anullsrc=channel_layout=stereo:sample_rate=${profile.audioSampleRateHz}`,
            '-vf',
            vFilter,
            '-map',
            '0:v:0',
            '-map',
            '1:a:0',
            '-shortest'
          );
        }

        args.push(
          '-r',
          String(profile.fps),
          '-c:v',
          videoCodec,
          '-b:v',
          `${profile.videoBitrateMbps}M`,
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-ar',
          String(profile.audioSampleRateHz),
          '-b:a',
          `${profile.audioBitrateKbps}k`,
          '-movflags',
          '+faststart',
          clipOutAbs
        );

        const clipRes = await runFfmpegCommand(args, opts.signal, ffmpegExe);
        if (clipRes.exitCode !== 0) {
          throw new Error(
            `镜头 ${entry.clip.title} 编码失败 (exit ${clipRes.exitCode}): ${clipRes.stderr.slice(-300)}`
          );
        }

        const normProbe = await probeMediaStreams(clipOutAbs, ffprobeExe);
        normalizedClipFiles.push({
          absPath: clipOutAbs,
          durationSec: normProbe.durationSec > 0.05 ? normProbe.durationSec : entry.durationSec,
          transitionOut: entry.clip.transitionOut,
        });
      }

      // Step B: Join clips inside this chapter (xfade/acrossfade if transitions exist, else fast concat)
      const hasChapterTransitions = normalizedClipFiles
        .slice(0, -1)
        .some((c) => mapXfadeTransition(c.transitionOut.type) !== null && c.transitionOut.durationMs >= 80);

      if (normalizedClipFiles.length === 1) {
        fs.copyFileSync(normalizedClipFiles[0].absPath, segAbsPath);
      } else if (!hasChapterTransitions) {
        const listPath = path.join(tmpDirAbs, `g${gIdx}_concat.txt`);
        const listBody = normalizedClipFiles
          .map((c) => `file '${c.absPath.replace(/'/g, "'\\''")}'`)
          .join('\n');
        fs.writeFileSync(listPath, listBody + '\n', 'utf8');
        const concatRes = await runFfmpegCommand(
          buildConcatArgs({ concatListAbsPath: listPath, outputAbsPath: segAbsPath }),
          opts.signal,
          ffmpegExe
        );
        if (concatRes.exitCode !== 0) {
          throw new Error(`章节 ${group.chapterCode} 拼接失败: ${concatRes.stderr.slice(-300)}`);
        }
      } else {
        // Chain xfade + acrossfade across clips
        const args: string[] = ['-y'];
        for (const c of normalizedClipFiles) {
          args.push('-i', c.absPath);
        }
        const filterParts: string[] = [];
        let curV = '[0:v]';
        let curA = '[0:a]';
        let curDur = normalizedClipFiles[0].durationSec;

        for (let i = 1; i < normalizedClipFiles.length; i += 1) {
          const prev = normalizedClipFiles[i - 1];
          const next = normalizedClipFiles[i];
          const xfadeName = mapXfadeTransition(prev.transitionOut.type) ?? 'fade';
          const rawFadeSec =
            prev.transitionOut.type === 'none'
              ? 0.04
              : Math.max(0.08, prev.transitionOut.durationMs / 1000);
          const safeFade = Math.min(rawFadeSec, Math.max(0.04, curDur * 0.4), Math.max(0.04, next.durationSec * 0.4));
          const offset = Math.max(0, curDur - safeFade);
          const outV = i === normalizedClipFiles.length - 1 ? '[vout]' : `[vx${i}]`;
          const outA = i === normalizedClipFiles.length - 1 ? '[aout]' : `[ax${i}]`;

          filterParts.push(
            `${curV}[${i}:v]xfade=transition=${xfadeName}:duration=${safeFade.toFixed(3)}:offset=${offset.toFixed(3)}${outV}`
          );
          filterParts.push(
            `${curA}[${i}:a]acrossfade=d=${safeFade.toFixed(3)}:c1=tri:c2=tri${outA}`
          );
          curV = outV;
          curA = outA;
          curDur = offset + next.durationSec;
        }

        args.push(
          '-filter_complex',
          filterParts.join(';'),
          '-map',
          curV,
          '-map',
          curA,
          '-r',
          String(profile.fps),
          '-c:v',
          videoCodec,
          '-b:v',
          `${profile.videoBitrateMbps}M`,
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-ar',
          String(profile.audioSampleRateHz),
          '-b:a',
          `${profile.audioBitrateKbps}k`,
          '-movflags',
          '+faststart',
          segAbsPath
        );
        const xfadeRes = await runFfmpegCommand(args, opts.signal, ffmpegExe);
        if (xfadeRes.exitCode !== 0) {
          throw new Error(`章节 ${group.chapterCode} 转场渲染失败: ${xfadeRes.stderr.slice(-300)}`);
        }
      }

      reencodedChapters += 1;
      chapterSegmentAbsPaths.push(segAbsPath);
      if (opts.onChapterCacheUpdated && opts.chapterLookup.has(group.chapterId)) {
        await opts.onChapterCacheUpdated({
          chapterId: group.chapterId,
          cacheRelPath: group.cacheRelPath,
          cacheHash: group.contentHash,
        });
      }
    }

    // Step C: Lossless chapter concatenation
    emitProgress('concat', 74, `正在无损拼接 ${chapterSegmentAbsPaths.length} 个章节分段...`, {
      reused: reusedChapters,
      reencoded: reencodedChapters,
    });

    const baseConcatAbs = path.join(tmpDirAbs, 'base_concat.mp4');
    if (chapterSegmentAbsPaths.length === 1) {
      fs.copyFileSync(chapterSegmentAbsPaths[0], baseConcatAbs);
    } else {
      const masterConcatList = path.join(tmpDirAbs, 'master_concat.txt');
      fs.writeFileSync(
        masterConcatList,
        chapterSegmentAbsPaths
          .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
          .join('\n') + '\n',
        'utf8'
      );
      const concatRes = await runFfmpegCommand(
        buildConcatArgs({ concatListAbsPath: masterConcatList, outputAbsPath: baseConcatAbs }),
        opts.signal,
        ffmpegExe
      );
      if (concatRes.exitCode !== 0) {
        throw new Error(`章节无损拼接失败: ${concatRes.stderr.slice(-300)}`);
      }
    }

    // Step D: Final audio mix (A1/A2/A3 + auto-ducking + loudnorm) & S1 subtitles burn-in
    const safeOutName = opts.outputFileName
      .trim()
      .replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_')
      .replace(/\.mp4$/i, '');
    const outputRelPath = RelativePathGuard.assertValidRelPath(
      `04_out/${safeOutName || `master_${opts.profileId}`}.mp4`
    );
    const outputAbsPath = RelativePathGuard.resolveInsideProject(opts.projectRoot, outputRelPath);
    fs.mkdirSync(path.dirname(outputAbsPath), { recursive: true });

    const activeAudioClips = resolveActiveAudioClips(
      opts.timeline,
      opts.projectRoot,
      opts.libraryRoot
    );
    const activeV2Overlays = resolveActiveOverlayClips(
      opts.timeline,
      opts.projectRoot,
      opts.libraryRoot
    );
    const mediaOverlays = activeV2Overlays.filter((o) => o.kind === 'media' && o.absPath);
    const titleOverlays = activeV2Overlays.filter(
      (o) => o.kind === 'title' && (o.clip.titleText ?? '').trim().length > 0
    );
    const activeSubtitles =
      burnSubtitles && !opts.timeline.tracks.s1.muted
        ? opts.timeline.subtitles.filter((c) => c.text.trim().length > 0 && c.endMs > c.startMs)
        : [];
    const combinedSubtitleCues: TimelineSubtitleCue[] = [
      ...activeSubtitles,
      ...titleOverlays.map((o) => ({
        id: `v2title_${o.clip.id}`,
        shotId: null,
        startMs: o.clip.startMs,
        endMs: o.clip.startMs + o.clip.durationMs,
        text: o.clip.titleText!.trim(),
      })),
    ];

    const needsVideoReencodeInMaster =
      combinedSubtitleCues.length > 0 || mediaOverlays.length > 0;
    const needsMasterPass =
      activeAudioClips.length > 0 || needsVideoReencodeInMaster || normalizeLoudness;

    if (!needsMasterPass) {
      fs.copyFileSync(baseConcatAbs, outputAbsPath);
    } else {
      emitProgress(
        'mixing',
        84,
        needsVideoReencodeInMaster
          ? '正在合成 V2 叠加轨、多轨音频、响度标准化并压制字幕...'
          : '正在进行多轨混音与响度标准化（视频流无损直拷）...',
        { reused: reusedChapters, reencoded: reencodedChapters }
      );

      const args: string[] = ['-y', '-i', baseConcatAbs];
      for (const item of activeAudioClips) {
        args.push('-i', item.absPath);
      }
      const mediaOverlayStartIdx = 1 + activeAudioClips.length;
      for (const ov of mediaOverlays) {
        args.push('-i', ov.absPath!);
      }

      const filterParts: string[] = [];
      let vMap = '0:v:0';
      let currentVLabel = '[0:v]';

      // Composite V2 media overlays (PiP / B-Roll / Screen recording / Logo)
      for (let mIdx = 0; mIdx < mediaOverlays.length; mIdx += 1) {
        const ov = mediaOverlays[mIdx]!;
        const inIdx = mediaOverlayStartIdx + mIdx;
        const ovW = Math.max(32, Math.round((targetWidth * ov.clip.scale) / 2) * 2);
        const startSec = (ov.clip.startMs / 1000).toFixed(3);
        const endSec = ((ov.clip.startMs + ov.clip.durationMs) / 1000).toFixed(3);
        const xExpr = `(W-w)*${ov.clip.x.toFixed(3)}`;
        const yExpr = `(H-h)*${ov.clip.y.toFixed(3)}`;
        const prepLabel = `[ovp${mIdx}]`;
        const nextV = `[vov${mIdx}]`;
        filterParts.push(
          `[${inIdx}:v]scale=${ovW}:-2,format=rgba,colorchannelmixer=aa=${ov.clip.opacity.toFixed(3)},setpts=PTS-STARTPTS+${startSec}/TB${prepLabel}`
        );
        filterParts.push(
          `${currentVLabel}${prepLabel}overlay=x=${xExpr}:y=${yExpr}:enable='between(t,${startSec},${endSec})':eof_action=pass${nextV}`
        );
        currentVLabel = nextV;
        vMap = nextV;
      }

      if (combinedSubtitleCues.length > 0) {
        const assPath = path.join(tmpDirAbs, 'subtitles.ass');
        fs.writeFileSync(
          assPath,
          buildAssSubtitles(
            combinedSubtitleCues,
            opts.timeline.subtitleStyle,
            targetWidth,
            targetHeight
          ),
          'utf8'
        );
        filterParts.push(`${currentVLabel}ass='${escapeFfmpegFilterPath(assPath)}'[vsub]`);
        vMap = '[vsub]';
      }

      // Build audio mixing graph
      let aMap = '0:a:0';
      if (activeAudioClips.length > 0) {
        const mixInputs: string[] = ['[0:a]'];
        const duckableLabels: string[] = [];
        const voiceoverLabels: string[] = [];

        for (let i = 0; i < activeAudioClips.length; i += 1) {
          const item = activeAudioClips[i];
          const inputIdx = i + 1;
          const trimStart = (item.clip.trimInMs / 1000).toFixed(3);
          const trimEnd = (item.clip.trimOutMs / 1000).toFixed(3);
          const durSec = Math.max(0.05, (item.clip.trimOutMs - item.clip.trimInMs) / 1000);
          const parts: string[] = [
            `atrim=start=${trimStart}:end=${trimEnd}`,
            'asetpts=PTS-STARTPTS',
            `aresample=${profile.audioSampleRateHz}`,
            'aformat=channel_layouts=stereo',
          ];
          if (item.clip.fadeInMs > 0) {
            parts.push(
              `afade=t=in:st=0:d=${Math.min(durSec / 2, item.clip.fadeInMs / 1000).toFixed(3)}`
            );
          }
          if (item.clip.fadeOutMs > 0) {
            const fadeDur = Math.min(durSec / 2, item.clip.fadeOutMs / 1000);
            parts.push(
              `afade=t=out:st=${Math.max(0, durSec - fadeDur).toFixed(3)}:d=${fadeDur.toFixed(3)}`
            );
          }
          parts.push(`volume=${item.effectiveGain.toFixed(3)}`);
          if (item.clip.startMs > 0) {
            parts.push(`adelay=${item.clip.startMs}|${item.clip.startMs}`);
          }
          const label = `[ac${i}]`;
          filterParts.push(`[${inputIdx}:a]${parts.join(',')}${label}`);

          if (item.clip.track === 'a1') {
            voiceoverLabels.push(label);
            mixInputs.push(label);
          } else if (item.clip.autoDuck) {
            duckableLabels.push(label);
          } else {
            mixInputs.push(label);
          }
        }

        if (duckableLabels.length > 0 && voiceoverLabels.length > 0) {
          // Mix voiceover sidechain bus + duckable bus through sidechaincompress
          const voBus =
            voiceoverLabels.length === 1
              ? voiceoverLabels[0]
              : `[vobus]`;
          if (voiceoverLabels.length > 1) {
            filterParts.push(
              `${voiceoverLabels.join('')}amix=inputs=${voiceoverLabels.length}:duration=longest:normalize=0[vobus]`
            );
          }
          filterParts.push(`${voBus}asplit=2[vo_mix][vo_sc]`);
          const duckBus =
            duckableLabels.length === 1
              ? duckableLabels[0]
              : `[duckbus]`;
          if (duckableLabels.length > 1) {
            filterParts.push(
              `${duckableLabels.join('')}amix=inputs=${duckableLabels.length}:duration=longest:normalize=0[duckbus]`
            );
          }
          filterParts.push(
            `${duckBus}[vo_sc]sidechaincompress=threshold=0.03:ratio=4:attack=25:release=250[ducked]`
          );
          const finalMixInputs = mixInputs
            .filter((lbl) => !voiceoverLabels.includes(lbl))
            .concat(['[vo_mix]', '[ducked]']);
          filterParts.push(
            `${finalMixInputs.join('')}amix=inputs=${finalMixInputs.length}:duration=first:dropout_transition=2:normalize=0[amixed]`
          );
        } else {
          const allMix = mixInputs.concat(duckableLabels);
          filterParts.push(
            `${allMix.join('')}amix=inputs=${allMix.length}:duration=first:dropout_transition=2:normalize=0[amixed]`
          );
        }

        if (normalizeLoudness) {
          filterParts.push('[amixed]loudnorm=I=-14:TP=-1.5:LRA=11[aout]');
          aMap = '[aout]';
        } else {
          aMap = '[amixed]';
        }
      } else if (normalizeLoudness) {
        filterParts.push('[0:a]loudnorm=I=-14:TP=-1.5:LRA=11[aout]');
        aMap = '[aout]';
      }

      if (filterParts.length > 0) {
        args.push('-filter_complex', filterParts.join(';'));
      }
      args.push('-map', vMap, '-map', aMap);

      if (needsVideoReencodeInMaster) {
        args.push(
          '-r',
          String(profile.fps),
          '-c:v',
          videoCodec,
          '-b:v',
          `${profile.videoBitrateMbps}M`,
          '-pix_fmt',
          'yuv420p'
        );
      } else {
        // Zero video re-encoding when no V2 media/subtitles are burned in!
        args.push('-c:v', 'copy');
      }

      args.push(
        '-c:a',
        'aac',
        '-ar',
        String(profile.audioSampleRateHz),
        '-b:a',
        `${profile.audioBitrateKbps}k`,
        '-movflags',
        '+faststart',
        outputAbsPath
      );

      const masterRes = await runFfmpegCommand(args, opts.signal, ffmpegExe);
      if (masterRes.exitCode !== 0) {
        throw new Error(`成片混音封装失败 (exit ${masterRes.exitCode}): ${masterRes.stderr.slice(-400)}`);
      }
    }

    const stat = fs.statSync(outputAbsPath);
    const fileSha256 = await computeFileSha256(outputAbsPath);
    const finalProbe = await probeMediaStreams(outputAbsPath, ffprobeExe);
    const finalDurationMs =
      finalProbe.durationSec > 0 ? Math.round(finalProbe.durationSec * 1000) : estimatedDurationMs;

    emitProgress('done', 100, `成片导出完成：${outputRelPath}`, {
      reused: reusedChapters,
      reencoded: reencodedChapters,
    });

    return {
      jobId: opts.jobId,
      outputRelPath,
      fileSizeBytes: stat.size,
      fileSha256,
      durationMs: finalDurationMs,
      profileId: opts.profileId,
      reusedChapters,
      reencodedChapters,
      totalChapters: groups.length,
      usedVideoToolbox: useVideoToolbox,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    try {
      fs.rmSync(tmpDirAbs, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}

function resolveActiveOverlayClips(
  timeline: EditTimelineDoc,
  projectRoot: string,
  libraryRoot: string
): Array<{ clip: TimelineOverlayClip; kind: 'media' | 'title'; absPath: string | null }> {
  if (timeline.tracks.v2?.muted) return [];
  const overlays = timeline.overlayClips ?? [];
  const out: Array<{ clip: TimelineOverlayClip; kind: 'media' | 'title'; absPath: string | null }> = [];
  for (const clip of overlays) {
    if (clip.kind === 'title') {
      out.push({ clip, kind: 'title', absPath: null });
      continue;
    }
    if (!clip.relPath) continue;
    const baseRoot = clip.source === 'library' ? libraryRoot : projectRoot;
    try {
      const absPath = RelativePathGuard.resolveInsideProject(baseRoot, clip.relPath);
      if (fs.existsSync(absPath)) {
        out.push({ clip, kind: 'media', absPath });
      }
    } catch {
      // skip invalid overlay path
    }
  }
  return out;
}

function resolveActiveAudioClips(
  timeline: EditTimelineDoc,
  projectRoot: string,
  libraryRoot: string
): Array<{ clip: TimelineAudioClip; absPath: string; effectiveGain: number }> {
  const tracks = timeline.tracks;
  const anySolo =
    tracks.a1.solo ||
    tracks.a2.solo ||
    tracks.a3.solo ||
    Boolean(tracks.a4?.solo);
  const result: Array<{ clip: TimelineAudioClip; absPath: string; effectiveGain: number }> = [];

  for (const clip of timeline.audioClips) {
    const tr = tracks[clip.track];
    if (!tr || tr.muted) continue;
    if (anySolo && !tr.solo) continue;
    const effectiveGain = Math.max(0, Math.min(2, clip.gain * tr.volume));
    if (effectiveGain <= 0.001) continue;

    const baseRoot = clip.source === 'library' ? libraryRoot : projectRoot;
    try {
      const absPath = RelativePathGuard.resolveInsideProject(baseRoot, clip.relPath);
      if (fs.existsSync(absPath)) {
        result.push({ clip, absPath, effectiveGain });
      }
    } catch {
      // skip invalid paths
    }
  }
  return result;
}

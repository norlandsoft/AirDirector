import fs from 'node:fs';
import path from 'node:path';
import {
  EditTimelineDocSchema,
  type EditTimelineDoc,
  type EditTimelineDocInput,
  type ShotRecord,
  type TimelineAudioClip,
  type TimelineSubtitleCue,
  type TimelineVideoClip,
} from '@airdirector/shared';
import { RelativePathGuard } from './path-guard.js';
import { writeJsonAtomic } from './workspace.js';

export const TIMELINE_REL_PATH = '03_edit/timeline.json';
export const MIN_CLIP_DURATION_MS = 200;

export interface ComputedVideoClipRange {
  clip: TimelineVideoClip;
  startMs: number;
  endMs: number;
  durationMs: number;
}

export function getClipEffectiveDurationMs(clip: Pick<TimelineVideoClip, 'trimInMs' | 'trimOutMs' | 'speed'>): number {
  const sourceSpan = Math.max(MIN_CLIP_DURATION_MS, clip.trimOutMs - clip.trimInMs);
  const safeSpeed = Math.max(0.25, Math.min(4, clip.speed || 1));
  return Math.max(MIN_CLIP_DURATION_MS, Math.round(sourceSpan / safeSpeed));
}

export function computeVideoClipRanges(clips: TimelineVideoClip[]): ComputedVideoClipRange[] {
  let cursorMs = 0;
  return clips.map((clip) => {
    const durationMs = getClipEffectiveDurationMs(clip);
    const range: ComputedVideoClipRange = {
      clip,
      startMs: cursorMs,
      endMs: cursorMs + durationMs,
      durationMs,
    };
    cursorMs += durationMs;
    return range;
  });
}

export function buildInitialTimelineFromShots(shots: ShotRecord[], fps = 30): EditTimelineDoc {
  const videoClips: TimelineVideoClip[] = [];
  const subtitles: TimelineSubtitleCue[] = [];
  let cursorMs = 0;

  for (const shot of shots) {
    const durationMs = Math.max(
      MIN_CLIP_DURATION_MS,
      Math.round((shot.brief?.durationSec ?? 5) * 1000)
    );
    const inMs = Math.max(0, Math.min(durationMs - MIN_CLIP_DURATION_MS, shot.inMs ?? 0));
    const outMs =
      shot.outMs && shot.outMs > inMs && shot.outMs <= durationMs ? shot.outMs : durationMs;

    videoClips.push({
      id: `vclip-${shot.id}`,
      shotId: shot.id,
      chapterId: shot.chapterId,
      title: shot.title?.trim() || `Shot ${shot.shotNo}`,
      mediaRelPath: null,
      sourceDurationMs: durationMs,
      trimInMs: inMs,
      trimOutMs: outMs,
      speed: 1,
      zoom: 1,
      opacity: 1,
      volume: 1,
      transitionIn: { type: 'none', durationMs: 500 },
      transitionOut: { type: 'none', durationMs: 500 },
    });

    const spanMs = outMs - inMs;
    const dialogue = shot.brief?.dialogue?.trim();
    if (dialogue) {
      subtitles.push({
        id: `sub-${shot.id}`,
        shotId: shot.id,
        startMs: cursorMs,
        endMs: cursorMs + spanMs,
        text: dialogue,
      });
    }
    cursorMs += spanMs;
  }

  return EditTimelineDocSchema.parse({
    schemaVersion: '1.0',
    fps,
    videoClips,
    audioClips: [],
    subtitles,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Splits a video clip at a given timeline timestamp (in milliseconds) into two contiguous clips.
 * Returns null if the split point is outside the clip or too close to either edge.
 */
export function splitVideoClipAtMs(
  clips: TimelineVideoClip[],
  clipId: string,
  timelineMs: number,
  newClipId?: string
): TimelineVideoClip[] | null {
  const ranges = computeVideoClipRanges(clips);
  const idx = ranges.findIndex((r) => r.clip.id === clipId);
  if (idx === -1) return null;

  const target = ranges[idx];
  const offsetTimelineMs = Math.round(timelineMs - target.startMs);
  if (
    offsetTimelineMs < MIN_CLIP_DURATION_MS ||
    target.durationMs - offsetTimelineMs < MIN_CLIP_DURATION_MS
  ) {
    return null;
  }

  const speed = Math.max(0.25, Math.min(4, target.clip.speed || 1));
  const splitSourceMs = Math.round(target.clip.trimInMs + offsetTimelineMs * speed);
  if (
    splitSourceMs - target.clip.trimInMs < MIN_CLIP_DURATION_MS ||
    target.clip.trimOutMs - splitSourceMs < MIN_CLIP_DURATION_MS
  ) {
    return null;
  }

  const leftClip: TimelineVideoClip = {
    ...target.clip,
    trimOutMs: splitSourceMs,
    transitionOut: { type: 'none', durationMs: 500 },
  };
  const rightClip: TimelineVideoClip = {
    ...target.clip,
    id: newClipId ?? `${target.clip.id}-part-${Date.now().toString(36)}`,
    trimInMs: splitSourceMs,
    transitionIn: { type: 'none', durationMs: 500 },
  };

  const next = [...clips];
  next.splice(idx, 1, leftClip, rightClip);
  return next;
}

/**
 * Trims either the left ('in') or right ('out') edge of a clip by deltaSourceMs,
 * clamping safely within [0, sourceDurationMs] and preserving MIN_CLIP_DURATION_MS.
 */
export function trimVideoClipEdge(
  clips: TimelineVideoClip[],
  clipId: string,
  edge: 'in' | 'out',
  deltaSourceMs: number
): TimelineVideoClip[] {
  return clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    if (edge === 'in') {
      const nextIn = Math.max(
        0,
        Math.min(clip.trimOutMs - MIN_CLIP_DURATION_MS, Math.round(clip.trimInMs + deltaSourceMs))
      );
      return { ...clip, trimInMs: nextIn };
    }
    const nextOut = Math.min(
      clip.sourceDurationMs,
      Math.max(clip.trimInMs + MIN_CLIP_DURATION_MS, Math.round(clip.trimOutMs + deltaSourceMs))
    );
    return { ...clip, trimOutMs: nextOut };
  });
}

export function reorderVideoClip(
  clips: TimelineVideoClip[],
  clipId: string,
  targetIndex: number
): TimelineVideoClip[] {
  const fromIndex = clips.findIndex((c) => c.id === clipId);
  if (fromIndex === -1) return clips;
  const clampedTarget = Math.max(0, Math.min(clips.length - 1, targetIndex));
  if (fromIndex === clampedTarget) return clips;
  const next = [...clips];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clampedTarget, 0, moved);
  return next;
}

export function rippleDeleteVideoClip(
  clips: TimelineVideoClip[],
  clipId: string
): TimelineVideoClip[] {
  return clips.filter((c) => c.id !== clipId);
}

/**
 * Moves an audio clip to a new start timestamp (clamped >= 0).
 */
export function moveAudioClip(
  clips: TimelineAudioClip[],
  clipId: string,
  newStartMs: number
): TimelineAudioClip[] {
  const safeStart = Math.max(0, Math.round(newStartMs));
  return clips.map((clip) => (clip.id === clipId ? { ...clip, startMs: safeStart } : clip));
}

/**
 * Trims either the in or out edge of an audio clip safely within [0, sourceDurationMs].
 * Trimming 'in' shifts startMs forward/backward so the remaining audio stays aligned on the timeline.
 */
export function trimAudioClipEdge(
  clips: TimelineAudioClip[],
  clipId: string,
  edge: 'in' | 'out',
  deltaMs: number
): TimelineAudioClip[] {
  return clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    if (edge === 'in') {
      const nextIn = Math.max(
        0,
        Math.min(clip.trimOutMs - MIN_CLIP_DURATION_MS, Math.round(clip.trimInMs + deltaMs))
      );
      const actualDelta = nextIn - clip.trimInMs;
      return {
        ...clip,
        trimInMs: nextIn,
        startMs: Math.max(0, clip.startMs + actualDelta),
      };
    }
    const nextOut = Math.min(
      clip.sourceDurationMs,
      Math.max(clip.trimInMs + MIN_CLIP_DURATION_MS, Math.round(clip.trimOutMs + deltaMs))
    );
    return { ...clip, trimOutMs: nextOut };
  });
}

/**
 * Splits an audio clip at a given timeline timestamp (ms) into two contiguous clips.
 */
export function splitAudioClipAtMs(
  clips: TimelineAudioClip[],
  clipId: string,
  timelineMs: number,
  newClipId?: string
): TimelineAudioClip[] | null {
  const idx = clips.findIndex((c) => c.id === clipId);
  if (idx === -1) return null;
  const target = clips[idx];
  const durationMs = target.trimOutMs - target.trimInMs;
  const offsetMs = Math.round(timelineMs - target.startMs);
  if (offsetMs < MIN_CLIP_DURATION_MS || durationMs - offsetMs < MIN_CLIP_DURATION_MS) {
    return null;
  }
  const splitSourceMs = target.trimInMs + offsetMs;
  const leftClip: TimelineAudioClip = {
    ...target,
    trimOutMs: splitSourceMs,
    fadeOutMs: 0,
  };
  const rightClip: TimelineAudioClip = {
    ...target,
    id: newClipId ?? `${target.id}-part-${Date.now().toString(36)}`,
    startMs: target.startMs + offsetMs,
    trimInMs: splitSourceMs,
    fadeInMs: 0,
  };
  const next = [...clips];
  next.splice(idx, 1, leftClip, rightClip);
  return next;
}

/**
 * Computes effective playback gain (0..1) for an audio clip at a timeline timestamp,
 * applying fade-in, fade-out, track/master volume, and auto-ducking (-12 dB = 0.25x) under A1 voiceover.
 */
export function computeEffectiveAudioGain(
  clip: TimelineAudioClip,
  timelineMs: number,
  allAudioClips: TimelineAudioClip[],
  trackVolume: number,
  masterVolume: number
): number {
  const clipDurationMs = Math.max(1, clip.trimOutMs - clip.trimInMs);
  const offsetMs = timelineMs - clip.startMs;
  if (offsetMs < 0 || offsetMs > clipDurationMs) return 0;

  let fadeFactor = 1;
  if (clip.fadeInMs > 0 && offsetMs < clip.fadeInMs) {
    fadeFactor = Math.min(fadeFactor, offsetMs / clip.fadeInMs);
  }
  const remainingMs = clipDurationMs - offsetMs;
  if (clip.fadeOutMs > 0 && remainingMs < clip.fadeOutMs) {
    fadeFactor = Math.min(fadeFactor, remainingMs / clip.fadeOutMs);
  }

  let duckFactor = 1;
  if (clip.autoDuck && clip.track !== 'a1') {
    const voiceoverActive = allAudioClips.some(
      (other) =>
        other.track === 'a1' &&
        timelineMs >= other.startMs &&
        timelineMs <= other.startMs + (other.trimOutMs - other.trimInMs)
    );
    if (voiceoverActive) {
      duckFactor = 0.25;
    }
  }

  const gain = clip.gain * fadeFactor * duckFactor * trackVolume * masterVolume;
  return Math.max(0, Math.min(1, gain));
}

/**
 * Reads `03_edit/timeline.json` safely inside the project root.
 * Returns null if the timeline file does not exist yet.
 */
export function readEditTimeline(projectRoot: string): EditTimelineDoc | null {
  const absPath = RelativePathGuard.resolveInsideProject(projectRoot, TIMELINE_REL_PATH);
  if (!fs.existsSync(absPath)) {
    return null;
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  return EditTimelineDocSchema.parse(JSON.parse(raw));
}

/**
 * Validates and atomically writes `03_edit/timeline.json` inside the project root.
 */
export function saveEditTimeline(
  projectRoot: string,
  input: EditTimelineDocInput
): EditTimelineDoc {
  const absPath = RelativePathGuard.resolveInsideProject(projectRoot, TIMELINE_REL_PATH);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const parsed = EditTimelineDocSchema.parse({
    ...input,
    updatedAt: new Date().toISOString(),
  });
  writeJsonAtomic(absPath, parsed);
  return parsed;
}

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

export function moveSubtitleCue(
  cues: TimelineSubtitleCue[],
  cueId: string,
  newStartMs: number
): TimelineSubtitleCue[] {
  const safeStart = Math.max(0, Math.round(newStartMs));
  return cues.map((cue) => {
    if (cue.id !== cueId) return cue;
    const dur = Math.max(MIN_CLIP_DURATION_MS, cue.endMs - cue.startMs);
    return { ...cue, startMs: safeStart, endMs: safeStart + dur };
  });
}

export function trimSubtitleCueEdge(
  cues: TimelineSubtitleCue[],
  cueId: string,
  edge: 'in' | 'out',
  deltaMs: number
): TimelineSubtitleCue[] {
  return cues.map((cue) => {
    if (cue.id !== cueId) return cue;
    if (edge === 'in') {
      const nextStart = Math.max(
        0,
        Math.min(cue.endMs - MIN_CLIP_DURATION_MS, Math.round(cue.startMs + deltaMs))
      );
      return { ...cue, startMs: nextStart };
    }
    const nextEnd = Math.max(cue.startMs + MIN_CLIP_DURATION_MS, Math.round(cue.endMs + deltaMs));
    return { ...cue, endMs: nextEnd };
  });
}

export function splitSubtitleCueAtMs(
  cues: TimelineSubtitleCue[],
  cueId: string,
  timelineMs: number,
  newCueId?: string
): TimelineSubtitleCue[] | null {
  const idx = cues.findIndex((c) => c.id === cueId);
  if (idx === -1) return null;
  const target = cues[idx];
  const splitMs = Math.round(timelineMs);
  if (
    splitMs - target.startMs < MIN_CLIP_DURATION_MS ||
    target.endMs - splitMs < MIN_CLIP_DURATION_MS
  ) {
    return null;
  }
  const left: TimelineSubtitleCue = { ...target, endMs: splitMs };
  const right: TimelineSubtitleCue = {
    ...target,
    id: newCueId ?? `${target.id}-part-${Date.now().toString(36)}`,
    startMs: splitMs,
  };
  const next = [...cues];
  next.splice(idx, 1, left, right);
  return next;
}

function parseSrtTimestampMs(ts: string): number | null {
  const match = ts.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) return null;
  const [, h, m, s, msRaw] = match;
  const ms = Number(msRaw.padEnd(3, '0'));
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + ms;
}

function formatSrtTimestampMs(totalMs: number): string {
  const clamped = Math.max(0, Math.round(totalMs));
  const ms = clamped % 1000;
  const totalSec = Math.floor(clamped / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const p2 = (n: number) => String(n).padStart(2, '0');
  const p3 = (n: number) => String(n).padStart(3, '0');
  return `${p2(h)}:${p2(m)}:${p2(s)},${p3(ms)}`;
}

/**
 * Parses standard UTF-8 SRT subtitle text into validated TimelineSubtitleCue items.
 */
export function parseSrtSubtitles(srtText: string): TimelineSubtitleCue[] {
  const normalized = srtText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: TimelineSubtitleCue[] = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const lines = blocks[i]
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const [startRaw, endRaw] = lines[timeLineIdx].split('-->');
    if (!startRaw || !endRaw) continue;
    const startMs = parseSrtTimestampMs(startRaw);
    const endMs = parseSrtTimestampMs(endRaw);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    const text = lines.slice(timeLineIdx + 1).join('\n').trim();
    if (!text) continue;
    cues.push({
      id: `sub-srt-${i + 1}-${startMs}`,
      shotId: null,
      startMs,
      endMs,
      text,
    });
  }

  return cues.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Serializes TimelineSubtitleCue items into standard UTF-8 SRT format.
 */
export function serializeSrtSubtitles(cues: TimelineSubtitleCue[]): string {
  const ordered = [...cues]
    .filter((c) => c.text.trim().length > 0 && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  return (
    ordered
      .map(
        (cue, idx) =>
          `${idx + 1}\n${formatSrtTimestampMs(cue.startMs)} --> ${formatSrtTimestampMs(cue.endMs)}\n${cue.text.trim()}`
      )
      .join('\n\n') + (ordered.length > 0 ? '\n' : '')
  );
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

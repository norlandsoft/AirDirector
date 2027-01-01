import type {
  AudioTrackKind,
  ShotRecord,
  SubtitleStyle,
  TimelineAudioClip,
  TimelineSubtitleCue,
  TimelineVideoClip,
  VideoTransitionType,
} from '@airdirector/shared';

export type EditTool = 'select' | 'trim' | 'razor';
export type LeftDockTab = 'media' | 'audio' | 'subtitles' | 'effects';
export type RightDockTab = 'video' | 'audio' | 'subtitle' | 'mixer';
export type PoolView = 'list' | 'grid';
export type PoolFilter = 'all' | 'approved' | 'pending';
export type ViewerZoom = 'fit' | '50' | '100';

export type TrackId = 'v1' | 'v2' | 'a1' | 'a2' | 'a3' | 'a4' | 's1';

export interface TrackToggleState {
  muted: boolean;
  solo: boolean;
  locked: boolean;
  volume: number;
}

export type TracksStateMap = Record<TrackId, TrackToggleState>;

export interface RenderedVideoClip {
  clip: TimelineVideoClip;
  shot: ShotRecord | null;
  index: number;
  startSec: number;
  durationSec: number;
  endSec: number;
  chapterCode: string;
}

export interface SubtitleCue {
  id: string;
  shotId: string | null;
  startSec: number;
  endSec: number;
  text: string;
  chapterCode: string;
  shotNo: number | null;
}

export interface EditLayoutPrefs {
  leftWidth: number;
  rightWidth: number;
  timelineRatio: number;
  rightOpen: boolean;
}

export const MIN_CLIP_DURATION_MS = 200;

export const DEFAULT_LAYOUT_PREFS: EditLayoutPrefs = {
  leftWidth: 272,
  rightWidth: 296,
  timelineRatio: 0.4,
  rightOpen: true,
};

export const LAYOUT_LIMITS = {
  minLeftWidth: 210,
  maxLeftWidth: 420,
  minRightWidth: 230,
  maxRightWidth: 420,
  collapsedRailWidth: 40,
  compactVuWidth: 52,
  minCenterWidth: 320,
  minTopHeight: 210,
  minTimelineHeight: 190,
  minTimelineRatio: 0.26,
  maxTimelineRatio: 0.62,
  autoCollapseRightBreakpoint: 1120,
  autoCollapseLeftBreakpoint: 860,
} as const;

const LAYOUT_STORAGE_KEY = 'airdirector.edit.layout.v1';

export function loadEditLayoutPrefs(): EditLayoutPrefs {
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_LAYOUT_PREFS;
    const parsed = JSON.parse(raw) as Partial<EditLayoutPrefs>;
    return {
      leftWidth: clamp(
        typeof parsed.leftWidth === 'number' ? parsed.leftWidth : DEFAULT_LAYOUT_PREFS.leftWidth,
        LAYOUT_LIMITS.minLeftWidth,
        LAYOUT_LIMITS.maxLeftWidth
      ),
      rightWidth: clamp(
        typeof parsed.rightWidth === 'number' ? parsed.rightWidth : DEFAULT_LAYOUT_PREFS.rightWidth,
        LAYOUT_LIMITS.minRightWidth,
        LAYOUT_LIMITS.maxRightWidth
      ),
      timelineRatio: clamp(
        typeof parsed.timelineRatio === 'number'
          ? parsed.timelineRatio
          : DEFAULT_LAYOUT_PREFS.timelineRatio,
        LAYOUT_LIMITS.minTimelineRatio,
        LAYOUT_LIMITS.maxTimelineRatio
      ),
      rightOpen:
        typeof parsed.rightOpen === 'boolean' ? parsed.rightOpen : DEFAULT_LAYOUT_PREFS.rightOpen,
    };
  } catch {
    return DEFAULT_LAYOUT_PREFS;
  }
}

export function saveEditLayoutPrefs(prefs: EditLayoutPrefs): void {
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

export function formatTimecode(sec: number, fps = 30): string {
  const clamped = Math.max(0, sec);
  const safeFps = Math.max(1, Math.round(fps));
  const totalFrames = Math.floor(clamped * safeFps);
  const f = totalFrames % safeFps;
  const totalSec = Math.floor(totalFrames / safeFps);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}:${p(f)}`;
}

export function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function buildProjectMediaUrl(
  projectId: string | null | undefined,
  relPath: string | null | undefined
): string | null {
  if (!projectId || !relPath) return null;
  return `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(relPath)}`;
}

export function buildAudioMediaUrl(
  projectId: string | null | undefined,
  source: 'project' | 'library',
  relPath: string | null | undefined
): string | null {
  if (!relPath) return null;
  if (source === 'library') {
    return `airmedia://library/${encodeRelPath(relPath)}`;
  }
  return buildProjectMediaUrl(projectId, relPath);
}

export function getClipDurationSec(clip: TimelineVideoClip): number {
  const sourceSpanMs = Math.max(MIN_CLIP_DURATION_MS, clip.trimOutMs - clip.trimInMs);
  const safeSpeed = clamp(clip.speed || 1, 0.25, 4);
  return Math.max(MIN_CLIP_DURATION_MS / 1000, sourceSpanMs / safeSpeed / 1000);
}

export function createVideoClipFromShot(shot: ShotRecord, suffix?: string): TimelineVideoClip {
  const sourceDurationMs = Math.max(
    MIN_CLIP_DURATION_MS,
    Math.round((shot.brief?.durationSec ?? 5) * 1000)
  );
  const trimInMs = clamp(shot.inMs ?? 0, 0, sourceDurationMs - MIN_CLIP_DURATION_MS);
  const trimOutMs =
    shot.outMs && shot.outMs > trimInMs && shot.outMs <= sourceDurationMs
      ? shot.outMs
      : sourceDurationMs;

  return {
    id: suffix ? `vclip-${shot.id}-${suffix}` : `vclip-${shot.id}`,
    shotId: shot.id,
    chapterId: shot.chapterId,
    title: shot.title?.trim() || `Shot ${shot.shotNo}`,
    mediaRelPath: null,
    sourceDurationMs,
    trimInMs,
    trimOutMs,
    speed: 1,
    zoom: 1,
    opacity: 1,
    volume: 1,
    transitionIn: { type: 'none', durationMs: 500 },
    transitionOut: { type: 'none', durationMs: 500 },
  };
}

export function buildRenderedVideoClips(
  videoClips: TimelineVideoClip[],
  shotById: Map<string, ShotRecord>,
  chapterCodeById: Map<string, string>,
  fallbackUnit: string
): RenderedVideoClip[] {
  let cursor = 0;
  return videoClips.map((clip, index) => {
    const shot = clip.shotId ? (shotById.get(clip.shotId) ?? null) : null;
    const durationSec = getClipDurationSec(clip);
    const chId = clip.chapterId ?? shot?.chapterId ?? '';
    const chapterCode = chapterCodeById.get(chId) ?? fallbackUnit;
    const rendered: RenderedVideoClip = {
      clip,
      shot,
      index,
      startSec: cursor,
      durationSec,
      endSec: cursor + durationSec,
      chapterCode,
    };
    cursor += durationSec;
    return rendered;
  });
}

export function splitVideoClipAtSec(
  clips: TimelineVideoClip[],
  clipId: string,
  timelineSec: number
): { nextClips: TimelineVideoClip[]; rightClipId: string } | null {
  let cursorSec = 0;
  const idx = clips.findIndex((c) => {
    const dur = getClipDurationSec(c);
    const hit = c.id === clipId;
    if (!hit) cursorSec += dur;
    return hit;
  });
  if (idx === -1) return null;

  const target = clips[idx];
  const durSec = getClipDurationSec(target);
  const offsetSec = timelineSec - cursorSec;
  const minSec = MIN_CLIP_DURATION_MS / 1000;
  if (offsetSec < minSec || durSec - offsetSec < minSec) return null;

  const safeSpeed = clamp(target.speed || 1, 0.25, 4);
  const splitSourceMs = Math.round(target.trimInMs + offsetSec * 1000 * safeSpeed);
  if (
    splitSourceMs - target.trimInMs < MIN_CLIP_DURATION_MS ||
    target.trimOutMs - splitSourceMs < MIN_CLIP_DURATION_MS
  ) {
    return null;
  }

  const rightClipId = `${target.id}-cut-${Date.now().toString(36)}`;
  const leftClip: TimelineVideoClip = {
    ...target,
    trimOutMs: splitSourceMs,
    transitionOut: { type: 'none', durationMs: 500 },
  };
  const rightClip: TimelineVideoClip = {
    ...target,
    id: rightClipId,
    trimInMs: splitSourceMs,
    transitionIn: { type: 'none', durationMs: 500 },
  };

  const nextClips = [...clips];
  nextClips.splice(idx, 1, leftClip, rightClip);
  return { nextClips, rightClipId };
}

export function trimVideoClipEdge(
  clips: TimelineVideoClip[],
  clipId: string,
  edge: 'in' | 'out',
  deltaSourceMs: number
): TimelineVideoClip[] {
  return clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    if (edge === 'in') {
      const nextIn = clamp(
        Math.round(clip.trimInMs + deltaSourceMs),
        0,
        clip.trimOutMs - MIN_CLIP_DURATION_MS
      );
      return { ...clip, trimInMs: nextIn };
    }
    const nextOut = clamp(
      Math.round(clip.trimOutMs + deltaSourceMs),
      clip.trimInMs + MIN_CLIP_DURATION_MS,
      clip.sourceDurationMs
    );
    return { ...clip, trimOutMs: nextOut };
  });
}

export function reorderVideoClips(
  clips: TimelineVideoClip[],
  clipId: string,
  targetIndex: number
): TimelineVideoClip[] {
  const fromIdx = clips.findIndex((c) => c.id === clipId);
  if (fromIdx === -1) return clips;
  const clamped = clamp(targetIndex, 0, clips.length - 1);
  if (fromIdx === clamped) return clips;
  const next = [...clips];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(clamped, 0, moved);
  return next;
}

export function updateVideoClipTransition(
  clips: TimelineVideoClip[],
  clipId: string,
  edge: 'in' | 'out',
  type: VideoTransitionType,
  durationMs = 500
): TimelineVideoClip[] {
  return clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    if (edge === 'in') {
      return { ...clip, transitionIn: { type, durationMs } };
    }
    return { ...clip, transitionOut: { type, durationMs } };
  });
}

export function moveAudioClipMs(
  clips: TimelineAudioClip[],
  clipId: string,
  newStartMs: number
): TimelineAudioClip[] {
  const safeStart = Math.max(0, Math.round(newStartMs));
  return clips.map((clip) => (clip.id === clipId ? { ...clip, startMs: safeStart } : clip));
}

export function trimAudioClipEdgeMs(
  clips: TimelineAudioClip[],
  clipId: string,
  edge: 'in' | 'out',
  deltaMs: number
): TimelineAudioClip[] {
  return clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    if (edge === 'in') {
      const nextIn = clamp(
        Math.round(clip.trimInMs + deltaMs),
        0,
        clip.trimOutMs - MIN_CLIP_DURATION_MS
      );
      const actualDelta = nextIn - clip.trimInMs;
      return { ...clip, trimInMs: nextIn, startMs: Math.max(0, clip.startMs + actualDelta) };
    }
    const nextOut = clamp(
      Math.round(clip.trimOutMs + deltaMs),
      clip.trimInMs + MIN_CLIP_DURATION_MS,
      clip.sourceDurationMs
    );
    return { ...clip, trimOutMs: nextOut };
  });
}

export function splitAudioClipAtSec(
  clips: TimelineAudioClip[],
  clipId: string,
  timelineSec: number
): { nextClips: TimelineAudioClip[]; rightClipId: string } | null {
  const idx = clips.findIndex((c) => c.id === clipId);
  if (idx === -1) return null;
  const target = clips[idx];
  const durationMs = target.trimOutMs - target.trimInMs;
  const offsetMs = Math.round(timelineSec * 1000 - target.startMs);
  if (offsetMs < MIN_CLIP_DURATION_MS || durationMs - offsetMs < MIN_CLIP_DURATION_MS) {
    return null;
  }
  const splitSourceMs = target.trimInMs + offsetMs;
  const rightClipId = `${target.id}-cut-${Date.now().toString(36)}`;
  const leftClip: TimelineAudioClip = { ...target, trimOutMs: splitSourceMs, fadeOutMs: 0 };
  const rightClip: TimelineAudioClip = {
    ...target,
    id: rightClipId,
    startMs: target.startMs + offsetMs,
    trimInMs: splitSourceMs,
    fadeInMs: 0,
  };
  const nextClips = [...clips];
  nextClips.splice(idx, 1, leftClip, rightClip);
  return { nextClips, rightClipId };
}

export function isAudioTrackAudible(track: AudioTrackKind, tracksState: TracksStateMap): boolean {
  const anySolo = tracksState.a1.solo || tracksState.a2.solo || tracksState.a3.solo;
  if (tracksState[track].muted) return false;
  if (anySolo && !tracksState[track].solo) return false;
  return true;
}

export function computeAudioClipGain(
  clip: TimelineAudioClip,
  timelineMs: number,
  allAudioClips: TimelineAudioClip[],
  tracksState: TracksStateMap,
  masterVolume: number
): number {
  if (!isAudioTrackAudible(clip.track, tracksState)) return 0;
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
  if (clip.autoDuck && clip.track !== 'a1' && isAudioTrackAudible('a1', tracksState)) {
    const voiceoverActive = allAudioClips.some(
      (other) =>
        other.track === 'a1' &&
        timelineMs >= other.startMs &&
        timelineMs <= other.startMs + (other.trimOutMs - other.trimInMs)
    );
    if (voiceoverActive) duckFactor = 0.25;
  }

  const trackVol = tracksState[clip.track].volume;
  return clamp(clip.gain * fadeFactor * duckFactor * trackVol * masterVolume, 0, 1);
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  fontSize: 36,
  positionY: 'bottom',
  bgOpacity: 0.72,
  textColor: '#ffffff',
};

export function moveSubtitleCueMs(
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

export function trimSubtitleCueEdgeMs(
  cues: TimelineSubtitleCue[],
  cueId: string,
  edge: 'in' | 'out',
  deltaMs: number
): TimelineSubtitleCue[] {
  return cues.map((cue) => {
    if (cue.id !== cueId) return cue;
    if (edge === 'in') {
      const nextStart = clamp(
        Math.round(cue.startMs + deltaMs),
        0,
        cue.endMs - MIN_CLIP_DURATION_MS
      );
      return { ...cue, startMs: nextStart };
    }
    const nextEnd = Math.max(cue.startMs + MIN_CLIP_DURATION_MS, Math.round(cue.endMs + deltaMs));
    return { ...cue, endMs: nextEnd };
  });
}

export function splitSubtitleCueAtSec(
  cues: TimelineSubtitleCue[],
  cueId: string,
  timelineSec: number
): { nextCues: TimelineSubtitleCue[]; rightCueId: string } | null {
  const idx = cues.findIndex((c) => c.id === cueId);
  if (idx === -1) return null;
  const target = cues[idx];
  const splitMs = Math.round(timelineSec * 1000);
  if (
    splitMs - target.startMs < MIN_CLIP_DURATION_MS ||
    target.endMs - splitMs < MIN_CLIP_DURATION_MS
  ) {
    return null;
  }
  const rightCueId = `${target.id}-cut-${Date.now().toString(36)}`;
  const left: TimelineSubtitleCue = { ...target, endMs: splitMs };
  const right: TimelineSubtitleCue = { ...target, id: rightCueId, startMs: splitMs };
  const nextCues = [...cues];
  nextCues.splice(idx, 1, left, right);
  return { nextCues, rightCueId };
}

function parseSrtTimeMs(ts: string): number | null {
  const m = ts.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return null;
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, '0'));
}

function formatSrtTimeMs(totalMs: number): string {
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

export function parseSrtText(srtText: string): TimelineSubtitleCue[] {
  const normalized = srtText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: TimelineSubtitleCue[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const lines = blocks[i]
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx === -1) continue;
    const [startRaw, endRaw] = lines[arrowIdx].split('-->');
    if (!startRaw || !endRaw) continue;
    const startMs = parseSrtTimeMs(startRaw);
    const endMs = parseSrtTimeMs(endRaw);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    const text = lines.slice(arrowIdx + 1).join('\n').trim();
    if (!text) continue;
    cues.push({
      id: `sub-srt-${Date.now().toString(36)}-${i}`,
      shotId: null,
      startMs,
      endMs,
      text,
    });
  }
  return cues.sort((a, b) => a.startMs - b.startMs);
}

export function serializeSrtText(cues: TimelineSubtitleCue[]): string {
  const ordered = [...cues]
    .filter((c) => c.text.trim().length > 0 && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  return (
    ordered
      .map(
        (cue, idx) =>
          `${idx + 1}\n${formatSrtTimeMs(cue.startMs)} --> ${formatSrtTimeMs(cue.endMs)}\n${cue.text.trim()}`
      )
      .join('\n\n') + (ordered.length > 0 ? '\n' : '')
  );
}

export const INITIAL_TRACKS_STATE: TracksStateMap = {
  v1: { muted: false, solo: false, locked: false, volume: 1 },
  v2: { muted: false, solo: false, locked: false, volume: 1 },
  a1: { muted: false, solo: false, locked: false, volume: 1 },
  a2: { muted: false, solo: false, locked: false, volume: 0.65 },
  a3: { muted: false, solo: false, locked: false, volume: 0.85 },
  a4: { muted: false, solo: false, locked: false, volume: 0.55 },
  s1: { muted: false, solo: false, locked: false, volume: 1 },
};

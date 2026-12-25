import type { ShotRecord } from '@airdirector/shared';

export type EditTool = 'select' | 'trim' | 'razor';
export type LeftDockTab = 'media' | 'audio' | 'subtitles' | 'effects';
export type RightDockTab = 'video' | 'audio' | 'subtitle' | 'mixer';
export type PoolView = 'list' | 'grid';
export type PoolFilter = 'all' | 'approved' | 'pending';
export type ViewerZoom = 'fit' | '50' | '100';

export type TrackId = 'v1' | 'a1' | 'a2' | 'a3' | 's1';

export interface TrackToggleState {
  muted: boolean;
  solo: boolean;
  locked: boolean;
}

export type TracksStateMap = Record<TrackId, TrackToggleState>;

export interface TimelineClip {
  shot: ShotRecord;
  startSec: number;
  durationSec: number;
  endSec: number;
  chapterCode: string;
}

export interface SubtitleCue {
  id: string;
  shotId: string;
  startSec: number;
  endSec: number;
  text: string;
  chapterCode: string;
  shotNo: number;
}

export interface EditLayoutPrefs {
  leftWidth: number;
  rightWidth: number;
  timelineRatio: number;
  rightOpen: boolean;
}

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
      rightOpen: typeof parsed.rightOpen === 'boolean' ? parsed.rightOpen : DEFAULT_LAYOUT_PREFS.rightOpen,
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

export const INITIAL_TRACKS_STATE: TracksStateMap = {
  v1: { muted: false, solo: false, locked: false },
  a1: { muted: false, solo: false, locked: false },
  a2: { muted: false, solo: false, locked: false },
  a3: { muted: false, solo: false, locked: false },
  s1: { muted: false, solo: false, locked: false },
};

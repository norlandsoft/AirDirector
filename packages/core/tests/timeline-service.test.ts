import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ShotRecord } from '@airdirector/shared';
import {
  buildInitialTimelineFromShots,
  computeVideoClipRanges,
  readEditTimeline,
  reorderVideoClip,
  rippleDeleteVideoClip,
  saveEditTimeline,
  splitVideoClipAtMs,
  trimVideoClipEdge,
} from '../src/timeline-service.js';

const tmpDirs: string[] = [];

function makeTempProjectRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-timeline-'));
  tmpDirs.push(dir);
  return dir;
}

function makeShot(overrides: Partial<ShotRecord> & { id: string; shotNo: number }): ShotRecord {
  return {
    chapterId: 'ch-1',
    title: `Shot ${overrides.shotNo}`,
    status: 'approved',
    approvedTakeId: null,
    inMs: 0,
    outMs: null,
    asrStartMs: null,
    asrEndMs: null,
    failStreak: 0,
    sortOrder: overrides.shotNo,
    updatedAt: '2026-12-25T00:00:00.000Z',
    brief: { durationSec: 5, dialogue: `Line ${overrides.shotNo}` },
    ...overrides,
  };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('timeline-service V1 editing & persistence', () => {
  it('builds initial V1 clips and S1 subtitles from shots', () => {
    const shots = [makeShot({ id: 's1', shotNo: 1 }), makeShot({ id: 's2', shotNo: 2 })];
    const doc = buildInitialTimelineFromShots(shots, 30);

    expect(doc.videoClips).toHaveLength(2);
    expect(doc.subtitles).toHaveLength(2);
    expect(doc.subtitles[0]).toMatchObject({ startMs: 0, endMs: 5000, text: 'Line 1' });
    expect(doc.subtitles[1]).toMatchObject({ startMs: 5000, endMs: 10000, text: 'Line 2' });
  });

  it('splits a video clip cleanly at a timeline timestamp and rejects edge splits', () => {
    const doc = buildInitialTimelineFromShots([makeShot({ id: 's1', shotNo: 1 })], 30);
    const clipId = doc.videoClips[0].id;

    // Too close to edge -> null
    expect(splitVideoClipAtMs(doc.videoClips, clipId, 100)).toBeNull();

    // Valid split at 2000ms
    const split = splitVideoClipAtMs(doc.videoClips, clipId, 2000, 'part-2');
    expect(split).not.toBeNull();
    expect(split).toHaveLength(2);
    expect(split![0].trimInMs).toBe(0);
    expect(split![0].trimOutMs).toBe(2000);
    expect(split![1].id).toBe('part-2');
    expect(split![1].trimInMs).toBe(2000);
    expect(split![1].trimOutMs).toBe(5000);

    const ranges = computeVideoClipRanges(split!);
    expect(ranges[0]).toMatchObject({ startMs: 0, endMs: 2000 });
    expect(ranges[1]).toMatchObject({ startMs: 2000, endMs: 5000 });
  });

  it('trims clip in/out edges safely within bounds and supports reorder + ripple delete', () => {
    const doc = buildInitialTimelineFromShots(
      [makeShot({ id: 's1', shotNo: 1 }), makeShot({ id: 's2', shotNo: 2 })],
      30
    );
    const c1 = doc.videoClips[0].id;
    const c2 = doc.videoClips[1].id;

    let clips = trimVideoClipEdge(doc.videoClips, c1, 'in', 1000);
    expect(clips[0].trimInMs).toBe(1000);

    // Clamps out edge to sourceDurationMs
    clips = trimVideoClipEdge(clips, c1, 'out', 99999);
    expect(clips[0].trimOutMs).toBe(5000);

    // Reorder
    clips = reorderVideoClip(clips, c2, 0);
    expect(clips.map((c) => c.id)).toEqual([c2, c1]);

    // Ripple delete
    clips = rippleDeleteVideoClip(clips, c2);
    expect(clips.map((c) => c.id)).toEqual([c1]);
  });

  it('persists 03_edit/timeline.json atomically and rejects absolute media paths', () => {
    const root = makeTempProjectRoot();
    expect(readEditTimeline(root)).toBeNull();

    const doc = buildInitialTimelineFromShots([makeShot({ id: 's1', shotNo: 1 })], 30);
    doc.videoClips[0].mediaRelPath = '02_takes/ch01/shot_001_v01.mp4';

    const saved = saveEditTimeline(root, doc);
    expect(saved.updatedAt).toBeTruthy();

    const reloaded = readEditTimeline(root);
    expect(reloaded?.videoClips[0].mediaRelPath).toBe('02_takes/ch01/shot_001_v01.mp4');

    // Enforce zero-absolute-path iron rule
    expect(() =>
      saveEditTimeline(root, {
        ...doc,
        videoClips: [{ ...doc.videoClips[0], mediaRelPath: '/abs/path/bad.mp4' }],
      })
    ).toThrow();
  });
});

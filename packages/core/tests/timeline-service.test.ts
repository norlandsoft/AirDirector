import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ShotRecord, TimelineAudioClip } from '@airdirector/shared';
import {
  buildInitialTimelineFromShots,
  computeEffectiveAudioGain,
  computeVideoClipRanges,
  moveAudioClip,
  moveSubtitleCue,
  parseSrtSubtitles,
  readEditTimeline,
  reorderVideoClip,
  rippleDeleteVideoClip,
  saveEditTimeline,
  serializeSrtSubtitles,
  splitAudioClipAtMs,
  splitSubtitleCueAtMs,
  splitVideoClipAtMs,
  trimAudioClipEdge,
  trimSubtitleCueEdge,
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

  it('supports audio clip move, trim, split, and auto-ducking under A1 voiceover', () => {
    const voClip: TimelineAudioClip = {
      id: 'a-vo-1',
      track: 'a1',
      title: 'Narration',
      assetSha256: null,
      source: 'project',
      relPath: '01_brief/assets/vo.wav',
      startMs: 2000,
      sourceDurationMs: 6000,
      trimInMs: 0,
      trimOutMs: 4000,
      gain: 1,
      fadeInMs: 0,
      fadeOutMs: 0,
      autoDuck: false,
    };
    const bgmClip: TimelineAudioClip = {
      id: 'a-bgm-1',
      track: 'a2',
      title: 'Theme BGM',
      assetSha256: null,
      source: 'library',
      relPath: 'audio/theme.mp3',
      startMs: 0,
      sourceDurationMs: 10000,
      trimInMs: 0,
      trimOutMs: 10000,
      gain: 1,
      fadeInMs: 1000,
      fadeOutMs: 1000,
      autoDuck: true,
    };

    // Move clamps >= 0
    const moved = moveAudioClip([bgmClip], bgmClip.id, -500);
    expect(moved[0].startMs).toBe(0);

    // Trim in shifts startMs forward
    const trimmed = trimAudioClipEdge([bgmClip], bgmClip.id, 'in', 1000);
    expect(trimmed[0].trimInMs).toBe(1000);
    expect(trimmed[0].startMs).toBe(1000);

    // Split BGM at 4000ms
    const split = splitAudioClipAtMs([bgmClip], bgmClip.id, 4000, 'a-bgm-2');
    expect(split).toHaveLength(2);
    expect(split![0].trimOutMs).toBe(4000);
    expect(split![1].startMs).toBe(4000);
    expect(split![1].trimInMs).toBe(4000);

    // Effective gain: fade-in at 500ms = 0.5
    expect(computeEffectiveAudioGain(bgmClip, 500, [voClip, bgmClip], 1, 1)).toBeCloseTo(0.5, 2);
    // Under active A1 VO at 3000ms -> ducked to 0.25x
    expect(computeEffectiveAudioGain(bgmClip, 3000, [voClip, bgmClip], 1, 1)).toBeCloseTo(0.25, 2);
    // After VO ends at 7000ms -> full gain 1.0
    expect(computeEffectiveAudioGain(bgmClip, 7000, [voClip, bgmClip], 1, 1)).toBeCloseTo(1.0, 2);
  });

  it('parses/serializes SRT subtitles and supports move, trim, and split', () => {
    const sampleSrt = `\uFEFF1\r\n00:00:01,500 --> 00:00:04,000\r\n第一句台词\r\n第二行\r\n\r\n2\r\n00:00:05,000 --> 00:00:08,250\r\nSecond cue\r\n`;
    const cues = parseSrtSubtitles(sampleSrt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ startMs: 1500, endMs: 4000, text: '第一句台词\n第二行' });
    expect(cues[1]).toMatchObject({ startMs: 5000, endMs: 8250, text: 'Second cue' });

    const moved = moveSubtitleCue(cues, cues[0].id, 2000);
    expect(moved[0]).toMatchObject({ startMs: 2000, endMs: 4500 });

    const trimmed = trimSubtitleCueEdge(moved, cues[0].id, 'out', 500);
    expect(trimmed[0]).toMatchObject({ startMs: 2000, endMs: 5000 });

    const split = splitSubtitleCueAtMs(trimmed, cues[0].id, 3500, 'sub-split-2');
    expect(split).toHaveLength(3);
    expect(split![0]).toMatchObject({ startMs: 2000, endMs: 3500 });
    expect(split![1]).toMatchObject({ id: 'sub-split-2', startMs: 3500, endMs: 5000 });

    const roundtrip = serializeSrtSubtitles(cues);
    expect(roundtrip).toContain('00:00:01,500 --> 00:00:04,000');
    expect(roundtrip).toContain('00:00:05,000 --> 00:00:08,250');
  });
});

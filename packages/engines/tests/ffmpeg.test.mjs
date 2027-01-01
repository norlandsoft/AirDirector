import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  analyzeRgb24ColorStats,
  buildA21VoiceCloneWorkflow,
  buildAssSubtitles,
  buildAtempoFilterChain,
  buildChapterSegmentArgs,
  buildColorGradeFilters,
  buildConcatArgs,
  buildProxyArgs,
  buildTakeAudioBalanceArgs,
  computeAutoColorMatchGrade,
  detectBrollGaps,
  extractAudioWaveformPeaks,
  parseSrtToAsrSegments,
  parseWhisperJsonToAsrSegments,
  pickComfyAudioOutputs,
  probeFfmpegAvailable,
  renderTimelineExport,
  resolveChapterRenderGroups,
  resolveComfyBundleDir,
  resolveTargetDimensions,
  runFfmpegCommand,
} from '../dist/index.js';

describe('FFmpeg parameter-array builders & Timeline Renderer', () => {
  it('builds 720p VideoToolbox proxy args with short GOP -g 15', () => {
    const args = buildProxyArgs({
      inputAbsPath: '/tmp/in.mp4',
      outputAbsPath: '/tmp/proxy.mp4',
    });
    assert.ok(args.includes('h264_videotoolbox'));
    assert.ok(args.includes('scale=-2:720'));
    assert.ok(args.includes('15'));
    assert.equal(args.at(-1), '/tmp/proxy.mp4');
  });

  it('builds 4K60 HEVC and 1080p24 high-bitrate chapter segment args with software fallback', () => {
    const hwArgs = buildChapterSegmentArgs({
      inputAbsPath: '/tmp/ch01.mp4',
      outputAbsPath: '/tmp/ch01_seg.mp4',
      profileId: '4k60_nature_master',
    });
    assert.ok(hwArgs.includes('hevc_videotoolbox'));
    assert.ok(hwArgs.includes('60'));
    assert.ok(hwArgs.includes('55M'));

    const filmArgs = buildChapterSegmentArgs({
      inputAbsPath: '/tmp/ch01.mp4',
      outputAbsPath: '/tmp/ch01_24.mp4',
      profileId: '1080p24_high_master',
    });
    assert.ok(filmArgs.includes('h264_videotoolbox'));
    assert.ok(filmArgs.includes('24'));
    assert.ok(filmArgs.includes('28M'));

    const swArgs = buildChapterSegmentArgs({
      inputAbsPath: '/tmp/ch01.mp4',
      outputAbsPath: '/tmp/ch01_seg.mp4',
      profileId: '4k60_nature_master',
      useVideoToolbox: false,
    });
    assert.ok(swArgs.includes('libx265'));
  });

  it('builds lossless concat -c copy args', () => {
    const args = buildConcatArgs({
      concatListAbsPath: '/tmp/concat.txt',
      outputAbsPath: '/tmp/out.mp4',
    });
    assert.deepEqual(args, [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      '/tmp/concat.txt',
      '-c',
      'copy',
      '/tmp/out.mp4',
    ]);
  });

  it('builds lossless-video audio peak-taming args preserving MP4 metadata tags', () => {
    const args = buildTakeAudioBalanceArgs({
      inputAbsPath: '/tmp/take.mp4',
      outputAbsPath: '/tmp/take_bal.mp4',
    });
    assert.ok(args.includes('-c:v'));
    assert.equal(args[args.indexOf('-c:v') + 1], 'copy');
    assert.ok(args.includes('-map_metadata'));
    assert.equal(args[args.indexOf('-movflags') + 1], '+use_metadata_tags+faststart');
    const af = args[args.indexOf('-af') + 1];
    assert.ok(af.includes('acompressor='));
    assert.ok(af.includes('alimiter='));
    assert.equal(args.at(-1), '/tmp/take_bal.mp4');
  });

  it('builds chained atempo filters and styled ASS subtitles', () => {
    assert.equal(buildAtempoFilterChain(1), '');
    assert.equal(buildAtempoFilterChain(0.25), 'atempo=0.5,atempo=0.5000');
    assert.equal(buildAtempoFilterChain(4), 'atempo=2.0,atempo=2.0000');

    const ass = buildAssSubtitles(
      [{ id: 'sub1', shotId: null, startMs: 500, endMs: 2500, text: '你好\nAirDirector' }],
      { fontSize: 40, positionY: 'bottom', bgOpacity: 0.72, textColor: '#ffffff' },
      1920,
      1080
    );
    assert.ok(ass.includes('PlayResX: 1920'));
    assert.ok(ass.includes('Dialogue: 0,0:00:00.50,0:00:02.50,Default,,0,0,0,,你好\\NAirDirector'));
  });

  it('renders a real multi-chapter timeline to MP4 and reuses chapter cache on 2nd run', async () => {
    const probe = await probeFfmpegAvailable('ffmpeg');
    if (!probe.available) {
      return;
    }
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-render-test-'));
    try {
      const projectRoot = path.join(tmpDir, 'proj');
      const libraryRoot = path.join(tmpDir, 'lib');
      fs.mkdirSync(path.join(projectRoot, '02_takes/ch01'), { recursive: true });
      fs.mkdirSync(path.join(projectRoot, '02_takes/ch02'), { recursive: true });
      fs.mkdirSync(path.join(projectRoot, '03_edit/segment_cache'), { recursive: true });
      fs.mkdirSync(path.join(projectRoot, '04_out'), { recursive: true });
      fs.mkdirSync(libraryRoot, { recursive: true });

      const clip1Abs = path.join(projectRoot, '02_takes/ch01/s1.mp4');
      const clip2Abs = path.join(projectRoot, '02_takes/ch02/s2.mp4');

      // Generate two tiny 0.6s synthetic test clips with real audio
      const g1 = await runFfmpegCommand([
        '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=24:d=0.6',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.6',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip1Abs,
      ]);
      const g2 = await runFfmpegCommand([
        '-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x180:r=24:d=0.6',
        '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=0.6',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip2Abs,
      ]);
      assert.equal(g1.exitCode, 0);
      assert.equal(g2.exitCode, 0);

      const timeline = {
        schemaVersion: '1.0',
        fps: 24,
        videoClips: [
          {
            id: 'c1',
            shotId: 's1',
            chapterId: 'ch1',
            title: 'Shot 1',
            mediaRelPath: '02_takes/ch01/s1.mp4',
            sourceDurationMs: 600,
            trimInMs: 0,
            trimOutMs: 600,
            speed: 1,
            zoom: 1,
            opacity: 1,
            volume: 1,
            transitionIn: { type: 'none', durationMs: 0 },
            transitionOut: { type: 'none', durationMs: 0 },
          },
          {
            id: 'c2',
            shotId: 's2',
            chapterId: 'ch2',
            title: 'Shot 2',
            mediaRelPath: '02_takes/ch02/s2.mp4',
            sourceDurationMs: 600,
            trimInMs: 0,
            trimOutMs: 600,
            speed: 1,
            zoom: 1,
            opacity: 1,
            volume: 1,
            transitionIn: { type: 'none', durationMs: 0 },
            transitionOut: { type: 'none', durationMs: 0 },
          },
        ],
        audioClips: [],
        subtitles: [],
        subtitleStyle: { fontSize: 36, positionY: 'bottom', bgOpacity: 0.72, textColor: '#ffffff' },
        tracks: {
          v1: { muted: false, solo: false, locked: false, volume: 1 },
          a1: { muted: false, solo: false, locked: false, volume: 1 },
          a2: { muted: false, solo: false, locked: false, volume: 0.65 },
          a3: { muted: false, solo: false, locked: false, volume: 0.85 },
          s1: { muted: false, solo: false, locked: false, volume: 1 },
        },
        updatedAt: new Date().toISOString(),
      };

      const cacheMap = new Map([
        ['ch1', { code: 'SC01', title: 'Scene 1', cacheHash: null, cacheRelPath: null }],
        ['ch2', { code: 'SC02', title: 'Scene 2', cacheHash: null, cacheRelPath: null }],
      ]);

      // Pass 1: encodes both chapters
      const run1 = await renderTimelineExport({
        jobId: 'test_run1',
        projectRoot,
        libraryRoot,
        timeline,
        profileId: '720p24_review_copy',
        outputFileName: 'test_master_1.mp4',
        burnSubtitles: false,
        normalizeLoudness: false,
        chapterLookup: cacheMap,
        onChapterCacheUpdated: async ({ chapterId, cacheRelPath, cacheHash }) => {
          const cur = cacheMap.get(chapterId);
          if (cur) cacheMap.set(chapterId, { ...cur, cacheRelPath, cacheHash });
        },
      });
      assert.equal(run1.reencodedChapters, 2);
      assert.equal(run1.reusedChapters, 0);
      assert.equal(run1.outputRelPath, '04_out/test_master_1.mp4');
      assert.ok(run1.fileSizeBytes > 0);
      assert.ok(fs.existsSync(path.join(projectRoot, run1.outputRelPath)));

      // Pass 2: identical timeline reuses BOTH cached chapter segments (0 re-encodes!)
      const run2 = await renderTimelineExport({
        jobId: 'test_run2',
        projectRoot,
        libraryRoot,
        timeline,
        profileId: '720p24_review_copy',
        outputFileName: 'test_master_2.mp4',
        burnSubtitles: false,
        normalizeLoudness: false,
        chapterLookup: cacheMap,
      });
      assert.equal(run2.reusedChapters, 2);
      assert.equal(run2.reencodedChapters, 0);
      assert.ok(fs.existsSync(path.join(projectRoot, run2.outputRelPath)));

      // Extract real waveform peaks from generated MP4 audio
      const peaks = await extractAudioWaveformPeaks(path.join(projectRoot, run2.outputRelPath), 32);
      assert.equal(peaks.length, 32);
      assert.ok(peaks.some((p) => p > 0.5), 'Expected audible sine-wave waveform peak > 0.5');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes color grading filters, aspect ratio dimensions, auto color match, and A21 TTS workflow', () => {
    // Aspect ratio dimension resolution
    assert.deepEqual(resolveTargetDimensions(1920, 1080, '16:9'), { width: 1920, height: 1080 });
    assert.deepEqual(resolveTargetDimensions(1920, 1080, '9:16'), { width: 1080, height: 1920 });
    assert.deepEqual(resolveTargetDimensions(1920, 1080, '1:1'), { width: 1080, height: 1080 });

    // Primary color grading filter compilation
    const gradeFilters = buildColorGradeFilters(
      {
        exposure: 0.2,
        contrast: 1.15,
        saturation: 1.1,
        temperature: 0.25,
        tint: -0.1,
        gamma: 1.05,
        lutRelPath: null,
        lutSource: 'library',
        lutIntensity: 1,
      },
      '/tmp/proj',
      '/tmp/lib'
    );
    assert.ok(gradeFilters.some((f) => f.startsWith('eq=')));
    assert.ok(gradeFilters.some((f) => f.startsWith('colorbalance=')));

    // Auto color matching aligns dark cool target toward bright warm reference
    const warmRefBuf = Buffer.from([220, 180, 120, 200, 160, 100, 240, 190, 130]);
    const coolDarkBuf = Buffer.from([60, 90, 150, 50, 80, 140, 70, 100, 160]);
    const refStats = analyzeRgb24ColorStats(warmRefBuf);
    const tgtStats = analyzeRgb24ColorStats(coolDarkBuf);
    const matched = computeAutoColorMatchGrade(refStats, tgtStats);
    assert.ok(matched.exposure > 0.1, 'Dark target should get positive exposure boost');
    assert.ok(matched.temperature > 0.1, 'Cool target should warm up toward warm reference');

    // A21 Voice Clone workflow builder + audio output picker
    const bundleDir = resolveComfyBundleDir([
      path.resolve(process.cwd(), 'assets/comfyui-bundle'),
      '/opt/AirDirector/packages/engines/assets/comfyui-bundle',
    ]);
    const built = buildA21VoiceCloneWorkflow({
      bundleDir,
      refAudioFileName: 'hero_voice.wav',
      targetText: '雨快停了，我们出发吧。',
      language: 'Chinese',
      instruct: '低沉坚定',
      seed: 42,
    });
    assert.equal(built.workflowId, 'A21');
    assert.equal(built.workflow['1'].inputs.audio, 'hero_voice.wav');
    assert.equal(built.workflow['2'].inputs.target_text, '雨快停了，我们出发吧。');
    assert.equal(built.workflow['2'].inputs.instruct, '低沉坚定');
    assert.equal(built.workflow['2'].inputs.x_vector_only, true);

    const picked = pickComfyAudioOutputs({
      outputs: {
        '3': {
          audio: [
            { filename: 'temp_skip.wav', subfolder: '', type: 'temp' },
            { filename: 'af-voice-clone_00001.wav', subfolder: 'audio', type: 'output' },
          ],
        },
      },
    });
    assert.equal(picked.length, 1);
    assert.equal(picked[0].filename, 'af-voice-clone_00001.wav');
  });

  it('parses SRT & Whisper JSON, detects B-Roll gaps, and isolates chapter caches by aspectRatio & interpolateFps', () => {
    const srt = [
      '1',
      '00:00:00,000 --> 00:00:03,500',
      'Host: 大家好，欢迎来到今天的深度评测',
      '',
      '2',
      '00:00:03,800 --> 00:00:10,200',
      '现在我们来看户外实拍画质和动态范围表现',
      '',
    ].join('\n');
    const segs = parseSrtToAsrSegments(srt);
    assert.equal(segs.length, 2);
    assert.equal(segs[0].speaker, 'Host');
    assert.equal(segs[0].text, '大家好，欢迎来到今天的深度评测');
    assert.equal(segs[1].startMs, 3800);
    assert.equal(segs[1].endMs, 10200);

    const whisperJson = JSON.stringify({
      segments: [
        { start: 0.0, end: 2.5, text: ' 第一句测试 ' },
        { start: 2.8, end: 8.4, text: '第二句长口播需要补空镜' },
      ],
    });
    const wSegs = parseWhisperJsonToAsrSegments(whisperJson);
    assert.equal(wSegs.length, 2);
    assert.equal(wSegs[0].endMs, 2500);

    // First 3s covered by V1 video clip; 3s..10.2s uncovered -> should detect 1 B-Roll gap (>= 4s)
    const gaps = detectBrollGaps(
      segs,
      {
        videoClips: [
          {
            id: 'c1',
            shotId: null,
            chapterId: null,
            title: 'Intro',
            mediaRelPath: '02_takes/ch01/intro.mp4',
            sourceDurationMs: 3000,
            trimInMs: 0,
            trimOutMs: 3000,
            speed: 1,
            zoom: 1,
            opacity: 1,
            volume: 1,
            transitionIn: { type: 'none', durationMs: 0 },
            transitionOut: { type: 'none', durationMs: 0 },
          },
        ],
        overlayClips: [],
      },
      undefined,
      4000
    );
    assert.equal(gaps.length, 1);
    assert.equal(gaps[0].startMs, 3000);
    assert.equal(gaps[0].endMs, 10200);
    assert.ok(gaps[0].excerpt.includes('户外实拍画质'));

    // Multi-aspect & interpolateFps produce distinct cache paths and content hashes
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-cache-iso-'));
    try {
      const rel = '02_takes/ch01/s1.mp4';
      const abs = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, Buffer.from('fake-mp4-bytes'));
      const baseTimeline = {
        schemaVersion: '1.0',
        fps: 24,
        aspectRatio: '16:9',
        videoClips: [
          {
            id: 'c1',
            shotId: 's1',
            chapterId: 'ch1',
            title: 'Clip 1',
            mediaRelPath: rel,
            sourceDurationMs: 4000,
            trimInMs: 0,
            trimOutMs: 4000,
            speed: 1,
            zoom: 1,
            opacity: 1,
            volume: 1,
            transitionIn: { type: 'none', durationMs: 0 },
            transitionOut: { type: 'none', durationMs: 0 },
          },
        ],
        overlayClips: [],
        audioClips: [],
        subtitles: [],
        subtitleStyle: { fontSize: 36, positionY: 'bottom', bgOpacity: 0.72, textColor: '#ffffff' },
        tracks: {
          v1: { muted: false, solo: false, locked: false, volume: 1 },
          v2: { muted: false, solo: false, locked: false, volume: 1 },
          a1: { muted: false, solo: false, locked: false, volume: 1 },
          a2: { muted: false, solo: false, locked: false, volume: 0.65 },
          a3: { muted: false, solo: false, locked: false, volume: 0.85 },
          a4: { muted: false, solo: false, locked: false, volume: 0.55 },
          s1: { muted: false, solo: false, locked: false, volume: 1 },
        },
        updatedAt: '',
      };
      const chMap = new Map([['ch1', { code: 'SC01', title: 'S1', cacheHash: null, cacheRelPath: null }]]);
      const shaMap = new Map([[rel, 'a'.repeat(64)]]);
      const g16x9 = resolveChapterRenderGroups({
        projectRoot: tmpDir,
        timeline: baseTimeline,
        profileId: '1080p24_high_master',
        aspectRatio: '16:9',
        letterbox239: false,
        interpolateFps: false,
        chapterLookup: chMap,
        clipShaLookup: shaMap,
      });
      const g9x16 = resolveChapterRenderGroups({
        projectRoot: tmpDir,
        timeline: baseTimeline,
        profileId: '1080p24_high_master',
        aspectRatio: '9:16',
        letterbox239: false,
        interpolateFps: false,
        chapterLookup: chMap,
        clipShaLookup: shaMap,
      });
      const gInterp = resolveChapterRenderGroups({
        projectRoot: tmpDir,
        timeline: baseTimeline,
        profileId: '4k60_nature_master',
        aspectRatio: '16:9',
        letterbox239: false,
        interpolateFps: true,
        chapterLookup: chMap,
        clipShaLookup: shaMap,
      });
      assert.notEqual(g16x9.groups[0].cacheRelPath, g9x16.groups[0].cacheRelPath);
      assert.notEqual(g16x9.groups[0].contentHash, g9x16.groups[0].contentHash);
      assert.notEqual(g16x9.groups[0].contentHash, gInterp.groups[0].contentHash);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

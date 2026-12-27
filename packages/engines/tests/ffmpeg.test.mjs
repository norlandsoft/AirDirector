import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildChapterSegmentArgs,
  buildConcatArgs,
  buildProxyArgs,
  buildTakeAudioBalanceArgs,
} from '../dist/index.js';

describe('FFmpeg parameter-array builders', () => {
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

  it('builds 4K60 HEVC chapter segment args and software fallback', () => {
    const hwArgs = buildChapterSegmentArgs({
      inputAbsPath: '/tmp/ch01.mp4',
      outputAbsPath: '/tmp/ch01_seg.mp4',
      profileId: '4k60_nature_master',
    });
    assert.ok(hwArgs.includes('hevc_videotoolbox'));
    assert.ok(hwArgs.includes('60'));
    assert.ok(hwArgs.includes('50M'));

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
});

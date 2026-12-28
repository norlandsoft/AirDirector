import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  analyzeShotFramePairQa,
  buildDefaultSceneMultiCamBpyScript,
  buildSceneMultiCamAgentPrompt,
} from '../dist/index.js';

function makeRectPng(filePath, w, h, bgHex, boxSpec) {
  const vf = boxSpec
    ? `drawbox=x=${boxSpec.x}:y=${boxSpec.y}:w=${boxSpec.w}:h=${boxSpec.h}:color=${boxSpec.color}:t=fill`
    : 'null';
  execFileSync('/opt/homebrew/bin/ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=${bgHex}:s=${w}x${h}`,
    '-vf',
    vf,
    '-frames:v',
    '1',
    filePath,
  ]);
}

describe('Scene Blender multi-camera stage & local frame QA analyzer', () => {
  it('generates valid headless 6-camera Blender white-box bpy script & agent prompt', () => {
    const py = buildDefaultSceneMultiCamBpyScript({
      sceneTitle: '高管办公室夜谈',
      sceneDescription: '落地窗外夜景，双人长桌对坐',
    });
    assert.match(py, /AIRDIRECTOR_OUT_DIR/);
    assert.match(py, /BLENDER_WORKBENCH/);
    assert.match(py, /CAM_01_WIDE/);
    assert.match(py, /CAM_06_CU_B/);
    assert.match(py, /scene\.blend/);
    assert.match(py, /cameras\.json/);

    const prompt = buildSceneMultiCamAgentPrompt({
      sceneTitle: '高管办公室夜谈',
      sceneDescription: '落地窗外夜景，双人长桌对坐',
    });
    assert.match(prompt, /CAM_01_WIDE/);
    assert.match(prompt, /cameras\.json/);
  });

  it('passes healthy 1920x1080 start/end frames with steady background and moderate motion', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-qa-pass-'));
    try {
      const start = path.join(dir, 'start.png');
      const end = path.join(dir, 'end.png');
      makeRectPng(start, 1920, 1080, '0x808080', { x: 600, y: 300, w: 320, h: 480, color: '0x202020' });
      makeRectPng(end, 1920, 1080, '0x808080', { x: 860, y: 300, w: 320, h: 480, color: '0x202020' });

      const qa = await analyzeShotFramePairQa({ startPath: start, endPath: end, detectFaces: false });
      assert.equal(qa.overall, 'pass');
      assert.equal(qa.startResolutionOk, true);
      assert.equal(qa.endResolutionOk, true);
      assert.ok((qa.bgColorDrift ?? 99) < 2);
      assert.ok((qa.motionDelta ?? 0) >= 2 && (qa.motionDelta ?? 99) < 35);
      assert.equal(qa.warnings.length, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('flags static identical frames, background color drift, and non-16:9 resolution', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-qa-warn-'));
    try {
      const start = path.join(dir, 'start.png');
      const sameEnd = path.join(dir, 'same_end.png');
      const driftEnd = path.join(dir, 'drift_end.png');
      const badRes = path.join(dir, 'bad_res.png');

      makeRectPng(start, 1920, 1080, '0x303030');
      makeRectPng(sameEnd, 1920, 1080, '0x303030');
      makeRectPng(driftEnd, 1920, 1080, '0xd0c0b0');
      makeRectPng(badRes, 640, 640, '0x505050');

      const qaStatic = await analyzeShotFramePairQa({
        startPath: start,
        endPath: sameEnd,
        detectFaces: false,
      });
      assert.equal(qaStatic.overall, 'warn');
      assert.ok(qaStatic.warnings.some((w) => w.includes('单首帧')));

      const qaDrift = await analyzeShotFramePairQa({
        startPath: start,
        endPath: driftEnd,
        detectFaces: false,
      });
      assert.equal(qaDrift.overall, 'warn');
      assert.ok((qaDrift.bgColorDrift ?? 0) > 20);
      assert.ok(qaDrift.warnings.some((w) => w.includes('背景')));

      const qaBadRes = await analyzeShotFramePairQa({
        startPath: badRes,
        detectFaces: false,
      });
      assert.equal(qaBadRes.overall, 'warn');
      assert.equal(qaBadRes.startResolutionOk, false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

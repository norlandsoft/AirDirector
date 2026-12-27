import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  detectPortraitSheetLayout,
  planPortraitSheetExpansion,
  rewriteH3PromptForExpandedSheets,
  shiftImageReferenceTokens,
  splitPortraitSheet4kZones,
  stitchPortraitSheet4k,
} from '../dist/index.js';

function makeSolidPng(color, w, h) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-test-img-'));
  const file = path.join(dir, 'img.png');
  try {
    execFileSync('/opt/homebrew/bin/ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=${w}x${h}`,
      '-frames:v',
      '1',
      file,
    ]);
    return fs.readFileSync(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function probeSize(buf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-probe-'));
  const file = path.join(dir, 'in.jpg');
  try {
    fs.writeFileSync(file, buf);
    const out = execFileSync('/opt/homebrew/bin/ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0',
      file,
    ]).toString('utf8').trim();
    const [w, h] = out.split(',').map(Number);
    return { w, h };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function samplePixelRgb(buf, x, y) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-pix-'));
  const file = path.join(dir, 'in.jpg');
  try {
    fs.writeFileSync(file, buf);
    const raw = execFileSync('/opt/homebrew/bin/ffmpeg', [
      '-v',
      'error',
      '-i',
      file,
      '-vf',
      `crop=1:1:${x}:${y}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ]);
    return [raw[0], raw[1], raw[2]];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('4K 3-Zone (4:3:3) Portrait Sheet stitching, splitting & H3 prompt rewriting', () => {
  it('shifts user reference tokens accurately when prepending generated anchors', () => {
    const raw = '保持图1人脸与发型，身穿图2米白衬衫，佩戴图片3金色腕表与<image4>耳坠';
    assert.equal(
      shiftImageReferenceTokens(raw, 1),
      '保持图2人脸与发型，身穿图3米白衬衫，佩戴图片4金色腕表与<image5>耳坠'
    );
    assert.equal(
      shiftImageReferenceTokens(raw, 2),
      '保持图3人脸与发型，身穿图4米白衬衫，佩戴图片5金色腕表与<image6>耳坠'
    );
  });

  it('detects v2_433 vs legacy_375 layout from asset metadata', () => {
    assert.equal(detectPortraitSheetLayout(undefined), 'v2_433');
    assert.equal(
      detectPortraitSheetLayout(JSON.stringify({ layoutVersion: 'v2_433', zones: { left: { width: 1536 } } })),
      'v2_433'
    );
    assert.equal(
      detectPortraitSheetLayout(
        JSON.stringify({ zones: { left: { width: 1440 }, center: { role: 'side_45_profile' } } })
      ),
      'legacy_375'
    );
  });

  it('plans optimal sheet expansion staying within V78 6-ref max budget', () => {
    // 1 character sheet + 1 scene -> all3 (4 total refs <= 6)
    assert.deepEqual(planPortraitSheetExpansion([true, false]), [
      { origIndex: 1, newIndices: [1, 2, 3], mode: 'all3' },
      { origIndex: 2, newIndices: [4], mode: 'passthrough' },
    ]);

    // 2 character sheets + 1 scene -> pair2 Golden Pair (5 total refs <= 6)
    assert.deepEqual(planPortraitSheetExpansion([true, true, false]), [
      { origIndex: 1, newIndices: [1, 2], mode: 'pair2' },
      { origIndex: 2, newIndices: [3, 4], mode: 'pair2' },
      { origIndex: 3, newIndices: [5], mode: 'passthrough' },
    ]);

    // 3 character sheets + 1 scene -> passthrough (4 refs <= 6, downscaled 1080p safe)
    assert.deepEqual(planPortraitSheetExpansion([true, true, true, false]), [
      { origIndex: 1, newIndices: [1], mode: 'passthrough' },
      { origIndex: 2, newIndices: [2], mode: 'passthrough' },
      { origIndex: 3, newIndices: [3], mode: 'passthrough' },
      { origIndex: 4, newIndices: [4], mode: 'passthrough' },
    ]);
  });

  it('rewrites zone-aware H3 prompts cleanly for expanded 4:3:3 3-zone and 2-zone slots', () => {
    const prompt = [
      'subject_definitions:',
      '<Subject 1>: Woman from <Picture 1>. LEFT ZONE of <Picture 1> chest-up; CENTER ZONE of <Picture 1> headless front; RIGHT ZONE of <Picture 1> full back.',
      '<Subject 2>: Office from <Picture 2>.',
      'retention_analysis:',
      '<Picture 1>: fully_preserved',
      '<Picture 2>: fully_preserved',
    ].join('\n');

    const planAll3 = planPortraitSheetExpansion([true, false]);
    const rewrittenAll3 = rewriteH3PromptForExpandedSheets(prompt, planAll3);
    assert.match(rewrittenAll3, /<Picture 1> \(front chest-up close-up\)/);
    assert.match(rewrittenAll3, /<Picture 2> \(full-body front, neck down\)/);
    assert.match(rewrittenAll3, /<Picture 3> \(full-body back\)/);
    assert.match(rewrittenAll3, /Office from <Picture 4>/);
    assert.match(
      rewrittenAll3,
      /<Picture 1>: fully_preserved\n<Picture 2>: fully_preserved\n<Picture 3>: fully_preserved\n<Picture 4>: fully_preserved/
    );

    const planPair2 = planPortraitSheetExpansion([true, true, false]);
    const rewrittenPair2 = rewriteH3PromptForExpandedSheets(prompt, planPair2);
    assert.match(rewrittenPair2, /<Picture 1> \(front chest-up close-up\)/);
    assert.match(rewrittenPair2, /<Picture 2> \(full-body front, neck down\)/);
    assert.match(rewrittenPair2, /<Picture 1> and <Picture 2> full back/);
  });

  it('stitches exact 3840x2160 4:3:3 (1536/1152/1152) 4K sheet and splits back into native panels via FFmpeg', async () => {
    // Distinct colors verify exact 4:3:3 boundary positions (x=0..1535 red, x=1536..2687 green, x=2688..3839 blue)
    const left = makeSolidPng('0xd03030', 1248, 1664);
    const center = makeSolidPng('0x30b030', 1080, 1920);
    const right = makeSolidPng('0x3050d0', 1080, 1920);

    const sheet = await stitchPortraitSheet4k({
      leftCloseup: left,
      centerFullFront: center,
      rightFullBack: right,
    });
    assert.deepEqual(probeSize(sheet), { w: 3840, h: 2160 });

    // Verify 4:3:3 boundaries: Left (0..1535), Center (1536..2687), Right (2688..3839)
    const [lr, lg, lb] = samplePixelRgb(sheet, 1520, 1080);
    assert.ok(lr > 170 && lg < 80 && lb < 80, `Expected left zone red at x=1520, got ${lr},${lg},${lb}`);
    const [cr1, cg1, cb1] = samplePixelRgb(sheet, 1550, 1080);
    assert.ok(cg1 > 140 && cr1 < 80 && cb1 < 80, `Expected center zone green at x=1550, got ${cr1},${cg1},${cb1}`);
    const [cr2, cg2, cb2] = samplePixelRgb(sheet, 2670, 1080);
    assert.ok(cg2 > 140 && cr2 < 80 && cb2 < 80, `Expected center zone green at x=2670, got ${cr2},${cg2},${cb2}`);
    const [rr, rg, rb] = samplePixelRgb(sheet, 2700, 1080);
    assert.ok(rb > 170 && rr < 80 && rg < 110, `Expected right zone blue at x=2700, got ${rr},${rg},${rb}`);

    const all3 = await splitPortraitSheet4kZones(sheet, 'all3');
    assert.equal(all3.length, 3);
    assert.equal(all3[0].role, 'chest_closeup');
    assert.equal(all3[1].role, 'full_body_front_headless');
    assert.equal(all3[2].role, 'full_body_back');
    assert.deepEqual(probeSize(all3[0].data), { w: 1216, h: 1712 });
    assert.deepEqual(probeSize(all3[1].data), { w: 1024, h: 1920 });
    assert.deepEqual(probeSize(all3[2].data), { w: 1024, h: 1920 });

    // Golden Pair (pair2) selects Left Chest-Up + Center Headless Full-Body Front
    const pair2 = await splitPortraitSheet4kZones(sheet, 'pair2');
    assert.equal(pair2.length, 2);
    assert.equal(pair2[0].role, 'chest_closeup');
    assert.equal(pair2[1].role, 'full_body_front_headless');
    assert.deepEqual(probeSize(pair2[0].data), { w: 1216, h: 1712 });
    assert.deepEqual(probeSize(pair2[1].data), { w: 1024, h: 1920 });

    const safe1080 = await splitPortraitSheet4kZones(sheet, 'downscale1080p');
    assert.equal(safe1080.length, 1);
    assert.deepEqual(probeSize(safe1080[0].data), { w: 1920, h: 1080 });

    // Legacy 37.5/31.25/31.25 layout split remains backward-compatible
    const legacyAll3 = await splitPortraitSheet4kZones(sheet, 'all3', { layout: 'legacy_375' });
    assert.equal(legacyAll3.length, 3);
    assert.equal(legacyAll3[1].role, 'side_45_profile');
    assert.deepEqual(probeSize(legacyAll3[0].data), { w: 1152, h: 1728 });
    assert.deepEqual(probeSize(legacyAll3[1].data), { w: 1080, h: 1920 });
    assert.deepEqual(probeSize(legacyAll3[2].data), { w: 1080, h: 1920 });
  });
});

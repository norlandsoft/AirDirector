import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  detectPortraitSheetLayout,
  extractPortraitSheetLeftZoneForTarget,
  measureStudioSubjectBounds,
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

/**
 * Generates a synthetic studio full-body figure on `#dcdcdc` backdrop spanning exact `[topY..bottomY]`
 * with high-contrast alternating bars in both the face region (top ~7% of body height) and the torso
 * region (middle of body) so tests can verify uniform height alignment AND selective face Gaussian blur.
 */
function makeSyntheticStudioFigurePng(w, h, topY, bottomY, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-test-fig-'));
  const file = path.join(dir, 'fig.png');
  const bodyH = bottomY - topY;
  const cx = Math.round(w * (options.centerXRatio ?? 0.5));
  const headH = Math.round(bodyH * 0.14);
  const headW = Math.round(bodyH * 0.09);
  const torsoW = Math.round(bodyH * 0.22);
  const legsW = Math.round(bodyH * 0.14);
  const torsoTop = topY + headH;
  const torsoH = Math.round(bodyH * 0.42);
  const legsTop = torsoTop + torsoH;
  const legsH = bottomY - legsTop;

  const draws = [
    // Head / face base silhouette
    `drawbox=x=${cx - Math.round(headW / 2)}:y=${topY}:w=${headW}:h=${headH}:color=0x303030:t=fill`,
    // Torso silhouette
    `drawbox=x=${cx - Math.round(torsoW / 2)}:y=${torsoTop}:w=${torsoW}:h=${torsoH}:color=0x222222:t=fill`,
    // Legs + shoes silhouette down to bottomY
    `drawbox=x=${cx - Math.round(legsW / 2)}:y=${legsTop}:w=${legsW}:h=${legsH}:color=0x3a3a3a:t=fill`,
  ];

  if (options.stripedFaceAndTorso) {
    // High-contrast vertical stripes inside the face region (should be blurred out!)
    const faceY = topY + Math.round(bodyH * 0.035);
    const faceH = Math.round(bodyH * 0.075);
    for (let sx = -32; sx <= 28; sx += 12) {
      draws.push(`drawbox=x=${cx + sx}:y=${faceY}:w=6:h=${faceH}:color=0xf8f8f8:t=fill`);
    }
    // High-contrast vertical stripes inside the torso region (must remain razor-sharp!)
    const stripeY = torsoTop + Math.round(torsoH * 0.25);
    const stripeH = Math.round(torsoH * 0.4);
    for (let sx = -60; sx <= 54; sx += 12) {
      draws.push(`drawbox=x=${cx + sx}:y=${stripeY}:w=6:h=${stripeH}:color=0xf8f8f8:t=fill`);
    }
  }

  try {
    execFileSync('/opt/homebrew/bin/ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=0xdcdcdc:s=${w}x${h}`,
      '-vf',
      draws.join(','),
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

function measureLumaRange(buf, x, y, w, h) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-rng-'));
  const file = path.join(dir, 'in.jpg');
  try {
    fs.writeFileSync(file, buf);
    const raw = execFileSync('/opt/homebrew/bin/ffmpeg', [
      '-v',
      'error',
      '-i',
      file,
      '-vf',
      `crop=${w}:${h}:${x}:${y}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      '-',
    ]);
    let min = 255;
    let max = 0;
    for (let i = 0; i < raw.length; i += 1) {
      const v = raw[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return max - min;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('4K 3-Zone (4:3:3) Portrait Sheet stitching, alignment, face blur, splitting & H3 rewriting', () => {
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
      '<Subject 1>: Woman from <Picture 1>. LEFT ZONE of <Picture 1> chest-up; CENTER ZONE of <Picture 1> masked front; RIGHT ZONE of <Picture 1> full back.',
      '<Subject 2>: Office from <Picture 2>.',
      'retention_analysis:',
      '<Picture 1>: fully_preserved',
      '<Picture 2>: fully_preserved',
    ].join('\n');

    const planAll3 = planPortraitSheetExpansion([true, false]);
    const rewrittenAll3 = rewriteH3PromptForExpandedSheets(prompt, planAll3);
    assert.match(rewrittenAll3, /<Picture 1> \(front chest-up close-up\)/);
    assert.match(rewrittenAll3, /<Picture 2> \(full-body front outfit, face masked\)/);
    assert.match(rewrittenAll3, /<Picture 3> \(full-body back\)/);
    assert.match(rewrittenAll3, /Office from <Picture 4>/);
    assert.match(
      rewrittenAll3,
      /<Picture 1>: fully_preserved\n<Picture 2>: fully_preserved\n<Picture 3>: fully_preserved\n<Picture 4>: fully_preserved/
    );

    const planPair2 = planPortraitSheetExpansion([true, true, false]);
    const rewrittenPair2 = rewriteH3PromptForExpandedSheets(prompt, planPair2);
    assert.match(rewrittenPair2, /<Picture 1> \(front chest-up close-up\)/);
    assert.match(rewrittenPair2, /<Picture 2> \(full-body front outfit, face masked\)/);
    assert.match(rewrittenPair2, /<Picture 1> and <Picture 2> full back/);

    // Regression test for real multi-character prompt where LLM writes bare `LEFT ZONE (0-40%)`,
    // `CENTER ZONE (40-70%, ...)`, `RIGHT ZONE (70-100%)` without repeating `of <Picture N>`:
    // all stale 3-zone / phantom RIGHT ZONE mentions must be eliminated to prevent character ghosting.
    const realTwoCharPrompt = [
      'subject_definitions:',
      '<Subject 1> is the living room from <Picture 1>.',
      '<Subject 2> is one continuous living woman from the 3-zone sheet <Picture 2>, discarding all divider lines and composite framing: her face and collar come from LEFT ZONE (0-40%); her outfit comes from CENTER ZONE (40-70%, ignoring the Gaussian face blur so her live face remains sharp); her back hair drape and rear silhouette come from RIGHT ZONE (70-100%).',
      '<Subject 3> is one continuous living woman from the 3-zone sheet <Picture 3>, discarding all divider lines and composite framing: her face comes from LEFT ZONE (0-40%); her dress comes from CENTER ZONE (40-70%); her back hair comes from RIGHT ZONE (70-100%).',
      'retention_analysis:',
      '<Picture 1>: fully_preserved',
      '<Picture 2>: fully_preserved',
      '<Picture 3>: fully_preserved',
    ].join('\n');
    const twoCharPlan = planPortraitSheetExpansion([false, true, true]);
    const rewrittenTwoChar = rewriteH3PromptForExpandedSheets(realTwoCharPrompt, twoCharPlan);
    assert.doesNotMatch(rewrittenTwoChar, /3-zone sheet/i);
    assert.doesNotMatch(rewrittenTwoChar, /LEFT ZONE|CENTER ZONE|RIGHT ZONE/i);
    assert.match(
      rewrittenTwoChar,
      /<Subject 2>.*<Picture 2> \(front chest-up close-up\).*<Picture 3> \(full-body front outfit, face masked\).*never duplicate or render background ghosts/
    );
    assert.match(
      rewrittenTwoChar,
      /<Subject 3>.*<Picture 4> \(front chest-up close-up\).*<Picture 5> \(full-body front outfit, face masked\)/
    );
    assert.match(
      rewrittenTwoChar,
      /remain naturally consistent with <Picture 2> and <Picture 3>/
    );
    assert.match(
      rewrittenTwoChar,
      /remain naturally consistent with <Picture 4> and <Picture 5>/
    );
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
    assert.equal(all3[1].role, 'full_body_front_masked');
    assert.equal(all3[2].role, 'full_body_back');
    assert.deepEqual(probeSize(all3[0].data), { w: 1216, h: 1712 });
    assert.deepEqual(probeSize(all3[1].data), { w: 1024, h: 1920 });
    assert.deepEqual(probeSize(all3[2].data), { w: 1024, h: 1920 });

    // Golden Pair (pair2) selects Left Chest-Up + Center Full-Body Front (face masked)
    const pair2 = await splitPortraitSheet4kZones(sheet, 'pair2');
    assert.equal(pair2.length, 2);
    assert.equal(pair2[0].role, 'chest_closeup');
    assert.equal(pair2[1].role, 'full_body_front_masked');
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

  it('aligns front & back full-body panels to uniform height and applies selective Gaussian blur mask to front face', async () => {
    const left = makeSolidPng('0xdcdcdc', 1248, 1664);
    // Front figure taller & higher (y=90..1830, h=1740), Back figure shorter & lower (y=360..1620, h=1260)
    const frontFig = makeSyntheticStudioFigurePng(1080, 1920, 90, 1830, {
      stripedFaceAndTorso: true,
    });
    const backFig = makeSyntheticStudioFigurePng(1080, 1920, 360, 1620, {
      centerXRatio: 0.56,
    });

    // Also verify per-row background sampling handles a strong vertical studio lighting gradient
    const gradDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-grad-fig-'));
    try {
      const gradFile = path.join(gradDir, 'grad_front.png');
      execFileSync('/opt/homebrew/bin/ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=0xdcdcdc:s=540x960',
        '-vf',
        "geq=r='clip(165+65*Y/H,0,255)':g='clip(165+65*Y/H,0,255)':b='clip(165+65*Y/H,0,255)',drawbox=x=210:y=80:w=120:h=810:color=0x303030:t=fill",
        '-frames:v',
        '1',
        gradFile,
      ]);
      const gradBounds = await measureStudioSubjectBounds(gradFile);
      assert.ok(gradBounds, 'Expected studio bounds to succeed even with strong vertical backdrop gradient');
      assert.ok(Math.abs(gradBounds.topY - 80) <= 12, `Expected topY ~80, got ${gradBounds.topY}`);
      assert.ok(Math.abs(gradBounds.bottomY - 890) <= 12, `Expected bottomY ~890, got ${gradBounds.bottomY}`);
    } finally {
      fs.rmSync(gradDir, { recursive: true, force: true });
    }

    const sheet = await stitchPortraitSheet4k({
      leftCloseup: left,
      centerFullFront: frontFig,
      rightFullBack: backFig,
    });
    assert.deepEqual(probeSize(sheet), { w: 3840, h: 2160 });

    // Split back into panels and verify BOTH front & back subjects now share uniform vertical bounds
    const panels = await splitPortraitSheet4kZones(sheet, 'all3');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-align-check-'));
    try {
      const centerFile = path.join(dir, 'center.jpg');
      const rightFile = path.join(dir, 'right.jpg');
      fs.writeFileSync(centerFile, panels[1].data);
      fs.writeFileSync(rightFile, panels[2].data);

      const centerBounds = await measureStudioSubjectBounds(centerFile);
      const rightBounds = await measureStudioSubjectBounds(rightFile);
      assert.ok(centerBounds, 'Expected center figure bounds');
      assert.ok(rightBounds, 'Expected right figure bounds');

      // Both head top and shoe bottom must align closely (originally differed by 270px and 210px!)
      assert.ok(
        Math.abs(centerBounds.topY - rightBounds.topY) <= 24,
        `Front topY (${centerBounds.topY}) and Back topY (${rightBounds.topY}) should match closely`
      );
      assert.ok(
        Math.abs(centerBounds.bottomY - rightBounds.bottomY) <= 24,
        `Front bottomY (${centerBounds.bottomY}) and Back bottomY (${rightBounds.bottomY}) should match closely`
      );
      // Both figures horizontally centered around 512px (1024 / 2)
      assert.ok(Math.abs(centerBounds.centerX - 512) <= 24);
      assert.ok(Math.abs(rightBounds.centerX - 512) <= 24);

      // Verify face region on Center panel (x=1536..2688, center x=2112, face y~240..320) is Gaussian blurred
      // while torso stripe region (y~620..920) stays high-contrast & crisp
      const faceRange = measureLumaRange(sheet, 2075, 240, 74, 80);
      const torsoRange = measureLumaRange(sheet, 2040, 660, 144, 140);
      assert.ok(
        faceRange < 60,
        `Expected Center face region to be heavily Gaussian blurred (low luma range), got ${faceRange}`
      );
      assert.ok(
        torsoRange > 160,
        `Expected Center torso outfit region to remain crisp & unblurred (high luma range), got ${torsoRange}`
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('extracts legacy 37.5% (1440x2160) left zone into exact 1536x2160 with studio padding and zero aspect distortion', async () => {
    // Create a 3840x2160 mock legacy 37.5% sheet with a centered 400x400 dark square inside the 1440x2160 left zone
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-leftpad-test-'));
    try {
      const sheetFile = path.join(dir, 'legacy.png');
      execFileSync('/opt/homebrew/bin/ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=0xc8c8c8:s=3840x2160',
        '-vf',
        'drawbox=x=520:y=880:w=400:h=400:color=0x101010:t=fill,drawbox=x=1440:y=0:w=2400:h=2160:color=0x2060a0:t=fill',
        '-frames:v',
        '1',
        sheetFile,
      ]);
      const padded = await extractPortraitSheetLeftZoneForTarget(
        fs.readFileSync(sheetFile),
        1536,
        2160,
        { layout: 'legacy_375' }
      );
      assert.deepEqual(probeSize(padded), { w: 1536, h: 2160 });

      // Write padded output and verify the 400x400 square stayed 1:1 (400px wide, 400px tall) and shifted +48px right
      const outFile = path.join(dir, 'padded.png');
      fs.writeFileSync(outFile, padded);
      const raw = execFileSync('/opt/homebrew/bin/ffmpeg', [
        '-v',
        'error',
        '-i',
        outFile,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ], { maxBuffer: 1536 * 2160 * 3 + 4096 });
      let minX = 1536;
      let maxX = -1;
      let minY = 2160;
      let maxY = -1;
      for (let y = 800; y < 1360; y += 2) {
        for (let x = 400; x < 1136; x += 2) {
          const idx = (y * 1536 + x) * 3;
          if (raw[idx] < 50 && raw[idx + 1] < 50 && raw[idx + 2] < 50) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      const boxW = maxX - minX + 1;
      const boxH = maxY - minY + 1;
      assert.ok(Math.abs(boxW - 400) <= 4, `Expected unstretched box width ~400, got ${boxW}`);
      assert.ok(Math.abs(boxH - 400) <= 4, `Expected unstretched box height ~400, got ${boxH}`);
      assert.ok(Math.abs(minX - (520 + 48)) <= 4, `Expected centered padding +48px (minX ~568), got ${minX}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

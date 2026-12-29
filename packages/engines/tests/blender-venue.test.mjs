import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  VENUE_3D_PRESETS,
  buildParametricVenueBpyScript,
  buildVenue3DAgentPrompt,
  runBlenderVenueStage,
} from '../dist/index.js';
import {
  extractBlenderPythonScript,
  is3DModelAsset,
  parseVenue3DMetadata,
} from '@airdirector/shared';

const BLENDER_CANDIDATES = [
  '/Applications/Blender.app/Contents/MacOS/Blender',
  '/opt/homebrew/bin/blender',
  '/usr/local/bin/blender',
];

const LOCAL_BLENDER = BLENDER_CANDIDATES.find((p) => fs.existsSync(p)) ?? null;

test('VENUE_3D_PRESETS covers apartment, office, villa, street, cafe, custom', () => {
  const ids = VENUE_3D_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ['apartment', 'office', 'villa', 'street', 'cafe', 'custom']);
});

test('buildParametricVenueBpyScript passes safety filter and contains GLB export contract', () => {
  for (const preset of VENUE_3D_PRESETS) {
    const code = buildParametricVenueBpyScript({
      preset: preset.id,
      styleMode: preset.defaultStyleMode,
      title: preset.defaultTitleZh,
    });
    const validated = extractBlenderPythonScript(code);
    assert.match(validated, /export_scene\.gltf/);
    assert.match(validated, /venue\.glb/);
    assert.match(validated, /venue_meta\.json/);
    assert.match(validated, /CAM_01_OVERVIEW/);
  }
});

test('buildVenue3DAgentPrompt includes camera count, reference hint, and safety rules', () => {
  const prompt = buildVenue3DAgentPrompt({
    preset: 'cafe',
    styleMode: 'cutaway',
    title: '转角咖啡馆',
    prompt: '温暖原木咖啡馆，含意式吧台与临街卡座',
    cameraCount: 6,
    hasReferenceImages: true,
    isZh: true,
  });
  assert.match(prompt, /转角咖啡馆/);
  assert.match(prompt, /6 台命名影视机位/);
  assert.match(prompt, /参考图对齐/);
  assert.match(prompt, /venue\.glb/);
});

test('is3DModelAsset & parseVenue3DMetadata identify and parse 3D venues cleanly', () => {
  assert.equal(is3DModelAsset('model/gltf-binary', 'venue_01.glb'), true);
  assert.equal(is3DModelAsset('application/octet-stream', 'scene.GLB'), true);
  assert.equal(is3DModelAsset('image/png', 'frame.png'), false);

  const parsed = parseVenue3DMetadata(
    JSON.stringify({
      kind: 'venue_3d',
      preset: 'office',
      prompt: 'Modern office',
      styleMode: 'cutaway',
      generatedBy: 'ai_blender',
      cameras: [
        {
          id: 'CAM_01',
          name: '鸟瞰总览',
          role: 'overview',
          lensMm: 35,
          position: [0, 10, 12],
          target: [0, 1, 0],
        },
      ],
    })
  );
  assert.ok(parsed);
  assert.equal(parsed.preset, 'office');
  assert.equal(parsed.cameras.length, 1);
  assert.equal(parsed.cameras[0]?.lensMm, 35);
  assert.equal(parseVenue3DMetadata('{}'), null);
});

test(
  'runBlenderVenueStage executes real headless Blender for all 6 venue presets (GLB + preview PNG + Y-up cameras)',
  { skip: !LOCAL_BLENDER },
  async () => {
    for (const preset of VENUE_3D_PRESETS) {
      const script = buildParametricVenueBpyScript({
        preset: preset.id,
        styleMode: preset.defaultStyleMode,
        title: preset.defaultTitleZh,
      });
      const result = await runBlenderVenueStage({
        blenderBin: LOCAL_BLENDER,
        pythonCode: script,
        timeoutMs: 90_000,
      });

      // Verify valid binary glTF 2.0 header ("glTF")
      assert.ok(result.glbBuffer.length > 4096, `${preset.id} glb should be non-trivial`);
      assert.equal(
        result.glbBuffer.subarray(0, 4).toString('ascii'),
        'glTF',
        `${preset.id} must have valid glTF binary magic header`
      );

      // Verify studio preview PNG magic bytes
      assert.ok(result.previewPngBuffer && result.previewPngBuffer.length > 4096);
      assert.equal(result.previewPngBuffer[0], 0x89);
      assert.equal(result.previewPngBuffer.subarray(1, 4).toString('ascii'), 'PNG');

      // Verify reusable .blend file
      assert.ok(result.blendBuffer && result.blendBuffer.length > 4096);

      // Verify cameras with valid Y-up coordinates (overview camera elevated above floor)
      assert.ok(result.cameras.length >= 6, `${preset.id} should produce 6 cameras`);
      const overview = result.cameras.find((c) => c.id === 'CAM_01_OVERVIEW');
      assert.ok(overview, `${preset.id} missing CAM_01_OVERVIEW`);
      assert.ok(overview.position[1] > 5, `${preset.id} overview camera Y-up height must be > 5m`);
    }
  }
);

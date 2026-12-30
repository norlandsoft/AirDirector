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
  assert.match(prompt, /布置 6 台机位/);
  assert.match(prompt, /ad_arch_kit/);
  assert.match(prompt, /严禁扩大范围/);
  assert.match(prompt, /finalize_venue/);

  // When reference images are attached with empty prompt, never leak preset's multi-room sample description
  const refOnlyPrompt = buildVenue3DAgentPrompt({
    preset: 'apartment',
    styleMode: 'cutaway',
    title: '客厅参考',
    prompt: '',
    cameraCount: 6,
    hasReferenceImages: true,
    isZh: true,
  });
  assert.doesNotMatch(refOnlyPrompt, /三室一厅/);
  assert.doesNotMatch(refOnlyPrompt, /抽油烟机/);
  assert.match(refOnlyPrompt, /仅根据附带的参考图/);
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

test(
  'runBlenderVenueStage supports ad_arch_kit sculpted solid-color furniture and spacious film-set export',
  { skip: !LOCAL_BLENDER },
  async () => {
    const aiStyleScript = `
import bpy
import math
from ad_arch_kit import *

reset_scene("cutaway")

oak = mat_wood_oak()
plaster = mat_plaster()
sofa_fab = mat_fabric((0.52, 0.64, 0.73, 1.0))
curtain_fab = mat_fabric((0.86, 0.85, 0.82, 1.0))

# Spacious 16m x 12m solid-color sculpted film-set (also verifies 2D tuple & alias resilience)
add_plank_floor("Floor_Main", (0.0, 0.0), (16.0, 12.0), oak, accent_count=16)
add_wall_with_baseboard("Wall_Back", (-8.0, 6.0, 0.0), (8.0, 6.0, 0.0), height=2.9, wall_mat=plaster, baseboard_mat=oak)
add_wall_with_baseboard("Wall_Left", (-8.0, -6.0), (-8.0, 6.0), height=2.9, wall_mat=plaster, baseboard_mat=oak)
add_window_frame("Win_Back", (-2.0, 5.95, 1.65), (3.2, 0.20, 1.80), curtain_mat=curtain_fab)
add_door_frame("Door_Side", (-7.95, -2.5), rot_z=90.0, open_angle_deg=35.0)
add_rug("Rug", (-2.5, 1.5), size=(4.6, 3.4))
add_sofa("MainSofa", (-2.5, 2.8), width=2.8, depth=1.02, rot_z_deg=0.0, fabric_mat=(0.52, 0.64, 0.73))
add_armchair("LoungeChair", (-4.8, 1.4), rot_z_deg=80.0)
add_coffee_table("CoffeeTable", (-2.5, 1.2, 0.0), width=1.45, depth=0.82)
add_tv_console("TVConsole", (-2.5, -0.6, 0.0), width=2.2)
add_dining_set("Dining", (3.2, 0.5, 0.0), seats=4)
add_kitchen_run("Kitchen", (4.5, 5.4, 0.0), length=3.6)
add_bed("MasterBed", (-4.5, -3.6, 0.0))
add_wardrobe("Wardrobe", (-1.0, -5.2, 0.0), width=2.2)
add_desk_setup("StudyDesk", (4.8, -3.8, 0.0), width=1.6)
add_bookshelf("Bookshelf", (-7.6, 2.0, 0.0), w=2.0, h=2.1, rot_z=90.0)
add_floor_lamp("FloorLamp", (-0.4, 2.9, 0.0))
add_pendant_lamp("DiningPendant", (3.2, 0.5, 2.15))
add_plant("Plant", (-6.2, 4.5, 0.0), height=1.7)
add_wall_art("Art", (-2.5, 5.86, 1.75), w=1.5, h=0.95)

add_cinema_camera("CAM_01_OVERVIEW", "宽敞鸟瞰 (35mm)", "overview", (0.0, -18.5, 14.5), (0.0, 0.5, 1.0), 35)
add_cinema_camera("CAM_02_WIDE", "客厅主景 (24mm)", "wide", (2.5, -2.5, 1.58), (-2.5, 2.0, 1.0), 24)
finalize_venue((16.0, 12.0, 2.9))
`;
    const validated = extractBlenderPythonScript(aiStyleScript);
    const result = await runBlenderVenueStage({
      blenderBin: LOCAL_BLENDER,
      pythonCode: validated,
      timeoutMs: 90_000,
    });

    assert.equal(result.glbBuffer.subarray(0, 4).toString('ascii'), 'glTF');
    // High-detail sculpted subsurf/beveled solid-color meshes produce a rich geometry GLB
    assert.ok(result.glbBuffer.length > 100_000, `expected sculpted GLB > 100KB, got ${result.glbBuffer.length}`);
    assert.ok(result.previewPngBuffer && result.previewPngBuffer.length > 4096);
    assert.equal(result.cameras.length, 2);
    assert.deepEqual(result.dimensionsMeters, [16, 12, 2.9]);
  }
);

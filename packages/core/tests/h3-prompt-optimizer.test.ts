import { describe, expect, it } from 'vitest';
import {
  analyzeShotReferences,
  buildH3OptimizationInstruction,
  collectOptimizationReferenceFiles,
  detectPortraitSheet3Zone,
  detectTurnaroundSheet,
  validateH3PromptStructure,
} from '../../../apps/desktop/src/renderer/src/views/shot-editor/h3PromptOptimizer';

describe('H3 prompt optimizer & reference pre-flight diagnostics', () => {
  const refChar = {
    assetId: 'pa-char',
    source: 'local' as const,
    sha256: 'sha_char_0001',
    title: '图生图 4K · 写实影视角色三视图定妆照，16:9横向三等分',
    relPath: '01_brief/assets/makeup/char_3view.jpg',
    role: 'character' as const,
  };
  const refScene = {
    assetId: 'pa-scene',
    source: 'local' as const,
    sha256: 'sha_scene_0002',
    title: '客厅',
    relPath: '01_brief/assets/blank_scenes/living.jpg',
    role: 'scene' as const,
  };
  const projectAssets = [
    {
      id: 'pa-char',
      source: 'local' as const,
      sha256: 'sha_char_0001',
      category: 'makeup' as const,
      globalCategory: null,
      title: refChar.title,
      fileName: 'char_3view.jpg',
      relPath: refChar.relPath,
      fileSizeBytes: 380000,
      mimeType: 'image/jpeg',
      metadataJson: JSON.stringify({
        width: 3840,
        height: 2160,
        aspectRatio: '16:9',
        prompt: '写实影视角色三视图定妆照',
      }),
      integrityState: 'ok' as const,
      tags: ['三视图'],
      shotId: null,
      linkId: null,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'pa-scene',
      source: 'local' as const,
      sha256: 'sha_scene_0002',
      category: 'blank_scenes' as const,
      globalCategory: null,
      title: '客厅',
      fileName: 'living.jpg',
      relPath: refScene.relPath,
      fileSizeBytes: 400000,
      mimeType: 'image/jpeg',
      metadataJson: JSON.stringify({
        width: 3840,
        height: 2160,
        aspectRatio: '16:9',
        prompt: '温暖午后阳光现代客厅',
      }),
      integrityState: 'ok' as const,
      tags: ['暖光'],
      shotId: null,
      linkId: null,
      createdAt: '',
      updatedAt: '',
    },
  ];

  it('detects multi-view turnaround sheets and produces pre-flight reference diagnostics', () => {
    expect(detectTurnaroundSheet(refChar, projectAssets[0])).toBe(true);
    expect(detectTurnaroundSheet(refScene, projectAssets[1])).toBe(false);

    const diagnostics = analyzeShotReferences({
      shootMode: 'ingredients',
      referenceAssets: [refChar, refScene],
      projectAssets,
      chapterContinuityNote: '太平洋西北冬季 5600K 铅灰阴冷自然光',
    });

    expect(diagnostics.map((d) => d.code)).toContain('turnaround-sheet');
    expect(diagnostics.map((d) => d.code)).toContain('scene-lighting-lock');

    const sevenRefs = Array.from({ length: 7 }, (_, i) => ({
      ...refScene,
      assetId: `pa-${i}`,
      sha256: `sha_${i}`,
      relPath: `01_brief/assets/blank_scenes/s_${i}.jpg`,
    }));
    const heavyDiags = analyzeShotReferences({
      shootMode: 'ingredients',
      referenceAssets: sevenRefs,
      projectAssets: [],
    });
    expect(heavyDiags.map((d) => d.code)).toContain('many-refs-downgrade');

    // Single close-up character portrait triggers warning; Golden Pair (close-up + full-body) clears it
    const refCloseup = {
      assetId: 'pa-cu',
      source: 'local' as const,
      sha256: 'sha_cu_001',
      title: '女主 · 正面面部特写',
      relPath: '01_brief/assets/makeup/cu.jpg',
      role: 'character' as const,
    };
    const refFull = {
      assetId: 'pa-full',
      source: 'local' as const,
      sha256: 'sha_full_002',
      title: '女主 · 正面全身照',
      relPath: '01_brief/assets/makeup/full.jpg',
      role: 'character' as const,
    };
    const cuOnlyDiags = analyzeShotReferences({
      shootMode: 'ingredients',
      referenceAssets: [refCloseup, refScene],
      projectAssets: [],
    });
    expect(cuOnlyDiags.map((d) => d.code)).toContain('closeup-only-character');

    const goldenPairDiags = analyzeShotReferences({
      shootMode: 'ingredients',
      referenceAssets: [refCloseup, refFull, refScene],
      projectAssets: [],
    });
    expect(goldenPairDiags.map((d) => d.code)).not.toContain('closeup-only-character');

    // 4K 3-Zone casting sheet is recognized positively without triggering turnaround or closeup-only warnings
    const ref3Zone = {
      assetId: 'pa-3zone',
      source: 'local' as const,
      sha256: 'sha_3zone_001',
      title: '女主 · 4K三区定妆母版',
      relPath: '01_brief/assets/makeup/portrait_3zone_4k.jpg',
      role: 'character' as const,
    };
    const proj3Zone = {
      ...projectAssets[0],
      id: 'pa-3zone',
      sha256: 'sha_3zone_001',
      title: ref3Zone.title,
      tags: ['定妆母版', '三区4k定妆卡'],
      metadataJson: JSON.stringify({ sheetType: 'portrait_3zone_4k', width: 3840, height: 2160 }),
    };
    expect(detectPortraitSheet3Zone(ref3Zone, proj3Zone)).toBe(true);
    expect(detectTurnaroundSheet(ref3Zone, proj3Zone)).toBe(false);
    const sheetDiags = analyzeShotReferences({
      shootMode: 'ingredients',
      referenceAssets: [ref3Zone, refScene],
      projectAssets: [proj3Zone, projectAssets[1]],
    });
    expect(sheetDiags.map((d) => d.code)).not.toContain('turnaround-sheet');
    expect(sheetDiags.map((d) => d.code)).not.toContain('closeup-only-character');

    const sheetInstruction = buildH3OptimizationInstruction({
      project: null,
      chapter: null,
      shot: {
        id: 's004',
        chapterId: 'sc01',
        shotNo: 4,
        title: '三区定妆测试',
        status: 'pending',
        approvedTakeId: null,
        inMs: 0,
        outMs: null,
        asrStartMs: null,
        asrEndMs: null,
        failStreak: 0,
        sortOrder: 4,
        updatedAt: '',
      },
      prevShot: null,
      nextShot: null,
      scriptExcerpt: '',
      title: '三区定妆测试',
      draftPrompt: '@{{sha_3zone_001|图片1}}走在@{{sha_scene_0002|图片2}}客厅里',
      durationSec: 5,
      shootMode: 'ingredients',
      referenceAssets: [ref3Zone, refScene],
      projectAssets: [proj3Zone, projectAssets[1]],
      startFrameRelPath: null,
      endFrameRelPath: null,
      isZh: true,
    });
    expect(sheetInstruction).toContain('STRICT 3-ZONE 4K CHARACTER SHEET MAPPING');
    expect(sheetInstruction).toContain('4:3:3');
    expect(sheetInstruction).toContain('LEFT ZONE of <Picture 1> (0-40%, Front Chest-Up Close-Up)');
    expect(sheetInstruction).toContain('CENTER ZONE of <Picture 1> (40-70%, Full-Body Front with Blurred Face Mask)');
    expect(sheetInstruction).toContain('RIGHT ZONE of <Picture 1> (70-100%, Full-Body Back)');
  });

  it('collects ordered referenceFiles for both ingredients and frames modes', () => {
    const ingFiles = collectOptimizationReferenceFiles({
      shootMode: 'ingredients',
      referenceAssets: [refChar, refScene],
      startFrameRelPath: null,
      endFrameRelPath: null,
    });
    expect(ingFiles).toEqual([
      { label: '<Picture 1> (character)', scope: 'project', relPath: refChar.relPath },
      { label: '<Picture 2> (scene)', scope: 'project', relPath: refScene.relPath },
    ]);

    const frameFiles = collectOptimizationReferenceFiles({
      shootMode: 'frames',
      referenceAssets: [],
      startFrameRelPath: '01_brief/assets/blank_scenes/start.jpg',
      startFrameSource: 'local',
      endFrameRelPath: 'locations/end.jpg',
      endFrameSource: 'global_link',
    });
    expect(frameFiles).toEqual([
      {
        label: '<Picture 1> (Start Frame)',
        scope: 'project',
        relPath: '01_brief/assets/blank_scenes/start.jpg',
      },
      {
        label: '<Picture 2> (End Frame)',
        scope: 'global',
        relPath: 'locations/end.jpg',
      },
    ]);
  });

  it('embeds visual-grounding, turnaround cleanup, empty-hand guardrails, pacing, and N/A music for dialogue shots', () => {
    const instruction = buildH3OptimizationInstruction({
      project: null,
      chapter: null,
      shot: {
        id: 's003',
        chapterId: 'sc01',
        shotNo: 3,
        title: '测试镜头',
        status: 'pending',
        approvedTakeId: null,
        inMs: 0,
        outMs: null,
        asrStartMs: null,
        asrEndMs: null,
        failStreak: 0,
        sortOrder: 3,
        updatedAt: '',
      },
      prevShot: null,
      nextShot: null,
      scriptExcerpt: '',
      title: '测试镜头',
      draftPrompt: '@{{sha_char_0001|图片1}}女子站在@{{sha_scene_0002|图片2}}沙发前，轻声说：“请坐”。',
      durationSec: 8,
      shootMode: 'ingredients',
      referenceAssets: [refChar, refScene],
      projectAssets,
      startFrameRelPath: null,
      endFrameRelPath: null,
      extraDirection: '更靠左侧蓝抱枕坐下，保持客厅原有暖光',
      isZh: true,
    });

    expect(instruction).toContain('INSPECT EVERY ATTACHED IMAGE BEFORE WRITING');
    expect(instruction).toContain('MULTI-VIEW TURNAROUND SHEET');
    expect(instruction).toContain('natural five-fingered hands');
    expect(instruction).toContain('Do NOT emphasize hand quality');
    expect(instruction).toContain('smooth, gradual highlight-to-shadow tonal roll-off');
    expect(instruction).toContain('naturally separated fine individual strands');
    expect(instruction).toContain('Output `N/A`');
    expect(instruction).toContain('温暖午后阳光现代客厅');
    expect(instruction).toContain('更靠左侧蓝抱枕坐下，保持客厅原有暖光');
    expect(instruction).toContain('final 2.0s');
  });

  it('validates out-of-range Picture tags and unexpected dialogue in silent shots', () => {
    const res = validateH3PromptStructure(
      [
        'subject_definitions:',
        '<Subject 1> from <Picture 1> and <Picture 3>.',
        'summary:',
        '[reference generation] test',
        'retention_analysis:',
        '<Picture 1>: fully_preserved',
        'detailed_description:',
        '0.00-1.00s: <d>[中文] 请坐</d>',
        'overall_soundscape:',
        'Warm indoor room tone.',
        'non_diegetic_music:',
        'N/A',
      ].join('\n'),
      'ingredients',
      { boundImageCount: 2, expectDialogue: false }
    );

    expect(res.ok).toBe(false);
    expect(res.missingSections).toEqual([]);
    expect(res.hasTimeline).toBe(true);
    expect(res.outOfRangePictureTags).toEqual([3]);
    expect(res.unexpectedDialogueInSilentShot).toBe(true);
  });
});

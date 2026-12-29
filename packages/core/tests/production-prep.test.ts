import { describe, expect, it } from 'vitest';
import {
  computeAutoBindPlan,
  extractProductionAssetNeeds,
  matchProductionAssetNeeds,
  planShotCamerasAndBlocking,
  type ChapterRecord,
  type GlobalAssetRecord,
  type ProjectAssetRecord,
  type SceneBlenderCameraPlate,
  type ShotRecord,
} from '@airdirector/shared';

function makeProjectAsset(overrides: Partial<ProjectAssetRecord>): ProjectAssetRecord {
  return {
    id: 'pa_1',
    source: 'local',
    sha256: 'a'.repeat(64),
    category: 'makeup',
    globalCategory: 'characters',
    title: '林夏 定妆照',
    fileName: 'linxia.png',
    relPath: '01_brief/assets/linxia.png',
    fileSizeBytes: 1024,
    mimeType: 'image/png',
    metadataJson: '{}',
    integrityState: 'ok',
    tags: ['林夏'],
    shotId: null,
    linkId: null,
    createdAt: '2026-12-29T00:00:00Z',
    updatedAt: '2026-12-29T00:00:00Z',
    ...overrides,
  };
}

function makeGlobalAsset(overrides: Partial<GlobalAssetRecord>): GlobalAssetRecord {
  return {
    sha256: 'b'.repeat(64),
    category: 'characters',
    title: '沈舟',
    fileName: 'shenzhou.png',
    relPath: 'characters/shenzhou.png',
    fileSizeBytes: 2048,
    mimeType: 'image/png',
    metadataJson: '{}',
    integrityState: 'ok',
    tags: ['沈舟'],
    projectRefs: [],
    createdAt: '2026-12-29T00:00:00Z',
    updatedAt: '2026-12-29T00:00:00Z',
    ...overrides,
  };
}

function makeChapter(overrides: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    id: 'ch_1',
    code: 'SC01',
    title: '停电后的书房对峙',
    continuityNote: '暴雨夜冷蓝霓虹',
    sortOrder: 0,
    cacheStatus: 'reencode',
    cacheRelPath: null,
    cacheHash: null,
    updatedAt: '2026-12-29T00:00:00Z',
    ...overrides,
  };
}

function makeShot(overrides: Partial<ShotRecord> = {}): ShotRecord {
  return {
    id: 'sh_1',
    chapterId: 'ch_1',
    shotNo: 1,
    title: '书房全景',
    status: 'gap',
    approvedTakeId: null,
    inMs: 0,
    outMs: null,
    asrStartMs: null,
    asrEndMs: null,
    failStreak: 0,
    sortOrder: 0,
    updatedAt: '2026-12-29T00:00:00Z',
    brief: {
      framing: 'WS',
      characterNames: ['林夏', '沈舟'],
      locationName: '林夏公寓 · 书房',
      propNote: '牛皮纸袋',
      prompt: '沈舟推门走进停电的书房，林夏按住桌上的牛皮纸袋。',
    },
    ...overrides,
  };
}

describe('production-prep: asset extraction, matching, auto-binding & 180-deg camera planning', () => {
  it('extracts deduplicated characters, locations, props from ADSP script + shots and classifies readiness', () => {
    const adspScript = [
      '## SC01 停电后的书房对峙',
      '- 内外景：内',
      '- 场地：林夏公寓',
      '- 位置：书房靠窗长桌前',
      '- 时段：夜',
      '- 光影天气：暴雨夜，窗外冷蓝霓虹',
      '- 人物：林夏、沈舟',
      '- 道具：牛皮纸袋',
      '',
      '[画面] 窗外霓虹冷光穿过雨痕打在书桌上。',
      '[对白] 旁白[V.O.]：雨越下越大。',
    ].join('\n');

    const needs = extractProductionAssetNeeds({
      scriptTexts: [{ code: 'CH01', title: '第一章', scriptText: adspScript }],
      chapters: [makeChapter()],
      shots: [makeShot()],
      bible: {
        charactersNote: '林夏：26岁女性，黑色短发，米白风衣',
        styleNotes: '35mm 胶片冷暖对比',
      },
      preset: 'film',
    });

    // Should exclude placeholder "旁白"
    expect(needs.map((n) => `${n.kind}:${n.name}`)).toEqual([
      'character:林夏',
      'character:沈舟',
      'location:林夏公寓',
      'prop:牛皮纸袋',
    ]);
    expect(needs[0]?.suggestedPrompt).toContain('26岁女性');
    expect(needs[2]?.suggestedPrompt).toContain('暴雨夜');

    const summary = matchProductionAssetNeeds(
      needs,
      [makeProjectAsset({ title: '林夏 定妆照', tags: ['林夏'], category: 'makeup' })],
      [makeGlobalAsset({ title: '沈舟', category: 'characters' })]
    );

    expect(summary.total).toBe(4);
    expect(summary.readyCount).toBe(1);
    expect(summary.globalAvailableCount).toBe(1);
    expect(summary.missingCount).toBe(2);
    expect(summary.items.find((i) => i.name === '林夏')?.status).toBe('ready');
    expect(summary.items.find((i) => i.name === '沈舟')?.status).toBe('global_available');
    expect(summary.items.find((i) => i.name === '林夏公寓')?.status).toBe('missing');
  });

  it('computes idempotent auto-bind plan for chapters and shots without duplicate sha256', () => {
    const linxia = makeProjectAsset({
      id: 'pa_linxia',
      sha256: '1'.repeat(64),
      category: 'makeup',
      title: '林夏',
      tags: ['林夏'],
    });
    const apt = makeProjectAsset({
      id: 'pa_apt',
      sha256: '2'.repeat(64),
      category: 'blank_scenes',
      title: '林夏公寓 空景母图',
      tags: ['林夏公寓'],
    });

    const chapter = makeChapter();
    const shot = makeShot({
      brief: {
        characterNames: ['林夏'],
        locationName: '林夏公寓 · 书房',
        referenceAssets: [
          {
            assetId: linxia.id,
            source: 'local',
            sha256: linxia.sha256,
            title: linxia.title,
            relPath: linxia.relPath,
            role: 'character',
          },
        ],
      },
    });

    const plan = computeAutoBindPlan({
      chapters: [chapter],
      shots: [shot],
      projectAssets: [linxia, apt],
    });

    expect(plan.chapterUpdates).toHaveLength(1);
    expect(plan.chapterUpdates[0]?.defaultReferences.map((r) => r.sha256)).toEqual([
      linxia.sha256,
      apt.sha256,
    ]);
    // Shot already had linxia, so only apt should be added
    expect(plan.shotUpdates).toHaveLength(1);
    expect(plan.shotUpdates[0]?.addedCount).toBe(1);
    expect(plan.shotUpdates[0]?.referenceAssets.map((r) => r.sha256)).toEqual([
      linxia.sha256,
      apt.sha256,
    ]);
  });

  it('assigns 180-deg axis cameras, start_end vs start_only routes, and inheritPrevFrame chaining', () => {
    const cameras: SceneBlenderCameraPlate[] = [
      { id: 'CAM_01_WIDE', label: '主全景 (28mm)', lensMm: '28mm', role: 'master_wide', clayRelPath: null, claySha256: null, photorealRelPath: null, photorealSha256: null, photorealAssetId: null, updatedAt: '' },
      { id: 'CAM_03_OTS_A', label: '过肩A (50mm)', lensMm: '50mm', role: 'ots', clayRelPath: null, claySha256: null, photorealRelPath: null, photorealSha256: null, photorealAssetId: null, updatedAt: '' },
      { id: 'CAM_04_OTS_B', label: '过肩反打B (50mm)', lensMm: '50mm', role: 'reverse', clayRelPath: null, claySha256: null, photorealRelPath: null, photorealSha256: null, photorealAssetId: null, updatedAt: '' },
      { id: 'CAM_05_CU_A', label: '特写A (85mm)', lensMm: '85mm', role: 'closeup', clayRelPath: null, claySha256: null, photorealRelPath: null, photorealSha256: null, photorealAssetId: null, updatedAt: '' },
      { id: 'CAM_06_CU_B', label: '特写B (85mm)', lensMm: '85mm', role: 'closeup', clayRelPath: null, claySha256: null, photorealRelPath: null, photorealSha256: null, photorealAssetId: null, updatedAt: '' },
    ];

    const shots: ShotRecord[] = [
      makeShot({
        id: 's1',
        shotNo: 1,
        sortOrder: 0,
        brief: { framing: 'WS', characterNames: ['林夏', '沈舟'], prompt: '沈舟推门走进书房。' },
      }),
      makeShot({
        id: 's2',
        shotNo: 2,
        sortOrder: 1,
        brief: { framing: 'OTS', characterNames: ['林夏'], prompt: '林夏冷冷注视对方，低声开口。' },
      }),
      makeShot({
        id: 's3',
        shotNo: 3,
        sortOrder: 2,
        brief: { framing: 'OTS', characterNames: ['沈舟'], prompt: '沈舟压低声音质问。' },
      }),
      makeShot({
        id: 's4',
        shotNo: 4,
        sortOrder: 3,
        brief: { framing: 'CU', characterNames: ['林夏'], prompt: '林夏缓缓抬头看向镜头。' },
      }),
      makeShot({
        id: 's5',
        shotNo: 5,
        sortOrder: 4,
        brief: { framing: 'CU', characterNames: ['林夏'], prompt: '林夏嘴角微动，眼神坚定。' },
      }),
    ];

    const planned = planShotCamerasAndBlocking({ shots, cameras });
    expect(planned[0]?.cameraPlateId).toBe('CAM_01_WIDE');
    expect(planned[0]?.frameRoute).toBe('start_end'); // "推门走进"
    expect(planned[0]?.inheritPrevFrame).toBe(false);

    expect(planned[1]?.cameraPlateId).toBe('CAM_03_OTS_A'); // Speaker A
    expect(planned[1]?.frameRoute).toBe('start_only');

    expect(planned[2]?.cameraPlateId).toBe('CAM_04_OTS_B'); // Speaker B reverse
    expect(planned[2]?.frameRoute).toBe('start_only');

    expect(planned[3]?.cameraPlateId).toBe('CAM_05_CU_A');
    expect(planned[4]?.cameraPlateId).toBe('CAM_05_CU_A');
    expect(planned[4]?.inheritPrevFrame).toBe(true); // Same camera consecutive shot
  });
});

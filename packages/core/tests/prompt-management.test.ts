import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_ADAPTERS,
  DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_NEGATIVE_PROMPT,
  DEFAULT_VIDEO_TYPE_GUIDANCE,
  DRAMA_DERIVE_VIEW_IDS,
  PORTRAIT_SHEET_4K_SPEC,
  PORTRAIT_VIEW_PRESETS,
  PORTRAIT_VIEW_PRESET_IDS,
  PROMPT_WORK_ITEM_CATALOG,
  PROMPT_WORK_ITEM_GROUPS,
  PROMPT_WORK_ITEM_IDS,
  buildBeatSketchRenderPrompt,
  buildShotStagingDraftPrompt,
  buildVenue3DAgentPrompt,
  buildVenue3DRepairPrompt,
  countPromptCustomizations,
  findMissingTemplateVariables,
  isCharacterPortraitCategory,
  makePromptOverrideKey,
  parseChapterStorylineOutput,
  parsePromptTemplateSettings,
  renderPromptTemplate,
  resolvePromptTemplate,
} from '@airdirector/shared';
import { SettingsDB } from '../src/settings-db.js';
import {
  buildPortraitDirectPrompt,
  buildPortraitReferenceSynthesisInstruction,
  buildPortraitSheetPanelPrompts,
  buildPortraitTextOptimizeInstruction,
  buildReferenceSynthesisInstruction,
  buildTextOptimizeInstruction,
  mergeNegativePrompts,
  scopePromptForPortraitPanel,
} from '../../../apps/desktop/src/renderer/src/views/asset-pool/assetPromptOptimizer';
import { buildH3OptimizationInstruction } from '../../../apps/desktop/src/renderer/src/views/shot-editor/h3PromptOptimizer';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-prompts-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Unified Prompt Management registry, resolution & persistence', () => {
  it('registers all 23 active work items grouped by workflow stage in exact production order', () => {
    expect(PROMPT_WORK_ITEM_GROUPS).toEqual(['script', 'asset', 'storyboard', 'video']);
    expect(PROMPT_WORK_ITEM_IDS.length).toBe(23);

    // Verify contiguous stage grouping order (script -> asset -> storyboard -> video)
    const stageIndices = PROMPT_WORK_ITEM_IDS.map((id) =>
      PROMPT_WORK_ITEM_GROUPS.indexOf(PROMPT_WORK_ITEM_CATALOG[id].group)
    );
    for (let i = 1; i < stageIndices.length; i += 1) {
      expect(stageIndices[i]).toBeGreaterThanOrEqual(stageIndices[i - 1]!);
    }

    // Verify exact per-stage counts & retired items are cleaned up
    const countsByGroup = Object.fromEntries(
      PROMPT_WORK_ITEM_GROUPS.map((g) => [
        g,
        PROMPT_WORK_ITEM_IDS.filter((id) => PROMPT_WORK_ITEM_CATALOG[id].group === g).length,
      ])
    );
    expect(countsByGroup).toEqual({
      script: 9,
      asset: 8,
      storyboard: 4,
      video: 2,
    });
    expect(PROMPT_WORK_ITEM_IDS as readonly string[]).not.toContain('script_extract_visual_plan');
    expect(PROMPT_WORK_ITEM_IDS as readonly string[]).not.toContain('asset_scene_sketch');
    expect(PROMPT_WORK_ITEM_IDS as readonly string[]).not.toContain('asset_character_clay');
    expect(PROMPT_WORK_ITEM_IDS as readonly string[]).not.toContain('asset_concept_derive');
    expect(PROMPT_WORK_ITEM_IDS as readonly string[]).not.toContain('storyboard_beat_blender_clay');

    // Verify newly registered active features are present
    expect(PROMPT_WORK_ITEM_IDS).toContain('asset_venue3d_generate');
    expect(PROMPT_WORK_ITEM_IDS).toContain('asset_venue3d_repair');
    expect(PROMPT_WORK_ITEM_IDS).toContain('storyboard_beat_sketch_render');
    expect(PROMPT_WORK_ITEM_IDS).toContain('storyboard_shot_frame_draft');

    for (const id of PROMPT_WORK_ITEM_IDS) {
      const def = PROMPT_WORK_ITEM_CATALOG[id];
      expect(def.id).toBe(id);
      expect(def.titleZh.trim().length).toBeGreaterThan(2);
      expect(def.descZh.trim().length).toBeGreaterThan(10);
      expect(def.targetModelZh.trim().length).toBeGreaterThan(2);
      expect(def.defaultTemplate.trim().length).toBeGreaterThan(20);
      expect(findMissingTemplateVariables(id, def.defaultTemplate)).toEqual([]);
    }

    // Ensure general asset prompts target Tela MiniMax-H3-Image rather than legacy Qwen-Image 2.1
    expect(PROMPT_WORK_ITEM_CATALOG.asset_text_optimize.defaultTemplate).toContain('MiniMax-H3-Image');
    expect(PROMPT_WORK_ITEM_CATALOG.asset_text_optimize.defaultTemplate).not.toContain('Qwen-Image');
    expect(PROMPT_WORK_ITEM_CATALOG.asset_ref_synthesis.defaultTemplate).toContain('MiniMax-H3-Image');
    expect(PROMPT_WORK_ITEM_CATALOG.asset_ref_synthesis.defaultTemplate).not.toContain('Qwen-Image');
  });

  it('gracefully drops retired workItemId overrides when loading persisted settings', () => {
    const parsed = parsePromptTemplateSettings({
      version: 1,
      overrides: {
        'asset_scene_sketch::film::default': {
          workItemId: 'asset_scene_sketch',
          videoType: 'film',
          agentId: 'default',
          template: 'LEGACY_REMOVED_TEMPLATE',
          updatedAt: '2026-12-20T00:00:00.000Z',
        },
        'script_polish::film::default': {
          workItemId: 'script_polish',
          videoType: 'film',
          agentId: 'default',
          template: 'KEEP_ACTIVE_TEMPLATE {{unitTitle}} {{scriptText}}',
          updatedAt: '2026-12-29T00:00:00.000Z',
        },
      },
      videoTypeGuidance: {
        film: { scriptGuidance: 'CUSTOM_FILM_SCRIPT' },
      },
      agentAdapters: {
        antigravity: '[CUSTOM_AGY]',
      },
    });

    expect(Object.keys(parsed.overrides)).toEqual(['script_polish::film::default']);
    expect(parsed.overrides['script_polish::film::default']?.template).toContain('KEEP_ACTIVE_TEMPLATE');
    expect(parsed.videoTypeGuidance.film?.scriptGuidance).toBe('CUSTOM_FILM_SCRIPT');
    expect(parsed.agentAdapters.antigravity).toBe('[CUSTOM_AGY]');
  });

  it('wires newly registered 3D venue, story sketch, and shot staging prompts to SettingsDB overrides', async () => {
    const dir = createTempDir();
    const db = new SettingsDB(path.join(dir, 'settings.db'));

    await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'asset_venue3d_generate',
      videoType: 'default',
      agentId: 'default',
      template: 'CUSTOM_VENUE3D {{headerLine}} | {{cameraCount}} | {{userDesc}}',
    });
    await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'asset_venue3d_repair',
      videoType: 'default',
      agentId: 'default',
      template: 'CUSTOM_REPAIR {{blenderError}} :: {{previousCode}}',
    });
    await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'storyboard_beat_sketch_render',
      videoType: 'film',
      agentId: 'default',
      template: 'CUSTOM_SKETCH {{frameDirective}} {{cameraAndPerspective}}',
    });
    const settings = await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'storyboard_shot_frame_draft',
      videoType: 'film',
      agentId: 'default',
      template: 'CUSTOM_FRAME {{slotRule}} || {{shotSummary}} || {{opticalStyleSuffix}}',
    });

    const venuePrompt = buildVenue3DAgentPrompt({
      preset: 'cafe',
      styleMode: 'cutaway',
      title: '老街咖啡馆',
      prompt: '木质吧台与临街窗',
      cameraCount: 5,
      promptOptions: { promptSettings: settings, agentId: 'antigravity' },
    });
    expect(venuePrompt).toContain('CUSTOM_VENUE3D');
    expect(venuePrompt).toContain('老街咖啡馆');
    expect(venuePrompt).toContain('| 5 |');
    expect(venuePrompt).toContain(DEFAULT_AGENT_ADAPTERS.antigravity);

    const repairPrompt = buildVenue3DRepairPrompt({
      previousCode: 'import bpy\nbad_call()',
      blenderError: 'NameError: bad_call',
      promptOptions: { promptSettings: settings, agentId: 'codex' },
    });
    expect(repairPrompt).toContain('CUSTOM_REPAIR NameError: bad_call');
    expect(repairPrompt).toContain(DEFAULT_AGENT_ADAPTERS.codex);

    const doc = parseChapterStorylineOutput(
      JSON.stringify({
        headline: '雨夜重逢',
        synopsis: '两人在雨夜站台相遇。',
        beats: [
          {
            beatNo: 1,
            title: '站台初见',
            narrative: '列车进站，雨雾弥漫。',
            cameraViewpoint: '35mm 视平中全景',
            illustrationPrompt: '雨夜复古火车站台全景',
          },
        ],
      })
    );
    const beatSketch = buildBeatSketchRenderPrompt({
      chapterTitle: '雨夜站台',
      storyline: doc,
      beat: doc.beats[0]!,
      frameIndex: 1,
      options: { promptSettings: settings, videoType: 'film' },
    });
    expect(beatSketch.prompt).toContain('CUSTOM_SKETCH');
    expect(beatSketch.prompt).toContain('雨夜复古火车站台全景');
    // Direct render templates never append Agent CLI adapters
    expect(beatSketch.prompt).not.toContain('[Agent CLI Adaptation');

    const shotFrameDraft = buildShotStagingDraftPrompt({
      slot: 'start',
      intent: 'create',
      shotSummary: '女主转身望向落地窗外',
      framingHint: 'MS · 50mm',
      opticalStyleSuffix: '35mm 胶片质感',
      options: { promptSettings: settings, videoType: 'film' },
    });
    expect(shotFrameDraft).toContain('CUSTOM_FRAME');
    expect(shotFrameDraft).toContain('女主转身望向落地窗外');
    expect(shotFrameDraft).toContain('35mm 胶片质感');

    await db.closeSafely();
  });

  it('resolves overrides with exact > videoType > agent > default > builtin precedence', async () => {
    const dir = createTempDir();
    const db = new SettingsDB(path.join(dir, 'settings.db'));

    await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'asset_ref_synthesis',
      videoType: 'default',
      agentId: 'default',
      template: 'GLOBAL_DEFAULT {{rawPrompt}}',
    });
    await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'asset_ref_synthesis',
      videoType: 'default',
      agentId: 'antigravity',
      template: 'AGENT_ONLY {{rawPrompt}}',
    });
    await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'asset_ref_synthesis',
      videoType: 'ad',
      agentId: 'default',
      template: 'VIDEOTYPE_ONLY {{rawPrompt}}',
    });
    const settings = await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'asset_ref_synthesis',
      videoType: 'ad',
      agentId: 'antigravity',
      template: 'EXACT_AD_AGY {{rawPrompt}}',
    });

    const rExact = resolvePromptTemplate('asset_ref_synthesis', {
      settings,
      videoType: 'ad',
      agentId: 'antigravity',
    });
    expect(rExact.template).toBe('EXACT_AD_AGY {{rawPrompt}}');
    expect(rExact.hasExactOverride).toBe(true);
    expect(rExact.matchedScope).toEqual({
      videoType: 'ad',
      agentId: 'antigravity',
      source: 'override',
    });

    const rVideoType = resolvePromptTemplate('asset_ref_synthesis', {
      settings,
      videoType: 'ad',
      agentId: 'dsh',
    });
    expect(rVideoType.template).toBe('VIDEOTYPE_ONLY {{rawPrompt}}');
    expect(rVideoType.hasExactOverride).toBe(false);
    expect(rVideoType.matchedScope).toEqual({
      videoType: 'ad',
      agentId: 'default',
      source: 'override',
    });

    const rAgent = resolvePromptTemplate('asset_ref_synthesis', {
      settings,
      videoType: 'film',
      agentId: 'antigravity',
    });
    expect(rAgent.template).toBe('AGENT_ONLY {{rawPrompt}}');
    expect(rAgent.matchedScope).toEqual({
      videoType: 'default',
      agentId: 'antigravity',
      source: 'override',
    });

    const rGlobal = resolvePromptTemplate('asset_ref_synthesis', {
      settings,
      videoType: 'film',
      agentId: 'codex',
    });
    expect(rGlobal.template).toBe('GLOBAL_DEFAULT {{rawPrompt}}');
    expect(rGlobal.matchedScope).toEqual({
      videoType: 'default',
      agentId: 'default',
      source: 'override',
    });

    await db.closeSafely();
  });

  it('persists overrides, video type guidance, and agent CLI adapters across SettingsDB reopen', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'settings.db');
    const db = new SettingsDB(dbPath);

    await db.updatePromptSettings({
      action: 'set_override',
      workItemId: 'video_h3_ingredients',
      videoType: 'nature',
      agentId: 'default',
      template: 'CUSTOM_NATURE_H3 {{contextBlock}} {{videoTypeGuidance}}',
    });
    await db.updatePromptSettings({
      action: 'set_video_type_guidance',
      videoType: 'nature',
      patch: { videoGuidance: 'CUSTOM_NATURE_GUIDANCE_60FPS' },
    });
    await db.updatePromptSettings({
      action: 'set_agent_adapter',
      agentId: 'codex',
      adapter: '[CUSTOM_CODEX_ADAPTER]',
    });

    await db.closeSafely();

    const reopened = new SettingsDB(dbPath);
    const loaded = reopened.getPromptSettings();
    expect(
      loaded.overrides[makePromptOverrideKey('video_h3_ingredients', 'nature', 'default')]?.template
    ).toBe('CUSTOM_NATURE_H3 {{contextBlock}} {{videoTypeGuidance}}');
    expect(loaded.videoTypeGuidance.nature?.videoGuidance).toBe('CUSTOM_NATURE_GUIDANCE_60FPS');
    expect(loaded.agentAdapters.codex).toBe('[CUSTOM_CODEX_ADAPTER]');
    expect(countPromptCustomizations(loaded)).toEqual({
      total: 3,
      overrideCount: 1,
      videoTypeCount: 1,
      agentAdapterCount: 1,
    });

    const rendered = renderPromptTemplate(
      'video_h3_ingredients',
      { contextBlock: 'CTX_BODY' },
      { settings: loaded, videoType: 'nature', agentId: 'codex' }
    );
    expect(rendered).toContain('CUSTOM_NATURE_H3 CTX_BODY');
    expect(rendered).toContain('CUSTOM_NATURE_GUIDANCE_60FPS');
    expect(rendered).toContain('[CUSTOM_CODEX_ADAPTER]');

    // Saving back identical default removes delta automatically
    const afterDefaultAgent = await reopened.updatePromptSettings({
      action: 'set_agent_adapter',
      agentId: 'codex',
      adapter: DEFAULT_AGENT_ADAPTERS.codex,
    });
    expect(afterDefaultAgent.agentAdapters.codex).toBeUndefined();

    // Reset all clears everything cleanly
    const reset = await reopened.updatePromptSettings({ action: 'reset_all' });
    expect(countPromptCustomizations(reset).total).toBe(0);

    await reopened.closeSafely();
  });

  it('wires asset & H3 prompt builders to video type guidance and agent CLI adaptation', async () => {
    const dir = createTempDir();
    const db = new SettingsDB(path.join(dir, 'settings.db'));
    const settings = await db.updatePromptSettings({
      action: 'set_agent_adapter',
      agentId: 'antigravity',
      adapter: '[AGY_SPECIAL_VISION_RULE]',
    });

    const assetInstruction = buildReferenceSynthesisInstruction({
      rawPrompt: '人物站在咖啡馆窗边微笑',
      references: [{ id: 'r1', title: '女主定妆照', fileName: 'hero.jpg' }],
      reverseItems: [{ ref: '图1', summary: '长发女生', reversePrompt: '自然光女生正面' }],
      aspectRatio: '16:9',
      categoryId: 'characters',
      isZh: true,
      promptSettings: settings,
      videoType: 'ad',
      agentId: 'antigravity',
    });

    expect(assetInstruction).toContain(DEFAULT_VIDEO_TYPE_GUIDANCE.ad.assetGuidance);
    expect(assetInstruction).toContain('[AGY_SPECIAL_VISION_RULE]');
    expect(assetInstruction).toContain('人物站在咖啡馆窗边微笑');

    const h3Instruction = buildH3OptimizationInstruction({
      project: {
        projectId: 'nature-01',
        title: '雪山清晨',
        preset: 'nature',
        rootPath: '/tmp/nature-01',
        createdAt: '',
        updatedAt: '',
        videoSpec: { aspectRatio: '16:9', width: 3840, height: 2160, fps: 60, proxyEnabled: true },
        budget: { dailyLimitCny: 50, sessionLimitCny: 30, totalSpentCny: 0 },
      },
      chapter: null,
      shot: {
        id: 's1',
        chapterId: 'c1',
        shotNo: 1,
        title: '日照金山',
        status: 'pending',
        approvedTakeId: null,
        inMs: 0,
        outMs: null,
        asrStartMs: null,
        asrEndMs: null,
        failStreak: 0,
        sortOrder: 1,
        updatedAt: '',
      },
      prevShot: null,
      nextShot: null,
      scriptExcerpt: '',
      title: '日照金山',
      draftPrompt: '无人机缓慢掠过雪山山脊',
      durationSec: 6,
      shootMode: 'ingredients',
      referenceAssets: [],
      projectAssets: [],
      startFrameRelPath: null,
      endFrameRelPath: null,
      isZh: true,
      promptSettings: settings,
      agentId: 'antigravity',
    });

    expect(h3Instruction).toContain(DEFAULT_VIDEO_TYPE_GUIDANCE.nature.videoGuidance);
    expect(h3Instruction).toContain('[AGY_SPECIAL_VISION_RULE]');

    await db.closeSafely();
  });

  it('detects missing required template variables safely', () => {
    const missing = findMissingTemplateVariables('asset_text_optimize', '仅保留 {{rawPrompt}}');
    expect(missing.map((v) => v.name)).toContain('aspectRatio');
    expect(missing.map((v) => v.name)).toContain('categoryHint');
    expect(missing.map((v) => v.name)).not.toContain('rawPrompt');
  });

  it('auto-completes casting portrait prompts for both direct generation and AI enhance', async () => {
    expect(isCharacterPortraitCategory('makeup')).toBe(true);
    expect(isCharacterPortraitCategory('characters')).toBe(true);
    expect(isCharacterPortraitCategory('blank_scenes')).toBe(false);

    const dir = createTempDir();
    const db = new SettingsDB(path.join(dir, 'settings.db'));
    const settings = await db.updatePromptSettings({
      action: 'set_agent_adapter',
      agentId: 'antigravity',
      adapter: '[AGY_ADAPTER_SHOULD_NOT_LEAK_TO_DIRECT]',
    });

    // Direct generation (no AI Enhance): completes casting portrait prompt, fills default negative, never leaks agent adapter
    const direct = buildPortraitDirectPrompt({
      rawPrompt: '30岁金发职场女性，米白色真丝衬衫，驼色羊毛铅笔裙，金色腕表',
      aspectRatio: '9:16',
      referenceCount: 1,
      promptSettings: settings,
      videoType: 'film',
    });
    expect(direct.prompt).toContain('单人单视角竖屏写实定妆照');
    expect(direct.prompt).toContain('9:16');
    expect(direct.prompt).toContain('图1');
    expect(direct.prompt).toContain('纯色均匀浅中性灰无缝棚拍背景');
    expect(direct.prompt).toContain('30岁金发职场女性');
    expect(direct.prompt).toContain(DEFAULT_VIDEO_TYPE_GUIDANCE.film.assetGuidance);
    expect(direct.prompt).not.toContain('[AGY_ADAPTER_SHOULD_NOT_LEAK_TO_DIRECT]');
    expect(direct.negativePrompt).toBe(DEFAULT_PORTRAIT_NEGATIVE_PROMPT);

    // 4:3:3 casting sheet spec & portrait presets
    expect(PORTRAIT_SHEET_4K_SPEC.width).toBe(3840);
    expect(PORTRAIT_SHEET_4K_SPEC.height).toBe(2160);
    expect(PORTRAIT_SHEET_4K_SPEC.widthRatios).toEqual([4, 3, 3]);
    expect(PORTRAIT_SHEET_4K_SPEC.zones.left.width).toBe(1536);
    expect(PORTRAIT_SHEET_4K_SPEC.zones.center.width).toBe(1152);
    expect(PORTRAIT_SHEET_4K_SPEC.zones.right.width).toBe(1152);
    expect(
      PORTRAIT_SHEET_4K_SPEC.zones.left.width +
        PORTRAIT_SHEET_4K_SPEC.zones.center.width +
        PORTRAIT_SHEET_4K_SPEC.zones.right.width
    ).toBe(3840);

    expect(PORTRAIT_VIEW_PRESET_IDS).toEqual([
      'half_front',
      'closeup',
      'full_front',
      'full_front_headless',
      'full_back',
      'side_45',
    ]);
    expect(DRAMA_DERIVE_VIEW_IDS).toEqual(['closeup', 'full_front', 'full_back']);

    const derivedCloseup = buildPortraitDirectPrompt({
      rawPrompt: '',
      viewPreset: 'closeup',
      referenceCount: 1,
      promptSettings: settings,
    });
    expect(derivedCloseup.aspectRatio).toBe('3:4');
    expect(derivedCloseup.prompt).toContain(PORTRAIT_VIEW_PRESETS.closeup.framingRuleZh);
    expect(derivedCloseup.prompt).toContain(PORTRAIT_VIEW_PRESETS.closeup.defaultDeriveInstructionZh);

    const derivedFull = buildPortraitDirectPrompt({
      rawPrompt: '',
      viewPreset: 'full_front',
      referenceCount: 1,
      promptSettings: settings,
    });
    expect(derivedFull.aspectRatio).toBe('9:16');
    expect(derivedFull.negativePrompt).toContain('裁切脚部');

    // Direct generation preserves explicit user negative prompt
    const directCustomNeg = buildPortraitDirectPrompt({
      rawPrompt: '中年男侦探，深灰大衣',
      aspectRatio: '3:4',
      viewPreset: 'half_front',
      referenceCount: 0,
      existingNegativePrompt: 'custom negative',
      promptSettings: settings,
    });
    expect(directCustomNeg.negativePrompt).toBe('custom negative');

    // AI Enhance (text & ref): includes casting portrait rules + agent CLI adapter
    const textEnhance = buildPortraitTextOptimizeInstruction({
      rawPrompt: '30岁金发职场女性，米白色衬衫、驼色铅笔裙、金色腕表',
      aspectRatio: '16:9',
      isZh: true,
      promptSettings: settings,
      videoType: 'ad',
      agentId: 'antigravity',
    });
    expect(textEnhance).toContain('4K 16:9 三区人物定妆母版');
    expect(textEnhance).toContain(DEFAULT_VIDEO_TYPE_GUIDANCE.ad.assetGuidance);
    expect(textEnhance).toContain('[AGY_ADAPTER_SHOULD_NOT_LEAK_TO_DIRECT]');

    // Synchronized 3-panel 4:3:3 builder:
    // Left (40%): Front Chest-Up Close-Up (3:4)
    // Center (30%): Headless Full-Body Front (+1 ref shift, strips head/face/earrings/hair, forbids head/face)
    // Right (30%): Full-Body Back (+2 ref shift, keeps hair/outfit/shoes, strips face/front-necklace, forbids front/visible face)
    const panelPrompts = buildPortraitSheetPanelPrompts({
      rawPrompt:
        '保持图1人脸与发型，身穿图2米白真丝衬衫，束入驼色铅笔裙，配裸驼色尖头中跟鞋，佩戴图3金色腕表，锁骨处佩戴细链钻石项链',
      referenceCount: 3,
      existingNegativePrompt: '杂乱背景, 裁切脚部, 裁切头部, 畸形脚掌, cropped feet, cropped head',
      promptSettings: settings,
      videoType: 'film',
    });
    // Left Zone (40%, Chest-Up Close-Up): keeps face, hair, silk shirt, diamond necklace; strips skirt, heels, watch; NEVER gets cropped-feet negative
    expect(panelPrompts.closeup).toContain('3:4');
    expect(panelPrompts.closeup).toContain('正面胸部以上特写');
    expect(panelPrompts.closeup).toContain('保持图1人脸与发型');
    expect(panelPrompts.closeup).toContain('身穿图2米白真丝衬衫');
    expect(panelPrompts.closeup).toContain('锁骨处佩戴细链钻石项链');
    expect(panelPrompts.closeup).not.toContain('尖头中跟鞋');
    expect(panelPrompts.closeup).not.toContain('驼色铅笔裙');
    expect(panelPrompts.closeup).not.toContain('金色腕表');
    expect(panelPrompts.negativeCloseup).toContain('全身照');
    expect(panelPrompts.negativeCloseup).toContain('full body');
    expect(panelPrompts.negativeCloseup).not.toContain('裁切脚部');
    expect(panelPrompts.negativeCloseup).not.toContain('cropped feet');

    // Center Zone (30%, Uniform-Height Full-Body Front; face is Gaussian-blurred at stitch time): +1 ref shift, keeps complete head-to-toe prompt & both cropped-head and cropped-feet guards
    expect(panelPrompts.fullFront).toContain('标准等高正面全身');
    expect(panelPrompts.fullFront).toContain('保持图2人脸与发型');
    expect(panelPrompts.fullFront).toContain('身穿图3米白真丝衬衫');
    expect(panelPrompts.fullFront).toContain('束入驼色铅笔裙');
    expect(panelPrompts.fullFront).toContain('配裸驼色尖头中跟鞋');
    expect(panelPrompts.fullFront).toContain('佩戴图4金色腕表');
    expect(panelPrompts.fullFront).toContain('锁骨处佩戴细链钻石项链');
    expect(panelPrompts.negativeFullFront).toContain('裁切头部');
    expect(panelPrompts.negativeFullFront).toContain('cropped head');
    expect(panelPrompts.negativeFullFront).toContain('裁切脚部');
    expect(panelPrompts.negativeFullFront).toContain('cropped feet');

    // Right Zone (30%, Uniform-Height Full-Body Back): +2 ref shift, keeps hair/shirt/skirt/heels/watch, strips face & front collarbone necklace, forbids front view & looking over shoulder
    expect(panelPrompts.fullBack).toContain('纯背面 180°');
    expect(panelPrompts.fullBack).toContain('完全等高对齐');
    expect(panelPrompts.fullBack).toContain('身穿图4米白真丝衬衫');
    expect(panelPrompts.fullBack).toContain('配裸驼色尖头中跟鞋');
    expect(panelPrompts.fullBack).toContain('佩戴图5金色腕表');
    expect(panelPrompts.fullBack).not.toContain('细链钻石项链');
    expect(panelPrompts.negativeFullBack).toContain('正面照');
    expect(panelPrompts.negativeFullBack).toContain('looking over shoulder');
    expect(panelPrompts.negativeFullBack).toContain('裁切头部');
    expect(panelPrompts.negativeFullBack).toContain('裁切脚部');

    // Direct test on real AI-enhanced full-body prompt scoping across all 3 zones
    const realAiPrompt =
      '保持图1的30余岁欧美女性鹅蛋脸骨相、浅蓝灰眼眸与侧分金色波浪长发。双臂自然垂落空手，脚踝修长稳实。身穿图1象牙白真丝长袖衬衫，束入驼色高腰及膝铅笔裙，配裸驼色皮质尖头中跟鞋。保留图1双耳金珠耳坠与左手细金带白盘腕表，锁骨处新增佩戴精致细链钻石项链。';
    const scopedClose = scopePromptForPortraitPanel(realAiPrompt, 'closeup');
    expect(scopedClose).toContain('鹅蛋脸骨相');
    expect(scopedClose).toContain('象牙白真丝长袖衬衫');
    expect(scopedClose).toContain('双耳金珠耳坠');
    expect(scopedClose).toContain('细链钻石项链');
    expect(scopedClose).not.toContain('尖头中跟鞋');
    expect(scopedClose).not.toContain('脚踝修长稳实');
    expect(scopedClose).not.toContain('铅笔裙');
    expect(scopedClose).not.toContain('腕表');

    const scopedHeadlessFront = scopePromptForPortraitPanel(realAiPrompt, 'full_front_headless');
    expect(scopedHeadlessFront).toContain('象牙白真丝长袖衬衫');
    expect(scopedHeadlessFront).toContain('驼色高腰及膝铅笔裙');
    expect(scopedHeadlessFront).toContain('尖头中跟鞋');
    expect(scopedHeadlessFront).toContain('左手细金带白盘腕表');
    expect(scopedHeadlessFront).toContain('细链钻石项链');
    expect(scopedHeadlessFront).not.toContain('鹅蛋脸骨相');
    expect(scopedHeadlessFront).not.toContain('浅蓝灰眼眸');
    expect(scopedHeadlessFront).not.toContain('金珠耳坠');

    const scopedBack = scopePromptForPortraitPanel(realAiPrompt, 'full_back');
    expect(scopedBack).toContain('侧分金色波浪长发');
    expect(scopedBack).toContain('象牙白真丝长袖衬衫');
    expect(scopedBack).toContain('尖头中跟鞋');
    expect(scopedBack).toContain('左手细金带白盘腕表');
    expect(scopedBack).not.toContain('鹅蛋脸骨相');
    expect(scopedBack).not.toContain('浅蓝灰眼眸');
    expect(scopedBack).not.toContain('细链钻石项链');

    const refEnhance = buildPortraitReferenceSynthesisInstruction({
      rawPrompt: '换成米白色真丝衬衫和驼色半裙',
      references: [{ id: 'r1', title: '女主原照', fileName: 'face.jpg' }],
      reverseItems: [{ ref: '图1', summary: '金发女性正面', reversePrompt: '金发蓝眼女性' }],
      aspectRatio: '9:16',
      isZh: true,
      promptSettings: settings,
      videoType: 'film',
      agentId: 'antigravity',
    });
    expect(refEnhance).toContain('强制声明舍弃参考图原有杂乱场景背景');
    expect(refEnhance).toContain('换成米白色真丝衬衫和驼色半裙');
    expect(refEnhance).toContain('[AGY_ADAPTER_SHOULD_NOT_LEAK_TO_DIRECT]');

    // Posture, hand, and foot quality & bilingual anatomy negative guardrails
    expect(DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT).toContain('畸形手指');
    expect(DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT).toContain('畸形脚掌');
    expect(DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT).toContain('deformed hands');
    expect(DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT).toContain('deformed feet');
    expect(DEFAULT_PORTRAIT_NEGATIVE_PROMPT).toContain(DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT);

    expect(panelPrompts.closeup).toContain('双肩柔和下沉不耸肩');
    expect(panelPrompts.fullFront).toContain('五指根根分明自然微曲');
    expect(panelPrompts.fullFront).toContain('脚踝纤细笔直');
    expect(panelPrompts.fullFront).toContain('双足洁净修长、五趾分明比例精准');
    expect(panelPrompts.fullBack).toContain('双肩水平放松下沉');
    expect(panelPrompts.fullBack).toContain('五指根根分明自然微曲');
    expect(panelPrompts.negative).toContain('畸形脚趾');
    expect(panelPrompts.negative).toContain('floating above floor');

    expect(textEnhance).toContain('体态气质与手足品质');
    expect(refEnhance).toContain('手型纤细五指分明');

    const generalRefSynth = buildReferenceSynthesisInstruction({
      rawPrompt: '女主角赤脚站在阳台上微风拂面',
      references: [{ id: 'r1', title: '女主定妆母版', fileName: 'sheet.png' }],
      reverseItems: [{ ref: '图1', summary: '职场女性定妆母版', reversePrompt: '金发女性三区定妆' }],
      aspectRatio: '16:9',
      categoryId: 'characters',
      isZh: true,
      promptSettings: settings,
    });
    expect(generalRefSynth).toContain('人物体态与手足解剖铁律');
    expect(generalRefSynth).toContain('五指根根分明');
    expect(generalRefSynth).toContain('五趾分明比例精准');

    const generalTextOpt = buildTextOptimizeInstruction({
      rawPrompt: '年轻舞者在排练室自然站立',
      aspectRatio: '9:16',
      categoryId: 'wardrobe',
      isZh: true,
      promptSettings: settings,
    });
    expect(generalTextOpt).toContain('人物体态与手足解剖铁律');
    expect(generalTextOpt).toContain('脚踝纤细笔直');

    // Negative prompt deduplication merger preserves custom order & appends missing guards
    const mergedNeg = mergeNegativePrompts(
      '杂乱背景, 畸形手指, 模糊',
      '畸形手指, 多指, deformed hands, 模糊'
    );
    expect(mergedNeg).toBe('杂乱背景, 畸形手指, 模糊, 多指, deformed hands');

    await db.closeSafely();
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PROMPT_WORK_ITEM_CATALOG,
  PROMPT_WORK_ITEM_IDS,
  PROJECT_ASSET_CATEGORIES,
  buildCharacterClayPrompt,
  buildCharacterClaySheetPanelPrompts,
  buildConceptToFinalDerivePrompt,
  buildSceneSketchPrompt,
  buildStoryVisualPlanExtractPrompt,
  parseAssetConceptMeta,
  parseStoryVisualPlan,
  renderPromptTemplate,
} from '@airdirector/shared';
import {
  LibraryDB,
  ProjectDB,
  SettingsDB,
  createProjectScaffold,
  queryProjectAssets,
  saveGeneratedProjectAsset,
} from '../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Story Concept Extraction (Scene Sketches & Character Clay Models)', () => {
  it('keeps concept_drafts category for legacy project assets while retiring obsolete concept templates from active prompt catalog', () => {
    expect(PROJECT_ASSET_CATEGORIES).toContain('concept_drafts');
    for (const id of [
      'script_extract_visual_plan',
      'asset_scene_sketch',
      'asset_character_clay',
      'asset_concept_derive',
    ]) {
      expect(PROMPT_WORK_ITEM_IDS as readonly string[]).not.toContain(id);
    }
    expect(PROMPT_WORK_ITEM_CATALOG.storyboard_beat_sketch_render.defaultTemplate.length).toBeGreaterThan(20);
  });

  it('parses markdown-fenced JSON visual plan and infers lead vs supporting clay layouts', () => {
    const raw = [
      '```json',
      JSON.stringify({
        scenes: [
          {
            name: '雨夜木质老书房',
            sourceUnits: ['CH01', 'CH02'],
            spaceType: '室内',
            eraStyle: '民国老洋房',
            layoutElements: '挑高木质书架、落地拱窗、实木长书桌',
            cameraComposition: '广角两点透视',
            lightingHint: '右侧高窗斜射主光',
            sketchPrompt: '挑高木质书房内部，两侧通顶书架，正中实木长桌与皮质转椅，背景高大拱形格栅窗',
          },
          {
            name: '',
            sketchPrompt: '',
          },
        ],
        characters: [
          {
            name: '林深',
            roleTier: 'lead',
            sourceUnits: ['CH01'],
            genderAge: '30岁男性',
            heightBuild: '182cm 修长挺拔，7.5头身比',
            facialStructure: '棱角分明下颌线，高鼻梁',
            hairSilhouette: '微卷中分短发',
            outfitSilhouette: '长款双排扣风衣配修身长裤与皮靴',
            clayPrompt: '30岁修长男性，7.5头身比，穿着长款双排扣风衣、直筒长裤与及踝皮靴，微卷中分短发',
          },
          {
            name: '报童',
            roleTier: 'supporting',
            sourceUnits: ['CH02'],
            clayPrompt: '12岁瘦小少年，戴鸭舌帽，背斜挎布包轮廓，短夹克与七分裤',
          },
        ],
      }),
      '```',
    ].join('\n');

    const plan = parseStoryVisualPlan(raw);
    expect(plan.scenes).toHaveLength(1);
    expect(plan.scenes[0]!.key).toBe('scene_01');
    expect(plan.scenes[0]!.aspectRatio).toBe('16:9');
    expect(plan.scenes[0]!.sourceUnits).toEqual(['CH01', 'CH02']);

    expect(plan.characters).toHaveLength(2);
    expect(plan.characters[0]!.roleTier).toBe('lead');
    expect(plan.characters[0]!.clayLayout).toBe('sheet_3zone');
    expect(plan.characters[1]!.roleTier).toBe('supporting');
    expect(plan.characters[1]!.clayLayout).toBe('single');
  });

  it('compiles scene sketch, single clay, 3-zone clay sheet, and downstream derive prompts', () => {
    const extractPrompt = buildStoryVisualPlanExtractPrompt({
      projectTitle: '京都雨夜',
      preset: 'film',
      bibleDocument: '## 人物\n林深：调查记者',
      storyText: '### CH01\n林深走进昏暗的老宅书房。',
    });
    expect(extractPrompt).toContain('京都雨夜');
    expect(extractPrompt).toContain('林深走进昏暗的老宅书房');

    const sketch = buildSceneSketchPrompt({
      sceneName: '老宅书房',
      sketchPrompt: '挑高书架与长桌，拱形落地窗',
      cameraComposition: '两点透视',
      lightingHint: '左侧窗光',
    });
    expect(sketch.prompt).toContain('老宅书房');
    expect(sketch.prompt).toContain('黑白');
    expect(sketch.negativePrompt).toContain('人物');
    expect(sketch.negativePrompt).toContain('color');

    const singleClay = buildCharacterClayPrompt({
      characterName: '林深',
      clayPrompt: '30岁男性，长风衣与短靴',
    });
    expect(singleClay.prompt).toContain('黏土');
    expect(singleClay.prompt).toContain('林深');
    expect(singleClay.negativePrompt).toContain('彩色皮肤');
    expect(singleClay.negativePrompt).toContain('畸形手掌');

    const claySheet = buildCharacterClaySheetPanelPrompts({
      characterName: '林深',
      clayPrompt: '30岁男性，长风衣与短靴',
    });
    expect(claySheet.closeup).toContain('3:4');
    expect(claySheet.fullFront).toContain('图1');
    expect(claySheet.fullBack).toContain('图1');
    expect(claySheet.fullBack).toContain('图2');
    expect(claySheet.negativeFullFront).toContain('人脸');
    expect(claySheet.negativeFullBack).toContain('回头看镜头');

    const deriveScene = buildConceptToFinalDerivePrompt({
      sourceRole: 'scene_sketch',
      sourceTitle: '老宅书房 · 场景素描',
      sourcePromptHint: '民国老洋房木质书房',
    });
    expect(deriveScene).toContain('图1');
    expect(deriveScene).toContain('空白场景');

    const deriveMakeup = buildConceptToFinalDerivePrompt({
      sourceRole: 'character_clay',
      sourceTitle: '林深 · 人物白模(4K三视图)',
      sourcePromptHint: '30岁调查记者',
    });
    expect(deriveMakeup).toContain('图1');
    expect(deriveMakeup).toContain('定妆照');
  });

  it('persists concept_drafts assets with relative paths, SHA-256 dedup, and downstream lineage metadata', async () => {
    const tmp = makeTempDir('ad-concept-proj-');
    const projectsDir = path.join(tmp, 'projects');
    const libraryDir = path.join(tmp, 'library');
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.mkdirSync(libraryDir, { recursive: true });
    const scaffold = await createProjectScaffold(projectsDir, {
      slug: 'concept-verify',
      title: '素描白模验证项目',
      preset: 'film',
    });
    const db = new ProjectDB(path.join(scaffold.projectRoot, 'project.db'));
    const libDb = new LibraryDB(path.join(libraryDir, 'library.db'));

    try {
      const sketchBytes = Buffer.from('fake-png-scene-sketch-bytes');
      const savedSketch = await saveGeneratedProjectAsset(
        scaffold.projectRoot,
        db,
        'concept_drafts',
        {
          data: sketchBytes,
          fileName: 'scene_sketch_study.png',
          title: '老宅书房 · 场景素描',
          tags: ['场景素描', '概念线稿', 'ch01'],
          metadata: {
            generator: 'comfyui:G01',
            conceptRole: 'scene_sketch',
            conceptKey: 'scene_01',
            sourceScriptUnitIds: ['CH01'],
            prompt: '挑高木质书房黑白素描',
          },
        }
      );

      expect(savedSketch.category).toBe('concept_drafts');
      expect(savedSketch.relPath.startsWith('01_brief/assets/concept_drafts/')).toBe(true);
      expect(path.isAbsolute(savedSketch.relPath)).toBe(false);
      expect(savedSketch.deduplicated).toBe(false);

      // Re-saving identical bytes deduplicates via SHA-256
      const dupSketch = await saveGeneratedProjectAsset(
        scaffold.projectRoot,
        db,
        'concept_drafts',
        {
          data: sketchBytes,
          fileName: 'scene_sketch_study_copy.png',
          title: '老宅书房 · 场景素描',
          tags: ['场景素描'],
        }
      );
      expect(dupSketch.deduplicated).toBe(true);
      expect(dupSketch.sha256).toBe(savedSketch.sha256);

      // Downstream derived formal blank_scenes asset referencing sketch SHA-256
      const sceneBytes = Buffer.from('fake-png-final-scene-bytes');
      await saveGeneratedProjectAsset(scaffold.projectRoot, db, 'blank_scenes', {
        data: sceneBytes,
        fileName: 'img2img_study_final.png',
        title: '老宅书房 · 空白场景',
        tags: ['img2img', 'g02'],
        metadata: {
          generator: 'comfyui:G02',
          derivedFromSha256: savedSketch.sha256,
          derivedFromTitle: savedSketch.title,
          derivedFromRole: 'scene_sketch',
        },
      });

      const list = queryProjectAssets(db, libDb);
      expect(list.categoryCounts.concept_drafts).toBe(1);
      expect(list.categoryCounts.blank_scenes).toBe(1);

      const sketchRec = list.assets.find((a) => a.category === 'concept_drafts')!;
      const sketchMeta = parseAssetConceptMeta(sketchRec.metadataJson, sketchRec.tags);
      expect(sketchMeta?.conceptRole).toBe('scene_sketch');
      expect(sketchMeta?.conceptKey).toBe('scene_01');
      expect(sketchMeta?.sourceScriptUnitIds).toEqual(['CH01']);

      const sceneRec = list.assets.find((a) => a.category === 'blank_scenes')!;
      const sceneMeta = parseAssetConceptMeta(sceneRec.metadataJson, sceneRec.tags);
      expect(sceneMeta?.derivedFromSha256).toBe(savedSketch.sha256);
      expect(sceneMeta?.derivedFromRole).toBe('scene_sketch');

      // Tag fallback when metadata lacks explicit conceptRole
      const tagFallback = parseAssetConceptMeta('{}', ['人物白模']);
      expect(tagFallback?.conceptRole).toBe('character_clay');
    } finally {
      await db.closeSafely();
      await libDb.closeSafely();
    }

    // Verify WAL checkpoint truncated cleanly on close
    expect(fs.existsSync(path.join(scaffold.projectRoot, 'project.db-wal'))).toBe(false);
  });

  it('supports persisting custom overrides for active story sketch prompt templates in SettingsDB', async () => {
    const tmp = makeTempDir('ad-concept-settings-');
    const settingsDb = new SettingsDB(path.join(tmp, 'settings.db'));
    try {
      const updated = await settingsDb.updatePromptSettings({
        action: 'set_override',
        workItemId: 'storyboard_beat_sketch_render',
        videoType: 'film',
        agentId: 'default',
        template: '定制黑白素描 {{frameDirective}} :: {{spatialEnvironment}}',
      });

      const rendered = renderPromptTemplate(
        'storyboard_beat_sketch_render',
        {
          frameDirective: '雨夜车站全景起幅',
          spatialEnvironment: '复古站台与雨棚',
        },
        { settings: updated, videoType: 'film' }
      );
      expect(rendered).toBe('定制黑白素描 雨夜车站全景起幅 :: 复古站台与雨棚');
    } finally {
      await settingsDb.closeSafely();
    }
  });
});

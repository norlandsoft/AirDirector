import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ChapterStorylineDocSchema,
  PROMPT_WORK_ITEM_CATALOG,
  PROMPT_WORK_ITEM_IDS,
  buildBeat4kReferencePrompt,
  buildBeatBlenderClayScriptPrompt,
  buildBeatClayRenderPrompt,
  buildBeatSketchRenderPrompt,
  buildChapterStorylinePrompt,
  buildStorylineBeatRefinePrompt,
  extractBlenderPythonScript,
  parseChapterStorylineOutput,
  parseStorylineBeatRefineOutput,
  sanitizeStorylineSvg,
} from '@airdirector/shared';
import {
  LibraryDB,
  ProjectDB,
  cleanupOrphanedStorylineFiles,
  createProjectScaffold,
  extractStorylineFileRelPaths,
  importProjectAssets,
  queryProjectAssets,
  saveGeneratedProjectAsset,
  saveIsolatedStorySketchFile,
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

describe('Scene Illustrated Storyline (Agent CLI Line-Art Sketches, Blender Clay & 4K Derivation)', () => {
  it('registers storyline blueprint, single-beat refine, and dual-sketch render work items in prompt catalog', () => {
    expect(PROMPT_WORK_ITEM_IDS).toContain('storyboard_scene_storyline');
    expect(PROMPT_WORK_ITEM_IDS).toContain('storyboard_beat_sketch_refine');
    expect(PROMPT_WORK_ITEM_IDS).toContain('storyboard_beat_sketch_render');

    const storylineTpl = PROMPT_WORK_ITEM_CATALOG.storyboard_scene_storyline.defaultTemplate;
    expect(storylineTpl).toContain('sceneLayout');
    expect(storylineTpl).toContain('interiorFurnishings');
    expect(storylineTpl).toContain('exteriorLandscape');
    expect(storylineTpl).toContain('characterBlocking');
    expect(storylineTpl).toContain('perspectiveSpec');
    expect(storylineTpl).toContain('cameraViewpoint');
    expect(storylineTpl).toContain('故事写实素描');
    expect(storylineTpl).toContain('illustrationPrompt2');
    expect(storylineTpl).toContain('imageCaption2');

    const refineTpl = PROMPT_WORK_ITEM_CATALOG.storyboard_beat_sketch_refine.defaultTemplate;
    expect(refineTpl).toContain('interiorFurnishings');
    expect(refineTpl).toContain('exteriorLandscape');
    expect(refineTpl).toContain('illustrationPrompt');
    expect(refineTpl).toContain('illustrationPrompt2');

    const renderTpl = PROMPT_WORK_ITEM_CATALOG.storyboard_beat_sketch_render.defaultTemplate;
    expect(renderTpl).toContain('{{frameDirective}}');
    expect(renderTpl).toContain('黑白写实铅笔炭笔分镜素描');
  });

  it('strictly sanitizes Agent-generated storyboard SVGs against XSS and external resources while keeping line-art geometry', () => {
    const unsafe = `
      <svg width="999" height="999" viewBox="0 0 640 360" onload="alert(1)">
        <script>alert('xss')</script>
        <foreignObject><div>evil</div></foreignObject>
        <rect x="0" y="0" width="640" height="360" fill="#f8f6f0" onclick="evil()" />
        <image href="https://evil.example/a.png" width="100" height="100" />
        <line x1="0" y1="180" x2="640" y2="180" stroke="#64748b" stroke-dasharray="4 4" />
        <path d="M10 300 L320 140 L630 300" stroke="#1e293b" fill="none" />
        <circle cx="320" cy="140" r="24" fill="url(https://evil.example/grad)" />
      </svg>
    `;
    const safe = sanitizeStorylineSvg(unsafe);
    expect(safe).toContain('<svg ');
    expect(safe).toContain('viewBox="0 0 640 360"');
    expect(safe).toContain('<rect ');
    expect(safe).toContain('<line ');
    expect(safe).toContain('<path ');
    expect(safe).not.toContain('<script');
    expect(safe).not.toContain('foreignObject');
    expect(safe).not.toContain('onload');
    expect(safe).not.toContain('onclick');
    expect(safe).not.toContain('<image');
    expect(safe).not.toContain('https://evil.example');
  });

  it('parses spatial layout/blocking/perspective/viewpoint fields and strips any LLM-injected file paths', () => {
    const raw = [
      '```json',
      JSON.stringify({
        headline: '雨夜书房的最后通牒',
        synopsis: '林深潜入老宅书房寻找失踪账本，却在雷声中发现书桌早已布下陷阱。',
        moodArc: ['潜入试探', '线索浮现', '真相逆转'],
        visualTone: '挑高木质书房，单侧窗光与台灯主光形成纵深明暗层次。',
        beats: [
          {
            beatNo: 1,
            title: '推门入局',
            phase: '起',
            emotionTag: '屏息试探',
            durationHint: '约 8s',
            narrative: '厚重木门缓缓推开一道缝隙，雨点敲打拱形落地窗，长桌上的台灯投出孤立光晕。',
            sceneLayout: '纵深 8 米挑高老式木质书房，左侧整面双层书架，正前方中央为宽大红木书桌，右侧两扇拱形落地窗。',
            interiorFurnishings: '红木书桌摆着绿罩黄铜台灯、摊开的账本与银质镇纸，左侧整墙塞满线装书与档案盒，墙角立着老式座钟。',
            exteriorLandscape: '透过右侧两扇拱形落地窗可见暴雨中的深灰庭院柏树、湿润青石院墙与低垂雨云。',
            characterBlocking: '林深位于画面前景右侧门框内侧，微侧身探头望向中景书桌方向，手搭黄铜门把。',
            perspectiveSpec: '两点透视，视平线位于画面中部偏下约 42% 高度，主灭点落于书桌后方书柜转角处。',
            cameraViewpoint: '28mm 视平偏低机位（约 1.35m 高），门廊前景框式构图纵深全景。',
            visualDirection: '缓慢前推入房，窗外冷光勾勒门框，台灯照亮桌面。',
            keyDialogue: '',
            linkedShotNos: [1],
            illustrationPrompt: '雨夜民国老宅挑高木质书房全景，微弱台灯暖光与窗外冷蓝雨光',
            illustrationPrompt2: '中景推进至红木书桌，林深俯身推开桌面文件，台灯下露出焦边账本与雨影',
            imageRelPath: '01_brief/assets/blank_scenes/study.jpg',
            sketchPngRelPath: '/etc/passwd',
            sketch2PngRelPath: '../../evil2.png',
            blenderScriptRelPath: '../../evil.py',
            blenderClayRelPath: '01_brief/assets/concept_drafts/fake.png',
            ref4kRelPath: '01_brief/assets/concept_drafts/fake4k.png',
            imageCaption: '28mm 两点透视 · 书房入口建立',
            imageCaption2: '50mm 中景推进 · 桌面账本揭示',
            sketchSvg:
              '<svg viewBox="0 0 640 360"><rect width="640" height="360" fill="#f8f6f0"/><line x1="0" y1="150" x2="640" y2="150" stroke="#64748b" stroke-dasharray="4 4"/></svg>',
          },
          {
            beatNo: 2,
            title: '发现密信',
            phase: '转',
            emotionTag: '骤然紧绷',
            durationHint: '约 6s',
            narrative: '林深掀开镇纸，半张烧焦的船票映入眼帘，他的呼吸瞬间凝滞。',
            sceneLayout: '延续书房中景书桌区域，台灯位于桌左角，镇纸与焦边船票摊于桌中央。',
            characterBlocking: '林深立于书桌内侧微微俯身，右手按住桌沿，左手捏起半张烧焦船票。',
            perspectiveSpec: '微俯一点透视，视平线在画面上 1/3 处，桌面透视线向画面上方收敛。',
            cameraViewpoint: '50mm 中近景过肩微俯 20°，聚焦人物眼神与桌面船票。',
            visualDirection: '镜头缓慢贴近眼神与指尖，雨声渐密。',
            keyDialogue: '林深：原来他根本没上船。',
            linkedShotNos: [2],
            illustrationPrompt: '书桌前年轻男子凝视烧焦船票的中近景特写',
            imageRelPath: '../../etc/passwd',
            sketchSvg:
              '<svg viewBox="0 0 640 360"><rect width="640" height="360" fill="#f8f6f0"/><rect x="180" y="210" width="280" height="90" fill="none" stroke="#1e293b"/></svg>',
          },
        ],
      }),
      '```',
    ].join('\n');

    const doc = parseChapterStorylineOutput(raw, {
      agentId: 'dsh',
    });

    expect(doc.headline).toBe('雨夜书房的最后通牒');
    expect(doc.beats).toHaveLength(2);
    expect(doc.beats[0]!.sceneLayout).toContain('挑高老式木质书房');
    expect(doc.beats[0]!.interiorFurnishings).toContain('绿罩黄铜台灯');
    expect(doc.beats[0]!.exteriorLandscape).toContain('庭院柏树');
    expect(doc.beats[0]!.characterBlocking).toContain('林深');
    expect(doc.beats[0]!.perspectiveSpec).toContain('两点透视');
    expect(doc.beats[0]!.cameraViewpoint).toContain('28mm');
    // Untrusted file paths from LLM output must always be stripped
    expect(doc.beats[0]!.imageRelPath).toBeNull();
    expect(doc.beats[0]!.sketchPngRelPath).toBeNull();
    expect(doc.beats[0]!.sketch2PngRelPath).toBeNull();
    expect(doc.beats[0]!.illustrationPrompt2).toContain('焦边账本');
    expect(doc.beats[0]!.imageCaption2).toContain('桌面账本揭示');
    expect(doc.beats[0]!.blenderScriptRelPath).toBeNull();
    expect(doc.beats[0]!.blenderClayRelPath).toBeNull();
    expect(doc.beats[0]!.ref4kRelPath).toBeNull();
    expect(doc.beats[0]!.sketchSvg).toContain('#f8f6f0');
    expect(doc.beats[1]!.imageRelPath).toBeNull();
  });

  it('builds storyline prompt with surrounding script and neighbor scene context', () => {
    const prompt = buildChapterStorylinePrompt({
      projectTitle: '京都雨夜',
      preset: 'film',
      chapterCode: 'SC02',
      chapterTitle: '老宅书房',
      continuityNote: '夜间冷暖对比光',
      bibleExcerpt: '民国悬疑短剧，主场景为林氏老宅二楼书房。',
      scriptExcerpt: '林深推门走进书房，在红木长桌前停步。',
      surroundingScriptExcerpt: '[前序章节 · CH01 雨夜走廊] 林深沿二楼西侧走廊悄步接近书房木门。',
      neighborScenes: [
        {
          relation: 'prev',
          code: 'SC01',
          title: '二楼走廊',
          continuityNote: '雨夜走廊低照度冷光',
          layoutHint: '狭长木质走廊尽头右侧为书房双开木门',
        },
      ],
      shots: [
        {
          shotNo: 1,
          title: '书房推门全景',
          framing: 'WS',
          durationSec: 5,
          prompt: '广角展现雨夜书房',
        },
      ],
      directorInstruction: '强化两点透视与人物空间压迫感',
    });

    expect(prompt).toContain('京都雨夜');
    expect(prompt).toContain('SC02 · 老宅书房');
    expect(prompt).toContain('前后场景上下文');
    expect(prompt).toContain('二楼走廊');
    expect(prompt).toContain('相邻章节剧情上下文');
    expect(prompt).toContain('强化两点透视与人物空间压迫感');
    expect(prompt).toContain('室内陈设');
    expect(prompt).toContain('外部景观');
  });

  it('builds and parses single-beat spatial refinement without requiring raw SVG', () => {
    const doc = parseChapterStorylineOutput(
      JSON.stringify({
        headline: '书房潜入',
        synopsis: '林深潜入书房寻找账本。',
        beats: [
          {
            beatNo: 1,
            title: '推门观察',
            narrative: '林深轻轻推开门缝打量书房。',
            sceneLayout: '挑高木质书房，左侧书架，中央书桌，右侧落地窗。',
            interiorFurnishings: '红木书桌与黄铜台灯，满墙线装书架。',
            exteriorLandscape: '窗外雨夜松林剪影与湿润庭院。',
            characterBlocking: '林深在前景右侧门框边。',
            perspectiveSpec: '一点透视',
            cameraViewpoint: '28mm 视平全景',
          },
          {
            beatNo: 2,
            title: '逼近书桌',
            narrative: '林深走到书桌前翻看文件。',
            sceneLayout: '书桌位于中景中心。',
            characterBlocking: '林深立于桌前俯身。',
          },
        ],
      })
    );

    const refinePrompt = buildStorylineBeatRefinePrompt({
      projectTitle: '京都雨夜',
      preset: 'film',
      chapterCode: 'SC02',
      chapterTitle: '老宅书房',
      storyline: doc,
      beatIndex: 0,
      adjustmentInstruction: '改为低机位两点透视，拉近前景门框纵深并丰富窗外雨林远景',
    });

    expect(refinePrompt).toContain('改为低机位两点透视');
    expect(refinePrompt).toContain('下一节拍 Beat 02');
    expect(refinePrompt).toContain('挑高木质书房');
    expect(refinePrompt).toContain('满墙线装书架');
    expect(refinePrompt).toContain('窗外雨夜松林');

    const patch = parseStorylineBeatRefineOutput(
      JSON.stringify({
        sceneLayout: '挑高书房门廊前景，左侧整面书架向内延伸，右侧高窗透雨影。',
        interiorFurnishings: '雕花红木长桌、点亮的绿罩台灯、摊开的牛皮账本与老式电话。',
        exteriorLandscape: '高窗外暴雨滂沱，远景深色松树剪影与院墙灯笼微光。',
        characterBlocking: '林深贴于前景右侧门框，侧身面向中景书桌。',
        perspectiveSpec: '低视平线两点透视，HL 位于画面下 32% 处。',
        cameraViewpoint: '24mm 低机位微仰 10° 广角建立。',
        illustrationPrompt: '24mm低机位两点透视电影分镜素描，老宅木质书房门廊向内延伸，窗外暴雨松林剪影。',
      })
    );
    expect(patch.perspectiveSpec).toContain('两点透视');
    expect(patch.cameraViewpoint).toContain('24mm');
    expect(patch.interiorFurnishings).toContain('牛皮账本');
    expect(patch.exteriorLandscape).toContain('松树剪影');
    expect(patch.sketchSvg).toBeUndefined();
  });

  it('builds high-craft storyboard sketch and sketch-anchored 3D clay render prompts with full 6D blueprint', () => {
    const doc = parseChapterStorylineOutput(
      JSON.stringify({
        headline: '书房对峙',
        synopsis: '两人在雨夜书房摊牌。',
        visualTone: '单侧落地窗冷光与台灯暖光',
        beats: [
          {
            beatNo: 1,
            title: '隔桌对峙',
            narrative: '林深与顾言隔着长书桌站立对峙，窗外电光闪过。',
            sceneLayout: '6m x 8m 挑高书房，中央 2.2m 长桌，左侧落地书架，右侧双扇高窗。',
            interiorFurnishings: '胡桃木长桌置银色台灯与密信，左侧胡桃木通顶书柜陈列书籍与档案盒。',
            exteriorLandscape: '右侧落地高窗外为铅灰冬晨雾气、深色针叶松林与湿润石板露台。',
            characterBlocking: '林深站于书桌左侧面向右，顾言坐于书桌右侧高背真皮椅微后仰。',
            perspectiveSpec: '两点透视，视平线 1.5m 与站立人物胸肩平齐。',
            cameraViewpoint: '35mm 视平中全景，略偏左过肩机位。',
            illustrationPrompt: '雨夜挑高木质书房中两名男子隔长桌对峙，落地窗外可见雾中松林。',
          },
        ],
      })
    );

    const sketchPrompt = buildBeatSketchRenderPrompt({
      chapterTitle: '书房摊牌',
      storyline: doc,
      beat: doc.beats[0]!,
      frameIndex: 1,
    });
    expect(sketchPrompt.prompt).toContain('黑白写实铅笔炭笔分镜素描');
    expect(sketchPrompt.prompt).toContain('胡桃木通顶书柜');
    expect(sketchPrompt.prompt).toContain('针叶松林');
    expect(sketchPrompt.prompt).toContain('两点透视');
    expect(sketchPrompt.prompt).toContain('真实写实电影人体解剖比例');
    expect(sketchPrompt.negativePrompt).toContain('text labels');
    expect(sketchPrompt.negativePrompt).toContain('stick figure');

    const sketchPrompt2 = buildBeatSketchRenderPrompt({
      chapterTitle: '书房摊牌',
      storyline: doc,
      beat: {
        ...doc.beats[0]!,
        illustrationPrompt2: '中近景推进至长桌中央，林深将密信拍在桌上，顾言抬头目光锐利',
      },
      frameIndex: 2,
      hasFrame1Reference: true,
    });
    expect(sketchPrompt2.prompt).toContain('严格延续图1的建筑空间格局');
    expect(sketchPrompt2.prompt).toContain('将密信拍在桌上');

    const bpyPrompt = buildBeatBlenderClayScriptPrompt({
      projectTitle: '京都雨夜',
      preset: 'film',
      chapterCode: 'SC03',
      chapterTitle: '书房摊牌',
      storyline: doc,
      beat: doc.beats[0]!,
    });
    expect(bpyPrompt).toContain('6m x 8m 挑高书房');
    expect(bpyPrompt).toContain('胡桃木通顶书柜');
    expect(bpyPrompt).toContain('针叶松林');
    expect(bpyPrompt).toContain('Story_Camera');
    expect(bpyPrompt).toContain('--blend-out');

    const safePy = extractBlenderPythonScript(
      [
        '```python',
        'import bpy',
        'import math',
        'bpy.ops.wm.read_factory_settings(use_empty=True)',
        '```',
      ].join('\n')
    );
    expect(safePy).toContain('import bpy');
    expect(safePy).not.toContain('```');

    expect(() =>
      extractBlenderPythonScript('import bpy\nimport subprocess\nsubprocess.run(["rm", "-rf", "/"])')
    ).toThrow(/安全原因/);
    expect(() => extractBlenderPythonScript('print("not blender")')).toThrow(/import bpy/);

    const clayPrompt = buildBeatClayRenderPrompt({
      chapterTitle: '书房摊牌',
      storyline: doc,
      beat: doc.beats[0]!,
    });
    expect(clayPrompt.prompt).toContain('图1素描手稿');
    expect(clayPrompt.prompt).toContain('胡桃木通顶书柜');
    expect(clayPrompt.prompt).toContain('针叶松林');
    expect(clayPrompt.negativePrompt).toContain('primitive sphere cylinder robot mannequin');

    const ref4kPrompt = buildBeat4kReferencePrompt({
      chapterTitle: '书房摊牌',
      storyline: doc,
      beat: doc.beats[0]!,
      hasClayReference: true,
    });
    expect(ref4kPrompt.prompt).toContain('图1（素描线条手稿）与图2（3D 黏土白模）');
    expect(ref4kPrompt.prompt).toContain('4K');
  });

  it('persists spatial specs and derived Blender/4K relative paths safely in ProjectDB and remains backward-compatible with legacy docs', async () => {
    const tmp = makeTempDir('ad-storyline-db-');
    const projectsDir = path.join(tmp, 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });
    const created = await createProjectScaffold(projectsDir, {
      slug: 'storyline-test',
      title: '故事线落库测试',
      preset: 'film',
    });
    const db = new ProjectDB(path.join(created.projectRoot, 'project.db'));

    try {
      const ch = await db.createChapter({
        id: 'ch-storyline-99',
        code: 'SC99',
        title: '雨夜书房',
        sortOrder: 99,
      });

      // Verify legacy v1.0 JSON without new spatial/blender/4k fields still parses cleanly
      const legacyParsed = ChapterStorylineDocSchema.parse({
        version: '1.0',
        headline: '旧版故事线',
        beats: [
          {
            id: 'beat-01',
            beatNo: 1,
            title: '开场',
            narrative: '雨夜书房安静无声。',
          },
        ],
      });
      expect(legacyParsed.beats[0]?.sceneLayout).toBe('');
      expect(legacyParsed.beats[0]?.interiorFurnishings).toBe('');
      expect(legacyParsed.beats[0]?.exteriorLandscape).toBe('');
      expect(legacyParsed.beats[0]?.sketch2PngRelPath).toBeNull();
      expect(legacyParsed.beats[0]?.illustrationPrompt2).toBe('');
      expect(legacyParsed.beats[0]?.blenderScriptRelPath).toBeNull();
      expect(legacyParsed.beats[0]?.ref4kRelPath).toBeNull();

      const doc = parseChapterStorylineOutput(
        JSON.stringify({
          headline: '书房对峙',
          synopsis: '两人在书房揭开真相。',
          moodArc: ['试探', '摊牌'],
          visualTone: '低照度冷暖光',
          beats: [
            {
              beatNo: 1,
              title: '开场对视',
              phase: '起',
              emotionTag: '紧张',
              narrative: '台灯下两人隔桌相望，窗外雨声渐密。',
              sceneLayout: '木质书房中央长桌与两侧书柜',
              characterBlocking: '两人分立长桌左右',
              perspectiveSpec: '两点透视，视平线居中',
              cameraViewpoint: '35mm 视平中全景',
              linkedShotNos: [1],
              sketchSvg:
                '<svg viewBox="0 0 640 360"><script>bad()</script><rect width="640" height="360" fill="#f8f6f0"/></svg>',
            },
          ],
        }),
        { agentId: 'antigravity' }
      );

      const docWithDerived = {
        ...doc,
        beats: doc.beats.map((b) => ({
          ...b,
          sketchPngRelPath: '01_brief/assets/concept_drafts/sc99_beat_01_sketch.png',
          blenderScriptRelPath: '01_brief/assets/camera_designs/sc99_beat_01_clay.py',
          blenderClayRelPath: '01_brief/assets/concept_drafts/sc99_beat_01_clay.png',
          ref4kRelPath: '01_brief/assets/concept_drafts/sc99_beat_01_4k.jpg',
          imageRelPath: '01_brief/assets/concept_drafts/sc99_beat_01_4k.jpg',
          imageSource: 'local' as const,
        })),
      };

      const updated = await db.updateChapterStoryline(ch.id, docWithDerived);
      expect(updated?.storyline?.headline).toBe('书房对峙');
      expect(updated?.storyline?.beats[0]?.sketchSvg).not.toContain('<script');
      expect(updated?.storyline?.beats[0]?.sceneLayout).toContain('木质书房');
      expect(updated?.storyline?.beats[0]?.blenderScriptRelPath).toBe(
        '01_brief/assets/camera_designs/sc99_beat_01_clay.py'
      );
      expect(updated?.storyline?.beats[0]?.ref4kRelPath).toBe(
        '01_brief/assets/concept_drafts/sc99_beat_01_4k.jpg'
      );

      const reloaded = db.listChapters().find((c) => c.id === ch.id);
      expect(reloaded?.storyline?.beats[0]?.perspectiveSpec).toContain('两点透视');
      expect(reloaded?.storyline?.beats[0]?.blenderClayRelPath).toBe(
        '01_brief/assets/concept_drafts/sc99_beat_01_clay.png'
      );

      // Persist Scene Anchor Pack (Blender multi-cam stage + default refs + optical suffix)
      const withPack = await db.updateChapterAnchorPack(ch.id, {
        defaultReferences: [
          {
            assetId: 'pa-hero-1',
            source: 'local',
            sha256: 'a'.repeat(64),
            title: '女主 4K 定妆母版',
            relPath: '01_brief/assets/makeup/hero_sheet.jpg',
            role: 'character',
          },
        ],
        opticalStyleSuffix: '35mm film still, natural skin pores',
        lockedAt: '2026-12-29T01:40:00.000Z',
        blenderStage: {
          scriptRelPath: '01_brief/assets/concept_drafts/sc99_multicam_stage.py',
          blendRelPath: '01_brief/assets/concept_drafts/sc99_multicam_stage.blend',
          masterCameraId: 'CAM_01_WIDE',
          cameras: [
            {
              id: 'CAM_01_WIDE',
              label: '主全景机位 (28mm)',
              lensMm: '28mm',
              role: 'master_wide',
              clayRelPath: '01_brief/assets/concept_drafts/sc99_cam_01_wide_clay.png',
              claySha256: 'b'.repeat(64),
              photorealRelPath: '01_brief/assets/blank_scenes/sc99_cam_01_wide_set.png',
              photorealSha256: 'c'.repeat(64),
              photorealAssetId: 'pa-set-1',
              updatedAt: '2026-12-29T01:40:00.000Z',
            },
          ],
          updatedAt: '2026-12-29T01:40:00.000Z',
        },
      });
      expect(withPack?.storyline?.anchorPack?.blenderStage?.cameras).toHaveLength(1);
      expect(withPack?.storyline?.anchorPack?.defaultReferences[0]?.relPath).toBe(
        '01_brief/assets/makeup/hero_sheet.jpg'
      );

      // Clearing storyline
      const cleared = await db.updateChapterStoryline(ch.id, null);
      expect(cleared?.storyline).toBeNull();
    } finally {
      await db.closeSafely();
    }

    expect(fs.existsSync(path.join(created.projectRoot, 'project.db-wal'))).toBe(false);
  });

  it('stores story sketches strictly under 01_brief/story_sketches/ and hides all storyline-bound sketches from the Asset Library', async () => {
    const tmp = makeTempDir('ad-story-sketch-iso-');
    const projectsDir = path.join(tmp, 'projects');
    const libraryDir = path.join(tmp, 'library');
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.mkdirSync(libraryDir, { recursive: true });

    const created = await createProjectScaffold(projectsDir, {
      slug: 'sketch-isolation',
      title: '故事素描隔离测试',
      preset: 'film',
    });
    const db = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    const libDb = new LibraryDB(path.join(libraryDir, 'library.db'));

    try {
      // 1. New story sketches are stored under 01_brief/story_sketches/ and NEVER inserted into project_assets
      const savedSketch = saveIsolatedStorySketchFile(created.projectRoot, {
        data: Buffer.from('story-sketch-f1-bytes'),
        fileName: 'sc01_beat_01_f1.png',
        title: 'SC01 写实素描 01-1',
      });
      expect(savedSketch.relPath).toBe('01_brief/story_sketches/sc01_beat_01_f1.png');
      expect(fs.existsSync(path.join(created.projectRoot, savedSketch.relPath))).toBe(true);
      expect(db.listProjectAssets()).toHaveLength(0);

      // Importing a file from 01_brief/story_sketches/ into Asset Library is rejected
      const importRes = await importProjectAssets(created.projectRoot, db, {
        category: 'blank_scenes',
        filePaths: [path.join(created.projectRoot, savedSketch.relPath)],
        tags: [],
      });
      expect(importRes.imported).toBe(0);
      expect(importRes.skipped).toBe(1);

      // 2. Legacy storyline sketches & clay rows previously saved in project_assets are hidden from queryProjectAssets
      await saveGeneratedProjectAsset(created.projectRoot, db, 'concept_drafts', {
        data: Buffer.from('legacy-story-sketch-bytes'),
        fileName: 'sc01_beat_01_legacy.png',
        title: 'SC01 故事素描 01',
        tags: ['故事素描', '场景素描'],
        metadata: {
          generator: 'tela:h3-image',
          conceptRole: 'scene_sketch',
          conceptKey: 'SC01_beat_1_f1',
        },
      });
      await saveGeneratedProjectAsset(created.projectRoot, db, 'camera_designs', {
        data: Buffer.from('legacy-bpy-script'),
        fileName: 'sc01_beat_01_clay.py',
        title: 'SC01 节拍 01 · Blender 白模脚本',
        tags: ['blender白模', '故事线白模'],
        metadata: {
          generator: 'agent-cli:blender-clay',
        },
      });

      // Normal project asset (e.g. blank_scenes) MUST remain visible in Asset Library
      await saveGeneratedProjectAsset(created.projectRoot, db, 'blank_scenes', {
        data: Buffer.from('normal-blank-scene-bytes'),
        fileName: 'study_blank_scene.png',
        title: '书房正式空白场景',
        tags: ['空白场景'],
      });

      const list = queryProjectAssets(db, libDb);
      expect(list.totalCount).toBe(1);
      expect(list.assets).toHaveLength(1);
      expect(list.assets[0]?.category).toBe('blank_scenes');
      expect(list.assets[0]?.title).toBe('书房正式空白场景');
      expect(list.categoryCounts.concept_drafts).toBeUndefined();
      expect(list.categoryCounts.camera_designs).toBeUndefined();
    } finally {
      await db.closeSafely();
      await libDb.closeSafely();
    }
  });

  it('deletes sketch files and legacy DB records when deleting a single sketch or clearing a storyline, while protecting still-referenced or non-storyline files', async () => {
    const tmp = makeTempDir('ad-story-sketch-del-');
    const projectsDir = path.join(tmp, 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });

    const created = await createProjectScaffold(projectsDir, {
      slug: 'sketch-delete-cleanup',
      title: '故事素描同步清理测试',
      preset: 'film',
    });
    const db = new ProjectDB(path.join(created.projectRoot, 'project.db'));

    try {
      const ch = await db.createChapter({
        id: 'ch-del-02',
        code: 'SC02',
        title: '书房命案',
        sortOrder: 2,
      });

      const f1 = saveIsolatedStorySketchFile(created.projectRoot, {
        data: Buffer.from('frame1-png-bytes'),
        fileName: 'sc01_beat_01_f1.png',
        title: 'SC01 写实素描 01-1',
      });
      const f2 = saveIsolatedStorySketchFile(created.projectRoot, {
        data: Buffer.from('frame2-png-bytes'),
        fileName: 'sc01_beat_01_f2.png',
        title: 'SC01 写实素描 01-2',
      });
      const legacyRow = await saveGeneratedProjectAsset(created.projectRoot, db, 'concept_drafts', {
        data: Buffer.from('legacy-sketch-bytes'),
        fileName: 'sc01_beat_02_legacy.png',
        title: 'SC01 旧版素描',
        tags: ['故事素描'],
        metadata: { conceptKey: 'SC01_beat_2_f1' },
      });
      // Non-storyline asset must never be deleted by storyline cleanup even if passed in
      const blankScene = await saveGeneratedProjectAsset(created.projectRoot, db, 'blank_scenes', {
        data: Buffer.from('blank-scene-bytes'),
        fileName: 'study_blank.png',
        title: '正式空白场景',
      });

      const doc = parseChapterStorylineOutput(
        JSON.stringify({
          headline: '低温书房',
          beats: [
            { beatNo: 1, title: '起幅', narrative: '清晨书房。' },
            { beatNo: 2, title: '推进', narrative: '桌面细节。' },
          ],
        })
      );
      const docWithFiles = {
        ...doc,
        beats: [
          { ...doc.beats[0]!, sketchPngRelPath: f1.relPath, sketch2PngRelPath: f2.relPath },
          { ...doc.beats[1]!, sketchPngRelPath: legacyRow.relPath },
        ],
      };
      await db.updateChapterStoryline(ch.id, docWithFiles);

      // 1. Delete single sketch (Frame 2 of beat 1)
      const prevPaths1 = extractStorylineFileRelPaths(docWithFiles);
      const docAfterSingleDelete = {
        ...docWithFiles,
        beats: [
          { ...docWithFiles.beats[0]!, sketch2PngRelPath: null },
          docWithFiles.beats[1]!,
        ],
      };
      await db.updateChapterStoryline(ch.id, docAfterSingleDelete);
      const nextSet1 = new Set(extractStorylineFileRelPaths(docAfterSingleDelete));
      const cleanup1 = await cleanupOrphanedStorylineFiles(
        created.projectRoot,
        db,
        prevPaths1.filter((p) => !nextSet1.has(p))
      );

      expect(cleanup1.deletedFiles).toEqual([f2.relPath]);
      expect(fs.existsSync(path.join(created.projectRoot, f2.relPath))).toBe(false);
      expect(fs.existsSync(path.join(created.projectRoot, f1.relPath))).toBe(true);
      expect(fs.existsSync(path.join(created.projectRoot, legacyRow.relPath))).toBe(true);

      // 2. Delete entire storyline -> removes remaining sketch files + legacy project_assets row, keeps blank_scenes untouched
      const prevPaths2 = extractStorylineFileRelPaths(docAfterSingleDelete);
      await db.updateChapterStoryline(ch.id, null);
      const cleanup2 = await cleanupOrphanedStorylineFiles(created.projectRoot, db, [
        ...prevPaths2,
        blankScene.relPath,
      ]);

      expect(cleanup2.deletedFiles).toContain(f1.relPath);
      expect(cleanup2.deletedFiles).toContain(legacyRow.relPath);
      expect(cleanup2.deletedFiles).not.toContain(blankScene.relPath);
      expect(cleanup2.deletedAssetRows).toBe(1);
      expect(fs.existsSync(path.join(created.projectRoot, f1.relPath))).toBe(false);
      expect(fs.existsSync(path.join(created.projectRoot, legacyRow.relPath))).toBe(false);
      expect(fs.existsSync(path.join(created.projectRoot, blankScene.relPath))).toBe(true);
      expect(db.listProjectAssets().map((a) => a.relPath)).toEqual([blankScene.relPath]);
    } finally {
      await db.closeSafely();
    }
  });
});

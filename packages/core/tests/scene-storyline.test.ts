import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PROMPT_WORK_ITEM_CATALOG,
  PROMPT_WORK_ITEM_IDS,
  buildChapterStorylinePrompt,
  parseChapterStorylineOutput,
  sanitizeStorylineSvg,
} from '@airdirector/shared';
import { ProjectDB, createProjectScaffold } from '../src/index.js';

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

describe('Scene Illustrated Storyline (Storyboard Story Tab)', () => {
  it('registers storyboard_scene_storyline work item in prompt catalog', () => {
    expect(PROMPT_WORK_ITEM_IDS).toContain('storyboard_scene_storyline');
    expect(PROMPT_WORK_ITEM_CATALOG.storyboard_scene_storyline.defaultTemplate).toContain(
      'sketchSvg'
    );
  });

  it('strictly sanitizes Agent-generated storyboard SVGs against XSS and external resources', () => {
    const unsafe = `
      <svg width="999" height="999" viewBox="0 0 640 360" onload="alert(1)">
        <script>alert('xss')</script>
        <foreignObject><div>evil</div></foreignObject>
        <rect x="0" y="0" width="640" height="360" fill="#0f172a" onclick="evil()" />
        <image href="https://evil.example/a.png" width="100" height="100" />
        <path d="M10 300 L320 140 L630 300" stroke="#94a3b8" fill="none" />
        <circle cx="320" cy="140" r="24" fill="url(https://evil.example/grad)" />
      </svg>
    `;
    const safe = sanitizeStorylineSvg(unsafe);
    expect(safe).toContain('<svg ');
    expect(safe).toContain('viewBox="0 0 640 360"');
    expect(safe).toContain('<rect ');
    expect(safe).toContain('<path ');
    expect(safe).not.toContain('<script');
    expect(safe).not.toContain('foreignObject');
    expect(safe).not.toContain('onload');
    expect(safe).not.toContain('onclick');
    expect(safe).not.toContain('<image');
    expect(safe).not.toContain('https://evil.example');
  });

  it('parses Agent CLI storyline JSON, blocks unknown/traversal paths, and auto-attaches shot visuals', () => {
    const allowedRelPaths = new Map<string, 'local' | 'global_link'>([
      ['01_brief/assets/blank_scenes/study.jpg', 'local'],
      ['01_brief/assets/makeup/lead.jpg', 'local'],
    ]);
    const shotFallbackImages = new Map<
      number,
      { relPath: string; source: 'local' | 'global_link'; caption?: string }
    >([
      [
        2,
        {
          relPath: '01_brief/assets/makeup/lead.jpg',
          source: 'local',
          caption: '主角特写定妆',
        },
      ],
    ]);

    const raw = [
      '```json',
      JSON.stringify({
        headline: '雨夜书房的最后通牒',
        synopsis: '林深潜入老宅书房寻找失踪账本，却在雷声中发现书桌早已布下陷阱。',
        moodArc: ['潜入试探', '线索浮现', '真相逆转'],
        visualTone: '冷蓝雨夜窗光配合书桌暖琥珀台灯，3:1 电影光比。',
        beats: [
          {
            beatNo: 1,
            title: '推门入局',
            phase: '起',
            emotionTag: '屏息试探',
            durationHint: '约 8s',
            narrative: '厚重木门缓缓推开一道缝隙，雨点敲打拱形落地窗，长桌上的台灯投出孤立光晕。',
            visualDirection: '24mm 广角缓慢推进，低反差暗部保留书架轮廓。',
            keyDialogue: '',
            linkedShotNos: [1],
            illustrationPrompt: '雨夜民国老宅挑高木质书房全景，微弱台灯暖光与窗外冷蓝雨光',
            imageRelPath: '01_brief/assets/blank_scenes/study.jpg',
            imageCaption: '雨夜书房全景',
            sketchSvg:
              '<svg viewBox="0 0 640 360"><rect width="640" height="360" fill="#0f172a"/><line x1="0" y1="300" x2="640" y2="300" stroke="#38bdf8"/></svg>',
          },
          {
            beatNo: 2,
            title: '发现密信',
            phase: '转',
            emotionTag: '骤然紧绷',
            durationHint: '约 6s',
            narrative: '林深掀开镇纸，半张烧焦的船票映入眼帘，他的呼吸瞬间凝滞。',
            visualDirection: '85mm 中近景微推，焦点落在眼神与指尖。',
            keyDialogue: '林深：原来他根本没上船。',
            linkedShotNos: [2],
            illustrationPrompt: '书桌前年轻男子凝视烧焦船票的中近景特写',
            imageRelPath: '../../etc/passwd',
            sketchSvg:
              '<svg viewBox="0 0 640 360"><rect width="640" height="360" fill="#111827"/><circle cx="320" cy="180" r="50" fill="#f59e0b"/></svg>',
          },
        ],
      }),
      '```',
    ].join('\n');

    const doc = parseChapterStorylineOutput(raw, {
      agentId: 'dsh',
      allowedRelPaths,
      shotFallbackImages,
    });

    expect(doc.headline).toBe('雨夜书房的最后通牒');
    expect(doc.moodArc).toEqual(['潜入试探', '线索浮现', '真相逆转']);
    expect(doc.beats).toHaveLength(2);
    expect(doc.beats[0]!.imageRelPath).toBe('01_brief/assets/blank_scenes/study.jpg');
    expect(doc.beats[0]!.sketchSvg).toContain('<svg ');
    // Traversal path was rejected and replaced by shot #2's verified fallback image
    expect(doc.beats[1]!.imageRelPath).toBe('01_brief/assets/makeup/lead.jpg');
    expect(doc.beats[1]!.imageCaption).toBe('主角特写定妆');
  });

  it('builds storyline prompt with scene shots, script context, and available assets', () => {
    const prompt = buildChapterStorylinePrompt({
      projectTitle: '京都雨夜',
      preset: 'film',
      chapterCode: 'SC01',
      chapterTitle: '老宅书房',
      continuityNote: '夜间冷暖对比光',
      scriptExcerpt: '林深推门走进书房。',
      shots: [
        {
          shotNo: 1,
          title: '书房推门全景',
          framing: 'WS',
          durationSec: 5,
          prompt: '广角展现雨夜书房',
        },
      ],
      availableAssets: [
        {
          relPath: '01_brief/assets/blank_scenes/study.jpg',
          source: 'local',
          title: '老宅书房空景',
          category: 'blank_scenes',
        },
      ],
      directorInstruction: '强化黑色电影悬疑感',
    });

    expect(prompt).toContain('京都雨夜');
    expect(prompt).toContain('SC01 · 老宅书房');
    expect(prompt).toContain('Shot 001');
    expect(prompt).toContain('01_brief/assets/blank_scenes/study.jpg');
    expect(prompt).toContain('强化黑色电影悬疑感');
  });

  it('persists and clears chapter storyline_json safely in ProjectDB with WAL checkpoint', async () => {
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
              linkedShotNos: [1],
              imageRelPath: '01_brief/assets/concept_drafts/sketch.png',
              sketchSvg:
                '<svg viewBox="0 0 640 360"><script>bad()</script><rect width="640" height="360" fill="#0f172a"/></svg>',
            },
          ],
        }),
        { agentId: 'antigravity' }
      );

      const updated = await db.updateChapterStoryline(ch.id, doc);
      expect(updated?.storyline?.headline).toBe('书房对峙');
      expect(updated?.storyline?.beats[0]?.sketchSvg).not.toContain('<script');

      const reloaded = db.listChapters().find((c) => c.id === ch.id);
      expect(reloaded?.storyline?.beats).toHaveLength(1);
      expect(reloaded?.storyline?.beats[0]?.imageRelPath).toBe(
        '01_brief/assets/concept_drafts/sketch.png'
      );

      // Clearing storyline
      const cleared = await db.updateChapterStoryline(ch.id, null);
      expect(cleared?.storyline).toBeNull();
    } finally {
      await db.closeSafely();
    }

    expect(fs.existsSync(path.join(created.projectRoot, 'project.db-wal'))).toBe(false);
  });
});

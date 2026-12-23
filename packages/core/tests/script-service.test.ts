import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { splitTextIntoChapters } from '@airdirector/shared';
import {
  ProjectScriptService,
  createProjectScaffold,
  decodeTextBuffer,
} from '../src/index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-script-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('splitTextIntoChapters (novel & essay splitter)', () => {
  it('detects Chinese chapter headings and preserves substantial preface', () => {
    const novel = [
      '楔子之前有一段很长的背景引言，讲述了这座雨城十年未晴的传说，每个来到这里的旅人都会被霓虹和潮气包裹，仿佛时间在石板路的倒影里停滞不前，故事正由此悄然展开。',
      '',
      '第一章 雨夜初遇',
      '细雨落在京都的石板路上，林夏撑着伞停在街角。',
      '',
      '第二章 旧书店重逢',
      '陈默推开木门，风铃响起。',
    ].join('\n');

    const chapters = splitTextIntoChapters(novel, { strategy: 'auto' });
    expect(chapters).toHaveLength(3);
    expect(chapters[0]?.title).toBe('序言 / 引子');
    expect(chapters[1]?.title).toBe('第一章 雨夜初遇');
    expect(chapters[1]?.text).toContain('林夏撑着伞');
    expect(chapters[2]?.title).toBe('第二章 旧书店重逢');
  });

  it('detects English Chapter headings and Markdown headings', () => {
    const text = `Chapter 1 Arrival\nThe train stopped in the mist.\n\nChapter 2 Secret\nShe opened the letter.`;
    const chapters = splitTextIntoChapters(text, { strategy: 'auto' });
    expect(chapters).toHaveLength(2);
    expect(chapters[0]?.title).toBe('Chapter 1 Arrival');
    expect(chapters[1]?.title).toBe('Chapter 2 Secret');
  });

  it('falls back to divider lines and supports char_limit splitting', () => {
    const divided = '第一段故事正文\n\n---\n\n第二段故事正文';
    const byDivider = splitTextIntoChapters(divided, { strategy: 'auto' });
    expect(byDivider).toHaveLength(2);

    const longProse = Array.from({ length: 10 }, (_, i) => `段落${i + 1}：${'雨夜街角的微光'.repeat(30)}`).join('\n\n');
    const byLimit = splitTextIntoChapters(longProse, { strategy: 'char_limit', maxCharsPerChapter: 500 });
    expect(byLimit.length).toBeGreaterThan(2);
  });
});

describe('decodeTextBuffer', () => {
  it('decodes UTF-8 BOM and legacy GB18030 Chinese buffers without mojibake', () => {
    const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('第一章 雨夜\r\n正文', 'utf8')]);
    const resUtf8 = decodeTextBuffer(utf8Bom);
    expect(resUtf8.encoding).toBe('utf-8-bom');
    expect(resUtf8.text).toBe('第一章 雨夜\n正文');

    // GB18030 bytes for "第一章" -> B5 DA D2 BB D5 C2
    const gbBytes = Buffer.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2]);
    const resGb = decodeTextBuffer(gbBytes);
    expect(resGb.encoding).toBe('gb18030');
    expect(resGb.text).toBe('第一章');
  });
});

describe('ProjectScriptService lifecycle, migration, stale tracking & locking', () => {
  it('initializes preset-aware defaults (episodic for film, reel for ad)', async () => {
    const root = createTempDir();
    const film = await createProjectScaffold(root, {
      preset: 'film',
      title: '京都雨夜',
      slug: 'kyoto-film',
    });
    const ad = await createProjectScaffold(root, {
      preset: 'ad',
      title: '咖啡广告',
      slug: 'coffee-ad',
    });

    const filmIdx = ProjectScriptService.getIndex(film.projectRoot);
    expect(filmIdx.structureMode).toBe('episodic');
    expect(filmIdx.units).toHaveLength(1);
    expect(filmIdx.units[0]?.code).toBe('CH01');

    const adIdx = ProjectScriptService.getIndex(ad.projectRoot);
    expect(adIdx.structureMode).toBe('reel');
    expect(adIdx.units[0]?.code).toBe('REEL01');
  });

  it('losslessly migrates v1.0 story_script.json to v2.0 with backup and relative paths', async () => {
    const root = createTempDir();
    const proj = await createProjectScaffold(root, {
      preset: 'film',
      title: '旧项目',
      slug: 'legacy-v1',
    });

    const legacyV1 = {
      schemaVersion: '1.0',
      title: '旧项目',
      logline: '雨夜寻人',
      styleNotes: '35mm 胶片',
      charactersNote: '林夏',
      storyOutline: '旧版故事大纲内容',
      scriptMarkdown: '## SC01 街角\n\n[画面] 下雨。',
      updatedAt: '2026-12-20T00:00:00.000Z',
    };
    fs.writeFileSync(
      path.join(proj.projectRoot, '01_brief', 'story_script.json'),
      JSON.stringify(legacyV1, null, 2),
      'utf8'
    );

    const idx = ProjectScriptService.getIndex(proj.projectRoot);
    expect(idx.schemaVersion).toBe('2.0');
    expect(idx.bible.logline).toBe('雨夜寻人');
    expect(idx.units).toHaveLength(1);
    expect(idx.units[0]?.expandedRelPath).toBe('01_brief/story/u01_expanded.md');
    expect(idx.units[0]?.scriptRelPath).toBe('01_brief/scripts/u01_v001.md');
    expect(fs.existsSync(path.join(proj.projectRoot, '01_brief', 'story_script.v1.bak.json'))).toBe(true);

    const content = ProjectScriptService.readUnitContent(proj.projectRoot, 'u01');
    expect(content.expandedText).toBe('旧版故事大纲内容');
    expect(content.scriptText).toBe('## SC01 街角\n\n[画面] 下雨。');
  });

  it('imports external novel file, commits chapters, tracks stale script, and versions on unlock', async () => {
    const root = createTempDir();
    const proj = await createProjectScaffold(root, {
      preset: 'film',
      title: '小说改编测试',
      slug: 'novel-test',
    });

    const externalNovelPath = path.join(root, 'gemini_draft.txt');
    fs.writeFileSync(
      externalNovelPath,
      '第一章 起点\n他站在雨里，心里很乱。\n\n第二章 转折\n她转身离去。',
      'utf8'
    );

    const archived = ProjectScriptService.archiveImportedTextFile(
      proj.projectRoot,
      externalNovelPath
    );
    expect(archived.relPath.startsWith('01_brief/sources/')).toBe(true);
    expect(archived.relPath.startsWith('/')).toBe(false);

    const drafts = splitTextIntoChapters(archived.text, { strategy: 'auto' });
    const committed = ProjectScriptService.commitSplitUnits(proj.projectRoot, {
      mode: 'replace',
      units: drafts.map((d) => ({ title: d.title, sourceText: d.text })),
      importRecords: [archived.importRecord],
    });
    expect(committed.units).toHaveLength(2);
    expect(committed.imports).toHaveLength(1);
    expect(committed.units[0]?.storyStatus).toBe('raw');

    // Expand chapter 1
    const expanded = ProjectScriptService.saveUnitContent(proj.projectRoot, {
      unitId: committed.units[0]!.id,
      field: 'expanded',
      content: '冷雨打湿他的肩头，他指尖微微发抖，脑海里不断闪过三年前那个未完的承诺。',
      storySummary: '男主在雨夜陷入回忆与动摇。',
    });
    expect(expanded.index.units[0]?.storyStatus).toBe('expanded');

    // Convert chapter 1 to screenplay
    const scripted = ProjectScriptService.saveUnitContent(proj.projectRoot, {
      unitId: committed.units[0]!.id,
      field: 'script',
      content: '## SC01 雨夜街角 · 夜 · 外\n\n[画面] 雨水顺着伞骨滑落，他攥紧衣角。',
    });
    expect(scripted.index.units[0]?.scriptStatus).toBe('draft');
    expect(scripted.index.units[0]?.derivedFromStoryHash).toBe(scripted.index.units[0]?.storyHash);

    // Editing upstream expanded story marks draft script as stale!
    const editedStory = ProjectScriptService.saveUnitContent(proj.projectRoot, {
      unitId: committed.units[0]!.id,
      field: 'expanded',
      content: '冷雨打湿他的肩头，他猛地合上雨伞，决定今晚把真相说出口。',
    });
    expect(editedStory.index.units[0]?.scriptStatus).toBe('stale');

    // Re-save script -> clears stale; lock -> blocks edits; unlock -> bumps to v002 preserving v001!
    ProjectScriptService.saveUnitContent(proj.projectRoot, {
      unitId: committed.units[0]!.id,
      field: 'script',
      content: '## SC01 雨夜街角 · 夜 · 外\n\n[画面] 他猛地收起雨伞，目光坚定。',
    });
    const locked = ProjectScriptService.lockUnit(proj.projectRoot, {
      unitId: committed.units[0]!.id,
      stage: 'script',
      locked: true,
    });
    expect(locked.index.units[0]?.scriptStatus).toBe('locked');

    expect(() =>
      ProjectScriptService.saveUnitContent(proj.projectRoot, {
        unitId: committed.units[0]!.id,
        field: 'script',
        content: '尝试覆盖已锁定剧本',
      })
    ).toThrow(/锁定/);

    const unlocked = ProjectScriptService.lockUnit(proj.projectRoot, {
      unitId: committed.units[0]!.id,
      stage: 'script',
      locked: false,
    });
    expect(unlocked.index.units[0]?.scriptVersion).toBe(2);
    expect(unlocked.index.units[0]?.scriptRelPath).toBe('01_brief/scripts/u01_v002.md');
    expect(unlocked.content.scriptVersions).toEqual([1, 2]);
    expect(
      ProjectScriptService.readUnitScriptVersion(proj.projectRoot, committed.units[0]!.id, 1)
    ).toContain('猛地收起雨伞');

    // Export Shooting Script v1.1 with zero absolute paths
    const exported = ProjectScriptService.exportShootingScriptV1_1(proj.projectRoot);
    expect(exported.relPath.startsWith('01_brief/exports/')).toBe(true);
    const exportedJson = JSON.parse(
      fs.readFileSync(path.join(proj.projectRoot, exported.relPath), 'utf8')
    );
    expect(exportedJson.format).toBe('airdirector-script');
    expect(exportedJson.schemaVersion).toBe('1.1');
    expect(exportedJson.groups).toHaveLength(2);
  });

  it('supports splitting and merging chapters cleanly', async () => {
    const root = createTempDir();
    const proj = await createProjectScaffold(root, {
      preset: 'film',
      title: '拆分合并测试',
      slug: 'split-merge',
    });
    const idx = ProjectScriptService.getIndex(proj.projectRoot);
    const u1 = idx.units[0]!.id;
    const text = '上半章内容很长。\n\n下半章内容也很长。';
    ProjectScriptService.saveUnitContent(proj.projectRoot, {
      unitId: u1,
      field: 'source',
      content: text,
    });

    const splitOffset = text.indexOf('下半章');
    const splitRes = ProjectScriptService.splitUnit(proj.projectRoot, {
      unitId: u1,
      stage: 'story',
      splitOffset,
      newTitle: '第 2 章',
    });
    expect(splitRes.index.units).toHaveLength(2);
    expect(ProjectScriptService.readUnitContent(proj.projectRoot, u1).sourceText).toBe('上半章内容很长。');
    expect(ProjectScriptService.readUnitContent(proj.projectRoot, splitRes.newUnitId).sourceText).toBe('下半章内容也很长。');

    const merged = ProjectScriptService.mergeUnits(proj.projectRoot, {
      firstUnitId: u1,
      secondUnitId: splitRes.newUnitId,
    });
    expect(merged.units).toHaveLength(1);
    expect(ProjectScriptService.readUnitContent(proj.projectRoot, u1).sourceText).toContain('下半章内容也很长。');
  });
});

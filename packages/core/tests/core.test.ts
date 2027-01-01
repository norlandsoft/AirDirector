import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GENRE_PRESETS,
  GENRE_WORKFLOW_LABELS,
  resolveShotShootMode,
} from '@airdirector/shared';
import {
  BudgetGuard,
  CircuitBreaker,
  LibraryDB,
  PathGuardError,
  ProjectDB,
  RelativePathGuard,
  SettingsDB,
  StructuredLogger,
  buildProjectArchivePlan,
  computeChapterContentHash,
  computeFileSha256,
  computeRecipeHash,
  createProjectScaffold,
  evaluateChapterCacheState,
  executeSmartArchive,
  planSmartArchive,
  queryGlobalAssets,
  queryProjectAssets,
  scanProjects,
} from '../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('RelativePathGuard', () => {
  it('accepts valid POSIX relative paths', () => {
    expect(RelativePathGuard.assertValidRelPath('02_takes/ch02/shot_014_v02.mp4')).toBe(
      '02_takes/ch02/shot_014_v02.mp4'
    );
  });

  it('rejects absolute paths, drive letters, backslashes, and traversal', () => {
    expect(() => RelativePathGuard.assertValidRelPath('/etc/passwd')).toThrow(PathGuardError);
    expect(() => RelativePathGuard.assertValidRelPath('C:/media/a.mp4')).toThrow(PathGuardError);
    expect(() => RelativePathGuard.assertValidRelPath('02_takes\\ch01\\a.mp4')).toThrow(
      PathGuardError
    );
    expect(() => RelativePathGuard.assertValidRelPath('02_takes/../project.db')).toThrow(
      PathGuardError
    );
  });

  it('enforces delete allowlist strictly for 02_takes/ and 03_edit/', () => {
    const root = makeTempDir();
    expect(RelativePathGuard.assertDeletable(root, '02_takes/ch01/old.mp4')).toBe(
      path.join(root, '02_takes', 'ch01', 'old.mp4')
    );
    expect(() => RelativePathGuard.assertDeletable(root, '04_out/master.mp4')).toThrow(
      PathGuardError
    );
    expect(() => RelativePathGuard.assertDeletable(root, 'project.db')).toThrow(PathGuardError);
  });
});

describe('Hashing & RecipeHash', () => {
  it('computes identical Recipe Hash regardless of param key or ref ordering', () => {
    const h1 = computeRecipeHash({
      modelTier: 'h3_draft',
      prompt: 'rainy kyoto  street',
      params: { seed: 42, motion: 0.6 },
      referenceSha256s: ['bbb', 'aaa'],
    });
    const h2 = computeRecipeHash({
      modelTier: 'H3_DRAFT',
      prompt: ' rainy kyoto street ',
      params: { motion: 0.6, seed: 42 },
      referenceSha256s: ['aaa', 'bbb', 'aaa'],
    });
    expect(h1).toBe(h2);
  });

  it('computes deterministic SHA-256 for files', async () => {
    const root = makeTempDir();
    const filePath = path.join(root, 'sample.txt');
    fs.writeFileSync(filePath, 'airdirector', 'utf8');
    const digest = await computeFileSha256(filePath);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('Workspace isolation & ProjectDB WAL lifecycle', () => {
  it('creates isolated 5-dir projects and leaves no -wal/-shm after closeSafely', async () => {
    const projectsRoot = makeTempDir();
    const created = await createProjectScaffold(projectsRoot, {
      title: '京都雨夜',
      preset: 'film',
      slug: 'kyoto-rain',
    });

    expect(fs.existsSync(path.join(created.projectRoot, '01_brief'))).toBe(true);
    expect(fs.existsSync(path.join(created.projectRoot, '02_takes'))).toBe(true);
    expect(fs.existsSync(path.join(created.projectRoot, '03_edit'))).toBe(true);
    expect(fs.existsSync(path.join(created.projectRoot, '04_out'))).toBe(true);
    expect(fs.existsSync(path.join(created.projectRoot, 'archive'))).toBe(true);
    expect(fs.existsSync(path.join(created.projectRoot, 'project.db-wal'))).toBe(false);
    expect(fs.existsSync(path.join(created.projectRoot, 'project.db-shm'))).toBe(false);

    const listed = scanProjects(projectsRoot);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.projectId).toBe(created.summary.projectId);

    const db = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    expect(db.getSchemaVersion()).toBe(4);
    const chapters = db.listChapters();
    expect(chapters).toHaveLength(1);

    const shot = await db.createShot({
      id: 'shot-1',
      chapterId: chapters[0]!.id,
      shotNo: 1,
      sortOrder: 1,
    });
    const take = await db.addTake({
      id: 'take-1',
      shotId: shot.id,
      version: 'v01',
      engine: 'minimax_h3',
      tier: 'draft',
      recipeHash: 'recipe-abc',
      fileRelPath: '02_takes/ch01/shot_001_v01.mp4',
      fileSha256: 'deadbeef',
    });
    expect(db.findTakeByRecipeHash('recipe-abc')?.id).toBe(take.id);

    await db.addLink({
      id: 'link-1',
      shotId: shot.id,
      assetSha256: 'asset-hash-1',
      assetCategory: 'characters',
      hintRelPath: 'characters/protagonist.png',
    });
    expect(db.listLinks()).toHaveLength(1);

    await db.closeSafely();
    expect(fs.existsSync(path.join(created.projectRoot, 'project.db-wal'))).toBe(false);
  });
});

describe('BudgetGuard & CircuitBreaker', () => {
  it('allows cache hits at zero cost and warns/blocks at 80%/100%', () => {
    const base = {
      todaySpentCny: 38,
      dailyLimitCny: 50,
      sessionSpentCny: 10,
      sessionLimitCny: 30,
    };
    expect(BudgetGuard.evaluate(base, 5, true).level).toBe('ok');
    expect(BudgetGuard.evaluate(base, 5, false).level).toBe('warn');
    const blocked = BudgetGuard.evaluate(base, 20, false);
    expect(blocked.allowed).toBe(false);
    expect(blocked.level).toBe('blocked');
  });

  it('triggers fallback recommendation after 2 consecutive failures', () => {
    expect(CircuitBreaker.onFailure(0).triggered).toBe(false);
    const second = CircuitBreaker.onFailure(1);
    expect(second.triggered).toBe(true);
    expect(second.recommendedAction).toBe('fallback_previz_or_keyframe');
    expect(CircuitBreaker.onSuccess().failStreak).toBe(0);
  });
});

describe('Chapter cache & SmartArchive planning', () => {
  it('invalidates chapter cache when a shot take changes', () => {
    const h1 = computeChapterContentHash({
      exportProfile: '1080p30_standard_master',
      shots: [{ shotId: 's1', approvedTakeSha256: 'aaa', inMs: 0, outMs: 4000 }],
      audioSliceHash: 'aud1',
      subtitleSliceHash: 'sub1',
    });
    const h2 = computeChapterContentHash({
      exportProfile: '1080p30_standard_master',
      shots: [{ shotId: 's1', approvedTakeSha256: 'bbb', inMs: 0, outMs: 4000 }],
      audioSliceHash: 'aud1',
      subtitleSliceHash: 'sub1',
    });
    expect(evaluateChapterCacheState(h1, h1, true)).toBe('cached');
    expect(evaluateChapterCacheState(h1, h2, true)).toBe('reencode');
    expect(evaluateChapterCacheState(h1, h1, false)).toBe('reencode');
  });

  it('computes archive savings while enforcing deletion allowlist', () => {
    const root = makeTempDir();
    const plan = planSmartArchive(
      root,
      1000,
      [
        { relPath: '02_takes/ch01/discarded.mp4', sizeBytes: 400, kind: 'unapproved_take' },
        { relPath: '03_edit/proxies/p1.mp4', sizeBytes: 200, kind: 'proxy_or_cache' },
      ],
      {
        pruneUnapprovedTakes: true,
        cleanProxiesAndCache: true,
        walCheckpoint: true,
        packRefsSnapshot: true,
      }
    );
    expect(plan.estimatedReclaimedBytes).toBe(600);
    expect(plan.estimatedArchivedBytes).toBe(400);
  });
});

describe('SettingsDB (display settings & workstations)', () => {
  it('persists display settings and manages AutoDL/ComfyUI/Tela workstations', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'settings.db');
    const sdb = new SettingsDB(dbPath);

    const defaults = sdb.getDisplaySettings();
    expect(defaults.themeMode).toBe('dark');
    expect(defaults.language).toBe('zh');

    const updated = await sdb.setDisplaySettings({
      themeMode: 'light',
      language: 'en',
      fontSize: 15,
    });
    expect(updated.themeMode).toBe('light');
    expect(updated.language).toBe('en');
    expect(updated.fontSize).toBe(15);

    const ws1 = await sdb.upsertWorkstation({
      name: 'AutoDL-4090-ComfyUI',
      provider: 'autodl',
      serviceType: 'comfyui',
      baseUrl: 'https://demo.seetacloud.com:8443/',
      sshHost: 'connect.westb.seetacloud.com',
      sshPort: 22345,
      authToken: '',
      enabled: true,
      isDefault: true,
      notes: 'Primary render node',
    });
    expect(ws1.baseUrl).toBe('https://demo.seetacloud.com:8443');
    expect(ws1.isDefault).toBe(true);

    const ws2 = await sdb.upsertWorkstation({
      name: 'AutoDL-Tela',
      provider: 'autodl',
      serviceType: 'tela',
      baseUrl: 'https://tela.seetacloud.com:8443',
      enabled: true,
      isDefault: true,
    });
    expect(sdb.listWorkstations()).toHaveLength(2);

    await sdb.updateWorkstationStatus(ws1.id, 'online', 42, new Date().toISOString());
    expect(sdb.getWorkstation(ws1.id)?.lastStatus).toBe('online');
    expect(sdb.getWorkstation(ws1.id)?.lastLatencyMs).toBe(42);

    await sdb.deleteWorkstation(ws2.id);
    expect(sdb.listWorkstations()).toHaveLength(1);

    await sdb.closeSafely();
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(false);
  });

  it('supports minimal 3-field workstation upsert, provider inference, and preserving auto-probed specs', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'settings-minimal.db');
    const sdb = new SettingsDB(dbPath);

    const ws = await sdb.upsertWorkstation({
      name: '北京B区服务器',
      agentUrl: 'https://uu126024-demo.bjb2.seetacloud.com:8443/',
      baseUrl: 'https://u126024-demo.bjb2.seetacloud.com:8443/',
    });
    expect(ws.provider).toBe('autodl');
    expect(ws.serviceType).toBe('comfyui');
    expect(ws.agentUrl).toBe('https://uu126024-demo.bjb2.seetacloud.com:8443');
    expect(ws.baseUrl).toBe('https://u126024-demo.bjb2.seetacloud.com:8443');
    expect(ws.isDefault).toBe(true);
    expect(ws.gpuModel).toBe('');

    await sdb.updateWorkstationStatus(ws.id, 'online', 35, new Date().toISOString(), 'running', {
      gpuModel: 'NVIDIA GeForce RTX 5090 32GB',
      provider: 'autodl',
      telaMode: 'standalone',
    });

    // Editing only the 3 fields must preserve auto-probed gpuModel & telaMode
    const edited = await sdb.upsertWorkstation({
      id: ws.id,
      name: '北京B区主节点',
      agentUrl: 'https://uu126024-demo.bjb2.seetacloud.com:8443',
      baseUrl: 'https://u126024-demo.bjb2.seetacloud.com:8443',
    });
    expect(edited.name).toBe('北京B区主节点');
    expect(edited.gpuModel).toBe('NVIDIA GeForce RTX 5090 32GB');
    expect(edited.telaMode).toBe('standalone');
    expect(edited.isDefault).toBe(true);

    await sdb.closeSafely();
  });
});

describe('Scene creation (SC prefix) & drag-and-drop reorder persistence', () => {
  it('initializes film project with SC01 and persists reordered scenes', async () => {
    const dir = makeTempDir();
    const created = await createProjectScaffold(dir, {
      preset: 'film',
      slug: 'scene-order',
      title: 'Scene Order',
    });

    const db = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    const initial = db.listChapters();
    expect(initial).toHaveLength(1);
    expect(initial[0].code).toBe('SC01');

    const sc2 = await db.createChapter({
      id: `${created.summary.projectId}-SC02`,
      code: 'SC02',
      title: '霓虹追逐',
      sortOrder: 2,
    });
    const sc3 = await db.createChapter({
      id: `${created.summary.projectId}-SC03`,
      code: 'SC03',
      title: '天台对峙',
      sortOrder: 3,
    });

    const reordered = await db.reorderChapters([sc3.id, initial[0].id, sc2.id]);
    expect(reordered.map((c) => c.code)).toEqual(['SC03', 'SC01', 'SC02']);
    expect(reordered.map((c) => c.sortOrder)).toEqual([1, 2, 3]);

    // Verify order persists across DB reopen
    await db.closeSafely();
    const reopened = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    expect(reopened.listChapters().map((c) => c.code)).toEqual(['SC03', 'SC01', 'SC02']);

    // Verify shot drag-and-drop reorder keeps shot IDs intact while renumbering shotNo & sortOrder
    const chId = initial[0].id;
    const s1 = await reopened.createShot({
      id: `${chId}-s001`,
      chapterId: chId,
      shotNo: 1,
      title: '全景建立',
      sortOrder: 1,
      brief: { framing: 'WS', durationSec: 5, prompt: '雨夜街角广角建立' },
    });
    expect(s1.brief?.framing).toBe('WS');
    expect(s1.brief?.durationSec).toBe(5);
    const s2 = await reopened.createShot({
      id: `${chId}-s002`,
      chapterId: chId,
      shotNo: 2,
      title: '中景跟拍',
      sortOrder: 2,
    });
    const s3 = await reopened.createShot({
      id: `${chId}-s003`,
      chapterId: chId,
      shotNo: 3,
      title: '特写回眸',
      sortOrder: 3,
    });

    await reopened.reorderShots(chId, [s3.id, s1.id, s2.id]);
    const orderedShots = reopened.listShotsByChapter(chId);
    expect(orderedShots.map((s) => s.id)).toEqual([s3.id, s1.id, s2.id]);
    expect(orderedShots.map((s) => s.shotNo)).toEqual([1, 2, 3]);
    expect(orderedShots.map((s) => s.sortOrder)).toEqual([1, 2, 3]);

    await reopened.closeSafely();
    const reopenedAgain = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    expect(reopenedAgain.listShotsByChapter(chId).map((s) => s.id)).toEqual([s3.id, s1.id, s2.id]);

    // Verify full shot brief update (title, start/end frames, reference assets, camera & engine params)
    const edited = await reopenedAgain.updateShotBrief(s1.id, {
      title: '雨夜霓虹全景（修订）',
      negativePrompt: '畸变, 水印',
      cameraAngle: '俯拍',
      lensMm: '35mm',
      lighting: '霓虹雨夜',
      engine: 'minimax-h3',
      cfgScale: 7.5,
      seed: 123456,
      startFrameRelPath: '02_frames/ch01/shot_001/start_iris.jpg',
      startFrameSource: 'local',
      referenceAssets: [
        {
          assetId: 'pa-test',
          source: 'local',
          sha256: 'b'.repeat(64),
          title: '定妆照',
          relPath: '01_brief/assets/makeup/iris.jpg',
          role: 'character',
        },
      ],
    });
    expect(edited?.title).toBe('雨夜霓虹全景（修订）');
    expect(edited?.status).toBe('keyframe');
    expect(edited?.brief?.cameraAngle).toBe('俯拍');
    expect(edited?.brief?.referenceAssets).toHaveLength(1);

    // Clearing startFrameRelPath with null removes it cleanly
    const cleared = await reopenedAgain.updateShotBrief(s1.id, {
      startFrameRelPath: null,
      seed: null,
    });
    expect(cleared?.brief?.startFrameRelPath).toBeUndefined();
    expect(cleared?.brief?.seed).toBeUndefined();

    // Verify scene-level continuity note & single-shot override/reset
    const updatedChapter = await reopenedAgain.updateChapterContinuity(
      chId,
      '深夜小雨、冷蓝霓虹湿反光；林夏穿黑色风衣持透明长柄伞。'
    );
    expect(updatedChapter?.continuityNote).toBe(
      '深夜小雨、冷蓝霓虹湿反光；林夏穿黑色风衣持透明长柄伞。'
    );
    const overriddenShot = await reopenedAgain.updateShotBrief(s1.id, {
      continuityNote: '本镜临时收起雨伞，风衣肩部雨滴反光。',
    });
    expect(overriddenShot?.brief?.continuityNote).toBe('本镜临时收起雨伞，风衣肩部雨滴反光。');
    const resetShot = await reopenedAgain.updateShotBrief(s1.id, { continuityNote: '' });
    expect(resetShot?.brief?.continuityNote).toBe('');

    // Verify deleting a shot re-normalizes shot_no and sort_order
    expect(await reopenedAgain.deleteShot(s1.id)).toBe(true);
    expect(await reopenedAgain.deleteShot('non-existent-shot')).toBe(false);
    const afterShotDelete = reopenedAgain.listShotsByChapter(chId);
    expect(afterShotDelete.map((s) => s.id)).toEqual([s3.id, s2.id]);
    expect(afterShotDelete.map((s) => s.shotNo)).toEqual([1, 2]);
    expect(afterShotDelete.map((s) => s.sortOrder)).toEqual([1, 2]);

    // Verify deleting a chapter cascades to its shots and re-normalizes chapter sort_order
    expect(await reopenedAgain.deleteChapter(chId)).toBe(true);
    expect(await reopenedAgain.deleteChapter('non-existent-chapter')).toBe(false);
    expect(reopenedAgain.listShotsByChapter(chId)).toHaveLength(0);
    const remainingChapters = reopenedAgain.listChapters();
    expect(remainingChapters.map((c) => c.id)).not.toContain(chId);
    expect(remainingChapters.map((c) => c.sortOrder)).toEqual(
      remainingChapters.map((_, idx) => idx + 1)
    );

    // Verify importStoryboard persists sourceUnitId and sourceUnitTitle
    const imported = await reopenedAgain.importStoryboard(created.summary.projectId, {
      chapters: [
        {
          code: 'SC99',
          title: '低温书房内法医推翻自杀假象',
          sourceUnitId: 'u01',
          sourceUnitTitle: '01 低温书房与循环遗言',
          shots: [
            { shotNo: 1, title: '书房全景', prompt: '低温书房全景' },
            { shotNo: 2, title: '法医特写', prompt: '法医检查尸体' },
          ],
        },
      ],
    });
    expect(imported.chaptersUpserted).toBe(1);
    const importedChapter = reopenedAgain.listChapters().find((c) => c.code === 'SC99');
    expect(importedChapter?.sourceUnitId).toBe('u01');
    expect(importedChapter?.sourceUnitTitle).toBe('01 低温书房与循环遗言');

    // Verify ProjectDB.deleteTake protects approved takes and deletes unapproved ones
    const importedShots = reopenedAgain.listShotsByChapter(importedChapter!.id);
    const targetShotId = importedShots[0]!.id;
    await reopenedAgain.addTake({
      id: 'take-v01',
      shotId: targetShotId,
      version: 'v01',
      engine: 'comfyui',
      tier: 'draft',
      recipeHash: 'a'.repeat(64),
      fileSha256: '1'.repeat(64),
      fileRelPath: '02_takes/SC99/shot_001_v01.mp4',
    });
    await reopenedAgain.addTake({
      id: 'take-v02',
      shotId: targetShotId,
      version: 'v02',
      engine: 'comfyui',
      tier: 'draft',
      recipeHash: 'b'.repeat(64),
      fileSha256: '2'.repeat(64),
      fileRelPath: '02_takes/SC99/shot_001_v02.mp4',
    });
    await reopenedAgain.approveTake(targetShotId, 'take-v02');

    // Locked/approved take cannot be deleted
    await expect(reopenedAgain.deleteTake(targetShotId, 'take-v02')).rejects.toThrow(
      /已锁定的素材不可删除/
    );

    // Unapproved take can be deleted cleanly
    const deleteRes = await reopenedAgain.deleteTake(targetShotId, 'take-v01');
    expect(deleteRes).toMatchObject({
      deleted: true,
      fileRelPath: '02_takes/SC99/shot_001_v01.mp4',
      remainingCount: 1,
      fileStillReferenced: false,
    });
    expect(reopenedAgain.listTakesByShot(targetShotId).map((t) => t.id)).toEqual(['take-v02']);

    // Deleting non-existent take returns deleted: false
    const missingRes = await reopenedAgain.deleteTake(targetShotId, 'take-missing');
    expect(missingRes.deleted).toBe(false);

    await reopenedAgain.closeSafely();
  });
});

describe('resolveShotShootMode', () => {
  it('defaults to ingredients when shootMode and frames are absent', () => {
    expect(resolveShotShootMode(undefined)).toBe('ingredients');
    expect(resolveShotShootMode(null)).toBe('ingredients');
    expect(resolveShotShootMode({})).toBe('ingredients');
  });

  it('infers frames when shootMode is unset but start or end frame exists', () => {
    expect(resolveShotShootMode({ startFrameRelPath: '03_assets/start.png' })).toBe('frames');
    expect(resolveShotShootMode({ endFrameRelPath: '03_assets/end.png' })).toBe('frames');
  });

  it('respects explicit shootMode over attached assets', () => {
    expect(
      resolveShotShootMode({
        shootMode: 'frames',
        referenceAssets: [
          {
            assetId: 'a1',
            source: 'local',
            sha256: '0123456789abcdef0123456789abcdef',
            title: 'Ref',
            relPath: '03_assets/ref.png',
            role: 'character',
          },
        ],
      })
    ).toBe('frames');

    expect(
      resolveShotShootMode({
        shootMode: 'ingredients',
        startFrameRelPath: '03_assets/start.png',
      })
    ).toBe('ingredients');
  });
});

describe('Managed asset tags CRUD', () => {
  it('supports create, rename (with merge), and delete in ProjectDB and LibraryDB', async () => {
    const dir = makeTempDir();
    const projectDb = new ProjectDB(path.join(dir, 'project.db'));
    const libraryDb = new LibraryDB(path.join(dir, 'library.db'));

    // ProjectDB: create unused managed tag and attach tags to assets
    const createdProj = await projectDb.createManagedTag('#雨夜');
    expect(createdProj).toEqual({ tag: '雨夜', created: true });
    expect((await projectDb.createManagedTag('雨夜')).created).toBe(false);

    await projectDb.upsertProjectAsset({
      id: 'pa-1',
      sha256: 'a'.repeat(64),
      category: 'scene',
      title: 'Scene A',
      relPath: '03_assets/scene_a.png',
      fileSizeBytes: 1234,
      mimeType: 'image/png',
      tags: ['霓虹', '夜景'],
    });
    await projectDb.upsertProjectAsset({
      id: 'pa-2',
      sha256: 'b'.repeat(64),
      category: 'scene',
      title: 'Scene B',
      relPath: '03_assets/scene_b.png',
      fileSizeBytes: 2345,
      mimeType: 'image/png',
      tags: ['霓虹'],
    });

    // Unused managed tag appears with count 0
    const beforeProj = queryProjectAssets(projectDb, libraryDb);
    expect(beforeProj.tagCounts).toEqual(
      expect.arrayContaining([
        { tag: '霓虹', count: 2 },
        { tag: '夜景', count: 1 },
        { tag: '雨夜', count: 0 },
      ])
    );

    // Rename '霓虹' -> '夜景' (merges cleanly on pa-1 without PK collision)
    const renamedProj = await projectDb.renameManagedTag('霓虹', '夜景');
    expect(renamedProj).toEqual({ oldTag: '霓虹', newTag: '夜景', updatedAssets: 2 });
    const afterRenameProj = queryProjectAssets(projectDb, libraryDb);
    expect(afterRenameProj.tagCounts.find((t) => t.tag === '霓虹')).toBeUndefined();
    expect(afterRenameProj.tagCounts.find((t) => t.tag === '夜景')).toEqual({
      tag: '夜景',
      count: 2,
    });

    // Delete '夜景' detaches from both assets and removes from managed_tags
    const deletedProj = await projectDb.deleteManagedTag('夜景');
    expect(deletedProj).toEqual({ tag: '夜景', updatedAssets: 2 });
    const afterDeleteProj = queryProjectAssets(projectDb, libraryDb);
    expect(afterDeleteProj.tagCounts.find((t) => t.tag === '夜景')).toBeUndefined();

    // LibraryDB: create, rename, delete
    await libraryDb.createManagedTag('赛博');
    await libraryDb.upsertAsset({
      sha256: 'c'.repeat(64),
      category: 'env',
      title: 'Cyber Street',
      relPath: 'env/street.png',
      fileSizeBytes: 4096,
      mimeType: 'image/png',
      tags: ['赛博'],
    });
    const renamedLib = await libraryDb.renameManagedTag('赛博', '未来城市');
    expect(renamedLib).toEqual({ oldTag: '赛博', newTag: '未来城市', updatedAssets: 1 });
    expect(queryGlobalAssets(libraryDb).tagCounts).toEqual([{ tag: '未来城市', count: 1 }]);

    const deletedLib = await libraryDb.deleteManagedTag('未来城市');
    expect(deletedLib).toEqual({ tag: '未来城市', updatedAssets: 1 });
    expect(queryGlobalAssets(libraryDb).tagCounts).toEqual([]);

    await projectDb.closeSafely();
    await libraryDb.closeSafely();
  });
});

describe('P0 Genre Preset Baseline, Cost Ledger, Fail Streak & Smart Archive Executor', () => {
  it('sets nature to 4K 60fps and the other 5 genres to 1080p high-bitrate 24fps', () => {
    expect(GENRE_PRESETS.nature.width).toBe(3840);
    expect(GENRE_PRESETS.nature.height).toBe(2160);
    expect(GENRE_PRESETS.nature.fps).toBe(60);
    expect(GENRE_PRESETS.nature.defaultExportProfile).toBe('4k60_nature_master');

    for (const preset of ['film', 'ad', 'podcast', 'vlog', 'tutorial'] as const) {
      expect(GENRE_PRESETS[preset].width).toBe(1920);
      expect(GENRE_PRESETS[preset].height).toBe(1080);
      expect(GENRE_PRESETS[preset].fps).toBe(24);
      expect(GENRE_PRESETS[preset].defaultExportProfile).toBe('1080p24_high_master');
    }
  });

  it('tracks cost ledger totals, shot fail_streak circuit breaker, and executes full Smart Archive safely', async () => {
    const root = makeTempDir();
    const projectsRoot = path.join(root, 'projects');
    const libraryRoot = path.join(root, 'library');
    fs.mkdirSync(projectsRoot, { recursive: true });
    fs.mkdirSync(path.join(libraryRoot, 'characters'), { recursive: true });

    const created = await createProjectScaffold(projectsRoot, {
      title: '测试美剧',
      preset: 'film',
      slug: 'test-drama',
    });
    const projectRoot = created.projectRoot;
    const db = new ProjectDB(path.join(projectRoot, 'project.db'));
    const libDb = new LibraryDB(path.join(libraryRoot, 'library.db'));

    const ch = db.listChapters()[0]!;
    const shot = await db.createShot({ id: 's1', chapterId: ch.id, shotNo: 10, title: 'Opening', sortOrder: 10 });

    // Fail streak & Circuit Breaker
    expect(await db.incrementShotFailStreak(shot.id)).toBe(1);
    const streak2 = await db.incrementShotFailStreak(shot.id);
    expect(streak2).toBe(2);
    expect(CircuitBreaker.evaluate(streak2).triggered).toBe(true);

    // Create approved + unapproved take files + proxy + global link
    const approvedRel = '02_takes/sc01/shot_010_v02.mp4';
    const draftRel = '02_takes/sc01/shot_010_v01.mp4';
    const proxyRel = '03_edit/proxies/shot_010.mp4';
    fs.mkdirSync(path.join(projectRoot, '02_takes/sc01'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, approvedRel), Buffer.alloc(4096, 1));
    fs.writeFileSync(path.join(projectRoot, draftRel), Buffer.alloc(8192, 2));
    fs.writeFileSync(path.join(projectRoot, proxyRel), Buffer.alloc(2048, 3));

    const libFileRel = 'characters/hero.png';
    fs.writeFileSync(path.join(libraryRoot, libFileRel), Buffer.from('hero-image-bytes'));
    const libSha = await computeFileSha256(path.join(libraryRoot, libFileRel));
    await libDb.upsertAsset({
      sha256: libSha,
      category: 'characters',
      title: 'Hero',
      relPath: libFileRel,
      fileSizeBytes: 16,
      mimeType: 'image/png',
    });

    const t1 = await db.addTake({
      id: 'take_1',
      shotId: shot.id,
      version: 'v01',
      engine: 'tela',
      tier: 'draft',
      fileRelPath: draftRel,
      fileSha256: await computeFileSha256(path.join(projectRoot, draftRel)),
      costCny: 0.5,
    });
    const t2 = await db.addTake({
      id: 'take_2',
      shotId: shot.id,
      version: 'v02',
      engine: 'tela',
      tier: 'master',
      fileRelPath: approvedRel,
      fileSha256: await computeFileSha256(path.join(projectRoot, approvedRel)),
      costCny: 1.5,
    });
    await db.approveTake(shot.id, t2.id);
    // Approving resets fail_streak to 0
    expect(db.listAllShots()[0]?.failStreak).toBe(0);

    await db.addLink({
      id: 'link_1',
      shotId: shot.id,
      assetSha256: libSha,
      assetCategory: 'characters',
      hintRelPath: libFileRel,
    });

    // Cost ledger
    await db.recordCostLedger({
      id: 'c1',
      sessionId: 'sess_a',
      engine: 'tela',
      shotId: shot.id,
      takeId: t1.id,
      amountCny: 0.5,
      cacheHit: false,
    });
    await db.recordCostLedger({
      id: 'c2',
      sessionId: 'sess_a',
      engine: 'tela',
      shotId: shot.id,
      takeId: t2.id,
      amountCny: 1.5,
      cacheHit: false,
    });
    const totals = db.getBudgetLedgerTotals('sess_a');
    expect(totals.todaySpentCny).toBeCloseTo(2.0, 3);
    expect(totals.sessionSpentCny).toBeCloseTo(2.0, 3);

    // Chapter cache update
    await db.updateChapterCache(ch.id, 'cached', '03_edit/segment_cache/1080p24_high_master/SC01_1.mp4', 'hash123');
    expect(db.listChapters()[0]?.cacheStatus).toBe('cached');

    // Smart Archive plan + execute
    const opts = {
      pruneUnapprovedTakes: true,
      cleanProxiesAndCache: true,
      walCheckpoint: true,
      packRefsSnapshot: true,
    };
    const plan = buildProjectArchivePlan(projectRoot, db, opts);
    expect(plan.filesToDelete.map((f) => f.relPath).sort()).toEqual([draftRel, proxyRel].sort());
    expect(plan.estimatedReclaimedBytes).toBe(8192 + 2048);

    const execRes = await executeSmartArchive({
      projectRoot,
      projectDb: db,
      libraryRoot,
      libraryDb: libDb,
      options: opts,
    });
    expect(execRes.deletedFilesCount).toBe(2);
    expect(execRes.snapshottedLinksCount).toBe(1);
    expect(execRes.walCheckpointed).toBe(true);
    expect(execRes.residualWalFiles).toEqual([]);
    expect(execRes.checksumFileRelPath).toBe('archive/checksums.sha256');
    expect(fs.existsSync(path.join(projectRoot, draftRel))).toBe(false);
    expect(fs.existsSync(path.join(projectRoot, proxyRel))).toBe(false);
    expect(fs.existsSync(path.join(projectRoot, approvedRel))).toBe(true);
    expect(fs.existsSync(path.join(projectRoot, 'archive/checksums.sha256'))).toBe(true);
    // Recipe row for pruned take stays in SQLite with is_pruned = 1
    const allTakesIncludingPruned = db.listAllTakes(true);
    expect(allTakesIncludingPruned.find((t) => t.id === t1.id)?.isPruned).toBe(true);

    // Phase P3: Proxy relPath update + ASR segments persistence
    const updatedProxy = await db.updateTakeProxyRelPath(t2.id, '03_proxy/t2_720p.mp4');
    expect(updatedProxy).toBe(true);
    expect(db.listTakesByShot(shot.id).find((t) => t.id === t2.id)?.proxyRelPath).toBe(
      '03_proxy/t2_720p.mp4'
    );
    await expect(db.updateTakeProxyRelPath(t2.id, '/etc/passwd')).rejects.toThrow();

    const savedAsr = await db.replaceAsrSegments(
      [
        { id: 'asr_1', startMs: 0, endMs: 4200, text: '欢迎来到本期播客', speaker: 'Host' },
        { id: 'asr_2', startMs: 4400, endMs: 9800, text: '今天聊聊电影工业流程', speaker: 'Guest' },
      ],
      ch.id
    );
    expect(savedAsr.length).toBe(2);
    expect(db.listAsrSegments(ch.id)[1]?.speaker).toBe('Guest');

    await db.closeSafely();
    expect(fs.existsSync(path.join(projectRoot, 'project.db-wal'))).toBe(false);
    expect(fs.existsSync(path.join(projectRoot, 'project.db-shm'))).toBe(false);
    await libDb.closeSafely();
  });

  it('writes sanitized JSONL logs without leaking secrets and provides workflow labels for all 6 genres', () => {
    const logsDir = path.join(makeTempDir(), 'logs');
    const logger = new StructuredLogger(() => logsDir);
    logger.info('deliver.export_completed', {
      taskId: 'job_123',
      projectId: 'proj_abc',
      engine: 'ffmpeg:videotoolbox',
      elapsedMs: 1420,
      cacheHit: true,
      message: 'Export finished with Bearer secret-token-value and sk-1234567890abcdef',
      meta: {
        apiKey: 'super-secret-key',
        authToken: 'my-workstation-token',
        profileId: '1080p24_high_master',
      },
    });

    const files = fs.readdirSync(logsDir).filter((f) => f.endsWith('.jsonl'));
    expect(files.length).toBe(1);
    const raw = fs.readFileSync(path.join(logsDir, files[0]), 'utf8').trim();
    expect(raw).not.toContain('super-secret-key');
    expect(raw).not.toContain('my-workstation-token');
    expect(raw).not.toContain('secret-token-value');
    expect(raw).not.toContain('sk-1234567890abcdef');

    const parsed = JSON.parse(raw) as {
      event: string;
      meta: Record<string, string>;
      cacheHit: boolean;
    };
    expect(parsed.event).toBe('deliver.export_completed');
    expect(parsed.cacheHit).toBe(true);
    expect(parsed.meta.apiKey).toBe('[REDACTED]');
    expect(parsed.meta.authToken).toBe('[REDACTED]');
    expect(parsed.meta.profileId).toBe('1080p24_high_master');

    for (const presetId of Object.keys(GENRE_PRESETS) as Array<keyof typeof GENRE_PRESETS>) {
      const labels = GENRE_WORKFLOW_LABELS[presetId];
      expect(labels.nav.script.zh.length).toBeGreaterThan(0);
      expect(labels.nav.deliver.en.length).toBeGreaterThan(0);
      expect(labels.importTextLabel.zh.length).toBeGreaterThan(0);
    }
  });
});

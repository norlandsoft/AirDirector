import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LibraryDB,
  ProjectDB,
  createProjectScaffold,
  deleteGlobalAsset,
  deleteProjectAsset,
  ensurePlatformWorkspaceScaffold,
  importGlobalAssets,
  importProjectAssets,
  linkGlobalAssetToProject,
  promoteProjectAssetToLibrary,
  queryGlobalAssets,
  queryProjectAssets,
  relinkGlobalOffline,
  saveGeneratedGlobalAsset,
  saveGeneratedProjectAsset,
  unlinkProjectAsset,
  updateGlobalAsset,
  updateProjectAsset,
  verifyGlobalChecksums,
  verifyProjectAssetChecksums,
} from '../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Global & Project Asset Library Services', () => {
  it('imports global assets with SHA-256 deduplication, tags, and zero absolute paths', async () => {
    const root = makeTempDir('airdirector-lib-');
    const libraryDir = path.join(root, 'library');
    fs.mkdirSync(libraryDir, { recursive: true });
    const srcDir = path.join(root, 'incoming');
    fs.mkdirSync(srcDir, { recursive: true });

    const fileA = path.join(srcDir, 'actor_chen_turnaround.png');
    const fileADup = path.join(srcDir, 'actor_chen_copy.png');
    const fileB = path.join(srcDir, 'cyber_jacket.png');
    fs.writeFileSync(fileA, 'png-actor-turnaround-bytes');
    fs.writeFileSync(fileADup, 'png-actor-turnaround-bytes');
    fs.writeFileSync(fileB, 'png-wardrobe-jacket-bytes');

    const libDb = new LibraryDB(path.join(libraryDir, 'library.db'));
    expect(libDb.getSchemaVersion()).toBe(2);

    const firstImport = await importGlobalAssets(libraryDir, libDb, {
      filePaths: [fileA, fileADup],
      category: 'characters',
      tags: ['三视图', '主角'],
    });
    expect(firstImport.imported).toBe(1);
    expect(firstImport.deduplicated).toBe(1);

    const secondImport = await importGlobalAssets(libraryDir, libDb, {
      filePaths: [fileB],
      category: 'wardrobe',
      tags: ['服装', '主角'],
    });
    expect(secondImport.imported).toBe(1);

    const all = queryGlobalAssets(libDb);
    expect(all.totalCount).toBe(2);
    expect(all.categoryCounts.characters).toBe(1);
    expect(all.categoryCounts.wardrobe).toBe(1);
    for (const asset of all.assets) {
      expect(asset.relPath.startsWith('/')).toBe(false);
      expect(asset.relPath.includes('..')).toBe(false);
    }

    // Multi-tag intersection
    const filtered = queryGlobalAssets(libDb, { tags: ['主角', '三视图'] });
    expect(filtered.assets).toHaveLength(1);
    expect(filtered.assets[0].category).toBe('characters');

    await libDb.closeSafely();
  });

  it('supports project local assets, zero-copy logical links from global library, and promote back to global', async () => {
    const root = makeTempDir('airdirector-dual-');
    const libraryDir = path.join(root, 'library');
    const projectsDir = path.join(root, 'projects');
    fs.mkdirSync(libraryDir, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });

    const created = await createProjectScaffold(projectsDir, {
      preset: 'film',
      slug: 'rain-city',
      title: 'Rain City',
    });

    const srcDir = path.join(root, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const globalActor = path.join(srcDir, 'actor_turnaround.png');
    const projectMakeup = path.join(srcDir, 'detective_makeup.png');
    const projectBlankScene = path.join(srcDir, 'alley_blank_plate.jpg');
    fs.writeFileSync(globalActor, 'global-actor-bytes');
    fs.writeFileSync(projectMakeup, 'project-makeup-bytes');
    fs.writeFileSync(projectBlankScene, 'project-blank-scene-bytes');

    const libDb = new LibraryDB(path.join(libraryDir, 'library.db'));
    const projDb = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    expect(projDb.getSchemaVersion()).toBe(4);

    // 1. Import global actor
    await importGlobalAssets(libraryDir, libDb, {
      filePaths: [globalActor],
      category: 'characters',
      tags: ['三视图', '雨夜'],
    });
    const globalList = queryGlobalAssets(libDb);
    const actorSha = globalList.assets[0].sha256;

    // 2. Import project-specific inputs (makeup + blank scene)
    const projImport1 = await importProjectAssets(created.projectRoot, projDb, {
      filePaths: [projectMakeup],
      category: 'makeup',
      tags: ['定妆照', '主角'],
    });
    const projImport2 = await importProjectAssets(created.projectRoot, projDb, {
      filePaths: [projectBlankScene],
      category: 'blank_scenes',
      tags: ['空白场景', '雨夜'],
    });
    expect(projImport1.imported).toBe(1);
    expect(projImport2.imported).toBe(1);

    // 3. Link global actor into project (logical reference only)
    const linked = await linkGlobalAssetToProject(
      libDb,
      projDb,
      created.summary.projectId,
      created.summary.title,
      { sha256: actorSha }
    );
    expect(linked).toBe(true);

    // Verify project asset query combines local (2) + linked (1)
    const projAssets = queryProjectAssets(projDb, libDb);
    expect(projAssets.totalCount).toBe(3);
    expect(projAssets.localCount).toBe(2);
    expect(projAssets.linkedCount).toBe(1);

    // Verify global library reflects project ref count
    const globalAfterLink = queryGlobalAssets(libDb);
    expect(globalAfterLink.assets[0].projectRefs).toHaveLength(1);
    expect(globalAfterLink.assets[0].projectRefs[0].projectId).toBe(created.summary.projectId);

    // 4. Promote a local project asset to the global library
    const localScene = projAssets.assets.find((a) => a.category === 'blank_scenes')!;
    const promoted = await promoteProjectAssetToLibrary(
      created.projectRoot,
      projDb,
      libraryDir,
      libDb,
      created.summary.projectId,
      created.summary.title,
      { assetId: localScene.id, targetCategory: 'locations', extraTags: ['通用场地'] }
    );
    expect(promoted.category).toBe('locations');
    expect(promoted.tags).toContain('通用场地');
    expect(queryGlobalAssets(libDb).totalCount).toBe(2);

    // 5. Unlink global actor from project
    const linkedRecord = projAssets.assets.find((a) => a.source === 'global_link')!;
    const unlinked = await unlinkProjectAsset(
      libDb,
      projDb,
      created.summary.projectId,
      linkedRecord.linkId!
    );
    expect(unlinked).toBe(true);
    expect(queryProjectAssets(projDb, libDb).linkedCount).toBe(0);
    expect(queryGlobalAssets(libDb).assets.find((a) => a.sha256 === actorSha)?.projectRefs).toHaveLength(0);

    await projDb.closeSafely();
    await libDb.closeSafely();
  });

  it('verifies checksums and relinks offline assets by SHA-256', async () => {
    const root = makeTempDir('airdirector-relink-');
    const libraryDir = path.join(root, 'library');
    const backupDir = path.join(root, 'external-disk');
    const projectsDir = path.join(root, 'projects');
    fs.mkdirSync(libraryDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });

    const originalFile = path.join(backupDir, 'prop_lantern.png');
    fs.writeFileSync(originalFile, 'lantern-prop-binary-content');

    const libDb = new LibraryDB(path.join(libraryDir, 'library.db'));
    await importGlobalAssets(libraryDir, libDb, {
      filePaths: [originalFile],
      category: 'props',
      tags: ['道具'],
    });

    const asset = queryGlobalAssets(libDb).assets[0];
    const copiedAbs = path.join(libraryDir, asset.relPath);
    // Simulate missing file
    fs.unlinkSync(copiedAbs);

    const checkMissing = await verifyGlobalChecksums(libraryDir, libDb);
    expect(checkMissing.missing).toBe(1);
    expect(checkMissing.ok).toBe(0);

    // Relink from external disk by SHA-256
    const relinkRes = await relinkGlobalOffline(libraryDir, libDb, backupDir);
    expect(relinkRes.relinked).toBe(1);
    expect(relinkRes.stillMissing).toBe(0);

    const checkRestored = await verifyGlobalChecksums(libraryDir, libDb);
    expect(checkRestored.ok).toBe(1);

    // Also verify project checksum check works cleanly
    const created = await createProjectScaffold(projectsDir, {
      preset: 'ad',
      slug: 'check-test',
      title: 'Check Test',
    });
    const projDb = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    await importProjectAssets(created.projectRoot, projDb, {
      filePaths: [originalFile],
      category: 'camera_designs',
      tags: ['机位'],
    });
    const projCheck = await verifyProjectAssetChecksums(created.projectRoot, projDb);
    expect(projCheck.total).toBe(1);
    expect(projCheck.ok).toBe(1);

    await projDb.closeSafely();
    await libDb.closeSafely();
  });

  it('keeps disk files and SQLite metadata consistent across category move, delete, and missing-file re-import', async () => {
    const root = makeTempDir('airdirector-consistency-');
    const workspaceDir = path.join(root, 'workspace');
    const layout = ensurePlatformWorkspaceScaffold(workspaceDir, workspaceDir);
    const created = await createProjectScaffold(layout.projectsDir, {
      preset: 'film',
      slug: 'consistency-check',
      title: 'Consistency Check',
    });

    const incomingDir = path.join(root, 'incoming');
    fs.mkdirSync(incomingDir, { recursive: true });
    const globalSrc = path.join(incomingDir, 'hero_face.png');
    const projectSrc = path.join(incomingDir, 'scene_makeup.png');
    fs.writeFileSync(globalSrc, 'hero-face-binary-data');
    fs.writeFileSync(projectSrc, 'scene-makeup-binary-data');

    const libDb = new LibraryDB(layout.libraryDbPath);
    const projDb = new ProjectDB(path.join(created.projectRoot, 'project.db'));

    // 1. Import into platform workspace library/ and project 01_brief/assets/
    await importGlobalAssets(layout.libraryDir, libDb, {
      filePaths: [globalSrc],
      category: 'characters',
      tags: ['主角'],
    });
    await importProjectAssets(created.projectRoot, projDb, {
      filePaths: [projectSrc],
      category: 'makeup',
      tags: ['定妆照'],
    });

    const globalInitial = queryGlobalAssets(libDb).assets[0];
    const projInitial = queryProjectAssets(projDb, libDb).assets[0];
    expect(globalInitial.relPath.startsWith('characters/')).toBe(true);
    expect(projInitial.relPath.startsWith('01_brief/assets/makeup/')).toBe(true);
    const oldGlobalAbs = path.join(layout.libraryDir, globalInitial.relPath);
    const oldProjAbs = path.join(created.projectRoot, projInitial.relPath);
    expect(fs.existsSync(oldGlobalAbs)).toBe(true);
    expect(fs.existsSync(oldProjAbs)).toBe(true);

    // 2. Move category -> physical file must move in sync with SQLite rel_path
    const movedGlobal = await updateGlobalAsset(layout.libraryDir, libDb, {
      sha256: globalInitial.sha256,
      category: 'wardrobe',
      title: 'Hero Wardrobe',
      tags: ['主角', '服装'],
    });
    expect(movedGlobal?.category).toBe('wardrobe');
    expect(movedGlobal?.relPath.startsWith('wardrobe/')).toBe(true);
    expect(fs.existsSync(oldGlobalAbs)).toBe(false);
    expect(fs.existsSync(path.join(layout.libraryDir, movedGlobal!.relPath))).toBe(true);
    expect((await verifyGlobalChecksums(layout.libraryDir, libDb)).ok).toBe(1);

    const movedProj = await updateProjectAsset(created.projectRoot, projDb, {
      id: projInitial.id,
      category: 'props_wardrobe',
      title: 'Scene Wardrobe',
      tags: ['服装'],
    });
    expect(movedProj?.category).toBe('props_wardrobe');
    expect(movedProj?.relPath.startsWith('01_brief/assets/props_wardrobe/')).toBe(true);
    expect(fs.existsSync(oldProjAbs)).toBe(false);
    expect(fs.existsSync(path.join(created.projectRoot, movedProj!.relPath))).toBe(true);
    expect((await verifyProjectAssetChecksums(created.projectRoot, projDb)).ok).toBe(1);

    // 3. Missing disk file self-heals when re-importing same content
    const movedGlobalAbs = path.join(layout.libraryDir, movedGlobal!.relPath);
    fs.unlinkSync(movedGlobalAbs);
    expect((await verifyGlobalChecksums(layout.libraryDir, libDb)).missing).toBe(1);
    const healGlobal = await importGlobalAssets(layout.libraryDir, libDb, {
      filePaths: [globalSrc],
      category: 'wardrobe',
      tags: ['修复'],
    });
    expect(healGlobal.deduplicated).toBe(1);
    expect((await verifyGlobalChecksums(layout.libraryDir, libDb)).ok).toBe(1);

    const movedProjAbs = path.join(created.projectRoot, movedProj!.relPath);
    fs.unlinkSync(movedProjAbs);
    expect((await verifyProjectAssetChecksums(created.projectRoot, projDb)).missing).toBe(1);
    const healProj = await importProjectAssets(created.projectRoot, projDb, {
      filePaths: [projectSrc],
      category: 'props_wardrobe',
      tags: ['修复'],
    });
    expect(healProj.deduplicated).toBe(1);
    expect((await verifyProjectAssetChecksums(created.projectRoot, projDb)).ok).toBe(1);

    // 4. Delete with deleteFile=true removes both SQLite row and disk file
    const latestGlobal = queryGlobalAssets(libDb).assets[0];
    const latestProj = queryProjectAssets(projDb, libDb).assets[0];
    const deletedGlobal = await deleteGlobalAsset(layout.libraryDir, libDb, latestGlobal.sha256, true);
    const deletedProj = await deleteProjectAsset(created.projectRoot, projDb, latestProj.id, true);
    expect(deletedGlobal).toBe(true);
    expect(deletedProj).toBe(true);
    expect(fs.existsSync(path.join(layout.libraryDir, latestGlobal.relPath))).toBe(false);
    expect(fs.existsSync(path.join(created.projectRoot, latestProj.relPath))).toBe(false);
    expect(queryGlobalAssets(libDb).totalCount).toBe(0);
    expect(queryProjectAssets(projDb, libDb).totalCount).toBe(0);

    await projDb.closeSafely();
    await libDb.closeSafely();
  });

  it('strictly separates shot video outputs (02_takes / 04_out) from asset libraries', async () => {
    const root = makeTempDir('airdirector-takes-sep-');
    const workspaceDir = path.join(root, 'workspace');
    const layout = ensurePlatformWorkspaceScaffold(workspaceDir, workspaceDir);
    const created = await createProjectScaffold(layout.projectsDir, {
      preset: 'film',
      slug: 'takes-isolation',
      title: 'Takes Isolation',
    });

    const libDb = new LibraryDB(layout.libraryDbPath);
    const projDb = new ProjectDB(path.join(created.projectRoot, 'project.db'));

    const chapter = projDb.listChapters()[0];
    const shot = await projDb.createShot({
      id: `${chapter.id}-s001`,
      chapterId: chapter.id,
      shotNo: 1,
      title: 'Opening Shot',
      sortOrder: 1,
    });

    // Create actual shot take video in 02_takes/ and final export in 04_out/
    const takeDir = path.join(created.projectRoot, '02_takes', 'ch01');
    fs.mkdirSync(takeDir, { recursive: true });
    const takeVideoPath = path.join(takeDir, 'shot_001_v01.mp4');
    fs.writeFileSync(takeVideoPath, 'shot-take-mp4-bytes');

    const exportVideoPath = path.join(created.projectRoot, '04_out', 'final_cut.mp4');
    fs.writeFileSync(exportVideoPath, 'final-export-mp4-bytes');

    await projDb.addTake({
      id: 'take-001',
      shotId: shot.id,
      version: 'v01',
      engine: 'minimax-h3',
      tier: 'draft',
      fileRelPath: '02_takes/ch01/shot_001_v01.mp4',
      fileSha256: 'a'.repeat(64),
    });

    // Project assets must not include shot takes
    expect(queryProjectAssets(projDb, libDb).totalCount).toBe(0);

    // Attempting to import shot takes or exported videos as assets must be rejected
    const projImport = await importProjectAssets(created.projectRoot, projDb, {
      filePaths: [takeVideoPath, exportVideoPath],
      category: 'other',
      tags: [],
    });
    expect(projImport.imported).toBe(0);
    expect(projImport.skipped).toBe(2);
    expect(projImport.errors).toHaveLength(2);

    const globalImport = await importGlobalAssets(layout.libraryDir, libDb, {
      filePaths: [takeVideoPath, exportVideoPath],
      category: 'broll_archive',
      tags: [],
    });
    expect(globalImport.imported).toBe(0);
    expect(globalImport.skipped).toBe(2);
    expect(globalImport.errors).toHaveLength(2);

    await projDb.closeSafely();
    await libDb.closeSafely();
  });

  it('saves generated img2img assets into global and project libraries with SHA-256 dedup and POSIX relative paths', async () => {
    const root = makeTempDir('airdirector-gen-asset-');
    const workspaceDir = path.join(root, 'workspace');
    const layout = ensurePlatformWorkspaceScaffold(workspaceDir, workspaceDir);
    const created = await createProjectScaffold(layout.projectsDir, {
      preset: 'film',
      slug: 'gen-asset-test',
      title: 'Gen Asset Test',
    });

    const libDb = new LibraryDB(layout.libraryDbPath);
    const projDb = new ProjectDB(path.join(created.projectRoot, 'project.db'));

    const fakePng = Buffer.from('fake-png-bytes-for-img2img-test');

    // Global library save + dedup
    const g1 = await saveGeneratedGlobalAsset(layout.libraryDir, libDb, 'characters', {
      data: fakePng,
      fileName: 'img2img_hero.png',
      title: '女主霓虹定妆',
      tags: ['img2img', '女主'],
      metadata: { generator: 'comfyui:G02', seed: 12345 },
    });
    expect(g1.deduplicated).toBe(false);
    expect(g1.relPath.startsWith('characters/')).toBe(true);
    expect(path.isAbsolute(g1.relPath)).toBe(false);
    expect(fs.existsSync(path.join(layout.libraryDir, g1.relPath))).toBe(true);

    const g2 = await saveGeneratedGlobalAsset(layout.libraryDir, libDb, 'characters', {
      data: fakePng,
      fileName: 'img2img_hero_dup.png',
      title: '重复生成',
      tags: ['夜景'],
    });
    expect(g2.deduplicated).toBe(true);
    expect(g2.sha256).toBe(g1.sha256);

    // Project asset save + dedup
    const p1 = await saveGeneratedProjectAsset(created.projectRoot, projDb, 'makeup', {
      data: fakePng,
      fileName: 'img2img_makeup.png',
      title: '项目定妆图',
      tags: ['img2img', '定妆'],
      metadata: { generator: 'comfyui:G02', seed: 12345 },
    });
    expect(p1.deduplicated).toBe(false);
    expect(p1.relPath.startsWith('01_brief/assets/makeup/')).toBe(true);
    expect(path.isAbsolute(p1.relPath)).toBe(false);
    expect(p1.assetId).toBeTruthy();

    const p2 = await saveGeneratedProjectAsset(created.projectRoot, projDb, 'makeup', {
      data: fakePng,
      fileName: 'img2img_makeup_dup.png',
      tags: ['额外标签'],
    });
    expect(p2.deduplicated).toBe(true);
    expect(p2.assetId).toBe(p1.assetId);

    await projDb.closeSafely();
    await libDb.closeSafely();
  });

  it('persists 3D venue GLB assets and updates camera metadataJson cleanly in both project and global libraries', async () => {
    const root = makeTempDir('airdirector-venue3d-');
    const workspaceDir = path.join(root, 'workspace');
    const layout = ensurePlatformWorkspaceScaffold(workspaceDir, workspaceDir);
    const created = await createProjectScaffold(layout.projectsDir, {
      preset: 'film',
      slug: 'venue3d-test',
      title: 'Venue 3D Test',
    });

    const libDb = new LibraryDB(layout.libraryDbPath);
    const projDb = new ProjectDB(path.join(created.projectRoot, 'project.db'));

    const fakeGlb = Buffer.from('glTF\x02\x00\x00\x00venue-binary-stub', 'binary');
    const initialMeta = {
      kind: 'venue_3d',
      preset: 'cafe',
      prompt: 'Boutique corner cafe',
      styleMode: 'cutaway',
      generatedBy: 'ai_blender',
      cameras: [
        {
          id: 'CAM_01_OVERVIEW',
          name: '鸟瞰总览 (35mm)',
          role: 'overview',
          lensMm: 35,
          position: [0, 10, 12],
          target: [0, 0.8, 0],
        },
      ],
      blendRelPath: '01_brief/assets/_venue3d_sources/cafe.blend',
    };

    const savedProj = await saveGeneratedProjectAsset(
      created.projectRoot,
      projDb,
      'blank_scenes',
      {
        data: fakeGlb,
        fileName: 'venue3d_cafe.glb',
        title: '转角精品咖啡馆',
        tags: ['3d场地', 'glb'],
        metadata: initialMeta,
      }
    );
    expect(savedProj.assetId).toBeTruthy();
    expect(path.isAbsolute(savedProj.relPath)).toBe(false);

    const updatedCamerasMeta = {
      ...initialMeta,
      cameras: [
        ...initialMeta.cameras,
        {
          id: 'CAM_02_BAR',
          name: '吧台反打 (50mm)',
          role: 'reverse',
          lensMm: 50,
          position: [2.5, 1.5, -2.0],
          target: [0, 1.1, 2.0],
        },
      ],
    };
    const updatedProj = await projDb.updateProjectAsset({
      id: savedProj.assetId!,
      metadataJson: JSON.stringify(updatedCamerasMeta),
    });
    expect(updatedProj).not.toBeNull();
    expect(JSON.parse(updatedProj!.metadataJson).cameras).toHaveLength(2);

    const savedGlobal = await saveGeneratedGlobalAsset(layout.libraryDir, libDb, 'locations', {
      data: fakeGlb,
      fileName: 'venue3d_cafe_global.glb',
      title: '全局咖啡馆场地',
      tags: ['3d场地', 'glb'],
      metadata: initialMeta,
    });
    const updatedGlobal = await libDb.updateAsset({
      sha256: savedGlobal.sha256,
      metadataJson: JSON.stringify(updatedCamerasMeta),
    });
    expect(updatedGlobal).not.toBeNull();
    expect(JSON.parse(updatedGlobal!.metadataJson).cameras).toHaveLength(2);

    await projDb.closeSafely();
    await libDb.closeSafely();
  });
});

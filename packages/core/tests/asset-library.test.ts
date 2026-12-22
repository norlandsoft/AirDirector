import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LibraryDB,
  ProjectDB,
  createProjectScaffold,
  importGlobalAssets,
  importProjectAssets,
  linkGlobalAssetToProject,
  promoteProjectAssetToLibrary,
  queryGlobalAssets,
  queryProjectAssets,
  relinkGlobalOffline,
  unlinkProjectAsset,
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
    expect(projDb.getSchemaVersion()).toBe(2);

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
});

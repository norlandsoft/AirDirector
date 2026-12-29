import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LibraryDB,
  PathGuardError,
  ProjectDB,
  RelativePathGuard,
  buildShotFrameDirRelPath,
  createProjectScaffold,
  deleteShotFrameResource,
  importGlobalAssets,
  importProjectAssets,
  queryProjectAssets,
  saveGeneratedProjectAsset,
  saveGeneratedShotFrame,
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

describe('Isolated Shot Start/End Frame Storage (02_frames/)', () => {
  it('stores shot frames strictly under 02_frames/<scene>/<shot>/ and isolates them from resource images', async () => {
    const root = makeTempDir('ad-frames-root-');
    const libDir = makeTempDir('ad-frames-lib-');
    const scaffold = await createProjectScaffold(root, {
      title: 'Frame Staging Test',
      slug: 'frame-staging',
      preset: 'film',
    });

    expect(fs.existsSync(path.join(scaffold.projectRoot, '02_frames'))).toBe(true);

    const db = new ProjectDB(path.join(scaffold.projectRoot, 'project.db'));
    const libDb = new LibraryDB(path.join(libDir, 'library.db'));
    try {
      const ch1 = db.listChapters()[0]!;
      const ch2 = await db.createChapter({
        id: 'ch-sc02',
        code: 'SC02',
        title: 'Rooftop Night',
        sortOrder: 2,
      });
      const s1 = await db.createShot({
        id: 'shot-1',
        chapterId: ch1.id,
        shotNo: 1,
        title: 'Opening Wide',
        sortOrder: 1,
      });
      const s2 = await db.createShot({
        id: 'shot-2',
        chapterId: ch2.id,
        shotNo: 2,
        title: 'Rooftop Close-Up',
        sortOrder: 1,
      });

      // 1. Save a blank_scenes resource image (空白场地) into project assets
      const blankVenue = await saveGeneratedProjectAsset(
        scaffold.projectRoot,
        db,
        'blank_scenes',
        {
          data: Buffer.from('fake-blank-scene-png-data'),
          fileName: 'office_empty.png',
          title: '空白办公室场地',
          tags: ['空白场地'],
        }
      );
      expect(blankVenue.relPath.startsWith('01_brief/assets/blank_scenes/')).toBe(true);

      // 2. Save start & end frames for Shot 1 in SC01 and Start frame for Shot 2 in SC02
      expect(buildShotFrameDirRelPath(ch1.code, s1.shotNo)).toBe('02_frames/sc01/shot_001');
      expect(buildShotFrameDirRelPath(ch2.code, s2.shotNo)).toBe('02_frames/sc02/shot_002');

      const s1SceneRef = await saveGeneratedShotFrame(scaffold.projectRoot, db, {
        chapterId: ch1.id,
        shotId: s1.id,
        slot: 'scene_ref',
        data: Buffer.from('shot1-scene-ref-bytes-v1'),
        seed: 1000,
        width: 3840,
        height: 2160,
        prompt: 'Shot 1 staged reference scene for ingredients video mode',
      });
      const s1Start = await saveGeneratedShotFrame(scaffold.projectRoot, db, {
        chapterId: ch1.id,
        shotId: s1.id,
        slot: 'start',
        data: Buffer.from('shot1-start-frame-bytes-v1'),
        seed: 1001,
        width: 3840,
        height: 2160,
        prompt: 'Shot 1 start frame with protagonist entering',
      });
      const s1End = await saveGeneratedShotFrame(scaffold.projectRoot, db, {
        chapterId: ch1.id,
        shotId: s1.id,
        slot: 'end',
        data: Buffer.from('shot1-end-frame-bytes-v1'),
        seed: 1002,
        width: 3840,
        height: 2160,
        prompt: 'Shot 1 end frame turning toward window',
      });
      const s2Start = await saveGeneratedShotFrame(scaffold.projectRoot, db, {
        chapterId: ch2.id,
        shotId: s2.id,
        slot: 'start',
        data: Buffer.from('shot2-start-frame-bytes-v1'),
        seed: 2001,
        width: 3840,
        height: 2160,
        prompt: 'Shot 2 rooftop start frame',
      });

      expect(s1SceneRef.record.slot).toBe('scene_ref');
      expect(s1SceneRef.record.relPath.startsWith('02_frames/sc01/shot_001/scene_ref_')).toBe(true);
      expect(s1Start.deduplicated).toBe(false);
      expect(s1Start.record.relPath.startsWith('02_frames/sc01/shot_001/start_')).toBe(true);
      expect(s1End.record.relPath.startsWith('02_frames/sc01/shot_001/end_')).toBe(true);
      expect(s2Start.record.relPath.startsWith('02_frames/sc02/shot_002/start_')).toBe(true);

      // Deduplication within the SAME (chapterId, shotId, slot)
      const dup = await saveGeneratedShotFrame(scaffold.projectRoot, db, {
        chapterId: ch1.id,
        shotId: s1.id,
        slot: 'start',
        data: Buffer.from('shot1-start-frame-bytes-v1'),
        seed: 9999,
      });
      expect(dup.deduplicated).toBe(true);
      expect(dup.record.id).toBe(s1Start.record.id);

      // Scene + Shot lookup isolation: Shot 1 only sees Shot 1's frames, Shot 2 only sees Shot 2's
      const s1Frames = db.listShotFramesByShot(ch1.id, s1.id);
      expect(s1Frames).toHaveLength(3);
      expect(s1Frames.every((f) => f.chapterId === ch1.id && f.shotId === s1.id)).toBe(true);
      expect(db.listShotFramesByShot(ch1.id, s2.id)).toHaveLength(0);
      expect(db.listShotFramesByShot(ch2.id, s2.id)).toHaveLength(1);
      expect(db.listShotFramesByChapter(ch1.id)).toHaveLength(3);
      expect(db.listShotFramesByChapter(ch2.id)).toHaveLength(1);

      // Direction 1 Isolation: Project Asset Library NEVER contains shot frames
      const projAssets = queryProjectAssets(db, libDb);
      expect(projAssets.assets).toHaveLength(1);
      expect(projAssets.assets[0]?.id).toBe(blankVenue.assetId);
      expect(projAssets.assets.some((a) => a.relPath.startsWith('02_frames/'))).toBe(false);

      // Importing a 02_frames/ file into Project or Global Asset Library is strictly blocked
      const s1StartAbs = RelativePathGuard.resolveInsideProject(
        scaffold.projectRoot,
        s1Start.record.relPath
      );
      const projImportRes = await importProjectAssets(scaffold.projectRoot, db, {
        filePaths: [s1StartAbs],
        category: 'blank_scenes',
        tags: [],
      });
      expect(projImportRes.imported).toBe(0);
      expect(projImportRes.skipped).toBe(1);
      expect(projImportRes.errors[0]).toContain('02_frames/');

      const globalImportRes = await importGlobalAssets(libDir, libDb, {
        filePaths: [s1StartAbs],
        category: 'locations',
        tags: [],
      });
      expect(globalImportRes.imported).toBe(0);
      expect(globalImportRes.skipped).toBe(1);
      expect(globalImportRes.errors[0]).toContain('02_frames/');

      // Direct DB write of a 02_frames/ path into project_assets is strictly blocked
      await expect(
        db.upsertProjectAsset({
          id: 'pa-illegal',
          sha256: s1Start.record.sha256,
          category: 'blank_scenes',
          title: 'Illegal cross-reference',
          relPath: s1Start.record.relPath,
          fileSizeBytes: 100,
          mimeType: 'image/png',
        })
      ).rejects.toThrow(PathGuardError);

      // Direction 2 Isolation: Shot scene_ref / start / end slots CANNOT bind resource images (01_brief/assets/) or global library
      await expect(
        db.updateShotBrief(s1.id, {
          sceneRefRelPath: blankVenue.relPath,
        })
      ).rejects.toThrow(PathGuardError);

      await expect(
        db.updateShotBrief(s1.id, {
          startFrameRelPath: blankVenue.relPath,
          startFrameSource: 'local',
        })
      ).rejects.toThrow(PathGuardError);

      await expect(
        db.updateShotBrief(s1.id, {
          endFrameRelPath: 'locations/global_room.png',
          endFrameSource: 'global_link',
        })
      ).rejects.toThrow(PathGuardError);

      // Shot referenceAssets CANNOT access 02_frames/
      await expect(
        db.updateShotBrief(s1.id, {
          referenceAssets: [
            {
              assetId: s1Start.record.id,
              source: 'local',
              sha256: s1Start.record.sha256,
              title: 'Illegal frame ref',
              relPath: s1Start.record.relPath,
              role: 'scene',
            },
          ],
        })
      ).rejects.toThrow(PathGuardError);

      // Valid binding of 02_frames/ scene_ref + start & end frames succeeds
      const bound = await db.updateShotBrief(s1.id, {
        sceneRefRelPath: s1SceneRef.record.relPath,
        startFrameRelPath: s1Start.record.relPath,
        endFrameRelPath: s1End.record.relPath,
        shootMode: 'frames',
      });
      expect(bound?.status).toBe('keyframe');
      expect(bound?.brief?.sceneRefRelPath).toBe(s1SceneRef.record.relPath);
      expect(bound?.brief?.startFrameRelPath).toBe(s1Start.record.relPath);
      expect(bound?.brief?.endFrameRelPath).toBe(s1End.record.relPath);

      // Deleting bound scene_ref removes file and unbinds sceneRefRelPath cleanly
      const delSceneRes = await deleteShotFrameResource(
        scaffold.projectRoot,
        db,
        s1SceneRef.record.id,
        true
      );
      expect(delSceneRes.deleted).toBe(true);
      const afterSceneDel = db.listShotsByChapter(ch1.id).find((s) => s.id === s1.id);
      expect(afterSceneDel?.brief?.sceneRefRelPath).toBeUndefined();

      // Deleting a bound shot frame removes the physical file under 02_frames/ and unbinds the shot slot
      const delRes = await deleteShotFrameResource(scaffold.projectRoot, db, s1Start.record.id, true);
      expect(delRes.deleted).toBe(true);
      expect(fs.existsSync(s1StartAbs)).toBe(false);
      const afterDelShot = db.listShotsByChapter(ch1.id).find((s) => s.id === s1.id);
      expect(afterDelShot?.brief?.startFrameRelPath).toBeUndefined();
      expect(afterDelShot?.brief?.endFrameRelPath).toBe(s1End.record.relPath);

      // Deleting a chapter cascades shot_frames rows cleanly
      await db.deleteChapter(ch2.id);
      expect(db.listShotFramesByChapter(ch2.id)).toHaveLength(0);

      // WAL checkpoint succeeds cleanly
      const ckpt = await db.checkpointTruncate();
      expect(ckpt.busy).toBe(0);
    } finally {
      await db.closeSafely();
      await libDb.closeSafely();
    }
  });
});

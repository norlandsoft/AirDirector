import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectDbCoordinator } from '../src/index.js';

const tempDirs: string[] = [];

function createTempProjectRoot(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('ProjectDbCoordinator lifecycle isolation for background tasks', () => {
  it('saves takes cleanly even after the active project is closed mid-job', async () => {
    const projRoot = createTempProjectRoot('airdirector-lease-close-');
    const coordinator = new ProjectDbCoordinator();

    const db = await coordinator.openActive('proj-a', projRoot);
    await db.createChapter({ id: 'ch_1', code: 'SC01', title: '开场', sortOrder: 1 });
    await db.createShot({ id: 'shot_7', chapterId: 'ch_1', shotNo: 7, title: '累了', sortOrder: 7 });

    // User closes the project while background video generation is still running
    await coordinator.closeActive();
    expect(coordinator.db).toBeNull();
    expect(coordinator.id).toBeNull();

    // Background job finishes and persists take via withProjectDb without throwing null error
    const savedTake = await coordinator.withProjectDb('proj-a', projRoot, async (scopedDb) => {
      const existing = scopedDb.listTakesByShot('shot_7');
      expect(existing).toHaveLength(0);
      return scopedDb.addTake({
        id: 'take_001',
        shotId: 'shot_7',
        version: 'v01',
        engine: 'tela',
        tier: 'master',
        prompt: 'optimized prompt',
        paramsJson: '{}',
        recipeHash: 'hash_001',
        fileRelPath: '02_takes/sc01/shot_007_v01.mp4',
        fileSha256: 'sha_video_001',
        costCny: 0,
      });
    });

    expect(savedTake.id).toBe('take_001');

    // Reopening project confirms the take persisted cleanly with no WAL corruption
    const reopened = await coordinator.openActive('proj-a', projRoot);
    const takes = reopened.listTakesByShot('shot_7');
    expect(takes).toHaveLength(1);
    expect(takes[0]!.id).toBe('take_001');
    await coordinator.closeActive();
  });

  it('prevents cross-project corruption when user switches from Project A to Project B mid-job', async () => {
    const rootA = createTempProjectRoot('airdirector-lease-a-');
    const rootB = createTempProjectRoot('airdirector-lease-b-');
    const coordinator = new ProjectDbCoordinator();

    const dbA = await coordinator.openActive('proj-a', rootA);
    await dbA.createChapter({ id: 'ch_a', code: 'SC01', title: 'A场', sortOrder: 1 });
    await dbA.createShot({ id: 'shot_a1', chapterId: 'ch_a', shotNo: 1, title: 'A镜', sortOrder: 1 });

    // Switch to Project B while Project A's shoot job is running
    const dbB = await coordinator.openActive('proj-b', rootB);
    await dbB.createChapter({ id: 'ch_b', code: 'SC01', title: 'B场', sortOrder: 1 });
    await dbB.createShot({ id: 'shot_b1', chapterId: 'ch_b', shotNo: 1, title: 'B镜', sortOrder: 1 });

    // Project A's background job completes and writes via withProjectDb('proj-a', rootA)
    await coordinator.withProjectDb('proj-a', rootA, async (scopedDb) => {
      await scopedDb.addTake({
        id: 'take_a1',
        shotId: 'shot_a1',
        version: 'v01',
        engine: 'comfyui',
        tier: 'master',
        prompt: 'prompt A',
        paramsJson: '{}',
        recipeHash: 'hash_a1',
        fileRelPath: '02_takes/sc01/shot_001_v01.mp4',
        fileSha256: 'sha_a1',
        costCny: 0,
      });
    });

    // Project B remains completely untouched
    expect(coordinator.db?.listAllTakes(false)).toHaveLength(0);

    // Project A received its take
    const reopenedA = await coordinator.openActive('proj-a', rootA);
    const takesA = reopenedA.listTakesByShot('shot_a1');
    expect(takesA).toHaveLength(1);
    expect(takesA[0]!.id).toBe('take_a1');
    await coordinator.closeActive();
  });

  it('waits for in-flight active DB writes before closeActive closes the connection', async () => {
    const projRoot = createTempProjectRoot('airdirector-lease-drain-');
    const coordinator = new ProjectDbCoordinator();

    const db = await coordinator.openActive('proj-drain', projRoot);
    await db.createChapter({ id: 'ch_1', code: 'SC01', title: '场1', sortOrder: 1 });
    await db.createShot({ id: 'shot_1', chapterId: 'ch_1', shotNo: 1, title: '镜1', sortOrder: 1 });

    let releaseWrite!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      void coordinator.withProjectDb('proj-drain', projRoot, async (leasedDb) => {
        resolve();
        await new Promise<void>((r) => {
          releaseWrite = r;
        });
        await leasedDb.setShotStatus('shot_1', 'reviewing');
      });
    });

    await writeStarted;
    let closed = false;
    const closePromise = coordinator.closeActive().then(() => {
      closed = true;
    });

    // Allow microtasks to settle: closeActive must still be waiting for the active lease
    await new Promise((r) => setTimeout(r, 25));
    expect(closed).toBe(false);

    // Release the in-flight write: write succeeds and closeActive then finishes cleanly
    releaseWrite();
    await closePromise;
    expect(closed).toBe(true);

    const reopened = await coordinator.openActive('proj-drain', projRoot);
    expect(reopened.listAllShots()[0]!.status).toBe('reviewing');
    await coordinator.closeActive();
  });
});

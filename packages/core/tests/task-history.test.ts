import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { TaskProgress } from '@airdirector/shared';
import { SettingsDB } from '../src/settings-db.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-task-history-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTask(overrides: Partial<TaskProgress> & { taskId: string }): TaskProgress {
  const now = new Date().toISOString();
  return {
    kind: 'shoot_video',
    projectId: 'proj-01',
    priority: 'interactive',
    label: `Task ${overrides.taskId}`,
    percent: 0,
    status: 'queued',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('SettingsDB task_history persistence', () => {
  it('persists, updates, marks orphaned tasks interrupted, deletes single finished, and clears finished', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'settings.db');
    const db = new SettingsDB(dbPath);

    const t1 = makeTask({
      taskId: 't-1',
      status: 'running',
      percent: 40,
      workstationId: 'ws-5090',
      createdAt: '2026-12-27T01:00:00.000Z',
      startedAt: '2026-12-27T01:00:02.000Z',
      updatedAt: '2026-12-27T01:00:10.000Z',
    });
    const t2 = makeTask({
      taskId: 't-2',
      kind: 'asset_image',
      status: 'completed',
      percent: 100,
      resultSummary: '已入库 2 张素材',
      createdAt: '2026-12-27T01:01:00.000Z',
      startedAt: '2026-12-27T01:01:01.000Z',
      updatedAt: '2026-12-27T01:01:15.000Z',
      finishedAt: '2026-12-27T01:01:15.000Z',
      durationMs: 14000,
    });
    const t3 = makeTask({
      taskId: 't-3',
      kind: 'agent_cli',
      status: 'failed',
      percent: 25,
      error: 'CLI exited with code 1',
      createdAt: '2026-12-27T01:02:00.000Z',
      updatedAt: '2026-12-27T01:02:05.000Z',
      finishedAt: '2026-12-27T01:02:05.000Z',
      durationMs: 5000,
    });

    await db.upsertTaskHistory(t1);
    await db.upsertTaskHistory(t2);
    await db.upsertTaskHistory(t3);

    // Deleting an active task must be rejected
    expect(await db.deleteTaskHistory('t-1')).toBe(false);

    // Simulate app restart: orphaned active task t-1 becomes cancelled
    const interrupted = await db.markOrphanedTasksInterrupted();
    expect(interrupted).toBe(1);

    const listAfterRestart = db.listTaskHistory(50);
    expect(listAfterRestart).toHaveLength(3);
    const loadedT1 = listAfterRestart.find((t) => t.taskId === 't-1');
    expect(loadedT1?.status).toBe('cancelled');
    expect(loadedT1?.finishedAt).toBeTruthy();

    const loadedT2 = listAfterRestart.find((t) => t.taskId === 't-2');
    expect(loadedT2?.durationMs).toBe(14000);
    expect(loadedT2?.resultSummary).toBe('已入库 2 张素材');

    // Delete single finished record
    expect(await db.deleteTaskHistory('t-3')).toBe(true);
    expect(db.listTaskHistory(50).map((t) => t.taskId).sort()).toEqual(['t-1', 't-2']);

    // Clear all finished records
    const cleared = await db.clearFinishedTaskHistory();
    expect(cleared).toBe(2);
    expect(db.listTaskHistory(50)).toEqual([]);

    const ckpt = await db.checkpointTruncate();
    expect(ckpt.busy).toBe(0);
    await db.closeSafely();
  });

  it('prunes finished history beyond maxRows', async () => {
    const dir = createTempDir();
    const db = new SettingsDB(path.join(dir, 'settings.db'));

    for (let i = 0; i < 25; i += 1) {
      const ts = new Date(Date.UTC(2026, 11, 27, 1, 0, i)).toISOString();
      await db.upsertTaskHistory(
        makeTask({
          taskId: `hist-${String(i).padStart(2, '0')}`,
          status: 'completed',
          percent: 100,
          createdAt: ts,
          updatedAt: ts,
          finishedAt: ts,
          durationMs: 1000,
        }),
        20
      );
    }

    const rows = db.listTaskHistory(100);
    expect(rows).toHaveLength(20);
    // Most recent retained, oldest pruned
    expect(rows.some((r) => r.taskId === 'hist-24')).toBe(true);
    expect(rows.some((r) => r.taskId === 'hist-00')).toBe(false);

    await db.closeSafely();
  });
});

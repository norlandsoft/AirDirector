import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GlobalTaskRegistry } from '../dist/index.js';

describe('GlobalTaskRegistry', () => {
  it('tracks lifecycle transitions, broadcasts updates, and keeps active tasks ordered before finished', () => {
    const registry = new GlobalTaskRegistry({ maxFinishedHistory: 5 });
    const events = [];
    const unsub = registry.subscribe((t) => events.push({ id: t.taskId, status: t.status, pct: t.percent }));

    registry.register({
      taskId: 'shoot-1',
      kind: 'shoot_video',
      projectId: 'proj-1',
      shotId: 'shot-a',
      label: '拍摄 SC01-S01',
      status: 'queued',
      percent: 4,
    });
    registry.register({
      taskId: 'img-1',
      kind: 'asset_image',
      projectId: null,
      scope: 'global',
      label: '参考图生图',
      status: 'running',
      percent: 20,
    });

    registry.update('shoot-1', { status: 'running', percent: 55, message: '视频采样中 4/8…' });
    registry.update('img-1', { status: 'completed', percent: 100, resultSummary: '已入库' });

    const list = registry.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].taskId, 'shoot-1');
    assert.equal(list[0].status, 'running');
    assert.equal(list[0].percent, 55);
    assert.equal(list[1].taskId, 'img-1');
    assert.equal(list[1].status, 'completed');
    assert.ok(list[1].finishedAt);
    assert.equal(events.length, 4);

    unsub();
  });

  it('cancels active tasks via registered handler and clears finished history cleanly', async () => {
    const registry = new GlobalTaskRegistry();
    let aborted = false;

    registry.register(
      {
        taskId: 'shoot-2',
        kind: 'shoot_video',
        projectId: 'proj-1',
        shotId: 'shot-b',
        label: '拍摄 SC01-S02',
        status: 'running',
        percent: 30,
      },
      () => {
        aborted = true;
      }
    );

    const cancelled = await registry.cancel('shoot-2');
    assert.equal(cancelled, true);
    assert.equal(aborted, true);
    assert.equal(registry.get('shoot-2')?.status, 'cancelled');

    // Second cancel on terminal task returns false
    assert.equal(await registry.cancel('shoot-2'), false);

    const remaining = registry.clearFinished();
    assert.equal(remaining.length, 0);
  });
});

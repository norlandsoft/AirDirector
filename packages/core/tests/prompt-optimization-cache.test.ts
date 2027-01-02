import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  collectOptimizationReferenceFiles,
  isAlreadyH3StructuredPrompt,
} from '@airdirector/shared';
import {
  ProjectDB,
  computePromptOptimizationCacheKey,
  resolveOptimizedShotPrompt,
} from '../src/index.js';

const tempDirs: string[] = [];

function createTempProjectDb(): { dir: string; db: ProjectDB } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-prompt-cache-'));
  tempDirs.push(dir);
  const db = new ProjectDB(path.join(dir, 'project.db'));
  return { dir, db };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('background shoot prompt optimization & SQLite cache', () => {
  it('computes deterministic cache keys sensitive to prompt, mode, duration, and ordered refs', () => {
    const base = computePromptOptimizationCacheKey({
      shotId: 'shot_01',
      sourcePrompt: '广角缓慢推进，冷峻电影质感',
      shootMode: 'ingredients',
      durationSec: 5,
      referenceKeys: ['sha_char_1', 'sha_scene_2'],
    });
    const sameWithWhitespace = computePromptOptimizationCacheKey({
      shotId: 'shot_01',
      sourcePrompt: '  广角缓慢推进，冷峻电影质感 \n',
      shootMode: 'ingredients',
      durationSec: 5,
      referenceKeys: ['sha_char_1', 'sha_scene_2'],
    });
    expect(sameWithWhitespace).toBe(base);

    const changedPrompt = computePromptOptimizationCacheKey({
      shotId: 'shot_01',
      sourcePrompt: '广角缓慢推进，暖色调日光质感',
      shootMode: 'ingredients',
      durationSec: 5,
      referenceKeys: ['sha_char_1', 'sha_scene_2'],
    });
    expect(changedPrompt).not.toBe(base);

    const changedMode = computePromptOptimizationCacheKey({
      shotId: 'shot_01',
      sourcePrompt: '广角缓慢推进，冷峻电影质感',
      shootMode: 'frames',
      durationSec: 5,
      referenceKeys: ['sha_char_1', 'sha_scene_2'],
    });
    expect(changedMode).not.toBe(base);

    const changedDuration = computePromptOptimizationCacheKey({
      shotId: 'shot_01',
      sourcePrompt: '广角缓慢推进，冷峻电影质感',
      shootMode: 'ingredients',
      durationSec: 8,
      referenceKeys: ['sha_char_1', 'sha_scene_2'],
    });
    expect(changedDuration).not.toBe(base);

    const reorderedRefs = computePromptOptimizationCacheKey({
      shotId: 'shot_01',
      sourcePrompt: '广角缓慢推进，冷峻电影质感',
      shootMode: 'ingredients',
      durationSec: 5,
      referenceKeys: ['sha_scene_2', 'sha_char_1'],
    });
    expect(reorderedRefs).not.toBe(base);
  });

  it('optimizes on first shoot, reuses cache when original prompt is unchanged, and re-optimizes on prompt change', async () => {
    const { db } = createTempProjectDb();
    try {
      await db.createChapter({ id: 'ch_1', code: 'SC01', title: '开场', sortOrder: 1 });
      await db.createShot({ id: 'shot_1', chapterId: 'ch_1', shotNo: 1, title: '空镜', sortOrder: 1 });

      const sampleOptimizedV1 = [
        'subject_definitions:',
        '- Environment: Modern glass apartment from <Picture 1>.',
        'summary:',
        'Slow wide push-in across cold minimalist room.',
        'retention_analysis:',
        '<Picture 1>: Retain architecture and window geometry.',
        'detailed_description:',
        '0.00-1.00s: Camera begins slow dolly push-in.',
        '1.00-5.00s: Sheer curtains stir gently under cold air flow.',
        'overall_soundscape:',
        'Low HVAC hum and distant overcast wind.',
        'non_diegetic_music:',
        'N/A',
      ].join('\n');

      const sampleOptimizedV2 = sampleOptimizedV1.replace(
        'Slow wide push-in across cold minimalist room.',
        'Handheld medium tracking shot through sunlit hall.'
      );

      const buildInstruction = vi.fn(() => 'INSTRUCTION_PAYLOAD');
      const runOptimizer = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          stdout: `Here is your optimized prompt:\n\`\`\`\n${sampleOptimizedV1}\n\`\`\``,
          agentId: 'dsh',
          durationMs: 4200,
        })
        .mockResolvedValueOnce({
          ok: true,
          stdout: sampleOptimizedV2,
          agentId: 'dsh',
          durationMs: 3900,
        });

      const onCacheHit = vi.fn();
      const onOptimizingStart = vi.fn();

      // 1st shoot: cache miss -> runs optimizer and stores in SQLite
      const first = await resolveOptimizedShotPrompt({
        cacheStore: db,
        shotId: 'shot_1',
        sourcePrompt: '广角缓慢推进，冷峻科技黑色电影质感',
        shootMode: 'ingredients',
        durationSec: 5,
        referenceKeys: ['sha_scene_1'],
        buildInstruction,
        runOptimizer,
        onCacheHit,
        onOptimizingStart,
      });

      expect(first.status).toBe('optimized');
      expect(first.cacheHit).toBe(false);
      expect(first.prompt).toBe(sampleOptimizedV1);
      expect(runOptimizer).toHaveBeenCalledTimes(1);
      expect(buildInstruction).toHaveBeenCalledTimes(1);
      expect(onOptimizingStart).toHaveBeenCalledTimes(1);
      expect(onCacheHit).toHaveBeenCalledTimes(0);

      // 2nd shoot with unchanged original prompt: cache hit -> skips optimizer completely
      const second = await resolveOptimizedShotPrompt({
        cacheStore: db,
        shotId: 'shot_1',
        sourcePrompt: '广角缓慢推进，冷峻科技黑色电影质感',
        shootMode: 'ingredients',
        durationSec: 5,
        referenceKeys: ['sha_scene_1'],
        buildInstruction,
        runOptimizer,
        onCacheHit,
        onOptimizingStart,
      });

      expect(second.status).toBe('cached');
      expect(second.cacheHit).toBe(true);
      expect(second.prompt).toBe(sampleOptimizedV1);
      expect(second.cacheKey).toBe(first.cacheKey);
      expect(runOptimizer).toHaveBeenCalledTimes(1);
      expect(buildInstruction).toHaveBeenCalledTimes(1);
      expect(onCacheHit).toHaveBeenCalledTimes(1);

      // 3rd shoot with modified original prompt: cache miss -> re-optimizes
      const third = await resolveOptimizedShotPrompt({
        cacheStore: db,
        shotId: 'shot_1',
        sourcePrompt: '手持中景跟拍穿过阳光走廊',
        shootMode: 'ingredients',
        durationSec: 5,
        referenceKeys: ['sha_scene_1'],
        buildInstruction,
        runOptimizer,
        onCacheHit,
        onOptimizingStart,
      });

      expect(third.status).toBe('optimized');
      expect(third.cacheHit).toBe(false);
      expect(third.prompt).toBe(sampleOptimizedV2);
      expect(third.cacheKey).not.toBe(first.cacheKey);
      expect(runOptimizer).toHaveBeenCalledTimes(2);

      // 4th shoot reverting to the first original prompt: hits original cached entry!
      const fourth = await resolveOptimizedShotPrompt({
        cacheStore: db,
        shotId: 'shot_1',
        sourcePrompt: '广角缓慢推进，冷峻科技黑色电影质感',
        shootMode: 'ingredients',
        durationSec: 5,
        referenceKeys: ['sha_scene_1'],
        buildInstruction,
        runOptimizer,
        onCacheHit,
        onOptimizingStart,
      });

      expect(fourth.status).toBe('cached');
      expect(fourth.cacheHit).toBe(true);
      expect(fourth.prompt).toBe(sampleOptimizedV1);
      expect(runOptimizer).toHaveBeenCalledTimes(2);

      // Deleting the shot cascades and removes its prompt cache entries
      await db.deleteShot('shot_1');
      expect(db.getPromptOptimizationCache(first.cacheKey)).toBeNull();
      expect(db.getPromptOptimizationCache(third.cacheKey)).toBeNull();
    } finally {
      await db.closeSafely();
    }
  });

  it('skips optimization for already-structured H3 prompts and gracefully falls back without caching on failure', async () => {
    const { db } = createTempProjectDb();
    try {
      await db.createChapter({ id: 'ch_1', code: 'SC01', title: '开场', sortOrder: 1 });
      await db.createShot({ id: 'shot_2', chapterId: 'ch_1', shotNo: 2, title: '测试', sortOrder: 2 });

      const alreadyStructuredFrames = [
        'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.',
        '',
        'integrated_multimodal_description:',
        '0.00-5.00s: Slow push in.',
        'overall_soundscape:',
        'Quiet room tone.',
        'non_diegetic_music:',
        'N/A',
      ].join('\n');

      expect(isAlreadyH3StructuredPrompt(alreadyStructuredFrames, 'frames')).toBe(true);
      expect(isAlreadyH3StructuredPrompt('普通自然语言分镜提示词', 'frames')).toBe(false);

      const spyOptimizer = vi.fn();
      const structuredRes = await resolveOptimizedShotPrompt({
        cacheStore: db,
        shotId: 'shot_2',
        sourcePrompt: alreadyStructuredFrames,
        shootMode: 'frames',
        durationSec: 5,
        referenceKeys: ['start:02_frames/sc01/s02_start.png'],
        buildInstruction: () => 'unused',
        runOptimizer: spyOptimizer,
      });
      expect(structuredRes.status).toBe('already_structured');
      expect(structuredRes.prompt).toBe(alreadyStructuredFrames);
      expect(spyOptimizer).not.toHaveBeenCalled();

      // Failed agent call falls back to raw prompt AND does not pollute cache
      const failingOptimizer = vi.fn().mockResolvedValue({
        ok: false,
        stdout: '',
        stderr: 'CLI offline',
        error: 'CLI offline',
        agentId: 'dsh',
        durationMs: 120,
      });
      const fallbackRes = await resolveOptimizedShotPrompt({
        cacheStore: db,
        shotId: 'shot_2',
        sourcePrompt: '中景缓推，人物望向窗外',
        shootMode: 'frames',
        durationSec: 5,
        referenceKeys: ['start:02_frames/sc01/s02_start.png'],
        buildInstruction: () => 'instr',
        runOptimizer: failingOptimizer,
      });
      expect(fallbackRes.status).toBe('fallback');
      expect(fallbackRes.prompt).toBe('中景缓推，人物望向窗外');
      expect(fallbackRes.warning).toContain('CLI offline');
      expect(db.getPromptOptimizationCache(fallbackRes.cacheKey)).toBeNull();

      // Cancelled optimization aborts cleanly instead of falling back
      await expect(
        resolveOptimizedShotPrompt({
          cacheStore: db,
          shotId: 'shot_2',
          sourcePrompt: '中景缓推，人物望向窗外',
          shootMode: 'frames',
          durationSec: 5,
          referenceKeys: ['start:02_frames/sc01/s02_start.png'],
          buildInstruction: () => 'instr',
          runOptimizer: async () => ({
            ok: false,
            cancelled: true,
            stdout: '',
          }),
        })
      ).rejects.toThrow('已取消拍摄任务');
    } finally {
      await db.closeSafely();
    }
  });

  it('includes isolated staged sceneRefRelPath in optimization reference files for ingredients mode', () => {
    const files = collectOptimizationReferenceFiles({
      shootMode: 'ingredients',
      referenceAssets: [
        {
          assetId: 'a1',
          source: 'local',
          sha256: 'sha_char',
          title: '女主',
          relPath: '01_brief/assets/makeup/lead.jpg',
          role: 'character',
        },
      ],
      sceneRefRelPath: '02_frames/sc01/shot_001_scene_ref_v01.png',
      startFrameRelPath: null,
      endFrameRelPath: null,
    });

    expect(files).toEqual([
      {
        label: '<Picture 1> (character)',
        scope: 'project',
        relPath: '01_brief/assets/makeup/lead.jpg',
      },
      {
        label: '<Picture 2> (scene)',
        scope: 'project',
        relPath: '02_frames/sc01/shot_001_scene_ref_v01.png',
      },
    ]);
  });
});

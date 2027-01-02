import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_NEGATIVE_PROMPT,
  GenerateAssetImg2ImgInputSchema,
} from '@airdirector/shared';
import {
  computeAssetPromptOptimizationCacheKey,
  createAssetPromptOptimizationMemoryCache,
  resolveOptimizedAssetPrompt,
} from '../src/index.js';

describe('background asset prompt optimization & caching', () => {
  it('computes deterministic asset optimization cache keys sensitive to prompt, category, ratio, and refs', () => {
    const base = computeAssetPromptOptimizationCacheKey({
      sourcePrompt: '雨夜霓虹复古风衣女侦探',
      categoryId: 'makeup',
      aspectRatio: '16:9',
      isPortraitCategory: true,
      referenceSha256s: ['sha_1', 'sha_2'],
      isZh: true,
      agentId: 'dsh',
    });

    const trimmedSame = computeAssetPromptOptimizationCacheKey({
      sourcePrompt: '  雨夜霓虹复古风衣女侦探 \n',
      categoryId: 'makeup',
      aspectRatio: '9:16', // Portrait mode always normalizes aspectRatio to 16:9
      isPortraitCategory: true,
      referenceSha256s: ['sha_1', 'sha_2'],
      isZh: true,
      agentId: 'dsh',
    });
    expect(trimmedSame).toBe(base);

    const changedPrompt = computeAssetPromptOptimizationCacheKey({
      sourcePrompt: '阳光午后咖啡馆',
      categoryId: 'makeup',
      aspectRatio: '16:9',
      isPortraitCategory: true,
      referenceSha256s: ['sha_1', 'sha_2'],
      isZh: true,
      agentId: 'dsh',
    });
    expect(changedPrompt).not.toBe(base);

    const changedRefs = computeAssetPromptOptimizationCacheKey({
      sourcePrompt: '雨夜霓虹复古风衣女侦探',
      categoryId: 'makeup',
      aspectRatio: '16:9',
      isPortraitCategory: true,
      referenceSha256s: ['sha_2', 'sha_1'],
      isZh: true,
      agentId: 'dsh',
    });
    expect(changedRefs).not.toBe(base);
  });

  it('runs 2-stage optimization with references, reuses full cache when unchanged, and reuses stage-1 reverse cache when prompt changes', async () => {
    const cache = createAssetPromptOptimizationMemoryCache();
    const refs = [{ id: 'project:ref1.png', title: '女主素描', fileName: 'ref1.png' }];
    const refShas = ['sha_ref_001'];

    const runAgent = vi
      .fn()
      // Call 1: Stage 1 reverse-prompt
      .mockResolvedValueOnce({
        ok: true,
        stdout: JSON.stringify({
          items: [
            {
              ref: '图1',
              summary: '短发冷峻女演员正面肖像',
              reversePrompt: '短发冷峻女演员，干练黑色风衣',
            },
          ],
        }),
        agentId: 'dsh',
        durationMs: 1200,
      })
      // Call 2: Stage 2 synthesis for Prompt A
      .mockResolvedValueOnce({
        ok: true,
        stdout: JSON.stringify({
          intentAnalysis: '保留图1身份并补充服装质感',
          polishedPrompt: '严格保持图1人物五官，身穿深灰羊绒大衣与米色高领针织衫',
          negativePrompt: '塑料皮肤, 低画质',
        }),
        agentId: 'dsh',
        durationMs: 1500,
      })
      // Call 3: Stage 2 synthesis for Prompt B (Stage 1 must be skipped via reverse cache!)
      .mockResolvedValueOnce({
        ok: true,
        stdout: JSON.stringify({
          intentAnalysis: '替换为雨衣造型',
          polishedPrompt: '严格保持图1人物五官，身穿深蓝防水风衣与黑色短靴',
          negativePrompt: '水印',
        }),
        agentId: 'dsh',
        durationMs: 1400,
      });

    // 1st generation: runs Stage 1 + Stage 2
    const first = await resolveOptimizedAssetPrompt({
      cache,
      rawPrompt: '换深灰羊绒大衣',
      categoryId: 'makeup',
      aspectRatio: '16:9',
      references: refs,
      referenceSha256s: refShas,
      isZh: true,
      agentId: 'dsh',
      runAgent,
    });
    expect(first.status).toBe('optimized');
    expect(first.cacheHit).toBe(false);
    expect(first.reverseCacheHit).toBe(false);
    expect(first.prompt).toContain('深灰羊绒大衣');
    expect(first.negativePrompt).toContain('塑料皮肤');
    expect(first.negativePrompt).toContain(DEFAULT_PORTRAIT_NEGATIVE_PROMPT.split(',')[0]!.trim());
    expect(runAgent).toHaveBeenCalledTimes(2);
    expect(runAgent).toHaveBeenNthCalledWith(1, expect.objectContaining({ stage: 'reverse' }));
    expect(runAgent).toHaveBeenNthCalledWith(2, expect.objectContaining({ stage: 'synthesize' }));

    // 2nd generation with identical prompt & refs: full cache hit (0 agent calls)
    const second = await resolveOptimizedAssetPrompt({
      cache,
      rawPrompt: '换深灰羊绒大衣',
      categoryId: 'makeup',
      aspectRatio: '16:9',
      references: refs,
      referenceSha256s: refShas,
      isZh: true,
      agentId: 'dsh',
      runAgent,
    });
    expect(second.status).toBe('cached');
    expect(second.cacheHit).toBe(true);
    expect(second.prompt).toBe(first.prompt);
    expect(runAgent).toHaveBeenCalledTimes(2);

    // 3rd generation with changed prompt & same refs: Stage 1 reverse cache hit, only runs Stage 2
    const third = await resolveOptimizedAssetPrompt({
      cache,
      rawPrompt: '换深蓝防水风衣',
      categoryId: 'makeup',
      aspectRatio: '16:9',
      references: refs,
      referenceSha256s: refShas,
      isZh: true,
      agentId: 'dsh',
      runAgent,
    });
    expect(third.status).toBe('optimized');
    expect(third.cacheHit).toBe(false);
    expect(third.reverseCacheHit).toBe(true);
    expect(third.prompt).toContain('深蓝防水风衣');
    expect(runAgent).toHaveBeenCalledTimes(3);
    expect(runAgent).toHaveBeenNthCalledWith(3, expect.objectContaining({ stage: 'synthesize' }));
  });

  it('gracefully falls back without polluting cache on agent error and aborts cleanly on cancellation', async () => {
    const cache = createAssetPromptOptimizationMemoryCache();
    const failAgent = vi.fn().mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: 'timeout',
      error: 'timeout',
      agentId: 'dsh',
      durationMs: 300,
    });

    const fallback = await resolveOptimizedAssetPrompt({
      cache,
      rawPrompt: '米白色真丝衬衫服装展示',
      categoryId: 'wardrobe',
      aspectRatio: '3:4',
      references: [],
      referenceSha256s: [],
      isZh: true,
      agentId: 'dsh',
      runAgent: failAgent,
    });
    expect(fallback.status).toBe('fallback');
    expect(fallback.prompt).toBe('米白色真丝衬衫服装展示');
    expect(fallback.negativePrompt).toBe(DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT);
    expect(cache.optimizedByKey.size).toBe(0);

    await expect(
      resolveOptimizedAssetPrompt({
        cache,
        rawPrompt: '米白色真丝衬衫服装展示',
        categoryId: 'wardrobe',
        aspectRatio: '3:4',
        references: [],
        referenceSha256s: [],
        isZh: true,
        agentId: 'dsh',
        runAgent: async () => ({
          ok: false,
          cancelled: true,
          stdout: '',
        }),
      })
    ).rejects.toThrow('已取消生成任务');
  });

  it('allows empty raw prompt only in portraitSheetMode with references', () => {
    const okPortrait = GenerateAssetImg2ImgInputSchema.safeParse({
      scope: 'project',
      category: 'makeup',
      prompt: '',
      portraitSheetMode: true,
      autoOptimizePrompt: true,
      references: [{ kind: 'project', relPath: '01_brief/assets/makeup/ref.jpg' }],
    });
    expect(okPortrait.success).toBe(true);

    const badTextOnly = GenerateAssetImg2ImgInputSchema.safeParse({
      scope: 'project',
      category: 'blank_scenes',
      prompt: '',
      autoOptimizePrompt: true,
      references: [],
    });
    expect(badTextOnly.success).toBe(false);
  });
});

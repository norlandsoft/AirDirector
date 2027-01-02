import {
  DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_NEGATIVE_PROMPT,
  buildPortraitReferenceSynthesisInstruction,
  buildPortraitTextOptimizeInstruction,
  buildReferenceReversePromptInstruction,
  buildReferenceSynthesisInstruction,
  buildTextOptimizeInstruction,
  isCharacterPortraitCategory,
  mergeNegativePrompts,
  parseOptimizeResult,
  parseReversePromptResult,
  type AssetAspectRatio,
  type OptimizerReferenceMeta,
  type PromptAgentScope,
  type PromptTemplateSettings,
  type PromptVideoTypeScope,
  type ReversePromptItem,
} from '@airdirector/shared';
import {
  computeAssetPromptOptimizationCacheKey,
  computeAssetRefReverseCacheKey,
  sha256String,
} from './hashing.js';

export interface CachedAssetPromptOptimization {
  cacheKey: string;
  sourcePrompt: string;
  polishedPrompt: string;
  negativePrompt: string;
  agentId?: string;
  updatedAt: string;
}

export interface AssetPromptOptimizationMemoryCache {
  reverseByKey: Map<string, ReversePromptItem[]>;
  optimizedByKey: Map<string, CachedAssetPromptOptimization>;
}

export function createAssetPromptOptimizationMemoryCache(): AssetPromptOptimizationMemoryCache {
  return {
    reverseByKey: new Map(),
    optimizedByKey: new Map(),
  };
}

export interface AssetPromptOptimizerRunResult {
  ok: boolean;
  cancelled?: boolean;
  stdout: string;
  stderr?: string;
  error?: string;
  agentId?: string;
  durationMs?: number;
}

export interface ResolveOptimizedAssetPromptInput {
  cache: AssetPromptOptimizationMemoryCache;
  rawPrompt: string;
  existingNegativePrompt?: string;
  categoryId: string;
  aspectRatio: AssetAspectRatio;
  references: OptimizerReferenceMeta[];
  referenceSha256s: string[];
  isZh: boolean;
  promptSettings?: PromptTemplateSettings;
  videoType?: PromptVideoTypeScope;
  agentId?: PromptAgentScope;
  isAborted?: () => boolean;
  onProgress?: (stage: 'cache_hit' | 'reverse' | 'synthesize', message: string) => void;
  runAgent: (params: {
    stage: 'reverse' | 'synthesize';
    instruction: string;
    attachReferences: boolean;
  }) => Promise<AssetPromptOptimizerRunResult>;
}

export interface ResolvedAssetPromptResult {
  prompt: string;
  negativePrompt: string;
  status: 'cached' | 'optimized' | 'fallback';
  cacheHit: boolean;
  reverseCacheHit: boolean;
  cacheKey: string;
  sourcePromptSha256: string;
  agentId?: string;
  durationMs: number;
  warning?: string;
}

function resolveEffectiveNegativePrompt(params: {
  existingNegative: string;
  optimizedNegative: string;
  categoryId: string;
  isPortraitCategory: boolean;
}): string {
  const existing = params.existingNegative.trim();
  if (existing) return existing;
  const optNeg = params.optimizedNegative.trim();
  if (params.isPortraitCategory) {
    return optNeg
      ? mergeNegativePrompts(optNeg, DEFAULT_PORTRAIT_NEGATIVE_PROMPT)
      : DEFAULT_PORTRAIT_NEGATIVE_PROMPT;
  }
  if (params.categoryId === 'wardrobe' || params.categoryId === 'props_wardrobe') {
    return optNeg
      ? mergeNegativePrompts(optNeg, DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT)
      : DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT;
  }
  return optNeg;
}

/**
 * Runs 2-stage background AI prompt optimization for Asset Generation (with caching):
 * 1. If the exact `(rawPrompt, category, aspectRatio, refs, lang, agent)` is already cached,
 *    skips both stages and returns the cached optimized prompt + negative prompt immediately.
 * 2. When reference images are present, runs Stage 1 reverse-prompting (cached per reference set).
 * 3. Runs Stage 2 intent synthesis & strengthening, parses JSON/plain output, caches result,
 *    and merges category-appropriate negative prompt defaults.
 * Non-cancellation failures degrade gracefully to the raw prompt without polluting caches.
 */
export async function resolveOptimizedAssetPrompt(
  input: ResolveOptimizedAssetPromptInput
): Promise<ResolvedAssetPromptResult> {
  const trimmedSource = input.rawPrompt.trim();
  const existingNegative = (input.existingNegativePrompt ?? '').trim();
  const isPortraitCategory = isCharacterPortraitCategory(input.categoryId);
  const sourcePromptSha256 = sha256String(trimmedSource);
  const cacheKey = computeAssetPromptOptimizationCacheKey({
    sourcePrompt: trimmedSource,
    categoryId: input.categoryId,
    aspectRatio: input.aspectRatio,
    isPortraitCategory,
    referenceSha256s: input.referenceSha256s,
    isZh: input.isZh,
    agentId: input.agentId,
  });

  const cached = input.cache.optimizedByKey.get(cacheKey);
  if (cached && cached.sourcePrompt === trimmedSource && cached.polishedPrompt.trim()) {
    input.onProgress?.(
      'cache_hit',
      input.isZh
        ? '提示词与参考图未变更，命中优化缓存，跳过 AI 优化…'
        : 'Prompt unchanged — reusing cached optimization…'
    );
    return {
      prompt: cached.polishedPrompt.trim(),
      negativePrompt: resolveEffectiveNegativePrompt({
        existingNegative,
        optimizedNegative: cached.negativePrompt,
        categoryId: input.categoryId,
        isPortraitCategory,
      }),
      status: 'cached',
      cacheHit: true,
      reverseCacheHit: input.references.length > 0,
      cacheKey,
      sourcePromptSha256,
      agentId: cached.agentId ?? input.agentId,
      durationMs: 0,
    };
  }

  if (input.isAborted?.()) {
    throw new Error('已取消生成任务');
  }

  let totalDurationMs = 0;
  let lastAgentId: string | undefined = input.agentId;
  let reverseCacheHit = false;
  let reverseItems: ReversePromptItem[] = [];

  try {
    // Stage 1: Reverse-prompt attached reference images (cached per reference set)
    if (input.references.length > 0) {
      const revKey = computeAssetRefReverseCacheKey({
        referenceSha256s: input.referenceSha256s,
        isZh: input.isZh,
        agentId: input.agentId,
      });
      const cachedRev = input.cache.reverseByKey.get(revKey);
      if (cachedRev && cachedRev.length > 0) {
        reverseItems = cachedRev;
        reverseCacheHit = true;
      } else {
        input.onProgress?.(
          'reverse',
          input.isZh
            ? '正在后台分析参考图视觉特征 (1/2)…'
            : 'Analyzing reference images in background (1/2)…'
        );
        const revInstruction = buildReferenceReversePromptInstruction(
          input.references,
          input.isZh,
          {
            promptSettings: input.promptSettings,
            videoType: input.videoType,
            agentId: input.agentId,
          }
        );
        const revRes = await input.runAgent({
          stage: 'reverse',
          instruction: revInstruction,
          attachReferences: true,
        });
        totalDurationMs += revRes.durationMs ?? 0;
        if (revRes.agentId) lastAgentId = revRes.agentId;
        if (revRes.cancelled || input.isAborted?.()) {
          throw new Error('已取消生成任务');
        }
        if (!revRes.ok) {
          return {
            prompt: trimmedSource,
            negativePrompt: resolveEffectiveNegativePrompt({
              existingNegative,
              optimizedNegative: '',
              categoryId: input.categoryId,
              isPortraitCategory,
            }),
            status: 'fallback',
            cacheHit: false,
            reverseCacheHit: false,
            cacheKey,
            sourcePromptSha256,
            agentId: lastAgentId,
            durationMs: totalDurationMs,
            warning: revRes.error || revRes.stderr?.trim() || '参考图反推失败',
          };
        }
        reverseItems = parseReversePromptResult(revRes.stdout, input.references);
        if (reverseItems.length > 0) {
          input.cache.reverseByKey.set(revKey, reverseItems);
        }
      }
    }

    if (input.isAborted?.()) {
      throw new Error('已取消生成任务');
    }

    // Stage 2: Demand analysis + synthesis & strengthening
    input.onProgress?.(
      'synthesize',
      input.references.length > 0
        ? input.isZh
          ? '正在后台综合重构生图提示词 (2/2)…'
          : 'Synthesizing prompt in background (2/2)…'
        : input.isZh
          ? '正在后台自动优化生图提示词…'
          : 'Optimizing prompt in background…'
    );

    const synthInstruction = isPortraitCategory
      ? input.references.length > 0
        ? buildPortraitReferenceSynthesisInstruction({
            rawPrompt: trimmedSource,
            references: input.references,
            reverseItems,
            aspectRatio: '16:9',
            isZh: input.isZh,
            promptSettings: input.promptSettings,
            videoType: input.videoType,
            agentId: input.agentId,
          })
        : buildPortraitTextOptimizeInstruction({
            rawPrompt: trimmedSource,
            aspectRatio: '16:9',
            isZh: input.isZh,
            promptSettings: input.promptSettings,
            videoType: input.videoType,
            agentId: input.agentId,
          })
      : input.references.length > 0
        ? buildReferenceSynthesisInstruction({
            rawPrompt: trimmedSource,
            references: input.references,
            reverseItems,
            aspectRatio: input.aspectRatio,
            categoryId: input.categoryId,
            isZh: input.isZh,
            promptSettings: input.promptSettings,
            videoType: input.videoType,
            agentId: input.agentId,
          })
        : buildTextOptimizeInstruction({
            rawPrompt: trimmedSource,
            aspectRatio: input.aspectRatio,
            categoryId: input.categoryId,
            isZh: input.isZh,
            promptSettings: input.promptSettings,
            videoType: input.videoType,
            agentId: input.agentId,
          });

    const synthRes = await input.runAgent({
      stage: 'synthesize',
      instruction: synthInstruction,
      attachReferences: input.references.length > 0,
    });
    totalDurationMs += synthRes.durationMs ?? 0;
    if (synthRes.agentId) lastAgentId = synthRes.agentId;
    if (synthRes.cancelled || input.isAborted?.()) {
      throw new Error('已取消生成任务');
    }
    if (!synthRes.ok) {
      return {
        prompt: trimmedSource,
        negativePrompt: resolveEffectiveNegativePrompt({
          existingNegative,
          optimizedNegative: '',
          categoryId: input.categoryId,
          isPortraitCategory,
        }),
        status: 'fallback',
        cacheHit: false,
        reverseCacheHit,
        cacheKey,
        sourcePromptSha256,
        agentId: lastAgentId,
        durationMs: totalDurationMs,
        warning: synthRes.error || synthRes.stderr?.trim() || 'AI 提示词优化失败',
      };
    }

    const fallbackBreakdown = reverseItems.map((it) => ({ ref: it.ref, summary: it.summary }));
    const parsed = parseOptimizeResult(synthRes.stdout, fallbackBreakdown);
    if (!parsed || !parsed.polishedPrompt) {
      return {
        prompt: trimmedSource,
        negativePrompt: resolveEffectiveNegativePrompt({
          existingNegative,
          optimizedNegative: '',
          categoryId: input.categoryId,
          isPortraitCategory,
        }),
        status: 'fallback',
        cacheHit: false,
        reverseCacheHit,
        cacheKey,
        sourcePromptSha256,
        agentId: lastAgentId,
        durationMs: totalDurationMs,
        warning: '智能体未返回有效的优化提示词',
      };
    }

    input.cache.optimizedByKey.set(cacheKey, {
      cacheKey,
      sourcePrompt: trimmedSource,
      polishedPrompt: parsed.polishedPrompt,
      negativePrompt: parsed.negativePrompt,
      agentId: lastAgentId,
      updatedAt: new Date().toISOString(),
    });

    return {
      prompt: parsed.polishedPrompt,
      negativePrompt: resolveEffectiveNegativePrompt({
        existingNegative,
        optimizedNegative: parsed.negativePrompt,
        categoryId: input.categoryId,
        isPortraitCategory,
      }),
      status: 'optimized',
      cacheHit: false,
      reverseCacheHit,
      cacheKey,
      sourcePromptSha256,
      agentId: lastAgentId,
      durationMs: totalDurationMs,
    };
  } catch (err) {
    if (input.isAborted?.() || (err instanceof Error && err.message === '已取消生成任务')) {
      throw new Error('已取消生成任务');
    }
    return {
      prompt: trimmedSource,
      negativePrompt: resolveEffectiveNegativePrompt({
        existingNegative,
        optimizedNegative: '',
        categoryId: input.categoryId,
        isPortraitCategory,
      }),
      status: 'fallback',
      cacheHit: false,
      reverseCacheHit,
      cacheKey,
      sourcePromptSha256,
      agentId: lastAgentId,
      durationMs: totalDurationMs,
      warning: err instanceof Error ? err.message : String(err),
    };
  }
}

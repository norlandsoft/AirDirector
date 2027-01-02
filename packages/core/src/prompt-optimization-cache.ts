import {
  cleanH3OptimizerOutput,
  isAlreadyH3StructuredPrompt,
  type ShootMode,
} from '@airdirector/shared';
import type { PromptOptimizationCacheRecord } from './database.js';
import { computePromptOptimizationCacheKey, sha256String } from './hashing.js';

export interface PromptOptimizationCacheStore {
  getPromptOptimizationCache(
    cacheKey: string
  ): PromptOptimizationCacheRecord | null | Promise<PromptOptimizationCacheRecord | null>;
  upsertPromptOptimizationCache(input: {
    cacheKey: string;
    shotId: string | null;
    shootMode: ShootMode;
    sourcePrompt: string;
    optimizedPrompt: string;
    agentId?: string | null;
  }): Promise<PromptOptimizationCacheRecord>;
}

export interface PromptOptimizerRunResult {
  ok: boolean;
  cancelled?: boolean;
  stdout: string;
  stderr?: string;
  error?: string;
  agentId?: string;
  durationMs?: number;
}

export interface ResolveOptimizedShotPromptInput {
  cacheStore: PromptOptimizationCacheStore;
  shotId: string;
  sourcePrompt: string;
  shootMode: ShootMode;
  durationSec: number;
  referenceKeys: string[];
  buildInstruction: () => string;
  runOptimizer: (instruction: string) => Promise<PromptOptimizerRunResult>;
  isAborted?: () => boolean;
  onCacheHit?: (record: PromptOptimizationCacheRecord) => void;
  onOptimizingStart?: () => void;
}

export interface ResolvedShotPromptResult {
  prompt: string;
  status: 'cached' | 'optimized' | 'already_structured' | 'fallback';
  cacheHit: boolean;
  cacheKey: string;
  sourcePromptSha256: string;
  agentId?: string;
  durationMs?: number;
  warning?: string;
}

/**
 * Resolves the final prompt injected into a video generation workflow:
 * 1. If the raw prompt is already a valid structured MiniMax-H3 prompt, uses it as-is.
 * 2. If an optimization cache entry matches the shot + original prompt + mode + duration + refs,
 *    skips AI optimization and reuses the cached optimized prompt directly.
 * 3. Otherwise runs background AI optimization, cleans the output, caches it in SQLite, and returns it.
 *    Non-cancellation optimizer failures degrade gracefully to the raw prompt without polluting the cache.
 */
export async function resolveOptimizedShotPrompt(
  input: ResolveOptimizedShotPromptInput
): Promise<ResolvedShotPromptResult> {
  const trimmedSource = input.sourcePrompt.trim();
  const sourcePromptSha256 = sha256String(trimmedSource);
  const cacheKey = computePromptOptimizationCacheKey({
    shotId: input.shotId,
    sourcePrompt: trimmedSource,
    shootMode: input.shootMode,
    durationSec: input.durationSec,
    referenceKeys: input.referenceKeys,
  });

  if (isAlreadyH3StructuredPrompt(trimmedSource, input.shootMode)) {
    return {
      prompt: trimmedSource,
      status: 'already_structured',
      cacheHit: false,
      cacheKey,
      sourcePromptSha256,
    };
  }

  const cached = await input.cacheStore.getPromptOptimizationCache(cacheKey);
  if (
    cached &&
    cached.sourcePrompt === trimmedSource &&
    cached.optimizedPrompt.trim().length > 0
  ) {
    input.onCacheHit?.(cached);
    return {
      prompt: cached.optimizedPrompt.trim(),
      status: 'cached',
      cacheHit: true,
      cacheKey,
      sourcePromptSha256,
      agentId: cached.agentId ?? undefined,
      durationMs: 0,
    };
  }

  if (input.isAborted?.()) {
    throw new Error('已取消拍摄任务');
  }

  input.onOptimizingStart?.();
  const instruction = input.buildInstruction();

  let runRes: PromptOptimizerRunResult;
  try {
    runRes = await input.runOptimizer(instruction);
  } catch (err) {
    if (input.isAborted?.()) {
      throw new Error('已取消拍摄任务');
    }
    return {
      prompt: trimmedSource,
      status: 'fallback',
      cacheHit: false,
      cacheKey,
      sourcePromptSha256,
      warning: err instanceof Error ? err.message : String(err),
    };
  }

  if (runRes.cancelled || input.isAborted?.()) {
    throw new Error('已取消拍摄任务');
  }

  if (!runRes.ok) {
    return {
      prompt: trimmedSource,
      status: 'fallback',
      cacheHit: false,
      cacheKey,
      sourcePromptSha256,
      agentId: runRes.agentId,
      durationMs: runRes.durationMs,
      warning: runRes.error || runRes.stderr?.trim() || '智能体提示词优化失败',
    };
  }

  const cleaned = cleanH3OptimizerOutput(runRes.stdout);
  if (!cleaned) {
    return {
      prompt: trimmedSource,
      status: 'fallback',
      cacheHit: false,
      cacheKey,
      sourcePromptSha256,
      agentId: runRes.agentId,
      durationMs: runRes.durationMs,
      warning: '智能体未返回有效优化提示词',
    };
  }

  await input.cacheStore.upsertPromptOptimizationCache({
    cacheKey,
    shotId: input.shotId,
    shootMode: input.shootMode,
    sourcePrompt: trimmedSource,
    optimizedPrompt: cleaned,
    agentId: runRes.agentId ?? null,
  });

  return {
    prompt: cleaned,
    status: 'optimized',
    cacheHit: false,
    cacheKey,
    sourcePromptSha256,
    agentId: runRes.agentId,
    durationMs: runRes.durationMs,
  };
}

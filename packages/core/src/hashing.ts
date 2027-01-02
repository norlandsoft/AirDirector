import crypto from 'node:crypto';
import fs from 'node:fs';

/**
 * Recursively produces a canonical JSON string with object keys sorted
 * in lexicographical order so equivalent recipes yield identical hashes.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries = keys
    .filter((k) => record[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(record[k])}`);
  return `{${entries.join(',')}}`;
}

export function sha256String(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * Streams a file in 1 MB chunks to compute its SHA-256 digest with low memory usage.
 */
export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export interface RecipeHashInput {
  modelTier: string;
  prompt: string;
  contextIr?: string | null;
  params?: Record<string, unknown>;
  referenceSha256s?: string[];
}

export function computeRecipeHash(input: RecipeHashInput): string {
  const normalized = {
    model_tier: input.modelTier.trim().toLowerCase(),
    prompt: input.prompt.trim().replace(/\s+/g, ' '),
    context_ir: (input.contextIr ?? '').trim().replace(/\s+/g, ' '),
    params: input.params ?? {},
    reference_sha256s: [...new Set(input.referenceSha256s ?? [])].sort(),
  };
  return sha256String(canonicalStringify(normalized));
}

export interface PromptOptimizationCacheKeyInput {
  shotId: string;
  sourcePrompt: string;
  shootMode: 'ingredients' | 'frames';
  durationSec: number;
  /** Ordered bound visual reference identifiers (e.g. image sha256s / POSIX relPaths). */
  referenceKeys?: string[];
}

export function computePromptOptimizationCacheKey(
  input: PromptOptimizationCacheKeyInput
): string {
  const normalized = {
    v: 1,
    shot_id: input.shotId.trim(),
    source_prompt: input.sourcePrompt.trim(),
    shoot_mode: input.shootMode,
    duration_sec: Math.min(15, Math.max(3, Math.round(input.durationSec || 5))),
    reference_keys: (input.referenceKeys ?? []).map((k) => k.trim()).filter(Boolean),
  };
  return sha256String(canonicalStringify(normalized));
}

export interface AssetRefReverseCacheKeyInput {
  referenceSha256s: string[];
  isZh: boolean;
  agentId?: string;
}

export function computeAssetRefReverseCacheKey(
  input: AssetRefReverseCacheKeyInput
): string {
  return sha256String(
    canonicalStringify({
      v: 1,
      kind: 'asset_ref_reverse',
      refs: input.referenceSha256s.map((s) => s.trim()).filter(Boolean),
      lang: input.isZh ? 'zh' : 'en',
      agent: (input.agentId ?? 'default').trim().toLowerCase(),
    })
  );
}

export interface AssetPromptOptimizationCacheKeyInput {
  sourcePrompt: string;
  categoryId: string;
  aspectRatio: string;
  isPortraitCategory: boolean;
  referenceSha256s: string[];
  isZh: boolean;
  agentId?: string;
}

export function computeAssetPromptOptimizationCacheKey(
  input: AssetPromptOptimizationCacheKeyInput
): string {
  return sha256String(
    canonicalStringify({
      v: 1,
      kind: 'asset_prompt_opt',
      source_prompt: input.sourcePrompt.trim(),
      category: input.categoryId.trim().toLowerCase(),
      aspect_ratio: input.isPortraitCategory ? '16:9' : input.aspectRatio.trim(),
      portrait: input.isPortraitCategory,
      refs: input.referenceSha256s.map((s) => s.trim()).filter(Boolean),
      lang: input.isZh ? 'zh' : 'en',
      agent: (input.agentId ?? 'default').trim().toLowerCase(),
    })
  );
}

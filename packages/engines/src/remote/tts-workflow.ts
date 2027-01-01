import fs from 'node:fs';
import path from 'node:path';

export interface BuildA21VoiceCloneOptions {
  bundleDir: string;
  /** Uploaded reference audio filename on ComfyUI input directory. */
  refAudioFileName: string;
  /** Dialogue line to synthesize in the cloned voice. */
  targetText: string;
  /** Optional transcript of the reference audio (enables full ICL cloning when non-empty). */
  refText?: string;
  /** Language passed to Qwen3-TTS (default "Chinese"). */
  language?: string;
  /** Optional style / emotion instruction (e.g. "低沉冷静，语速偏慢"). */
  instruct?: string;
  /** Deterministic RNG seed. */
  seed?: number;
  /** Maximum audio tokens to generate (default 2048 for longer drama lines). */
  maxNewTokens?: number;
  filenamePrefix?: string;
}

export interface BuiltA21VoiceCloneWorkflow {
  workflowId: 'A21';
  workflow: Record<string, { class_type: string; inputs: Record<string, unknown>; _meta?: unknown }>;
  seed: number;
}

/**
 * Loads the bundled ComfyUI `A21-参考音色克隆3秒.api.json` (Qwen3-TTS 0.6B) workflow
 * and binds reference voice audio + target dialogue text + emotion/language controls.
 */
export function buildA21VoiceCloneWorkflow(
  options: BuildA21VoiceCloneOptions
): BuiltA21VoiceCloneWorkflow {
  const apiPath = path.join(
    options.bundleDir,
    'workflows',
    'api',
    'A21-参考音色克隆3秒.api.json'
  );
  if (!fs.existsSync(apiPath)) {
    throw new Error(`未找到 A21 音色克隆工作流模板：${apiPath}`);
  }
  const cleanText = options.targetText.trim();
  if (!cleanText) {
    throw new Error('目标配音台词不能为空。');
  }
  const cleanRef = options.refAudioFileName.trim();
  if (!cleanRef) {
    throw new Error('参考音色音频文件名不能为空。');
  }

  const raw = JSON.parse(fs.readFileSync(apiPath, 'utf8')) as Record<
    string,
    { class_type: string; inputs: Record<string, unknown>; _meta?: unknown }
  >;

  const seed =
    typeof options.seed === 'number' && Number.isFinite(options.seed) && options.seed >= 0
      ? Math.floor(options.seed)
      : Math.floor(Math.random() * 2_147_483_000) + 1;

  if (raw['1']?.inputs) {
    raw['1'].inputs.audio = cleanRef;
  }

  if (raw['2']?.inputs) {
    raw['2'].inputs.target_text = cleanText;
    raw['2'].inputs.language = options.language?.trim() || 'Chinese';
    raw['2'].inputs.seed = seed;
    raw['2'].inputs.max_new_tokens = Math.max(256, Math.min(4096, options.maxNewTokens ?? 2048));
    const trimmedRefText = options.refText?.trim() ?? '';
    raw['2'].inputs.ref_text = trimmedRefText;
    raw['2'].inputs.x_vector_only = trimmedRefText.length === 0;
    raw['2'].inputs.instruct = options.instruct?.trim() ?? '';
  }

  if (raw['3']?.inputs && options.filenamePrefix?.trim()) {
    raw['3'].inputs.filename_prefix = options.filenamePrefix.trim();
  }

  return {
    workflowId: 'A21',
    workflow: raw,
    seed,
  };
}

export interface ComfyAudioOutputRef {
  filename: string;
  subfolder: string;
  type: string;
}

/**
 * Extracts finalized audio outputs (`.wav` / `.flac` / `.mp3` / `.ogg`) from a ComfyUI history entry.
 */
export function pickComfyAudioOutputs(entry: {
  outputs?: Record<string, unknown>;
}): ComfyAudioOutputRef[] {
  const results: ComfyAudioOutputRef[] = [];
  const outputs = entry.outputs ?? {};
  for (const nodeOut of Object.values(outputs)) {
    if (!nodeOut || typeof nodeOut !== 'object') continue;
    const obj = nodeOut as Record<string, unknown>;
    const lists = [obj.audio, obj.audios, obj.files];
    for (const maybeList of lists) {
      if (!Array.isArray(maybeList)) continue;
      for (const item of maybeList) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as { filename?: unknown; subfolder?: unknown; type?: unknown };
        const filename = typeof rec.filename === 'string' ? rec.filename : '';
        const type = typeof rec.type === 'string' ? rec.type : 'output';
        if (!filename || type === 'temp' || type === 'input') continue;
        if (!/\.(wav|flac|mp3|ogg|m4a|aac)$/i.test(filename)) continue;
        results.push({
          filename,
          subfolder: typeof rec.subfolder === 'string' ? rec.subfolder : '',
          type,
        });
      }
    }
  }
  return results;
}

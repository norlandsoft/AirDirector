import type {
  ChannelProbeStatus,
  ShootMode,
  TelaMode,
  TelaQualityPreset,
} from '@airdirector/shared';
import type { AgentClient } from './agent-client.js';
import { normalizeH3ReferenceTags } from './video-workflow.js';

export interface TelaAdapterOptions {
  mode: TelaMode;
  comfyUrl: string;
  /** Optional direct Tela URL (legacy). On AutoDL 2-port setups, omit and use `agentUrl` relay. */
  telaUrl?: string;
  /** Control-plane Agent URL used to relay requests to local Tela service (`/api/proxy/tela/...`). */
  agentUrl?: string;
  /** Named service or local port for Agent relay (default `'tela'`). */
  proxyTarget?: string | number;
  authToken?: string;
}

export interface TelaModelCard {
  id: string;
  family?: string;
  upscaler?: boolean;
  capabilities?: Record<string, unknown>;
}

export interface TelaRefItem {
  data: string;
  size?: string;
  prompt_only?: boolean;
  window?: string;
}

export type TelaPostFinish = 'none' | 'natural' | 'cinema';

export interface TelaVideoRequestPayload {
  prompt: string;
  model?: string;
  size?: string;
  'output-size'?: string;
  'post-finish'?: TelaPostFinish;
  frames?: number;
  seconds?: number;
  seed?: number;
  steps?: number;
  cfg?: number;
  crf?: number;
  audio?: 'generate' | 'forced' | 'none';
  sampler?: string;
  shift?: string;
  knots?: string;
  spark?: 'on' | 'off';
  'spark-warmup'?: number;
  'latent-upscaler'?: string;
  spectral?: 'off' | 'on' | 'speed';
  upscaler?: string;
  refs?: TelaRefItem[];
  refmods?: string[];
  'audio-ref'?: string;
  guide?: string;
  'first-frame'?: string;
  'last-frame'?: string;
  'prompt-neg'?: string;
  options?: string[];
  [key: string]: unknown;
}

export interface TelaVideoMetrics {
  frames?: number;
  raw_width?: number;
  raw_height?: number;
  output_width?: number;
  output_height?: number;
  fps?: number;
  audio_samples?: number;
  is_cache_hit?: boolean;
  is_spark?: boolean;
  encode_ms?: number;
  pack_ms?: number;
  sample_ms?: number;
  decode_ms?: number;
  restore_ms?: number;
  mux_ms?: number;
  peak_bytes?: number;
}

export interface TelaVideoJob {
  id: string;
  status: 'queued' | 'in_progress' | 'completed' | 'failed' | string;
  stage?: string;
  progress: number;
  step?: number;
  steps?: number;
  elapsed_s?: number;
  error?: string | { message?: string; code?: string } | null;
  preview_available?: boolean;
  metrics?: TelaVideoMetrics | null;
  raw?: Record<string, unknown>;
}

export interface TelaMediaBuffer {
  fileName: string;
  mimeType: string;
  data: Buffer;
  sha256?: string;
  /** Remote cached file path on the GPU host (bypasses Base64 JSON bloat when available). */
  remotePath?: string | null;
  /** Route reference exclusively to Qwen3-VL multimodal prompt encoder (`prompt-refs=sN`), skipping Video VAE latent. */
  promptOnly?: boolean;
  /** Optional temporal window mask (e.g. `0..2`). */
  window?: string;
}

export interface BuildTelaShotVideoRequestOptions {
  mode: ShootMode;
  prompt: string;
  durationSec: number;
  seed: number;
  /** Quality preset (`draft` fast 1-stage, `1080p` soft-natural 2-stage SDE refined, `cinema` undistilled Base CFG master). Default `'1080p'`. */
  quality?: TelaQualityPreset;
  /** Ordered reference images for `ingredients` (Ref2VA) mode. */
  refImages?: TelaMediaBuffer[];
  /** Optional pre-encoded `.refmod` module paths/names. */
  refmods?: string[];
  /** Optional remote path to an audio voice reference file. */
  audioRefPath?: string | null;
  /** Optional remote path to a motion guide video file. */
  guideVideoPath?: string | null;
  /** Start frame image for `frames` (FL2VA) mode. */
  startFrame?: TelaMediaBuffer | null;
  /** End frame image for `frames` (FL2VA) mode. */
  endFrame?: TelaMediaBuffer | null;
  /** Available checkpoints from `GET /v1/models` for smart selection. */
  availableModels?: string[];
  /** Installed LoRA filenames from `models/loras/` (via Agent `/api/models`). */
  availableLoras?: string[];
  /** Installed latent upscaler filenames from `models/latent_upscale_models/`. */
  availableLatentUpscalers?: string[];
  /** Optional explicit checkpoint override. */
  model?: string;
  /** Optional explicit size override. */
  size?: string;
  /** Optional explicit final MP4 output size (`1920x1080`, etc.). */
  outputSize?: string | null;
  /** Optional explicit turbo/style LoRAs (`file[:strength[:fold|branch]]`). When omitted, auto-picks installed H3 turbo LoRA. */
  loras?: string[];
  /** Enable Spark sparse attention (default `'on'`). */
  spark?: 'on' | 'off';
  /** Dense-attention warmup fraction before Spark kicks in. */
  sparkWarmup?: number;
  /** Optional Spectral Tracing acceleration (`'off' | 'on' | 'speed'`; disabled when split latent-upscaler is active). */
  spectral?: 'off' | 'on' | 'speed';
  /** Optional explicit latent-upscaler override (`'off'` disables auto 2-stage 1080p upscale). */
  latentUpscaler?: string;
  /** Optional chained native pixel upscaler (`'relayvsr'`, `'seedvr2'`, etc.). */
  upscaler?: string;
  /** H.264 CRF quality (default `10` for cinema, `12` for 1080p, `23` for draft). */
  crf?: number;
  /** Post-decode optical finish (`none`, `natural` subtle de-sharpen + micro-grain, `cinema` organic film micro-grain). */
  postFinish?: TelaPostFinish;
}

export interface BuiltTelaShotVideoRequest {
  workflowId: 'V78' | 'V80';
  quality: TelaQualityPreset;
  model: string;
  loras: string[];
  sampler: string;
  steps: number;
  shift: string;
  knots: string | null;
  cfg: number;
  size: string;
  outputSize: string | null;
  postFinish: TelaPostFinish;
  latentUpscaler: string | null;
  normalizedPrompt: string;
  durationSec: number;
  frames: number;
  workflowShape: string;
  payload: TelaVideoRequestPayload;
}

const DEFAULT_REF2VA_MODELS = [
  'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
  'Minimax-h3_Singularity_ref2va_v2_pruned_int8.safetensors',
  'Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors',
  'minimax-h3-ref2va-int4.safetensors',
  'minimax-h3-ref2va-nvfp4.safetensors',
] as const;

const DEFAULT_FL2VA_MODELS = [
  'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
  'minimax-h3-fl2va-int4.safetensors',
  'minimax-h3-fl2va-nvfp4.safetensors',
] as const;

interface TelaTurboLoraRecipe {
  readonly file: string;
  readonly strength: number;
  readonly sampler: string;
  readonly steps: number;
  readonly shift: string;
  readonly cfg: number;
  readonly knots?: string;
}

const REF2VA_LORA_RECIPES: readonly TelaTurboLoraRecipe[] = [
  {
    file: 'minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
    strength: 0.82,
    sampler: 'euler',
    steps: 10,
    shift: '5/3',
    cfg: 1.0,
  },
  {
    file: 'pika_h3_flex_ref2va_v1_bf16.safetensors',
    strength: 1.0,
    sampler: 'lcm',
    steps: 6,
    shift: '12/3',
    cfg: 1.0,
    knots: '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0',
  },
  {
    file: 'anyflow2_h3_ref2va_33b_4step_bf16.safetensors',
    strength: 1.0,
    sampler: 'euler',
    steps: 4,
    shift: '12/3',
    cfg: 1.0,
  },
  {
    file: 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',
    strength: 1.0,
    sampler: 'euler',
    steps: 4,
    shift: '6/3',
    cfg: 1.0,
  },
];

const REF2VA_DRAFT_LORA_RECIPES: readonly TelaTurboLoraRecipe[] = [
  {
    file: 'anyflow2_h3_ref2va_33b_4step_bf16.safetensors',
    strength: 1.0,
    sampler: 'euler',
    steps: 4,
    shift: '12/3',
    cfg: 1.0,
  },
  {
    file: 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',
    strength: 1.0,
    sampler: 'euler',
    steps: 4,
    shift: '6/3',
    cfg: 1.0,
  },
  ...REF2VA_LORA_RECIPES.slice(0, 2),
];

const FL2VA_LORA_RECIPES: readonly TelaTurboLoraRecipe[] = [
  {
    file: 'dmad_minimax_h3_8step_full_critic_comfyui.safetensors',
    strength: 0.82,
    sampler: 'euler',
    steps: 10,
    shift: '5/3',
    cfg: 1.0,
  },
  {
    file: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
    strength: 0.82,
    sampler: 'euler',
    steps: 10,
    shift: '5/3',
    cfg: 1.0,
  },
  {
    file: 'anyflow2_h3_t2va_33b_4step_bf16.safetensors',
    strength: 1.0,
    sampler: 'euler',
    steps: 4,
    shift: '12/3',
    cfg: 1.0,
  },
];

const FL2VA_DRAFT_LORA_RECIPES: readonly TelaTurboLoraRecipe[] = [
  {
    file: 'minimax_h3_pdmd_4nfe_comfyui_v6.safetensors',
    strength: 1.0,
    sampler: 'euler',
    steps: 4,
    shift: '6/3',
    cfg: 1.0,
  },
  FL2VA_LORA_RECIPES[2],
  FL2VA_LORA_RECIPES[0],
  FL2VA_LORA_RECIPES[1],
];

const DEFAULT_LATENT_UPSCALERS = [
  'minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors',
  'minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors',
] as const;

const DEFAULT_BASE_NEG_PROMPT =
  'oversharpened, plastic skin, waxy, blurry, deformed, low quality, jitter, ghosting, watermark, text, subtitles';

// --- Exact ComfyUI Beta(0.6, 0.6) + Flow-Shift Sigma Knots ---

function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i += 1) {
    x += p[i] / (zm + i);
  }
  const t = zm + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-12;
  const fpmin = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpmin) d = fpmin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpmin) d = fpmin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpmin) c = fpmin;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpmin) d = fpmin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpmin) c = fpmin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function regularizedBetaCdf(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

function betaPpf(u: number, a: number, b: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 64; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (regularizedBetaCdf(mid, a, b) < u) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Computes an explicit post-shift Tela `--knots` CSV matching ComfyUI's
 * `BasicScheduler(scheduler="beta", alpha=0.6, beta=0.6)` + `MiniMaxH3SigmaShift(shiftVideo)`.
 * Produces `steps + 1` strictly decreasing values from `1.0` down to `0.0`.
 */
export function computeComfyBetaKnots(
  steps: number,
  shiftVideo = 6,
  alpha = 0.6,
  beta = 0.6
): string {
  const n = Math.max(2, Math.round(steps));
  const shift = Math.max(0.1, shiftVideo);
  const values: string[] = ['1.0'];
  for (let i = 1; i < n; i += 1) {
    const u = 1 - i / n;
    const t = betaPpf(u, alpha, beta);
    const sigma = (shift * t) / (1 + (shift - 1) * t);
    values.push(sigma.toFixed(6));
  }
  values.push('0.0');
  return values.join(',');
}

/**
 * Classifies whether a bound reference asset should be routed as `prompt_only`
 * (`prompt-refs=sN`, Qwen3-VL conditioning only, skipping Video VAE latent tokens)
 * to keep style/palette/lighting cues clean without causing character ghosting.
 */
export function isStylePromptOnlyAsset(meta: {
  category?: string | null;
  title?: string | null;
  relPath?: string | null;
  tags?: readonly string[] | null;
}): boolean {
  const cat = (meta.category ?? '').toLowerCase();
  if (cat === 'palettes' || cat === 'luts') return true;
  if (
    cat === 'characters' ||
    cat === 'locations' ||
    cat === 'props' ||
    cat === 'wardrobe'
  ) {
    return false;
  }
  const hay = [meta.title ?? '', meta.relPath ?? '', ...(meta.tags ?? [])].join(' ');
  if (/定妆|三区|portrait_3zone|character|场景|scene|prop|道具|服装/i.test(hay)) {
    return false;
  }
  return /色卡|palette|色调|氛围|光影|风格参考|mood|lighting|color.?grade|lut/i.test(hay);
}

/**
 * Snaps a duration in seconds (3..15s at 24fps) UP onto MiniMax-H3's `17k + 5`
 * video latent frame grid — matching ComfyUI V78/V80 node 237 and Tela's round-up contract
 * so requested duration is never truncated short (e.g. 3s -> 73f, 5s -> 124f, 6s -> 158f, 10s -> 243f).
 */
export function snapH3Frames(durationSec: number): number {
  const clampedSec = Math.min(15, Math.max(3, Math.round(durationSec || 5)));
  const raw = Math.max(5, Math.round(clampedSec * 24));
  const rem = (((5 - (raw % 17)) % 17) + 17) % 17;
  return raw + rem;
}

function isFourBitCheckpoint(modelName: string): boolean {
  const low = modelName.toLowerCase();
  return low.includes('int4') || low.includes('nvfp4') || low.includes('w4a8');
}

function pickInstalledFile(
  installed: readonly string[],
  candidates: readonly string[]
): string | null {
  if (installed.length === 0) return null;
  const lowerMap = new Map<string, string>();
  for (const name of installed) {
    const base = name.split('/').pop() ?? name;
    lowerMap.set(base.toLowerCase(), base);
  }
  for (const cand of candidates) {
    const hit = lowerMap.get(cand.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

/**
 * Resolves the best distilled LoRA + matching sampling schedule (V78/V80 parity),
 * falling back to full 25-step CFG base sampling when no turbo LoRA is installed
 * so Tela never runs under-denoised 6-step cfg=1.0 on an undistilled checkpoint.
 */
export function resolveTelaSamplingRecipe(
  mode: ShootMode,
  model: string,
  availableLoras: readonly string[] = [],
  explicitLoras?: readonly string[],
  quality: TelaQualityPreset = '1080p'
): {
  loras: string[];
  sampler: string;
  steps: number;
  shift: string;
  cfg: number;
  knots?: string;
  promptNeg?: string;
} {
  const applyMode = isFourBitCheckpoint(model) ? 'branch' : 'fold';

  if (explicitLoras && explicitLoras.length > 0) {
    const clean = explicitLoras.map((l) => l.trim()).filter(Boolean);
    const firstLow = (clean[0] ?? '').toLowerCase();
    if (firstLow.includes('pika')) {
      return {
        loras: clean,
        sampler: 'lcm',
        steps: 6,
        shift: '12/3',
        cfg: 1.0,
        knots: '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0',
      };
    }
    if (firstLow.includes('anyflow') || firstLow.includes('4step')) {
      return {
        loras: clean,
        sampler: 'euler',
        steps: 4,
        shift: firstLow.includes('anyflow') ? '12/3' : '6/3',
        cfg: 1.0,
      };
    }
    return {
      loras: clean,
      sampler: 'euler',
      steps: 8,
      shift: '6/3',
      cfg: 1.0,
    };
  }

  // Cinema tier bypasses turbo/DMAD distillation completely and runs undistilled Base + gentle CFG + negative prompt
  // to eliminate high-frequency distillation sharpening and waxy skin artifacts without background CFG distortion.
  if (quality === 'cinema' && (!explicitLoras || explicitLoras.length === 0)) {
    return {
      loras: [],
      sampler: 'euler',
      steps: 16,
      shift: '5/3',
      cfg: 2.5,
      promptNeg: DEFAULT_BASE_NEG_PROMPT,
    };
  }

  const recipes =
    quality === 'draft'
      ? mode === 'frames'
        ? FL2VA_DRAFT_LORA_RECIPES
        : REF2VA_DRAFT_LORA_RECIPES
      : mode === 'frames'
        ? FL2VA_LORA_RECIPES
        : REF2VA_LORA_RECIPES;

  const hitFile = pickInstalledFile(
    availableLoras,
    recipes.map((r) => r.file)
  );
  if (hitFile) {
    const matched = recipes.find((r) => r.file.toLowerCase() === hitFile.toLowerCase())!;
    const is8StepDistill =
      hitFile.toLowerCase().includes('turbo_8step') ||
      hitFile.toLowerCase().includes('dmad_minimax_h3_8step');
    // In draft mode keep full strength for fast 4-5 step convergence;
    // in 1080p mode dial 8-step turbo/DMAD strength to 0.82 (0.80 on merged Singularity)
    // and run 10 steps at shift=5/3 to soften digital sharpening and improve skin/hair realism.
    const effectiveStrength =
      quality === 'draft'
        ? 1.0
        : is8StepDistill && model.toLowerCase().includes('singularity')
          ? 0.8
          : matched.strength;
    const steps = quality === 'draft' && matched.steps > 5 ? 5 : matched.steps;
    return {
      loras: [`${hitFile}:${effectiveStrength}:${applyMode}`],
      sampler: matched.sampler,
      steps,
      shift: quality === 'draft' && is8StepDistill ? '6/3' : matched.shift,
      cfg: matched.cfg,
      knots: matched.knots,
    };
  }

  // Safe undistilled base fallback: 16-step Euler with gentle CFG 2.5 + clean negative prompt
  return {
    loras: [],
    sampler: 'euler',
    steps: quality === 'draft' ? 14 : 16,
    shift: '5/3',
    cfg: 2.5,
    promptNeg: DEFAULT_BASE_NEG_PROMPT,
  };
}

/**
 * Computes a deterministic GPU scheduler shape prefixed with `tela:` so
 * `GpuJobScheduler` tracks engine boundaries (ComfyUI <-> Tela) cleanly.
 */
export function computeTelaWorkflowShape(model: string, loras: readonly string[] = []): string {
  const cleanModel = model.trim() || 'default';
  const cleanLoras = loras
    .map((l) => l.trim())
    .filter(Boolean)
    .sort()
    .join(',');
  return cleanLoras ? `tela:${cleanModel}|lora=${cleanLoras}` : `tela:${cleanModel}`;
}

/**
 * Selects the best installed Ref2VA or FL2VA checkpoint from `GET /v1/models`.
 */
export function pickTelaCheckpoint(
  mode: ShootMode,
  availableModels: readonly string[] = [],
  explicitModel?: string
): string {
  if (explicitModel?.trim()) {
    return explicitModel.trim();
  }
  const preferred = mode === 'frames' ? DEFAULT_FL2VA_MODELS : DEFAULT_REF2VA_MODELS;
  if (availableModels.length === 0) {
    return preferred[0];
  }

  const lowerToOriginal = new Map<string, string>();
  for (const id of availableModels) {
    lowerToOriginal.set(id.toLowerCase(), id);
  }
  for (const cand of preferred) {
    const exact = lowerToOriginal.get(cand.toLowerCase());
    if (exact) return exact;
  }

  const keyword = mode === 'frames' ? 'fl2va' : 'ref2va';
  const fuzzy = availableModels.find((id) => id.toLowerCase().includes(keyword));
  if (fuzzy) return fuzzy;

  return preferred[0];
}

function encodeMediaSource(buf: TelaMediaBuffer): string {
  if (buf.remotePath && buf.remotePath.trim()) {
    return buf.remotePath.trim();
  }
  const safeMime = buf.mimeType?.trim() || 'image/png';
  return `data:${safeMime};base64,${buf.data.toString('base64')}`;
}

function parseShiftVideo(shiftSpec: string): number {
  const first = shiftSpec.split('/')[0]?.trim() ?? '6';
  const num = Number(first);
  return Number.isFinite(num) && num > 0 ? num : 6;
}

/**
 * Builds a `POST /v1/videos` payload for `tela serve` / `libtela.so` bridge with 3 director tiers:
 * - `draft`: fast 1-stage `512x288` 4-step silent blocking/motion preview.
 * - `1080p` (default): natural-texture 2-stage `1024x576` -> `1920x1088` (or `1536x864` for >10s / FL2VA)
 *   using softened 0.82 LoRA strength, 10-step `6+4` Beta(`shift=5/3`) knots, deterministic 2nd-order
 *   Stage-2 `res_multistep` refinement (avoids ancestral-noise 32px checkerboard), `spark-warmup=0.75`,
 *   and `post-finish=natural` (ring-free spline + subtle de-sharpen).
 * - `cinema`: undistilled Base (`lora=none`), 16-step `10+6` Beta(`shift=5/3`), gentle `cfg=2.5` + concise
 *   negative prompt, Spark with high dense warmup (0.6/0.5), Stage-2 `res_multistep`, `crf=10`, `post-finish=cinema`.
 */
export function buildTelaShotVideoRequest(
  options: BuildTelaShotVideoRequestOptions
): BuiltTelaShotVideoRequest {
  const workflowId: 'V78' | 'V80' = options.mode === 'frames' ? 'V80' : 'V78';
  const quality: TelaQualityPreset =
    options.quality === 'draft' || options.quality === 'cinema' ? options.quality : '1080p';
  const durationSec = Math.min(15, Math.max(3, Math.round(options.durationSec || 5)));
  const frames = snapH3Frames(durationSec);
  const refImages = (options.refImages ?? []).slice(0, 9);
  const refShaOrder = refImages.map((r) => r.sha256 ?? '');
  const normalizedPrompt = normalizeH3ReferenceTags(options.prompt.trim(), refShaOrder);

  if (!normalizedPrompt) {
    throw new Error('镜头提示词不能为空。');
  }
  if (workflowId === 'V78' && refImages.length === 0 && !(options.refmods && options.refmods.length > 0)) {
    throw new Error('参考图模式至少需要绑定 1 张参考图片，请先在分镜中添加参考图。');
  }

  const model = pickTelaCheckpoint(options.mode, options.availableModels, options.model);
  const recipe = resolveTelaSamplingRecipe(
    options.mode,
    model,
    options.availableLoras,
    options.loras,
    quality
  );
  // Keep Spark enabled across tiers with high dense warmup so 12-15s Cinema renders finish well within budget
  const spark = options.spark ?? 'on';
  const crf = options.crf ?? (quality === 'draft' ? 23 : quality === 'cinema' ? 10 : 12);
  const postFinish: TelaPostFinish =
    options.postFinish ??
    (quality === 'draft' ? 'none' : quality === 'cinema' ? 'cinema' : 'natural');
  const explicitUpscaler = options.upscaler?.trim() || '';

  // Resolve 2-stage 3D latent upscaler (disabled in `draft` for maximum preview speed)
  let latentUpscaler: string | null = null;
  let autoTwoStage = false;
  if (options.latentUpscaler !== undefined) {
    const rawUp = options.latentUpscaler.trim();
    if (rawUp && rawUp.toLowerCase() !== 'off' && rawUp.toLowerCase() !== 'none') {
      latentUpscaler = rawUp;
    }
  } else if (
    quality !== 'draft' &&
    recipe.steps >= 6 &&
    !explicitUpscaler &&
    (!options.spectral || options.spectral === 'off')
  ) {
    const upFile = pickInstalledFile(
      options.availableLatentUpscalers ?? [],
      DEFAULT_LATENT_UPSCALERS
    );
    if (upFile) {
      // Allocate ~60-65% of steps to Stage 1 structure/motion and ~35-40% to Stage 2 high-res
      // low-noise skin/hair refinement (e.g. 10 -> 6+4, 16 -> 10+6, 8 -> 5+3, 6 -> 4+2).
      const s1 =
        recipe.steps === 10
          ? 6
          : recipe.steps === 16
            ? 10
            : Math.min(recipe.steps - 2, Math.max(3, Math.round(recipe.steps * 0.65)));
      const s2 = recipe.steps - s1;
      // Match ComfyUI V78 (>10s) & V80 (FL2VA) memory-safe 1536x864 Stage-2 target
      const stage2Size =
        durationSec > 10 || workflowId === 'V80' ? '1536x864' : '1920x1088';
      // Stage 2 uses deterministic 2nd-order `res_multistep` (1 NFE/step, zero ancestral noise
      // re-injection so flat backgrounds stay free of 32px latent patch grid artifacts while
      // rendering smoother skin/hair transitions than 1st-order Euler).
      const stage2Warmup = quality === 'cinema' ? 0.5 : 0.75;
      const stage2SparkPart = spark === 'on' ? `:spark-warmup=${stage2Warmup}` : '';
      latentUpscaler = `${upFile}:${s1}+${s2}:sampler=res_multistep:size=${stage2Size}${stage2SparkPart}`;
      autoTwoStage = true;
    }
  }

  // Draft uses spark-warmup=0; 1080p keeps Stage 1 100% dense (1.0) & Stage 2 at 0.75;
  // Cinema uses 0.6 Stage 1 & 0.5 Stage 2 dense warmup so 12-15s CFG renders stay fast & crisp.
  const sparkWarmup =
    options.sparkWarmup ??
    (quality === 'draft' ? 0 : quality === 'cinema' ? 0.6 : autoTwoStage ? 1.0 : 0.5);

  // Draft renders at exact 16:9 512x288 (16x9 patches -> ~3.5x fewer spatial tokens than 960x544,
  // zero ffmpeg crop/scale filter needed) to maximize blocking & camera-motion preview speed.
  const defaultStage1Size =
    quality === 'draft'
      ? '512x288'
      : latentUpscaler
        ? '1024x576'
        : '1280x736';
  const size = options.size ?? defaultStage1Size;

  // Normalize 2-stage 1080p/cinema renders to exact 16:9 1920x1080; draft is already exact 16:9 512x288
  const outputSize =
    options.outputSize !== undefined
      ? options.outputSize
      : explicitUpscaler
        ? null
        : latentUpscaler
          ? '1920x1080'
          : null;

  // 1080p & cinema presets use ComfyUI-aligned Beta(0.6, 0.6) + Flow-Shift sigma knots when no
  // specialized LoRA knots (e.g. Pika) are prescribed.
  const effectiveKnots =
    recipe.knots ??
    ((quality === '1080p' || quality === 'cinema') && recipe.steps >= 6
      ? computeComfyBetaKnots(recipe.steps, parseShiftVideo(recipe.shift))
      : null);

  const payload: TelaVideoRequestPayload = {
    model,
    prompt: normalizedPrompt,
    size,
    frames,
    seed: options.seed,
    sampler: recipe.sampler,
    shift: recipe.shift,
    cfg: recipe.cfg,
    crf,
    // Draft skips audio branch & Audio VAE completely for maximum framing/motion preview speed
    audio: quality === 'draft' ? 'none' : 'generate',
    spark,
  };

  if (outputSize) {
    payload['output-size'] = outputSize;
  }

  if (postFinish !== 'none') {
    payload['post-finish'] = postFinish;
  }

  if (effectiveKnots) {
    payload.knots = effectiveKnots;
  } else {
    payload.steps = recipe.steps;
  }

  if (recipe.promptNeg) {
    payload['prompt-neg'] = recipe.promptNeg;
  }

  if (spark === 'on' && sparkWarmup > 0) {
    payload['spark-warmup'] = sparkWarmup;
  }

  if (latentUpscaler) {
    payload['latent-upscaler'] = latentUpscaler;
  } else if (options.spectral && options.spectral !== 'off') {
    payload.spectral = options.spectral;
  }

  if (explicitUpscaler) {
    payload.upscaler = explicitUpscaler;
  }

  // Always prepend `lora=none` (tela-core best practice) so startup/previous LoRAs never bleed
  payload.options = ['lora=none', ...recipe.loras.map((l) => `lora=${l}`)];

  if (options.refmods && options.refmods.length > 0) {
    payload.refmods = options.refmods.map((r) => r.trim()).filter(Boolean);
  }
  if (options.audioRefPath?.trim() && quality !== 'draft') {
    payload['audio-ref'] = options.audioRefPath.trim();
  }
  if (options.guideVideoPath?.trim()) {
    payload.guide = options.guideVideoPath.trim();
  }

  if (workflowId === 'V78') {
    // Draft forces `match` so ref images scale down to 512x288 (~85-90% fewer ref tokens)
    const refSizeModifier =
      quality === 'draft' || refImages.length > 6 ? 'match' : 'max';
    payload.refs = refImages.map((img) => {
      const item: TelaRefItem = {
        data: encodeMediaSource(img),
        size: refSizeModifier,
      };
      if (img.promptOnly) {
        item.prompt_only = true;
      }
      if (img.window) {
        item.window = img.window;
      }
      return item;
    });
  } else {
    if (options.startFrame) {
      payload['first-frame'] = encodeMediaSource(options.startFrame);
    }
    if (options.endFrame) {
      payload['last-frame'] = encodeMediaSource(options.endFrame);
    }
  }

  const workflowShape = computeTelaWorkflowShape(model, recipe.loras);

  return {
    workflowId,
    quality,
    model,
    loras: recipe.loras,
    sampler: recipe.sampler,
    steps: recipe.steps,
    shift: recipe.shift,
    knots: effectiveKnots,
    cfg: recipe.cfg,
    size,
    outputSize,
    postFinish,
    latentUpscaler,
    normalizedPrompt,
    durationSec,
    frames,
    workflowShape,
    payload,
  };
}

function extractTelaErrorMessage(raw: unknown, fallback: string): string {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
  if (obj.error && typeof obj.error === 'object') {
    const errObj = obj.error as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message.trim();
    }
  }
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  return fallback;
}

function parseTelaJobObject(body: Record<string, unknown>, fallbackId = ''): TelaVideoJob {
  const rawMetrics =
    body.metrics && typeof body.metrics === 'object'
      ? (body.metrics as TelaVideoMetrics)
      : null;
  return {
    id: typeof body.id === 'string' ? body.id : fallbackId,
    status: typeof body.status === 'string' ? body.status : 'in_progress',
    stage: typeof body.stage === 'string' ? body.stage : undefined,
    progress: typeof body.progress === 'number' ? body.progress : 0,
    step: typeof body.step === 'number' ? body.step : undefined,
    steps: typeof body.steps === 'number' ? body.steps : undefined,
    elapsed_s: typeof body.elapsed_s === 'number' ? body.elapsed_s : undefined,
    error: (body.error as TelaVideoJob['error']) ?? null,
    preview_available: Boolean(body.preview_available),
    metrics: rawMetrics,
    raw: body,
  };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('已取消 Tela 推理任务'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error('已取消 Tela 推理任务'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface TelaProgressUpdate {
  progress: number;
  status: string;
  stage?: string;
  step?: number;
  steps?: number;
  elapsedSec?: number;
  previewAvailable?: boolean;
  previewDataUrl?: string;
}

/**
 * Dual-mode Tela inference engine adapter:
 * - Mode B (`standalone`, recommended): talks to `tela serve` / `libtela.so` bridge (OpenAI-compatible `/v1/*`)
 *   on `127.0.0.1:6009`, transparently relayed via Agent (`/api/proxy/tela/...`) on AutoDL
 *   2-port instances or directly via `telaUrl`.
 * - Mode A (`embedded`, legacy): shares ComfyUI `:6006` queue.
 */
export class TelaEngineAdapter {
  constructor(private readonly options: TelaAdapterOptions) {}

  get mode(): TelaMode {
    return this.options.mode;
  }

  resolveEndpoint(pathname = '/'): string | null {
    const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
    if (this.options.telaUrl) {
      return `${this.options.telaUrl.replace(/\/+$/, '')}${cleanPath}`;
    }
    if (this.options.agentUrl) {
      const target = encodeURIComponent(String(this.options.proxyTarget ?? 'tela'));
      return `${this.options.agentUrl.replace(/\/+$/, '')}/api/proxy/${target}${cleanPath}`;
    }
    return null;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.options.authToken) {
      h.Authorization = `Bearer ${this.options.authToken}`;
    }
    return h;
  }

  private async fetchWithTimeout(
    pathname: string,
    init: RequestInit,
    timeoutMs: number,
    externalSignal?: AbortSignal
  ): Promise<Response> {
    const url = this.resolveEndpoint(pathname);
    if (!url) {
      throw new Error('未配置 Agent 或 Tela 服务地址，无法连接 Tela 推理引擎。');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = (): void => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    if (externalSignal?.aborted) {
      controller.abort();
    }

    try {
      return await fetch(url, {
        ...init,
        headers: this.headers(init.headers as Record<string, string> | undefined),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async probeStandalone(): Promise<ChannelProbeStatus> {
    const url = this.resolveEndpoint('/health');
    if (!url) {
      return {
        reachable: false,
        statusCode: null,
        latencyMs: null,
        message: 'Agent/Tela URL not configured',
      };
    }

    const viaAgent = !this.options.telaUrl && Boolean(this.options.agentUrl);
    const started = Date.now();
    try {
      const res = await this.fetchWithTimeout('/health', { method: 'GET' }, 5000);
      const latencyMs = Date.now() - started;
      const reachable = res.ok || res.status === 401 || res.status === 403;
      return {
        reachable,
        statusCode: res.status,
        latencyMs,
        message: res.ok
          ? viaAgent
            ? `Tela online via Agent relay (HTTP ${res.status})`
            : `Tela online (HTTP ${res.status})`
          : `Tela status HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        reachable: false,
        statusCode: null,
        latencyMs: null,
        message:
          err instanceof Error && err.name === 'AbortError'
            ? 'Tela timed out (5s)'
            : err instanceof Error
              ? err.message
              : 'Tela unreachable',
      };
    }
  }

  async probe(): Promise<ChannelProbeStatus> {
    if (this.options.mode === 'embedded' && !this.options.telaUrl && !this.options.agentUrl) {
      return {
        reachable: true,
        statusCode: null,
        latencyMs: 0,
        message: 'Embedded mode (shares ComfyUI :6006 queue)',
      };
    }
    return this.probeStandalone();
  }

  async listModels(): Promise<TelaModelCard[]> {
    const res = await this.fetchWithTimeout('/v1/models', { method: 'GET' }, 15000);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(extractTelaErrorMessage(body, `Tela /v1/models failed (HTTP ${res.status})`));
    }
    const raw = (await res.json()) as { data?: Array<Record<string, unknown>> };
    const list = Array.isArray(raw.data) ? raw.data : [];
    return list
      .filter((item) => typeof item.id === 'string' && item.id.trim().length > 0)
      .map((item) => ({
        id: String(item.id),
        family: typeof item.family === 'string' ? item.family : undefined,
        upscaler: typeof item.upscaler === 'boolean' ? item.upscaler : undefined,
        capabilities:
          item.capabilities && typeof item.capabilities === 'object'
            ? (item.capabilities as Record<string, unknown>)
            : undefined,
      }));
  }

  async listVideos(limit = 50): Promise<TelaVideoJob[]> {
    const res = await this.fetchWithTimeout(`/v1/videos?limit=${Math.max(1, Math.min(200, limit))}`, { method: 'GET' }, 15000);
    if (!res.ok) return [];
    const raw = (await res.json().catch(() => ({}))) as { data?: Array<Record<string, unknown>> };
    const list = Array.isArray(raw.data) ? raw.data : [];
    return list.map((item) => parseTelaJobObject(item));
  }

  /**
   * Unloads/parks VRAM on `tela serve` (`POST /free`) without stopping the daemon,
   * enabling clean single-GPU handoff back to ComfyUI on 32 GB RTX 5090 nodes.
   */
  async freeVram(): Promise<boolean> {
    try {
      const res = await this.fetchWithTimeout(
        '/free',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        },
        30000
      );
      return res.ok;
    } catch {
      return false;
    }
  }

  async submitVideo(
    payload: TelaVideoRequestPayload,
    signal?: AbortSignal
  ): Promise<TelaVideoJob> {
    const res = await this.fetchWithTimeout(
      '/v1/videos',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      120000,
      signal
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        extractTelaErrorMessage(body, `Tela POST /v1/videos failed (HTTP ${res.status})`)
      );
    }
    const job = parseTelaJobObject(body);
    if (!job.id) {
      throw new Error('Tela POST /v1/videos 未返回任务 ID。');
    }
    return job;
  }

  async remixVideo(
    sourceJobId: string,
    overrides: Partial<TelaVideoRequestPayload> & { prompt: string },
    signal?: AbortSignal
  ): Promise<TelaVideoJob> {
    const res = await this.fetchWithTimeout(
      `/v1/videos/${encodeURIComponent(sourceJobId)}/remix`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(overrides),
      },
      120000,
      signal
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        extractTelaErrorMessage(body, `Tela POST /v1/videos/${sourceJobId}/remix failed (HTTP ${res.status})`)
      );
    }
    const job = parseTelaJobObject(body);
    if (!job.id) {
      throw new Error('Tela remix 未返回任务 ID。');
    }
    return job;
  }

  async getPreviewDataUrl(jobId: string, signal?: AbortSignal): Promise<string | null> {
    try {
      const res = await this.fetchWithTimeout(
        `/v1/videos/${encodeURIComponent(jobId)}/preview`,
        { method: 'GET' },
        5000,
        signal
      );
      if (!res.ok) return null;
      const mime = res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) return null;
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  /**
   * Reads video job status from `GET /v1/videos/{id}`.
   * Returns `{ state: 'unknown' }` on transient gateway 502/503/504/404 or network errors
   * so long-running video renders are never falsely marked failed.
   */
  async getVideoJob(
    jobId: string,
    signal?: AbortSignal
  ): Promise<{ state: 'ok'; job: TelaVideoJob } | { state: 'unknown'; reason: string }> {
    try {
      const res = await this.fetchWithTimeout(
        `/v1/videos/${encodeURIComponent(jobId)}`,
        { method: 'GET' },
        20000,
        signal
      );
      if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 404) {
        return { state: 'unknown', reason: `Transient HTTP ${res.status}` };
      }
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        return {
          state: 'unknown',
          reason: extractTelaErrorMessage(body, `HTTP ${res.status}`),
        };
      }
      return {
        state: 'ok',
        job: parseTelaJobObject(body, jobId),
      };
    } catch (err) {
      if (signal?.aborted) {
        throw new Error('已取消 Tela 推理任务');
      }
      return {
        state: 'unknown',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async tryStreamEvents(
    jobId: string,
    deadline: number,
    options?: {
      signal?: AbortSignal;
      fetchPreviews?: boolean;
      onJobEvent: (job: TelaVideoJob) => Promise<void>;
    }
  ): Promise<TelaVideoJob | null> {
    const url = this.resolveEndpoint(`/v1/videos/${encodeURIComponent(jobId)}/events`);
    if (!url) return null;

    const controller = new AbortController();
    const remainingMs = Math.max(5000, deadline - Date.now());
    const timer = setTimeout(() => controller.abort(), remainingMs);
    const onAbort = (): void => controller.abort();
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: this.headers({ Accept: 'text/event-stream' }),
        signal: controller.signal,
      });
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!res.ok || !ct.includes('text/event-stream') || !res.body) {
        return null;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (Date.now() < deadline) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() ?? '';
        for (const chunk of chunks) {
          const dataLines = chunk
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim());
          if (dataLines.length === 0) continue;
          const rawJson = dataLines.join('\n');
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(rawJson) as Record<string, unknown>;
          } catch {
            continue;
          }
          const job = parseTelaJobObject(parsed, jobId);
          await options?.onJobEvent(job);
          if (job.status === 'completed') {
            return job;
          }
          if (job.status === 'failed') {
            const msg = extractTelaErrorMessage({ error: job.error }, 'Tela 视频生成失败');
            throw new Error(msg);
          }
        }
      }
      return null;
    } catch (err) {
      if (options?.signal?.aborted) {
        throw new Error('已取消 Tela 推理任务');
      }
      if (err instanceof Error && err.message.startsWith('Tela 视频生成失败')) {
        throw err;
      }
      // Stream dropped or unsupported -> gracefully fall back to polling loop
      return null;
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onAbort);
    }
  }

  async waitForVideo(
    jobId: string,
    options?: {
      pollIntervalMs?: number;
      timeoutMs?: number;
      useSse?: boolean;
      fetchPreviews?: boolean;
      signal?: AbortSignal;
      onProgress?: (
        progress: number,
        status: string,
        elapsedSec?: number,
        detail?: TelaProgressUpdate
      ) => void;
    }
  ): Promise<TelaVideoJob> {
    const pollMs = Math.max(250, options?.pollIntervalMs ?? 1000);
    const timeoutMs = options?.timeoutMs ?? 1_800_000;
    const deadline = Date.now() + timeoutMs;
    let lastPreviewFetchAt = 0;

    const handleUpdate = async (job: TelaVideoJob): Promise<void> => {
      let previewDataUrl: string | undefined;
      if (
        options?.fetchPreviews &&
        job.preview_available &&
        job.status === 'in_progress' &&
        Date.now() - lastPreviewFetchAt >= 1500
      ) {
        lastPreviewFetchAt = Date.now();
        const url = await this.getPreviewDataUrl(jobId, options?.signal);
        if (url) previewDataUrl = url;
      }
      const prog = Math.max(0, Math.min(100, Math.round(job.progress || 0)));
      const detail: TelaProgressUpdate = {
        progress: prog,
        status: job.status,
        stage: job.stage,
        step: job.step,
        steps: job.steps,
        elapsedSec: job.elapsed_s,
        previewAvailable: job.preview_available,
        previewDataUrl,
      };
      options?.onProgress?.(prog, job.status, job.elapsed_s, detail);
    };

    if (options?.useSse) {
      const sseDone = await this.tryStreamEvents(jobId, deadline, {
        signal: options.signal,
        fetchPreviews: options.fetchPreviews,
        onJobEvent: handleUpdate,
      });
      if (sseDone) return sseDone;
    }

    let consecutiveUnknown = 0;
    while (Date.now() < deadline) {
      if (options?.signal?.aborted) {
        throw new Error('已取消 Tela 推理任务');
      }
      const poll = await this.getVideoJob(jobId, options?.signal);
      if (poll.state === 'unknown') {
        consecutiveUnknown += 1;
        if (consecutiveUnknown >= 15) {
          throw new Error(`Tela 任务状态轮询连续失败（${poll.reason}）`);
        }
        await sleepWithAbort(pollMs, options?.signal);
        continue;
      }

      consecutiveUnknown = 0;
      const job = poll.job;
      await handleUpdate(job);

      if (job.status === 'completed') {
        return job;
      }
      if (job.status === 'failed') {
        const msg = extractTelaErrorMessage({ error: job.error }, 'Tela 视频生成失败');
        throw new Error(msg);
      }

      await sleepWithAbort(pollMs, options?.signal);
    }

    throw new Error(`Tela 视频生成超时（>${Math.round(timeoutMs / 1000)}s）`);
  }

  async downloadVideo(jobId: string, signal?: AbortSignal): Promise<Buffer> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (signal?.aborted) {
        throw new Error('已取消视频下载');
      }
      try {
        const res = await this.fetchWithTimeout(
          `/v1/videos/${encodeURIComponent(jobId)}/content`,
          { method: 'GET' },
          600_000,
          signal
        );
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(
            extractTelaErrorMessage(body, `Tela 下载成品失败 (HTTP ${res.status})`)
          );
        }
        const ab = await res.arrayBuffer();
        const buf = Buffer.from(ab);
        if (buf.length === 0) {
          throw new Error('Tela 返回了空的视频文件。');
        }
        return buf;
      } catch (err) {
        lastError = err;
        if (signal?.aborted || attempt >= 3) break;
        await sleepWithAbort(1000 * attempt, signal);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Tela 下载视频失败');
  }

  /**
   * Reconciles a previously submitted Tela job across restarts or cross-engine switches:
   * checks live Tela first, then falls back to Agent's harvested MP4 archive.
   */
  async reconcileVideoJob(
    jobId: string,
    agentClient?: AgentClient | null,
    signal?: AbortSignal
  ): Promise<
    | { state: 'completed'; source: 'live' | 'archive'; buffer: Buffer; job?: TelaVideoJob }
    | { state: 'running'; job: TelaVideoJob }
    | { state: 'failed'; message: string }
    | { state: 'missing' }
  > {
    const live = await this.getVideoJob(jobId, signal);
    if (live.state === 'ok') {
      if (live.job.status === 'completed') {
        const buffer = await this.downloadVideo(jobId, signal);
        return { state: 'completed', source: 'live', buffer, job: live.job };
      }
      if (live.job.status === 'failed') {
        return {
          state: 'failed',
          message: extractTelaErrorMessage({ error: live.job.error }, 'Tela 视频生成失败'),
        };
      }
      return { state: 'running', job: live.job };
    }

    if (agentClient) {
      const archived = await agentClient.downloadTelaArchived(jobId, signal).catch(() => null);
      if (archived && archived.length > 0) {
        return { state: 'completed', source: 'archive', buffer: archived };
      }
    }

    return { state: 'missing' };
  }

  async deleteVideo(jobId: string): Promise<void> {
    try {
      await this.fetchWithTimeout(
        `/v1/videos/${encodeURIComponent(jobId)}`,
        { method: 'DELETE' },
        10000
      );
    } catch {
      // Best-effort remote temp cleanup
    }
  }
}

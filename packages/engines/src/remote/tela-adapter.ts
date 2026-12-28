import type { ChannelProbeStatus, ShootMode, TelaMode } from '@airdirector/shared';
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

export interface TelaVideoRequestPayload {
  prompt: string;
  model?: string;
  size?: string;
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
  'first-frame'?: string;
  'last-frame'?: string;
  'prompt-neg'?: string;
  options?: string[];
  [key: string]: unknown;
}

export interface TelaVideoJob {
  id: string;
  status: 'queued' | 'in_progress' | 'completed' | 'failed' | string;
  progress: number;
  elapsed_s?: number;
  error?: string | { message?: string; code?: string } | null;
  preview_available?: boolean;
  raw?: Record<string, unknown>;
}

export interface TelaMediaBuffer {
  fileName: string;
  mimeType: string;
  data: Buffer;
  sha256?: string;
}

export interface BuildTelaShotVideoRequestOptions {
  mode: ShootMode;
  prompt: string;
  durationSec: number;
  seed: number;
  /** Ordered reference images for `ingredients` (Ref2VA) mode. */
  refImages?: TelaMediaBuffer[];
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
  /** Optional explicit size (defaults to 960x544 with 2x latent upscaler -> 1920x1088, or 1280x736 single-pass). */
  size?: string;
  /** Optional explicit turbo/style LoRAs (`file[:strength[:fold|branch]]`). When omitted, auto-picks installed H3 turbo LoRA. */
  loras?: string[];
  /** Enable Spark sparse attention (default `'on'`). */
  spark?: 'on' | 'off';
  /** Dense-attention warmup fraction before Spark kicks in (default `0.35`, matching V78/V80). */
  sparkWarmup?: number;
  /** Optional Spectral Tracing acceleration (`'off' | 'on' | 'speed'`; disabled when split latent-upscaler is active). */
  spectral?: 'off' | 'on' | 'speed';
  /** Optional explicit latent-upscaler override (`'off'` disables auto 2-stage 1080p upscale). */
  latentUpscaler?: string;
  /** Optional chained native pixel upscaler (`'relayvsr'`, `'seedvr2'`, etc.). */
  upscaler?: string;
  /** H.264 CRF quality (default `12`, matching V78/V80). */
  crf?: number;
}

export interface BuiltTelaShotVideoRequest {
  workflowId: 'V78' | 'V80';
  model: string;
  loras: string[];
  sampler: string;
  steps: number;
  shift: string;
  cfg: number;
  size: string;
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
    strength: 1.0,
    sampler: 'euler',
    steps: 8,
    shift: '6/3',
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

const FL2VA_LORA_RECIPES: readonly TelaTurboLoraRecipe[] = [
  {
    file: 'dmad_minimax_h3_8step_full_critic_comfyui.safetensors',
    strength: 1.0,
    sampler: 'euler',
    steps: 8,
    shift: '6/3',
    cfg: 1.0,
  },
  {
    file: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
    strength: 1.0,
    sampler: 'euler',
    steps: 8,
    shift: '6/3',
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

const DEFAULT_LATENT_UPSCALERS = [
  'minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors',
  'minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors',
] as const;

const DEFAULT_BASE_NEG_PROMPT =
  'blurry, deformed, low quality, jitter, ghosting, motion blur artifacts, watermark, text, subtitles';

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
  explicitLoras?: readonly string[]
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

  const recipes = mode === 'frames' ? FL2VA_LORA_RECIPES : REF2VA_LORA_RECIPES;
  const hitFile = pickInstalledFile(
    availableLoras,
    recipes.map((r) => r.file)
  );
  if (hitFile) {
    const matched = recipes.find((r) => r.file.toLowerCase() === hitFile.toLowerCase())!;
    // Official base Ref2VA at 8-step CFG=1.0 requires full 1.0 LoRA strength for clean tonal/hair
    // convergence; only community Singularity merged checkpoints dial back to 0.88.
    const effectiveStrength =
      model.toLowerCase().includes('singularity') &&
      hitFile.toLowerCase().includes('ref2v_turbo_8step')
        ? 0.88
        : matched.strength;
    return {
      loras: [`${hitFile}:${effectiveStrength}:${applyMode}`],
      sampler: matched.sampler,
      steps: matched.steps,
      shift: matched.shift,
      cfg: matched.cfg,
      knots: matched.knots,
    };
  }

  // Safe undistilled base fallback: 25-step Euler with CFG 4.5 + negative prompt
  return {
    loras: [],
    sampler: 'euler',
    steps: 25,
    shift: '6/3',
    cfg: 4.5,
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

function bufferToDataUri(buf: Buffer, mimeType: string): string {
  const safeMime = mimeType?.trim() || 'image/png';
  return `data:${safeMime};base64,${buf.toString('base64')}`;
}

/**
 * Builds a `POST /v1/videos` payload for `tela serve` aligned with ComfyUI V78/V80 quality recipes:
 * - `ingredients` mode -> MiniMax-H3 Ref2VA (`refs[]` with `:max` for <=6 refs, `<Picture 1..N>`)
 * - `frames` mode -> MiniMax-H3 FL2VA (`first-frame` / `last-frame` / T2V)
 * - Auto-pairs installed turbo LoRA (`ref2v_turbo_8step` / `dmad_8step` / `pika`) + matching
 *   `euler`/`steps`/`shift`/`cfg`, or safely falls back to 25-step CFG 4.5 base sampling.
 * - Auto-enables 2-stage 3D latent upscaling (`960x544 -> 1920x1088` split) when installed.
 */
export function buildTelaShotVideoRequest(
  options: BuildTelaShotVideoRequestOptions
): BuiltTelaShotVideoRequest {
  const workflowId: 'V78' | 'V80' = options.mode === 'frames' ? 'V80' : 'V78';
  const durationSec = Math.min(15, Math.max(3, Math.round(options.durationSec || 5)));
  const frames = snapH3Frames(durationSec);
  const refImages = (options.refImages ?? []).slice(0, 9);
  const refShaOrder = refImages.map((r) => r.sha256 ?? '');
  const normalizedPrompt = normalizeH3ReferenceTags(options.prompt.trim(), refShaOrder);

  if (!normalizedPrompt) {
    throw new Error('镜头提示词不能为空。');
  }
  if (workflowId === 'V78' && refImages.length === 0) {
    throw new Error('参考图模式至少需要绑定 1 张参考图片，请先在分镜中添加参考图。');
  }

  const model = pickTelaCheckpoint(options.mode, options.availableModels, options.model);
  const recipe = resolveTelaSamplingRecipe(
    options.mode,
    model,
    options.availableLoras,
    options.loras
  );
  const spark = options.spark ?? 'on';
  const crf = options.crf ?? 12;

  // Resolve 2-stage 3D latent upscaler (V78/V80 1080p parity: 960x544 -> 1920x1088)
  let latentUpscaler: string | null = null;
  let autoTwoStage = false;
  if (options.latentUpscaler !== undefined) {
    const rawUp = options.latentUpscaler.trim();
    if (rawUp && rawUp.toLowerCase() !== 'off' && rawUp.toLowerCase() !== 'none') {
      latentUpscaler = rawUp;
    }
  } else if (
    recipe.steps >= 6 &&
    !options.upscaler?.trim() &&
    (!options.spectral || options.spectral === 'off')
  ) {
    const upFile = pickInstalledFile(
      options.availableLatentUpscalers ?? [],
      DEFAULT_LATENT_UPSCALERS
    );
    if (upFile) {
      const s1 = Math.ceil(recipe.steps / 2);
      const s2 = recipe.steps - s1;
      // Keep Stage 1 (960x544) 100% dense via top-level spark-warmup=1.0 so subject count and
      // spatial trajectories lock cleanly without sparse-attention ghosting, while Stage 2
      // (1920x1088) keeps 0.35 warmup for fast Blackwell Spark execution.
      latentUpscaler = `${upFile}:${s1}+${s2}:size=1920x1088:spark-warmup=0.35`;
      autoTwoStage = true;
    }
  }

  const sparkWarmup = options.sparkWarmup ?? (autoTwoStage ? 1.0 : 0.35);

  const size = options.size ?? (latentUpscaler ? '960x544' : '1280x736');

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
    audio: 'generate',
    spark,
  };

  if (recipe.knots) {
    payload.knots = recipe.knots;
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

  if (options.upscaler?.trim()) {
    payload.upscaler = options.upscaler.trim();
  }

  if (recipe.loras.length > 0) {
    payload.options = recipe.loras.map((l) => `lora=${l}`);
  }

  if (workflowId === 'V78') {
    const refSizeModifier = refImages.length > 6 ? 'match' : 'max';
    payload.refs = refImages.map((img) => ({
      data: bufferToDataUri(img.data, img.mimeType),
      size: refSizeModifier,
    }));
  } else {
    if (options.startFrame) {
      payload['first-frame'] = bufferToDataUri(
        options.startFrame.data,
        options.startFrame.mimeType
      );
    }
    if (options.endFrame) {
      payload['last-frame'] = bufferToDataUri(
        options.endFrame.data,
        options.endFrame.mimeType
      );
    }
  }

  const workflowShape = computeTelaWorkflowShape(model, recipe.loras);

  return {
    workflowId,
    model,
    loras: recipe.loras,
    sampler: recipe.sampler,
    steps: recipe.steps,
    shift: recipe.shift,
    cfg: recipe.cfg,
    size,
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

/**
 * Dual-mode Tela inference engine adapter:
 * - Mode B (`standalone`, recommended): talks to `tela serve` (OpenAI-compatible `/v1/*`)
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
    const id = typeof body.id === 'string' ? body.id : '';
    if (!id) {
      throw new Error('Tela POST /v1/videos 未返回任务 ID。');
    }
    return {
      id,
      status: typeof body.status === 'string' ? body.status : 'queued',
      progress: typeof body.progress === 'number' ? body.progress : 0,
      elapsed_s: typeof body.elapsed_s === 'number' ? body.elapsed_s : undefined,
      error: (body.error as TelaVideoJob['error']) ?? null,
      preview_available: Boolean(body.preview_available),
      raw: body,
    };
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
        job: {
          id: typeof body.id === 'string' ? body.id : jobId,
          status: typeof body.status === 'string' ? body.status : 'in_progress',
          progress: typeof body.progress === 'number' ? body.progress : 0,
          elapsed_s: typeof body.elapsed_s === 'number' ? body.elapsed_s : undefined,
          error: (body.error as TelaVideoJob['error']) ?? null,
          preview_available: Boolean(body.preview_available),
          raw: body,
        },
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

  async waitForVideo(
    jobId: string,
    options?: {
      pollIntervalMs?: number;
      timeoutMs?: number;
      signal?: AbortSignal;
      onProgress?: (progress: number, status: string, elapsedSec?: number) => void;
    }
  ): Promise<TelaVideoJob> {
    const pollMs = Math.max(250, options?.pollIntervalMs ?? 1000);
    const timeoutMs = options?.timeoutMs ?? 900_000;
    const deadline = Date.now() + timeoutMs;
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
      options?.onProgress?.(
        Math.max(0, Math.min(100, Math.round(job.progress || 0))),
        job.status,
        job.elapsed_s
      );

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

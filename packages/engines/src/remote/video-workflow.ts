import fs from 'node:fs';
import path from 'node:path';
import type { ShootMode } from '@airdirector/shared';
import { resolveComfyBundleDir } from './provision-service.js';

export interface ComfyWorkflowNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

export type ComfyWorkflowGraph = Record<string, ComfyWorkflowNode>;

interface VideoManifestRefSpec {
  node: string;
  role: string;
  required?: boolean;
  input?: string;
  removeWhenUnused?: boolean;
}

interface VideoManifestParamSpec {
  node?: string;
  classType?: string;
  input: string;
  role: string;
}

interface VideoManifestBranchSpec {
  when: string;
  set?: Array<{ node: string; input: string; value: unknown }>;
  remove?: string[];
  rewire?: Record<string, [string, number]>;
}

interface VideoManifestChunkFFSpec {
  node: string;
  model: string;
  chunks: number;
  seqThreshold: number;
}

interface VideoWorkflowManifest {
  id: 'V78' | 'V80' | 'V81';
  workflow: string;
  refs?: VideoManifestRefSpec[];
  params?: VideoManifestParamSpec[];
  branches?: VideoManifestBranchSpec[];
  chunkFeedForward?: VideoManifestChunkFFSpec;
}

/**
 * Normalizes editor mention chips (`@{{sha256|图片1}}`), Chinese (`图1`, `图片1`),
 * and Qwen (`<image1>`) reference tokens into MiniMax-H3's native `<Picture 1>`..`<Picture N>` syntax.
 */
export function normalizeH3ReferenceTags(
  prompt: string,
  orderedRefSha256s: string[] = []
): string {
  const shaIndex = new Map<string, number>();
  orderedRefSha256s.forEach((sha, idx) => {
    if (sha) shaIndex.set(sha, idx + 1);
  });

  const withResolvedMentions = prompt.replace(
    /@\{\{([^|}]+)\|([^}]+)\}\}/g,
    (_full, rawSha: string, rawLabel: string) => {
      const sha = rawSha.trim();
      const matchedIdx = shaIndex.get(sha);
      if (matchedIdx) {
        return `<Picture ${matchedIdx}>`;
      }
      const numMatch = /(?:图片|图|Image|Picture)\s*([1-9]\d*)/i.exec(rawLabel.trim());
      if (numMatch) {
        return `<Picture ${numMatch[1]}>`;
      }
      return rawLabel.trim();
    }
  );

  return withResolvedMentions
    .replace(/<image\s*([1-9]\d*)>/gi, '<Picture $1>')
    .replace(/图片\s*([1-9]\d*)/g, '<Picture $1>')
    .replace(/图\s*([1-9]\d*)/g, '<Picture $1>');
}

function removeNodesAndCleanLinks(workflow: ComfyWorkflowGraph, ids: Iterable<string>): void {
  const removed = new Set<string>();
  for (const id of ids) {
    if (workflow[id]) {
      delete workflow[id];
      removed.add(id);
    }
  }
  if (removed.size === 0) return;
  for (const node of Object.values(workflow)) {
    for (const [key, value] of Object.entries(node.inputs)) {
      if (Array.isArray(value) && typeof value[0] === 'string' && removed.has(value[0])) {
        delete node.inputs[key];
      }
    }
  }
}

function applyChunkFeedForward(
  workflow: ComfyWorkflowGraph,
  spec: VideoManifestChunkFFSpec | undefined
): void {
  if (!spec || !workflow[spec.model] || workflow[spec.node]) return;
  for (const [id, node] of Object.entries(workflow)) {
    if (id === spec.model || id === spec.node) continue;
    for (const [key, value] of Object.entries(node.inputs)) {
      if (Array.isArray(value) && value[0] === spec.model && value[1] === 0) {
        node.inputs[key] = [spec.node, 0];
      }
    }
  }
  workflow[spec.node] = {
    class_type: 'MiniMaxChunkFeedForward',
    inputs: {
      model: [spec.model, 0],
      chunks: spec.chunks,
      seq_threshold: spec.seqThreshold,
    },
    _meta: { title: 'MiniMax Chunk FeedForward (Auto)' },
  };
}

export interface BuildShotVideoWorkflowOptions {
  mode: ShootMode;
  /** Optional workflow selector for `frames` mode (`V80` baseline vs `V81` Hourglass + Pika FL2VA). Default `'V80'`. */
  framesWorkflowId?: 'V80' | 'V81';
  /** Optional override for Token Hourglass `face_percent` (0..100) on V78 / V81. */
  facePercent?: number;
  prompt: string;
  durationSec: number;
  seed: number;
  /** Uploaded ComfyUI input filenames for V78 (`ingredients` mode, 1–9 images). */
  uploadedRefNames?: string[];
  /** Optional ordered SHA-256 list matching `uploadedRefNames` so `@{{sha|label}}` chips resolve accurately. */
  refSha256Order?: string[];
  /** Uploaded ComfyUI input filename for V80/V81 start frame (`frames` mode). */
  uploadedStartFrame?: string | null;
  /** Uploaded ComfyUI input filename for V80/V81 end frame (`frames` mode). */
  uploadedEndFrame?: string | null;
  filenamePrefix?: string;
  bundleDir?: string;
}

export interface BuiltShotVideoWorkflow {
  workflowId: 'V78' | 'V80' | 'V81';
  workflowName: string;
  workflow: ComfyWorkflowGraph;
  normalizedPrompt: string;
  durationSec: number;
  branch?: string;
}

/**
 * Builds an API-format ComfyUI video workflow from the authoritative `comfyui-bundle`:
 * - `ingredients` mode -> `V78` (`V78-参考生视频.api.json`)
 * - `frames` mode -> `V80` (`V80-首尾帧生视频1080p.api.json`) or `V81` (`V81-首尾帧生视频1080pHourglass.api.json`)
 */
export function buildShotVideoWorkflow(
  options: BuildShotVideoWorkflowOptions
): BuiltShotVideoWorkflow {
  const workflowId: 'V78' | 'V80' | 'V81' =
    options.mode === 'frames' ? (options.framesWorkflowId ?? 'V80') : 'V78';
  const bundleDir = options.bundleDir ?? resolveComfyBundleDir();
  const manifestPath = path.join(bundleDir, 'manifests', `${workflowId}.json`);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing workflow manifest: ${workflowId}.json`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as VideoWorkflowManifest;
  const apiPath = path.join(bundleDir, 'workflows', 'api', `${manifest.workflow}.api.json`);
  if (!fs.existsSync(apiPath)) {
    throw new Error(`Missing API workflow template: ${manifest.workflow}.api.json`);
  }

  const workflow = JSON.parse(fs.readFileSync(apiPath, 'utf8')) as ComfyWorkflowGraph;
  const durationSec = Math.min(15, Math.max(3, Math.round(options.durationSec || 5)));
  const normalizedPrompt = normalizeH3ReferenceTags(
    options.prompt.trim(),
    options.refSha256Order
  );

  const roleValues: Record<string, string> = {};
  let branch: string | undefined;

  if (workflowId === 'V78') {
    const refs = (options.uploadedRefNames ?? []).filter(Boolean).slice(0, 9);
    if (refs.length === 0) {
      throw new Error('参考图模式至少需要绑定 1 张参考图片，请先在分镜中添加参考图。');
    }
    const v78Roles = [
      'reference',
      'reference2',
      'reference3',
      'reference4',
      'reference5',
      'reference6',
      'reference7',
      'reference8',
      'reference9',
    ];
    refs.forEach((name, idx) => {
      roleValues[v78Roles[idx]] = name;
    });
  } else {
    const hasStart = Boolean(options.uploadedStartFrame);
    const hasEnd = Boolean(options.uploadedEndFrame);
    if (options.uploadedStartFrame) roleValues.firstFrame = options.uploadedStartFrame;
    if (options.uploadedEndFrame) roleValues.lastFrame = options.uploadedEndFrame;
    if (!hasStart && !hasEnd) {
      branch = 'frame:t2v';
    } else if (hasStart && !hasEnd) {
      branch = 'frame:i2v';
    } else if (!hasStart && hasEnd) {
      branch = 'frame:last';
    }
  }

  // Inject params declared by manifest.
  // For V78 long clips (>10s, up to 362 frames at 24fps), scale latent upscale from 2x (2048x1152)
  // to 1.5x (1536x864, matching V80's 15s-verified pipeline) before final lanczos 1920x1080 output.
  // This cuts Stage 2 attention tokens & Video VAE decode peak host RAM by ~44% to prevent container OOM.
  const paramValues: Record<string, unknown> = {
    prompt: normalizedPrompt,
    seed: options.seed,
    durationSec,
    ...(workflowId === 'V78' && durationSec > 10 ? { upscaling: 1.5 } : {}),
    ...(workflowId === 'V78' && (options.uploadedRefNames?.length ?? 0) > 6
      ? { refImageSize: 'match' }
      : {}),
    ...(workflowId === 'V81'
      ? { stage2Width: 1920, stage2Height: 1088, guideWidth: 1920, guideHeight: 1088 }
      : {}),
    ...((workflowId === 'V78' || workflowId === 'V81') &&
    typeof options.facePercent === 'number' &&
    Number.isFinite(options.facePercent)
      ? { facePercent: Math.max(0, Math.min(100, options.facePercent)) }
      : {}),
  };

  for (const spec of manifest.params ?? []) {
    const val = paramValues[spec.role];
    if (val === undefined || val === '') continue;
    if (spec.node && workflow[spec.node]) {
      workflow[spec.node].inputs[spec.input] = val;
    } else if (spec.classType) {
      for (const node of Object.values(workflow)) {
        if (node.class_type === spec.classType) {
          node.inputs[spec.input] = val;
        }
      }
    }
  }

  // Apply V80 frame branch rewiring when not both start & end frames
  if (branch && manifest.branches) {
    for (const b of manifest.branches) {
      if (b.when !== branch) continue;
      for (const s of b.set ?? []) {
        if (workflow[s.node]) {
          workflow[s.node].inputs[s.input] = s.value;
        }
      }
      if (b.remove?.length) {
        removeNodesAndCleanLinks(workflow, b.remove);
      }
      for (const [target, source] of Object.entries(b.rewire ?? {})) {
        const dot = target.lastIndexOf('.');
        if (dot <= 0) continue;
        const nodeId = target.slice(0, dot);
        const inputKey = target.slice(dot + 1);
        if (workflow[nodeId] && workflow[source[0]]) {
          workflow[nodeId].inputs[inputKey] = [source[0], source[1]];
        }
      }
    }
  }

  // Inject used reference images & prune unused optional ref nodes
  const unusedNodeIds: string[] = [];
  for (const spec of manifest.refs ?? []) {
    const remoteFile = roleValues[spec.role];
    if (remoteFile) {
      const node = workflow[spec.node];
      if (node) {
        node.inputs[spec.input ?? 'image'] = remoteFile;
      }
    } else if (spec.removeWhenUnused) {
      unusedNodeIds.push(spec.node);
    }
  }
  removeNodesAndCleanLinks(workflow, unusedNodeIds);

  // Insert MiniMaxChunkFeedForward for 32GB VRAM safety if declared
  applyChunkFeedForward(workflow, manifest.chunkFeedForward);

  // Override output filename prefix on VHS_VideoCombine / SaveVideo
  const prefix =
    options.filenamePrefix ??
    (workflowId === 'V78' ? 'ad_v78_shot' : workflowId === 'V81' ? 'ad_v81_shot' : 'ad_v80_shot');
  for (const node of Object.values(workflow)) {
    if (node.class_type === 'VHS_VideoCombine' || node.class_type === 'SaveVideo') {
      node.inputs.filename_prefix = prefix;
    }
  }

  return {
    workflowId,
    workflowName: manifest.workflow,
    workflow,
    normalizedPrompt,
    durationSec,
    branch,
  };
}

export type VideoUpscaleWorkflowId = 'A11' | 'A12';
export type VovrDecoderMode = 'fcvae' | 'lrdec';

const VOVR_DECODER_MODELS: Record<VovrDecoderMode, string> = {
  fcvae: 'VOVR/fcvae_ema.safetensors',
  lrdec: 'VOVR/lrdec_4k_ema.safetensors',
};

export interface BuildVideoUpscaleWorkflowOptions {
  /** Uploaded ComfyUI input video filename. */
  uploadedVideoName: string;
  /** Video upscale workflow selector (`A11` RelayVSR x2 vs `A12` VOVR-Fast 1x/2x/4x). Default `'A11'`. */
  workflowId?: VideoUpscaleWorkflowId;
  /** VOVR (A12) scale factor: `1` (restore only), `2` (1080p->4K), or `4`. Default `2`. */
  scale?: 1 | 2 | 4;
  /** VOVR (A12) decoder selection: `'fcvae'` (detailed master) or `'lrdec'` (fast preview). Default `'fcvae'`. */
  decoder?: VovrDecoderMode;
  /** VOVR (A12) DINOv2 spatial tile size in output pixels (128..1024, step 16). Default `512`. */
  tileSize?: number;
  /** VOVR (A12) DINOv2 tile overlap in output pixels (0..1008, step 16). Default `128`. */
  tileOverlap?: number;
  /** VOVR (A12) DINOv2 batch size (1..16; lower to 1 on tight VRAM). Default `4`. */
  batchSize?: number;
  /** VOVR (A12) LRDec tiled reference cache toggle. Default `true`. */
  tileCache?: boolean;
  /** RelayVSR (A11) VSRDecode detail strength. Default `1`. */
  detail?: number;
  /** Optional sampler seed (applies to A11 KSampler & A12 VOVRSampler). Default `0`. */
  seed?: number;
  /** Optional output filename prefix override. */
  filenamePrefix?: string;
  bundleDir?: string;
}

export interface BuiltVideoUpscaleWorkflow {
  workflowId: VideoUpscaleWorkflowId;
  workflowName: string;
  workflow: ComfyWorkflowGraph;
  scale: 1 | 2 | 4;
  decoder?: VovrDecoderMode;
}

/**
 * Builds an API-format ComfyUI video upscaling workflow from `comfyui-bundle`:
 * - `A11` (`A11-视频4K放大RelayVSR.api.json`): fixed 2× RelayVSR LightX2V INT8 + Flash VAE
 * - `A12` (`A12-视频4K放大VOVR.api.json`): VOVR-Fast 1×/2×/4× with DINOv2 tiling & FC-VAE / LRDec decoder
 */
export function buildVideoUpscaleWorkflow(
  options: BuildVideoUpscaleWorkflowOptions
): BuiltVideoUpscaleWorkflow {
  const inputVideo = options.uploadedVideoName?.trim();
  if (!inputVideo) {
    throw new Error('视频放大工作流需要提供已上传的输入视频文件名。');
  }
  const workflowId: VideoUpscaleWorkflowId = options.workflowId ?? 'A11';
  const bundleDir = options.bundleDir ?? resolveComfyBundleDir();
  const manifestPath = path.join(bundleDir, 'manifests', `${workflowId}.json`);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing workflow manifest: ${workflowId}.json`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    id: VideoUpscaleWorkflowId;
    workflow: string;
    refs?: VideoManifestRefSpec[];
    params?: VideoManifestParamSpec[];
  };
  const apiPath = path.join(bundleDir, 'workflows', 'api', `${manifest.workflow}.api.json`);
  if (!fs.existsSync(apiPath)) {
    throw new Error(`Missing API workflow template: ${manifest.workflow}.api.json`);
  }

  const workflow = JSON.parse(fs.readFileSync(apiPath, 'utf8')) as ComfyWorkflowGraph;

  // Bind input video node from manifest refs
  for (const spec of manifest.refs ?? []) {
    if (spec.role === 'video1' && workflow[spec.node]) {
      workflow[spec.node].inputs[spec.input ?? 'video'] = inputVideo;
    }
  }

  const seed = Math.max(0, Math.floor(options.seed ?? 0));
  let resolvedScale: 1 | 2 | 4 = 2;
  let resolvedDecoder: VovrDecoderMode | undefined;

  if (workflowId === 'A12') {
    resolvedScale = options.scale === 1 || options.scale === 4 ? options.scale : 2;
    resolvedDecoder = options.decoder === 'lrdec' ? 'lrdec' : 'fcvae';
    const tileSize = Math.min(1024, Math.max(128, Math.round((options.tileSize ?? 512) / 16) * 16));
    const tileOverlap = Math.min(
      Math.min(1008, tileSize - 16),
      Math.max(0, Math.round((options.tileOverlap ?? 128) / 16) * 16)
    );
    const batchSize = Math.min(16, Math.max(1, Math.round(options.batchSize ?? 4)));
    const tileCache = options.tileCache ?? true;

    const paramValues: Record<string, unknown> = {
      scale: resolvedScale,
      tileSize,
      tileOverlap,
      batchSize,
      seed,
      decoderModel: VOVR_DECODER_MODELS[resolvedDecoder],
      tileCache,
    };

    for (const spec of manifest.params ?? []) {
      const val = paramValues[spec.role];
      if (val === undefined) continue;
      if (spec.node && workflow[spec.node]) {
        workflow[spec.node].inputs[spec.input] = val;
      }
    }
  } else {
    // A11 RelayVSR is fixed 2x
    if (workflow['5']) {
      workflow['5'].inputs.seed = seed;
    }
    if (workflow['6'] && typeof options.detail === 'number' && Number.isFinite(options.detail)) {
      workflow['6'].inputs.detail = Math.max(0, Math.min(2, options.detail));
    }
  }

  const prefix =
    options.filenamePrefix ?? (workflowId === 'A12' ? 'ad_a12_vovr' : 'ad_a11_relayvsr');
  for (const node of Object.values(workflow)) {
    if (node.class_type === 'VHS_VideoCombine' || node.class_type === 'SaveVideo') {
      node.inputs.filename_prefix = prefix;
    }
  }

  return {
    workflowId,
    workflowName: manifest.workflow,
    workflow,
    scale: resolvedScale,
    ...(resolvedDecoder ? { decoder: resolvedDecoder } : {}),
  };
}

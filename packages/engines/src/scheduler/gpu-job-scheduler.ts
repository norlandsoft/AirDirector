const MODEL_LOADER_CLASS_TYPES = new Set([
  'UNETLoader',
  'CLIPLoader',
  'VAELoader',
  'VOVRModelLoader',
  'VOVRVisionLoader',
  'VOVREncoderLoader',
  'VOVRDecoderLoader',
]);

/**
 * Computes a deterministic model fingerprint (`workflowShape`) by extracting
 * sorted model filenames from UNETLoader / CLIPLoader / VAELoader nodes.
 */
export function computeWorkflowShape(workflow: Record<string, unknown>): string {
  const tokens: string[] = [];
  for (const nodeValue of Object.values(workflow)) {
    if (!nodeValue || typeof nodeValue !== 'object') continue;
    const node = nodeValue as { class_type?: unknown; inputs?: Record<string, unknown> };
    const classType = typeof node.class_type === 'string' ? node.class_type : '';
    if (!MODEL_LOADER_CLASS_TYPES.has(classType) || !node.inputs) continue;

    for (const [key, val] of Object.entries(node.inputs)) {
      if (typeof val === 'string' && val.trim().length > 0) {
        tokens.push(`${classType}:${key}=${val.trim()}`);
      }
    }
  }
  tokens.sort();
  return tokens.join('|');
}

export interface GpuJobRequest {
  jobId: string;
  serverId: string;
  workflowShape: string;
  skipModelFree?: boolean;
  bypassQueue?: boolean;
  run: (ctx: { needsModelFree: boolean; previousShape: string | null }) => Promise<void>;
}

interface PendingGpuJob extends GpuJobRequest {
  resolve: () => void;
  reject: (err: unknown) => void;
}

interface NodeQueueState {
  running: boolean;
  lastShape: string | null;
  pending: PendingGpuJob[];
}

/**
 * Single-GPU mutex scheduler (`gpu:<serverId>`) with model-fingerprint affinity.
 * Ensures 32 GB RTX 5090 nodes run one heavy job at a time (`maxConcurrent = 1`)
 * and prioritizes queued tasks sharing the already-loaded `workflowShape` to
 * avoid reloading 20+ GB models repeatedly.
 */
export class GpuJobScheduler {
  private readonly nodes = new Map<string, NodeQueueState>();

  private getNode(serverId: string): NodeQueueState {
    let node = this.nodes.get(serverId);
    if (!node) {
      node = { running: false, lastShape: null, pending: [] };
      this.nodes.set(serverId, node);
    }
    return node;
  }

  getLastShape(serverId: string): string | null {
    return this.getNode(serverId).lastShape;
  }

  enqueue(req: GpuJobRequest): Promise<void> {
    const node = this.getNode(req.serverId);

    // Chained post-processing (e.g. V78 -> A11 RelayVSR) reuses the held GPU slot.
    if (req.bypassQueue) {
      const previousShape = node.lastShape;
      const needsModelFree =
        !req.skipModelFree &&
        previousShape !== null &&
        req.workflowShape !== '' &&
        previousShape !== req.workflowShape;
      return req.run({ needsModelFree, previousShape }).finally(() => {
        if (req.workflowShape) {
          node.lastShape = req.workflowShape;
        }
      });
    }

    return new Promise<void>((resolve, reject) => {
      node.pending.push({ ...req, resolve, reject });
      this.pump(req.serverId);
    });
  }

  private static enginePrefix(shape: string | null): string | null {
    if (!shape) return null;
    const idx = shape.indexOf(':');
    return idx > 0 ? shape.slice(0, idx) : null;
  }

  private pickNextIndex(node: NodeQueueState): number {
    if (node.pending.length === 0) return -1;
    if (node.lastShape) {
      // Level 1: exact workflowShape match (reuses loaded model & LoRA with zero /free)
      const exactIdx = node.pending.findIndex(
        (job) => job.workflowShape === node.lastShape
      );
      if (exactIdx >= 0) return exactIdx;

      // Level 2: same engine family clustering (`tela:*` or `comfyui:*`) to avoid
      // costly cross-engine cold restarts (`stopTela()` / full ComfyUI reload).
      const lastEngine = GpuJobScheduler.enginePrefix(node.lastShape);
      if (lastEngine) {
        const sameEngineIdx = node.pending.findIndex(
          (job) => GpuJobScheduler.enginePrefix(job.workflowShape) === lastEngine
        );
        if (sameEngineIdx >= 0) return sameEngineIdx;
      }
    }
    return 0;
  }

  private pump(serverId: string): void {
    const node = this.getNode(serverId);
    if (node.running) return;
    const idx = this.pickNextIndex(node);
    if (idx < 0) return;

    const [job] = node.pending.splice(idx, 1);
    if (!job) return;

    node.running = true;
    const previousShape = node.lastShape;
    const needsModelFree =
      !job.skipModelFree &&
      previousShape !== null &&
      job.workflowShape !== '' &&
      previousShape !== job.workflowShape;

    void job
      .run({ needsModelFree, previousShape })
      .then(() => {
        if (job.workflowShape) {
          node.lastShape = job.workflowShape;
        }
        job.resolve();
      })
      .catch((err) => {
        job.reject(err);
      })
      .finally(() => {
        node.running = false;
        this.pump(serverId);
      });
  }
}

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

export interface ClusterGpuJobRequest {
  jobId: string;
  candidateServerIds: readonly string[];
  workflowShape: string;
  skipModelFree?: boolean;
  /** Maximum failover attempts across sibling nodes on transient node errors (default 1). */
  maxFailoverAttempts?: number;
  /** Optional predicate deciding whether an error is a retryable node/transport failure. */
  isFailoverError?: (err: unknown) => boolean;
  /** Cooldown before retrying a degraded node (ms, default 60_000). */
  failoverCooldownMs?: number;
  run: (ctx: {
    serverId: string;
    needsModelFree: boolean;
    previousShape: string | null;
    attempt: number;
  }) => Promise<void>;
}

export interface ClusterNodeSnapshot {
  serverId: string;
  running: boolean;
  pendingCount: number;
  lastShape: string | null;
  degradedUntilMs: number;
}

interface PendingGpuJob extends GpuJobRequest {
  resolve: () => void;
  reject: (err: unknown) => void;
}

interface NodeQueueState {
  running: boolean;
  lastShape: string | null;
  pending: PendingGpuJob[];
  degradedUntilMs: number;
}

export function isDefaultFailoverError(err: unknown): boolean {
  if (!err) return false;
  const name = err instanceof Error ? err.name : '';
  if (name === 'AbortError') return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes('abort') ||
    msg.includes('cancel') ||
    msg.includes('取消') ||
    msg.includes('budget_blocked') ||
    msg.includes('提示词不能为空') ||
    msg.includes('至少需要绑定')
  ) {
    return false;
  }
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnrefused') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('timeout') ||
    msg.includes('超时') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('out of memory') ||
    msg.includes('cuda') ||
    msg.includes('unreachable') ||
    msg.includes('离线')
  );
}

/**
 * Multi-node GPU cluster scheduler (`gpu:<serverId>`) with per-node mutex
 * (`maxConcurrent = 1` for 32 GB RTX 5090 safety), two-level model-fingerprint
 * affinity, automatic load balancing across N nodes, and sibling failover.
 */
export class GpuJobScheduler {
  private readonly nodes = new Map<string, NodeQueueState>();

  private getNode(serverId: string): NodeQueueState {
    let node = this.nodes.get(serverId);
    if (!node) {
      node = { running: false, lastShape: null, pending: [], degradedUntilMs: 0 };
      this.nodes.set(serverId, node);
    }
    return node;
  }

  getLastShape(serverId: string): string | null {
    return this.getNode(serverId).lastShape;
  }

  markNodeDegraded(serverId: string, cooldownMs = 60_000): void {
    const node = this.getNode(serverId);
    node.degradedUntilMs = Date.now() + Math.max(1_000, cooldownMs);
  }

  clearNodeDegraded(serverId: string): void {
    const node = this.getNode(serverId);
    node.degradedUntilMs = 0;
  }

  getClusterSnapshot(serverIds: readonly string[]): ClusterNodeSnapshot[] {
    return serverIds.map((serverId) => {
      const node = this.getNode(serverId);
      return {
        serverId,
        running: node.running,
        pendingCount: node.pending.length,
        lastShape: node.lastShape,
        degradedUntilMs: node.degradedUntilMs,
      };
    });
  }

  /**
   * Selects the best node from `candidateServerIds` for `workflowShape`:
   * 1) Idle + exact workflowShape match (zero reload, zero wait)
   * 2) Idle + same engine family (`tela:*` / `comfyui:*`)
   * 3) Idle (any shape)
   * 4) Busy + exact workflowShape match (lowest queue depth)
   * 5) Busy + least loaded node overall
   * Degraded nodes (recent failover) are deprioritized unless all candidates are degraded.
   */
  pickBestNode(
    candidateServerIds: readonly string[],
    workflowShape: string,
    excludeServerIds?: ReadonlySet<string>
  ): string | null {
    const unique = Array.from(new Set(candidateServerIds.filter(Boolean))).filter(
      (id) => !excludeServerIds?.has(id)
    );
    if (unique.length === 0) return null;

    const now = Date.now();
    const healthy = unique.filter((id) => this.getNode(id).degradedUntilMs <= now);
    const pool = healthy.length > 0 ? healthy : unique;
    const reqEngine = GpuJobScheduler.enginePrefix(workflowShape);

    let bestId = pool[0]!;
    let bestScore = -Infinity;

    for (const id of pool) {
      const node = this.getNode(id);
      const exactMatch = Boolean(workflowShape && node.lastShape === workflowShape);
      const sameEngine = Boolean(
        reqEngine && GpuJobScheduler.enginePrefix(node.lastShape) === reqEngine
      );
      const loadDepth = (node.running ? 1 : 0) + node.pending.length;

      let score: number;
      if (!node.running && node.pending.length === 0) {
        score = exactMatch ? 1000 : sameEngine ? 800 : 600;
      } else {
        score = (exactMatch ? 400 : sameEngine ? 300 : 200) - loadDepth * 60;
      }

      if (score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }

    return bestId;
  }

  /**
   * Dispatches a job across a cluster of candidate GPU nodes with affinity routing
   * and automatic sibling failover on transient node errors.
   */
  async enqueueCluster(req: ClusterGpuJobRequest): Promise<{ serverId: string }> {
    const candidates = Array.from(new Set(req.candidateServerIds.filter(Boolean)));
    if (candidates.length === 0) {
      throw new Error('No candidate GPU nodes available in cluster.');
    }

    const maxAttempts = Math.min(
      candidates.length,
      1 + Math.max(0, req.maxFailoverAttempts ?? Math.min(2, candidates.length - 1))
    );
    const isFailover = req.isFailoverError ?? isDefaultFailoverError;
    const cooldownMs = req.failoverCooldownMs ?? 60_000;
    const tried = new Set<string>();
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const serverId = this.pickBestNode(candidates, req.workflowShape, tried);
      if (!serverId) break;
      tried.add(serverId);

      try {
        await this.enqueue({
          jobId: attempt === 1 ? req.jobId : `${req.jobId}_f${attempt}`,
          serverId,
          workflowShape: req.workflowShape,
          skipModelFree: req.skipModelFree,
          run: async ({ needsModelFree, previousShape }) => {
            await req.run({ serverId, needsModelFree, previousShape, attempt });
          },
        });
        this.clearNodeDegraded(serverId);
        return { serverId };
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts && isFailover(err)) {
          this.markNodeDegraded(serverId, cooldownMs);
          continue;
        }
        throw err;
      }
    }

    throw lastError ?? new Error('All cluster GPU nodes failed.');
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

import type { ChannelProbeStatus } from '@airdirector/shared';

export interface ComfyClientOptions {
  comfyUrl: string;
  authToken?: string;
  timeoutMs?: number;
}

export type PromptExecutionState =
  | { state: 'queued' }
  | { state: 'running' }
  | { state: 'completed'; outputs?: unknown }
  | { state: 'error'; error?: unknown }
  | { state: 'missing' }
  | { state: 'unknown'; reason: string };

/**
 * Data-plane HTTP client for ComfyUI (:6006).
 * Includes anti-false-missing protection for transient AutoDL gateway 404/502 errors.
 */
export class ComfyClient {
  private readonly baseUrl: string;
  private readonly authToken?: string;
  private readonly timeoutMs: number;

  constructor(options: ComfyClientOptions) {
    this.baseUrl = options.comfyUrl.replace(/\/+$/, '');
    this.authToken = options.authToken;
    this.timeoutMs = options.timeoutMs ?? 20000;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.authToken) {
      h.Authorization = `Bearer ${this.authToken}`;
    }
    return h;
  }

  private async request(
    pathname: string,
    init?: RequestInit,
    timeoutOverrideMs?: number
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutOverrideMs ?? this.timeoutMs);
    try {
      return await fetch(`${this.baseUrl}${pathname}`, {
        ...init,
        headers: this.headers(init?.headers as Record<string, string> | undefined),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async probe(timeoutMs = 5000): Promise<ChannelProbeStatus> {
    const started = Date.now();
    try {
      const res = await this.request('/system_stats', { method: 'GET' }, timeoutMs);
      const latencyMs = Date.now() - started;
      const reachable = res.ok || res.status === 401 || res.status === 403;
      return {
        reachable,
        statusCode: res.status,
        latencyMs,
        message: res.ok
          ? `ComfyUI online (HTTP ${res.status})`
          : res.status === 401 || res.status === 403
            ? `ComfyUI reachable, auth required (HTTP ${res.status})`
            : `ComfyUI unexpected status (HTTP ${res.status})`,
      };
    } catch (err) {
      return {
        reachable: false,
        statusCode: null,
        latencyMs: null,
        message:
          err instanceof Error && err.name === 'AbortError'
            ? `ComfyUI timed out (${Math.round(timeoutMs / 1000)}s)`
            : err instanceof Error
              ? err.message
              : 'ComfyUI unreachable',
      };
    }
  }

  async getSystemStats(timeoutMs = 5000): Promise<{
    gpuName?: string;
    vramTotalGb?: number;
    vramFreeGb?: number;
    comfyuiVersion?: string;
  } | null> {
    try {
      const res = await this.request('/system_stats', { method: 'GET' }, timeoutMs);
      if (!res.ok) return null;
      const data = (await res.json()) as {
        system?: { comfyui_version?: string };
        devices?: Array<{ name?: string; vram_total?: number; vram_free?: number }>;
      };
      const primary = Array.isArray(data.devices) ? data.devices[0] : undefined;
      return {
        gpuName: typeof primary?.name === 'string' ? primary.name.trim() : undefined,
        vramTotalGb:
          typeof primary?.vram_total === 'number'
            ? Number((primary.vram_total / 1024 ** 3).toFixed(1))
            : undefined,
        vramFreeGb:
          typeof primary?.vram_free === 'number'
            ? Number((primary.vram_free / 1024 ** 3).toFixed(1))
            : undefined,
        comfyuiVersion:
          typeof data.system?.comfyui_version === 'string'
            ? data.system.comfyui_version
            : undefined,
      };
    } catch {
      return null;
    }
  }

  async getQueueCount(): Promise<{ running: number; pending: number } | null> {
    try {
      const res = await this.request('/queue', { method: 'GET' }, 10000);
      if (!res.ok) return null;
      const data = (await res.json()) as {
        queue_running?: unknown[];
        queue_pending?: unknown[];
      };
      return {
        running: Array.isArray(data.queue_running) ? data.queue_running.length : 0,
        pending: Array.isArray(data.queue_pending) ? data.queue_pending.length : 0,
      };
    } catch {
      return null;
    }
  }

  /**
   * Reconciles a remote `promptId` against `/queue` and `/history/:promptId`.
   * Crucially, transient gateway errors (404/502/503/504 or network failure)
   * return `state: 'unknown'` instead of `missing` so long-running jobs are
   * never prematurely killed.
   */
  async readPromptState(promptId: string): Promise<PromptExecutionState> {
    try {
      const qRes = await this.request('/queue', { method: 'GET' });
      if (!qRes.ok) {
        return { state: 'unknown', reason: `Gateway HTTP ${qRes.status} on /queue` };
      }
      const qData = (await qRes.json()) as {
        queue_running?: Array<[number, string, ...unknown[]]>;
        queue_pending?: Array<[number, string, ...unknown[]]>;
      };
      if (qData.queue_running?.some((item) => item?.[1] === promptId)) {
        return { state: 'running' };
      }
      if (qData.queue_pending?.some((item) => item?.[1] === promptId)) {
        return { state: 'queued' };
      }

      const hRes = await this.request(`/history/${encodeURIComponent(promptId)}`, {
        method: 'GET',
      });
      if (hRes.status === 404 || hRes.status === 502 || hRes.status === 503 || hRes.status === 504) {
        return { state: 'unknown', reason: `Transient gateway HTTP ${hRes.status} on /history` };
      }
      if (!hRes.ok) {
        return { state: 'unknown', reason: `HTTP ${hRes.status} on /history` };
      }

      const hData = (await hRes.json()) as Record<
        string,
        { status?: { status_str?: string; completed?: boolean }; outputs?: unknown }
      >;
      const entry = hData[promptId];
      if (!entry) {
        return { state: 'missing' };
      }
      if (entry.status?.status_str === 'error') {
        return { state: 'error', error: entry.status };
      }
      if (entry.status?.completed || entry.status?.status_str === 'success') {
        return { state: 'completed', outputs: entry.outputs };
      }
      return { state: 'running' };
    } catch (err) {
      return {
        state: 'unknown',
        reason: err instanceof Error ? err.message : 'Network error during reconciliation',
      };
    }
  }

  async freeVram(): Promise<boolean> {
    const res = await this.request('/free', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
    });
    return res.ok;
  }

  async interrupt(): Promise<boolean> {
    const res = await this.request('/interrupt', { method: 'POST' });
    return res.ok;
  }
}

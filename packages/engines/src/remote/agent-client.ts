import type {
  AgentRollbackResult,
  AgentStatusInfo,
  AgentUpdateResult,
  ChannelProbeStatus,
  RemoteSystemTelemetry,
} from '@airdirector/shared';

export interface AgentClientOptions {
  agentUrl: string;
  authToken?: string;
  timeoutMs?: number;
}

/**
 * Control-plane HTTP client for the remote Python Agent (:6008).
 * Replaces the legacy SSH channel for service lifecycle, telemetry,
 * model/workflow/node management, and log inspection.
 */
export class AgentClient {
  private readonly baseUrl: string;
  private readonly authToken?: string;
  private readonly timeoutMs: number;

  constructor(options: AgentClientOptions) {
    this.baseUrl = options.agentUrl.replace(/\/+$/, '');
    this.authToken = options.authToken;
    this.timeoutMs = options.timeoutMs ?? 8000;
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

  async probe(): Promise<ChannelProbeStatus> {
    const started = Date.now();
    try {
      const res = await this.request('/api/system', { method: 'GET' }, 5000);
      const latencyMs = Date.now() - started;
      const reachable = res.ok || res.status === 401 || res.status === 403;
      return {
        reachable,
        statusCode: res.status,
        latencyMs,
        message: res.ok
          ? `Agent online (HTTP ${res.status})`
          : res.status === 401 || res.status === 403
            ? `Agent reachable, auth required (HTTP ${res.status})`
            : `Agent unexpected status (HTTP ${res.status})`,
      };
    } catch (err) {
      return {
        reachable: false,
        statusCode: null,
        latencyMs: null,
        message:
          err instanceof Error && err.name === 'AbortError'
            ? 'Agent timed out (5s)'
            : err instanceof Error
              ? err.message
              : 'Agent unreachable',
      };
    }
  }

  async getSystemTelemetry(): Promise<RemoteSystemTelemetry> {
    const res = await this.request('/api/system', { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Agent /api/system failed (HTTP ${res.status})`);
    }
    const raw = (await res.json()) as Record<string, unknown>;
    return {
      gpuName: typeof raw.gpu_name === 'string' ? raw.gpu_name : undefined,
      vramUsedGb: typeof raw.vram_used_gb === 'number' ? raw.vram_used_gb : undefined,
      vramTotalGb: typeof raw.vram_total_gb === 'number' ? raw.vram_total_gb : undefined,
      gpuTempC: typeof raw.gpu_temp_c === 'number' ? raw.gpu_temp_c : undefined,
      gpuUtilPercent: typeof raw.gpu_util_percent === 'number' ? raw.gpu_util_percent : undefined,
      autodlFsAvailable:
        typeof raw.autodl_fs_available === 'boolean' ? raw.autodl_fs_available : undefined,
      raw,
    };
  }

  async startService(): Promise<boolean> {
    const res = await this.request('/api/service/start', { method: 'POST' }, 20000);
    return res.ok;
  }

  async stopService(): Promise<boolean> {
    const res = await this.request('/api/service/stop', { method: 'POST' }, 20000);
    return res.ok;
  }

  async restartService(): Promise<boolean> {
    const res = await this.request('/api/service/restart', { method: 'POST' }, 25000);
    return res.ok;
  }

  async getLogs(tail = 200): Promise<string> {
    const safeTail = Math.max(10, Math.min(2000, Math.floor(tail)));
    const res = await this.request(`/api/service/logs?tail=${safeTail}`, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Agent logs failed (HTTP ${res.status})`);
    }
    return res.text();
  }

  async listModels(): Promise<unknown> {
    const res = await this.request('/api/models', { method: 'GET' });
    if (!res.ok) throw new Error(`Agent /api/models failed (HTTP ${res.status})`);
    return res.json();
  }

  async listWorkflows(): Promise<unknown> {
    const res = await this.request('/api/workflows', { method: 'GET' });
    if (!res.ok) throw new Error(`Agent /api/workflows failed (HTTP ${res.status})`);
    return res.json();
  }

  async listNodes(): Promise<unknown> {
    const res = await this.request('/api/nodes', { method: 'GET' });
    if (!res.ok) throw new Error(`Agent /api/nodes failed (HTTP ${res.status})`);
    return res.json();
  }

  async getAgentStatus(): Promise<AgentStatusInfo> {
    const res = await this.request('/api/agent/status', { method: 'GET' }, 8000);
    if (!res.ok) {
      throw new Error(`Agent /api/agent/status failed (HTTP ${res.status})`);
    }
    const raw = (await res.json()) as Record<string, unknown>;
    return {
      agent: typeof raw.agent === 'string' ? raw.agent : 'unknown',
      uptimeSec: typeof raw.uptimeSec === 'number' ? raw.uptimeSec : undefined,
      hasBackup: typeof raw.hasBackup === 'boolean' ? raw.hasBackup : undefined,
      lastUpdateAt: typeof raw.lastUpdateAt === 'string' ? raw.lastUpdateAt : null,
      raw,
    };
  }

  /**
   * Uploads raw zip bytes directly to `POST /api/agent/update`.
   * Matches comfy_agent.py contract (raw application/zip body, py_compile gate, auto backup & restart).
   */
  async updateAgent(zipBuffer: Buffer): Promise<AgentUpdateResult> {
    const res = await this.request(
      '/api/agent/update',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: new Uint8Array(zipBuffer),
      },
      60000
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        updated: false,
        restarting: false,
        files: [],
        message:
          typeof body.message === 'string'
            ? body.message
            : `Agent update failed (HTTP ${res.status})`,
      };
    }
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    return {
      ok: true,
      updated: Boolean(body.updated),
      restarting: Boolean(body.restarting),
      files,
      message: `Agent updated (${files.length} files), restarting...`,
    };
  }

  async rollbackAgent(): Promise<AgentRollbackResult> {
    const res = await this.request('/api/agent/rollback', { method: 'POST' }, 30000);
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        rollback: false,
        restarting: false,
        files: [],
        message:
          typeof body.message === 'string'
            ? body.message
            : `Agent rollback failed (HTTP ${res.status})`,
      };
    }
    const files = Array.isArray(body.files) ? body.files.map(String) : [];
    return {
      ok: true,
      rollback: Boolean(body.rollback),
      restarting: Boolean(body.restarting),
      files,
      message: `Agent rolled back (${files.length} files), restarting...`,
    };
  }
}

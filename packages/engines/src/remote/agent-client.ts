import type {
  AgentRollbackResult,
  AgentStatusInfo,
  AgentUpdateResult,
  ChannelProbeStatus,
  DeleteRemoteModelResult,
  RegisterRemoteServiceInput,
  RemoteDiskTelemetry,
  RemoteGpuTelemetry,
  RemoteModelFile,
  RemoteModelStorageHealth,
  RemoteRegisteredService,
  RemoteSystemTelemetry,
} from '@airdirector/shared';

export interface AgentClientOptions {
  agentUrl: string;
  authToken?: string;
  timeoutMs?: number;
}

export interface RemoteComfyServiceStatus {
  online: boolean;
  pid: number | null;
  pidAlive: boolean;
  port: number;
  lastStartAt: string | null;
  lastStartError: string | null;
  lastExitCode: number | null;
  queue?: { running: number; pending: number } | null;
}

/**
 * Formats a human-readable diagnostic string from Agent `/api/service/status`
 * when a ComfyUI job disappears or the server becomes unreachable mid-run.
 */
export function formatComfyCrashDiagnostic(
  status: RemoteComfyServiceStatus | null,
  jobStartedAtMs?: number
): string | null {
  if (!status) return null;
  const parts: string[] = [];

  if (!status.online) {
    parts.push('ComfyUI 服务当前已离线');
  }

  const code = status.lastExitCode;
  if (typeof code === 'number' && code !== 0) {
    if (code === -9 || code === 137) {
      parts.push(`进程被系统强杀 (SIGKILL / code ${code}，通常为容器内存 OOM)`);
    } else if (code === -6 || code === 134) {
      parts.push(`进程异常中止 (SIGABRT / code ${code}，可能为 CUDA 底层错误)`);
    } else if (code === -11 || code === 139) {
      parts.push(`进程发生段错误 (SIGSEGV / code ${code})`);
    } else if (code === -15 || code === 143) {
      parts.push(`进程被外部终止 (SIGTERM / code ${code})`);
    } else {
      parts.push(`进程异常退出 (code ${code})`);
    }
  }

  if (status.lastStartAt) {
    const startMs = Date.parse(status.lastStartAt);
    if (
      status.online &&
      Number.isFinite(startMs) &&
      typeof jobStartedAtMs === 'number' &&
      startMs >= jobStartedAtMs - 2000
    ) {
      parts.push(`服务已于 ${status.lastStartAt} 自动重启`);
    }
  }

  if (status.lastStartError) {
    parts.push(`启动错误: ${status.lastStartError}`);
  }

  return parts.length > 0 ? parts.join('；') : null;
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
      const authFailed = res.status === 401 || res.status === 403;
      const reachable = res.ok;
      return {
        reachable,
        statusCode: res.status,
        latencyMs,
        ...(authFailed ? { authFailed: true } : {}),
        message: res.ok
          ? `Agent online (HTTP ${res.status})`
          : authFailed
            ? `Agent 鉴权失败，请检查访问令牌 (HTTP ${res.status})`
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

  /**
   * Calls the unauthenticated `GET /health` endpoint to verify Agent liveness
   * and discover whether Bearer authentication is enabled.
   */
  async probeHealth(timeoutMs = 5000): Promise<{
    ok: boolean;
    agent: string | null;
    uptimeSec: number | null;
    authRequired: boolean;
    latencyMs: number;
  }> {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        return { ok: false, agent: null, uptimeSec: null, authRequired: false, latencyMs };
      }
      const raw = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return {
        ok: Boolean(raw.ok),
        agent: typeof raw.agent === 'string' ? raw.agent : null,
        uptimeSec: typeof raw.uptimeSec === 'number' ? raw.uptimeSec : null,
        authRequired: Boolean(raw.authRequired),
        latencyMs,
      };
    } catch {
      return {
        ok: false,
        agent: null,
        uptimeSec: null,
        authRequired: false,
        latencyMs: Date.now() - started,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async requestWsTicket(target = 'comfy'): Promise<{ ticket: string; expiresInSec: number } | null> {
    try {
      const res = await this.request(
        '/api/auth/ws-ticket',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target }),
        },
        5000
      );
      if (!res.ok) return null;
      const body = (await res.json().catch(() => ({}))) as {
        ticket?: unknown;
        expiresInSec?: unknown;
      };
      if (typeof body.ticket !== 'string' || !body.ticket.trim()) return null;
      return {
        ticket: body.ticket.trim(),
        expiresInSec: typeof body.expiresInSec === 'number' ? body.expiresInSec : 30,
      };
    } catch {
      return null;
    }
  }

  /**
   * Issues a short-lived one-time login ticket for opening the reverse-proxied
   * ComfyUI web console (`/comfyui/_auth?ticket=...`) on the workstation's actual URL/domain.
   */
  async requestWebConsoleTicket(
    target = 'comfy'
  ): Promise<{ ticket: string; expiresInSec: number } | null> {
    try {
      const res = await this.request(
        '/api/auth/web-ticket',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target }),
        },
        5000
      );
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          ticket?: unknown;
          expiresInSec?: unknown;
        };
        if (typeof body.ticket === 'string' && body.ticket.trim()) {
          return {
            ticket: body.ticket.trim(),
            expiresInSec: typeof body.expiresInSec === 'number' ? body.expiresInSec : 30,
          };
        }
      }
    } catch {
      // Fallback to ws-ticket endpoint
    }
    return this.requestWsTicket(target);
  }

  /**
   * Builds the browser-openable ComfyUI console URL on this workstation's actual Agent origin.
   */
  buildComfyConsoleUrl(oneTimeTicket?: string | null): string {
    if (oneTimeTicket && oneTimeTicket.trim()) {
      return `${this.baseUrl}/comfyui/_auth?ticket=${encodeURIComponent(oneTimeTicket.trim())}`;
    }
    return `${this.baseUrl}/comfyui/`;
  }

  /**
   * Queries whether ComfyUI (:6008) is currently bound to `0.0.0.0` (external access enabled)
   * or `127.0.0.1` (loopback-only, external access blocked).
   */
  async getComfyExternalAccess(): Promise<{
    enabled: boolean;
    listenHost: string;
    port: number;
    online: boolean;
  }> {
    const res = await this.request('/api/service/external-access', { method: 'GET' }, 8000);
    if (!res.ok) {
      throw new Error(`Agent /api/service/external-access failed (HTTP ${res.status})`);
    }
    const body = (await res.json()) as Record<string, unknown>;
    return {
      enabled: Boolean(body.enabled),
      listenHost: typeof body.listenHost === 'string' ? body.listenHost : '127.0.0.1',
      port: typeof body.port === 'number' ? body.port : 6008,
      online: Boolean(body.online),
    };
  }

  /**
   * Toggles ComfyUI (:6008) external access on the remote workstation (`0.0.0.0` vs `127.0.0.1`).
   * Persists to `agent_config.json` and restarts ComfyUI if running so the bind change takes effect immediately.
   */
  async setComfyExternalAccess(
    enabled: boolean,
    restartIfRunning = true
  ): Promise<{
    enabled: boolean;
    listenHost: string;
    port: number;
    changed: boolean;
    restarted: boolean;
    online: boolean;
  }> {
    const res = await this.request(
      '/api/service/external-access',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, restartIfRunning }),
      },
      120_000
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = body.error as { message?: string } | undefined;
      throw new Error(
        errObj?.message || `设置 ComfyUI 对外访问开关失败 (HTTP ${res.status})`
      );
    }
    return {
      enabled: Boolean(body.enabled),
      listenHost: typeof body.listenHost === 'string' ? body.listenHost : enabled ? '0.0.0.0' : '127.0.0.1',
      port: typeof body.port === 'number' ? body.port : 6008,
      changed: Boolean(body.changed),
      restarted: Boolean(body.restarted),
      online: Boolean(body.online),
    };
  }

  async getSystemTelemetry(): Promise<RemoteSystemTelemetry> {
    const res = await this.request('/api/system', { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Agent /api/system failed (HTTP ${res.status})`);
    }
    const raw = (await res.json()) as Record<string, unknown>;
    const gpuList = Array.isArray(raw.gpu) ? (raw.gpu as Array<Record<string, unknown>>) : [];
    const primaryGpu = gpuList[0];

    const gpus: RemoteGpuTelemetry[] | undefined =
      gpuList.length > 0
        ? gpuList.map((g, idx) => ({
            index: typeof g.index === 'number' ? g.index : idx,
            name: typeof g.name === 'string' && g.name.trim() ? g.name.trim() : `GPU ${idx}`,
            vramUsedGb:
              typeof g.memoryUsedMiB === 'number'
                ? Number((g.memoryUsedMiB / 1024).toFixed(1))
                : 0,
            vramTotalGb:
              typeof g.memoryTotalMiB === 'number'
                ? Number((g.memoryTotalMiB / 1024).toFixed(1))
                : 0,
            utilPercent: typeof g.utilizationPercent === 'number' ? g.utilizationPercent : 0,
            tempC: typeof g.temperatureC === 'number' ? g.temperatureC : 0,
          }))
        : undefined;

    const gpuName =
      typeof primaryGpu?.name === 'string' && primaryGpu.name.trim()
        ? primaryGpu.name.trim()
        : typeof raw.gpu_name === 'string'
          ? raw.gpu_name
          : undefined;
    const vramUsedGb =
      typeof primaryGpu?.memoryUsedMiB === 'number'
        ? Number((primaryGpu.memoryUsedMiB / 1024).toFixed(1))
        : typeof raw.vram_used_gb === 'number'
          ? raw.vram_used_gb
          : undefined;
    const vramTotalGb =
      typeof primaryGpu?.memoryTotalMiB === 'number'
        ? Number((primaryGpu.memoryTotalMiB / 1024).toFixed(1))
        : typeof raw.vram_total_gb === 'number'
          ? raw.vram_total_gb
          : undefined;
    const gpuTempC =
      typeof primaryGpu?.temperatureC === 'number'
        ? primaryGpu.temperatureC
        : typeof raw.gpu_temp_c === 'number'
          ? raw.gpu_temp_c
          : undefined;
    const gpuUtilPercent =
      typeof primaryGpu?.utilizationPercent === 'number'
        ? primaryGpu.utilizationPercent
        : typeof raw.gpu_util_percent === 'number'
          ? raw.gpu_util_percent
          : undefined;

    const rawMem =
      raw.memory && typeof raw.memory === 'object'
        ? (raw.memory as Record<string, unknown>)
        : null;
    const memoryTotalGb =
      typeof rawMem?.totalBytes === 'number' && rawMem.totalBytes > 0
        ? Number((rawMem.totalBytes / 1024 ** 3).toFixed(1))
        : undefined;
    const memoryUsedGb =
      typeof rawMem?.totalBytes === 'number' &&
      rawMem.totalBytes > 0 &&
      typeof rawMem?.availableBytes === 'number'
        ? Number(((rawMem.totalBytes - rawMem.availableBytes) / 1024 ** 3).toFixed(1))
        : undefined;

    const rawLoad = Array.isArray(raw.load) ? raw.load : null;
    const loadAvg: [number, number, number] | undefined =
      rawLoad &&
      rawLoad.length >= 3 &&
      rawLoad.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))
        ? [Number(rawLoad[0]), Number(rawLoad[1]), Number(rawLoad[2])]
        : undefined;

    const uptimeSec =
      typeof raw.uptimeSec === 'number' && Number.isFinite(raw.uptimeSec)
        ? Math.max(0, Math.floor(raw.uptimeSec))
        : undefined;

    const nvidiaSmiError =
      typeof raw.nvidiaSmiError === 'string' && raw.nvidiaSmiError.trim()
        ? raw.nvidiaSmiError.trim()
        : null;

    const rawDisks = Array.isArray(raw.disk) ? (raw.disk as Array<Record<string, unknown>>) : [];
    const disks: RemoteDiskTelemetry[] | undefined =
      rawDisks.length > 0
        ? rawDisks
            .filter((d) => typeof d.path === 'string')
            .map((d) => {
              const totalGb =
                typeof d.totalBytes === 'number'
                  ? Number((d.totalBytes / 1024 ** 3).toFixed(1))
                  : 0;
              const freeGb =
                typeof d.freeBytes === 'number'
                  ? Number((d.freeBytes / 1024 ** 3).toFixed(1))
                  : 0;
              const usedGb =
                typeof d.usedBytes === 'number'
                  ? Number((d.usedBytes / 1024 ** 3).toFixed(1))
                  : Number(Math.max(0, totalGb - freeGb).toFixed(1));
              return {
                mount: String(d.path),
                usedGb,
                freeGb,
                totalGb,
              };
            })
        : undefined;

    const autodlFsAvailable =
      typeof raw.autodl_fs_available === 'boolean'
        ? raw.autodl_fs_available
        : disks
          ? disks.some((d) => d.mount === '/root/autodl-fs')
          : undefined;

    return {
      gpuName,
      vramUsedGb,
      vramTotalGb,
      gpuTempC,
      gpuUtilPercent,
      gpus,
      memoryUsedGb,
      memoryTotalGb,
      loadAvg,
      uptimeSec,
      nvidiaSmiError,
      disks,
      autodlFsAvailable,
      raw,
    };
  }

  /**
   * Builds a relay URL through Agent `/api/proxy/<target>/<path>` so local services
   * on AutoDL (beyond the 2 open ports for ComfyUI + Agent) are accessed transparently.
   */
  buildProxyUrl(target: string | number, pathname = '/'): string {
    const cleanTarget = encodeURIComponent(String(target));
    const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
    return `${this.baseUrl}/api/proxy/${cleanTarget}${cleanPath}`;
  }

  async proxyRequest(
    target: string | number,
    pathname: string,
    init?: RequestInit,
    timeoutOverrideMs?: number
  ): Promise<Response> {
    const cleanTarget = encodeURIComponent(String(target));
    const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
    return this.request(`/api/proxy/${cleanTarget}${cleanPath}`, init, timeoutOverrideMs);
  }

  buildServiceProxyUrl(serviceName: string, pathname = '/'): string {
    return this.buildProxyUrl(serviceName, pathname);
  }

  async listProxyServices(): Promise<Record<string, { port: number; reachable: boolean }> | null> {
    try {
      const res = await this.request('/api/proxy/services', { method: 'GET' }, 5000);
      if (!res.ok) return null;
      const raw = (await res.json()) as {
        services?: Record<string, { port: number; reachable: boolean }>;
      };
      return raw.services ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Lists all registered local services bridged by this Agent (built-in `comfy`, `tela`,
   * plus dynamically registered extension services such as headless `blender`).
   */
  async listRegisteredServices(): Promise<RemoteRegisteredService[]> {
    const res = await this.request('/api/services', { method: 'GET' }, 8000);
    const effectiveRes =
      res.status === 404
        ? await this.request('/api/proxy/services', { method: 'GET' }, 8000)
        : res;
    if (!effectiveRes.ok) {
      throw new Error(`Agent /api/services failed (HTTP ${effectiveRes.status})`);
    }
    const raw = (await effectiveRes.json()) as {
      items?: Array<Record<string, unknown>>;
      services?: Record<string, Record<string, unknown>>;
    };
    const rows: Array<Record<string, unknown>> = Array.isArray(raw.items)
      ? raw.items
      : raw.services && typeof raw.services === 'object'
        ? Object.entries(raw.services).map(([name, info]) => ({ name, ...info }))
        : [];
    return rows
      .filter((r) => typeof r.name === 'string' && typeof r.port === 'number')
      .map((r) => ({
        name: String(r.name),
        port: Number(r.port),
        reachable: Boolean(r.reachable),
        protocol: r.protocol === 'http+ws' ? 'http+ws' : 'http',
        healthPath: typeof r.healthPath === 'string' ? r.healthPath : '/health',
        allowWebSocket: Boolean(r.allowWebSocket),
        managed: Boolean(r.managed),
        builtin: Boolean(r.builtin),
        description: typeof r.description === 'string' ? r.description : '',
        proxyPrefix:
          typeof r.proxyPrefix === 'string' ? r.proxyPrefix : `/api/proxy/${String(r.name)}`,
      }));
  }

  /**
   * Registers an extension local service (e.g. headless Blender daemon) into Agent's
   * authenticated proxy whitelist.
   */
  async registerService(input: RegisterRemoteServiceInput): Promise<RemoteRegisteredService> {
    const res = await this.request(
      '/api/services/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
      10000
    );
    const body = (await res.json().catch(() => ({}))) as {
      service?: Record<string, unknown>;
      error?: { message?: string };
    };
    if (!res.ok || !body.service) {
      throw new Error(
        body.error?.message ?? `Agent /api/services/register failed (HTTP ${res.status})`
      );
    }
    const r = body.service;
    return {
      name: String(r.name),
      port: Number(r.port),
      reachable: Boolean(r.reachable),
      protocol: r.protocol === 'http+ws' ? 'http+ws' : 'http',
      healthPath: typeof r.healthPath === 'string' ? r.healthPath : '/health',
      allowWebSocket: Boolean(r.allowWebSocket),
      managed: Boolean(r.managed),
      builtin: Boolean(r.builtin),
      description: typeof r.description === 'string' ? r.description : '',
      proxyPrefix:
        typeof r.proxyPrefix === 'string' ? r.proxyPrefix : `/api/proxy/${String(r.name)}`,
    };
  }

  async unregisterService(name: string): Promise<boolean> {
    const res = await this.request(
      '/api/services/unregister',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      },
      10000
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(
        body.error?.message ?? `Agent /api/services/unregister failed (HTTP ${res.status})`
      );
    }
    return true;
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

  async getServiceStatus(timeoutMs = 5000): Promise<RemoteComfyServiceStatus | null> {
    try {
      const res = await this.request('/api/service/status', { method: 'GET' }, timeoutMs);
      if (!res.ok) return null;
      const raw = (await res.json()) as Record<string, unknown>;
      const rawQueue =
        raw.queue && typeof raw.queue === 'object'
          ? (raw.queue as { running?: unknown; pending?: unknown })
          : null;
      return {
        online: Boolean(raw.online),
        pid: typeof raw.pid === 'number' ? raw.pid : null,
        pidAlive: Boolean(raw.pidAlive),
        port: typeof raw.port === 'number' ? raw.port : 6006,
        lastStartAt: typeof raw.lastStartAt === 'string' ? raw.lastStartAt : null,
        lastStartError: typeof raw.lastStartError === 'string' ? raw.lastStartError : null,
        lastExitCode: typeof raw.lastExitCode === 'number' ? raw.lastExitCode : null,
        queue: rawQueue
          ? {
              running: typeof rawQueue.running === 'number' ? rawQueue.running : 0,
              pending: typeof rawQueue.pending === 'number' ? rawQueue.pending : 0,
            }
          : null,
      };
    } catch {
      return null;
    }
  }

  async getLogs(tail = 200): Promise<string> {
    const safeTail = Math.max(10, Math.min(2000, Math.floor(tail)));
    const res = await this.request(`/api/service/logs?tail=${safeTail}`, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Agent logs failed (HTTP ${res.status})`);
    }
    const text = await res.text();
    try {
      const parsed = JSON.parse(text) as { lines?: unknown };
      if (Array.isArray(parsed.lines)) {
        return parsed.lines.map(String).join('\n');
      }
    } catch {
      // Plain-text log fallback
    }
    return text;
  }

  async getTelaStatus(): Promise<{
    supported: boolean;
    installed: boolean;
    binaryPath: string | null;
    version: string | null;
    running: boolean;
    healthy: boolean;
    port: number;
    modelsDir?: string;
    modelsDirExists?: boolean;
    lastExitCode?: number | null;
    health?: Record<string, unknown> | null;
  }> {
    const res = await this.request('/api/tela/status', { method: 'GET' }, 8000);
    if (res.status === 404) {
      return {
        supported: false,
        installed: false,
        binaryPath: null,
        version: null,
        running: false,
        healthy: false,
        port: 6009,
      };
    }
    if (!res.ok) {
      throw new Error(`Agent /api/tela/status failed (HTTP ${res.status})`);
    }
    const raw = (await res.json()) as Record<string, unknown>;
    return {
      supported: true,
      installed: Boolean(raw.installed),
      binaryPath: typeof raw.binaryPath === 'string' ? raw.binaryPath : null,
      version: typeof raw.version === 'string' ? raw.version : null,
      running: Boolean(raw.running),
      healthy: Boolean(raw.healthy),
      port: typeof raw.port === 'number' ? raw.port : 6009,
      modelsDir: typeof raw.modelsDir === 'string' ? raw.modelsDir : undefined,
      modelsDirExists: typeof raw.modelsDirExists === 'boolean' ? raw.modelsDirExists : undefined,
      lastExitCode: typeof raw.lastExitCode === 'number' ? raw.lastExitCode : null,
      health: raw.health && typeof raw.health === 'object' ? (raw.health as Record<string, unknown>) : null,
    };
  }

  async getTelaDoctor(): Promise<{
    supported: boolean;
    installed: boolean;
    ok: boolean;
    version?: string | null;
    binaryPath?: string | null;
    modelsDir?: string;
    doctor?: Record<string, unknown> | null;
    error?: string | null;
  }> {
    const res = await this.request('/api/tela/doctor', { method: 'GET' }, 35000);
    if (res.status === 404) {
      return { supported: false, installed: false, ok: false, error: 'Agent does not support /api/tela/doctor yet' };
    }
    if (!res.ok) {
      throw new Error(`Agent /api/tela/doctor failed (HTTP ${res.status})`);
    }
    const raw = (await res.json()) as Record<string, unknown>;
    return {
      supported: true,
      installed: Boolean(raw.installed),
      ok: Boolean(raw.ok),
      version: typeof raw.version === 'string' ? raw.version : null,
      binaryPath: typeof raw.binaryPath === 'string' ? raw.binaryPath : null,
      modelsDir: typeof raw.modelsDir === 'string' ? raw.modelsDir : undefined,
      doctor: raw.doctor && typeof raw.doctor === 'object' ? (raw.doctor as Record<string, unknown>) : null,
      error: typeof raw.error === 'string' ? raw.error : null,
    };
  }

  async startTela(): Promise<{ ok: boolean; online: boolean; message: string; supported: boolean }> {
    const res = await this.request('/api/tela/start', { method: 'POST' }, 45000);
    if (res.status === 404) {
      const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      const code = body.error?.code;
      if (code === 'tela_not_installed') {
        return { ok: false, online: false, supported: true, message: body.error?.message ?? 'Tela 未安装' };
      }
      return { ok: false, online: false, supported: false, message: '远端 Agent 尚未升级至支持 Tela 托管的版本' };
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const online = Boolean(body.online);
    const tail = Array.isArray(body.tail) ? body.tail.slice(-5).map(String).join(' | ') : '';
    return {
      ok: res.ok && online,
      online,
      supported: true,
      message: res.ok && online
        ? `Tela serve 已在线 (127.0.0.1:${typeof body.port === 'number' ? body.port : 6009})`
        : tail || `Tela 启动失败 (HTTP ${res.status})`,
    };
  }

  async stopTela(): Promise<boolean> {
    const res = await this.request('/api/tela/stop', { method: 'POST' }, 25000);
    return res.ok;
  }

  async restartTela(): Promise<boolean> {
    const res = await this.request('/api/tela/restart', { method: 'POST' }, 45000);
    if (!res.ok) return false;
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return Boolean(body.online);
  }

  async getTelaLogs(tail = 200): Promise<string> {
    const safeTail = Math.max(10, Math.min(2000, Math.floor(tail)));
    const res = await this.request(`/api/tela/logs?tail=${safeTail}`, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Agent Tela logs failed (HTTP ${res.status})`);
    }
    const text = await res.text();
    try {
      const parsed = JSON.parse(text) as { lines?: unknown };
      if (Array.isArray(parsed.lines)) {
        return parsed.lines.map(String).join('\n');
      }
    } catch {
      // Plain-text log fallback
    }
    return text;
  }

  async harvestTela(): Promise<{ harvested: number; totalArchived?: number; supported: boolean }> {
    const res = await this.request('/api/tela/harvest', { method: 'POST' }, 20000);
    if (res.status === 404) {
      return { harvested: 0, supported: false };
    }
    if (!res.ok) {
      throw new Error(`Agent /api/tela/harvest failed (HTTP ${res.status})`);
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      harvested: typeof body.harvested === 'number' ? body.harvested : 0,
      totalArchived: typeof body.totalArchived === 'number' ? body.totalArchived : undefined,
      supported: true,
    };
  }

  async listTelaArchived(): Promise<
    Array<{
      id: string;
      archivedAt: number;
      bytes: number;
      model?: string;
      size?: string;
      frames?: number;
      metrics?: Record<string, unknown>;
    }>
  > {
    const res = await this.request('/api/tela/archive/list', { method: 'GET' }, 10000);
    if (res.status === 404 || !res.ok) return [];
    const body = (await res.json().catch(() => ({}))) as {
      items?: Array<Record<string, unknown>>;
    };
    const items = Array.isArray(body.items) ? body.items : [];
    return items
      .filter((it) => typeof it.id === 'string')
      .map((it) => ({
        id: String(it.id),
        archivedAt: typeof it.archivedAt === 'number' ? it.archivedAt : 0,
        bytes: typeof it.bytes === 'number' ? it.bytes : 0,
        model: typeof it.model === 'string' ? it.model : undefined,
        size: typeof it.size === 'string' ? it.size : undefined,
        frames: typeof it.frames === 'number' ? it.frames : undefined,
        metrics:
          it.metrics && typeof it.metrics === 'object'
            ? (it.metrics as Record<string, unknown>)
            : undefined,
      }));
  }

  async downloadTelaArchived(jobId: string, signal?: AbortSignal): Promise<Buffer | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 600_000);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(
        `${this.baseUrl}/api/tela/archive/download?jobId=${encodeURIComponent(jobId)}`,
        {
          method: 'GET',
          headers: this.headers(),
          signal: controller.signal,
        }
      );
      if (res.status === 404) return null;
      if (!res.ok) {
        throw new Error(`Agent /api/tela/archive/download failed (HTTP ${res.status})`);
      }
      return Buffer.from(await res.arrayBuffer());
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async statTelaRef(
    sha256: string
  ): Promise<{ supported: boolean; exists: boolean; path: string | null; bytes: number }> {
    const res = await this.request(
      `/api/tela/refs/stat?sha256=${encodeURIComponent(sha256.toLowerCase())}`,
      { method: 'GET' },
      8000
    );
    if (res.status === 404) {
      return { supported: false, exists: false, path: null, bytes: 0 };
    }
    if (!res.ok) {
      return { supported: true, exists: false, path: null, bytes: 0 };
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      supported: true,
      exists: Boolean(body.exists),
      path: typeof body.path === 'string' ? body.path : null,
      bytes: typeof body.bytes === 'number' ? body.bytes : 0,
    };
  }

  async uploadTelaRef(
    sha256: string,
    ext: string,
    data: Buffer,
    signal?: AbortSignal
  ): Promise<{ path: string; bytes: number; deduplicated: boolean } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(
        `${this.baseUrl}/api/tela/refs/upload?sha256=${encodeURIComponent(sha256.toLowerCase())}&ext=${encodeURIComponent(ext.replace(/^\./, '').toLowerCase())}`,
        {
          method: 'POST',
          headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
          body: new Uint8Array(data),
          signal: controller.signal,
        }
      );
      if (res.status === 404) return null;
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(
          `Agent /api/tela/refs/upload failed (HTTP ${res.status})${text ? `: ${text.slice(0, 160)}` : ''}`
        );
      }
      const body = (await res.json()) as Record<string, unknown>;
      if (typeof body.path !== 'string' || !body.path) return null;
      return {
        path: body.path,
        bytes: typeof body.bytes === 'number' ? body.bytes : data.length,
        deduplicated: Boolean(body.deduplicated),
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Ensures a reference media buffer is cached on the remote node by SHA-256,
   * skipping upload when already present. Returns remote local file path, or `null`
   * if the remote Agent predates `/api/tela/refs/*` (caller safely falls back to Data URI).
   */
  async ensureTelaRefUploaded(
    sha256: string,
    ext: string,
    data: Buffer,
    signal?: AbortSignal
  ): Promise<string | null> {
    if (!/^[0-9a-f]{64}$/i.test(sha256)) return null;
    try {
      const st = await this.statTelaRef(sha256);
      if (!st.supported) return null;
      if (st.exists && st.path) return st.path;
      const uploaded = await this.uploadTelaRef(sha256, ext, data, signal);
      return uploaded?.path ?? null;
    } catch {
      return null;
    }
  }

  async listTelaRefmods(): Promise<
    Array<{ name: string; file: string; path: string; bytes: number; updatedAt: number }>
  > {
    const res = await this.request('/api/tela/refmods', { method: 'GET' }, 10000);
    if (!res.ok) return [];
    const body = (await res.json().catch(() => ({}))) as {
      items?: Array<Record<string, unknown>>;
    };
    return (Array.isArray(body.items) ? body.items : [])
      .filter((it) => typeof it.name === 'string' && typeof it.path === 'string')
      .map((it) => ({
        name: String(it.name),
        file: typeof it.file === 'string' ? it.file : `${it.name}.refmod`,
        path: String(it.path),
        bytes: typeof it.bytes === 'number' ? it.bytes : 0,
        updatedAt: typeof it.updatedAt === 'number' ? it.updatedAt : 0,
      }));
  }

  async buildTelaRefmod(
    name: string,
    refPaths: string[],
    extraArgs?: string[]
  ): Promise<{ ok: boolean; name: string; path: string; bytes: number }> {
    const res = await this.request(
      '/api/tela/refmods/build',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, refPaths, extraArgs }),
      },
      630_000
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        typeof body.message === 'string'
          ? body.message
          : `Agent /api/tela/refmods/build failed (HTTP ${res.status})`
      );
    }
    return {
      ok: Boolean(body.ok),
      name: String(body.name ?? name),
      path: String(body.path ?? ''),
      bytes: typeof body.bytes === 'number' ? body.bytes : 0,
    };
  }

  async upscaleTelaVideo(
    input: string | { inputPath?: string; jobId?: string; upscaler?: string },
    upscaler = 'relayvsr'
  ): Promise<{ ok: boolean; jobId: string; path: string; bytes: number }> {
    const payload =
      typeof input === 'string'
        ? { inputPath: input, upscaler }
        : {
            inputPath: input.inputPath ?? '',
            jobId: input.jobId ?? '',
            upscaler: input.upscaler ?? upscaler,
          };
    const res = await this.request(
      '/api/tela/upscale',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      930_000
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        typeof body.message === 'string'
          ? body.message
          : `Agent /api/tela/upscale failed (HTTP ${res.status})`
      );
    }
    return {
      ok: Boolean(body.ok),
      jobId: String(body.jobId ?? ''),
      path: String(body.path ?? ''),
      bytes: typeof body.bytes === 'number' ? body.bytes : 0,
    };
  }

  /**
   * Lists the remote ComfyUI models directory structure & files via `GET /api/models`.
   */
  async listModels(): Promise<{
    dir: string;
    realDir: string;
    items: RemoteModelFile[];
    folders: string[];
    totalBytes: number;
    storage: RemoteModelStorageHealth;
  }> {
    const res = await this.request('/api/models', { method: 'GET' }, 30000);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Agent /api/models failed (HTTP ${res.status})${text ? `: ${text.slice(0, 200)}` : ''}`
      );
    }
    const raw = (await res.json()) as Record<string, unknown>;
    const rawItems = Array.isArray(raw.items) ? (raw.items as Array<Record<string, unknown>>) : [];
    const items: RemoteModelFile[] = rawItems
      .filter((it) => typeof it.relPath === 'string' && typeof it.filename === 'string')
      .map((it) => ({
        folder: typeof it.folder === 'string' ? it.folder : '',
        filename: String(it.filename),
        relPath: String(it.relPath),
        bytes: typeof it.bytes === 'number' && Number.isFinite(it.bytes) ? it.bytes : 0,
      }));
    const folders = Array.isArray(raw.folders) ? raw.folders.map(String) : [];
    const rawStorage =
      raw.storage && typeof raw.storage === 'object'
        ? (raw.storage as Record<string, unknown>)
        : {};
    return {
      dir: typeof raw.dir === 'string' ? raw.dir : '/root/ComfyUI/models',
      realDir: typeof raw.realDir === 'string' ? raw.realDir : '',
      items,
      folders,
      totalBytes:
        typeof raw.totalBytes === 'number' && Number.isFinite(raw.totalBytes)
          ? raw.totalBytes
          : items.reduce((sum, it) => sum + it.bytes, 0),
      storage: {
        modelsExists: Boolean(rawStorage.modelsExists),
        modelsLink: typeof rawStorage.modelsLink === 'string' ? rawStorage.modelsLink : null,
        autodlFsAvailable: Boolean(rawStorage.autodlFsAvailable),
        autodlFsMount:
          typeof rawStorage.autodlFsMount === 'string' ? rawStorage.autodlFsMount : null,
        autoCreatedModels: Boolean(rawStorage.autoCreatedModels),
        hint: typeof rawStorage.hint === 'string' ? rawStorage.hint : null,
      },
    };
  }

  async listWorkflows(): Promise<{
    items: Array<{ name: string; file: string; bytes: number }>;
  }> {
    const res = await this.request('/api/workflows', { method: 'GET' }, 30000);
    if (!res.ok) throw new Error(`Agent /api/workflows failed (HTTP ${res.status})`);
    const raw = (await res.json()) as {
      items?: Array<{ name: string; file: string; bytes: number }>;
    };
    return { items: Array.isArray(raw.items) ? raw.items : [] };
  }

  async getWorkflow(name: string): Promise<Record<string, unknown> | null> {
    const res = await this.request(
      `/api/workflows/get?name=${encodeURIComponent(name)}`,
      { method: 'GET' },
      30000
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Agent /api/workflows/get failed (HTTP ${res.status})`);
    return (await res.json()) as Record<string, unknown>;
  }

  async saveWorkflow(name: string, workflow: Record<string, unknown>): Promise<void> {
    const res = await this.request(
      '/api/workflows/save',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, workflow }),
      },
      60000
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Agent /api/workflows/save failed for ${name} (HTTP ${res.status})${text ? `: ${text.slice(0, 200)}` : ''}`
      );
    }
  }

  async listNodes(): Promise<{
    items: Array<{ name: string; [key: string]: unknown }>;
  }> {
    const res = await this.request('/api/nodes', { method: 'GET' }, 30000);
    if (!res.ok) throw new Error(`Agent /api/nodes failed (HTTP ${res.status})`);
    const raw = (await res.json()) as {
      items?: Array<{ name: string; [key: string]: unknown }>;
    };
    return { items: Array.isArray(raw.items) ? raw.items : [] };
  }

  async statFile(relPath: string): Promise<{ exists: boolean; type?: string; size?: number }> {
    const res = await this.request(
      `/api/files/stat?path=${encodeURIComponent(relPath)}`,
      { method: 'GET' },
      30000
    );
    if (res.status === 404) return { exists: false };
    if (!res.ok) throw new Error(`Agent /api/files/stat failed (HTTP ${res.status})`);
    return (await res.json()) as { exists: boolean; type?: string; size?: number };
  }

  /**
   * Uploads raw bytes to a ComfyUI-relative path via `POST /api/files/upload`
   * with optional SHA-256 verification (`X-File-Sha256`).
   */
  async uploadFile(
    relPath: string,
    data: Buffer,
    options?: { overwrite?: boolean; sha256?: string; timeoutMs?: number }
  ): Promise<{ path: string; bytes: number }> {
    const overwrite = options?.overwrite ? '1' : '0';
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
    };
    if (options?.sha256) {
      headers['X-File-Sha256'] = options.sha256;
    }
    const res = await this.request(
      `/api/files/upload?path=${encodeURIComponent(relPath)}&overwrite=${overwrite}`,
      {
        method: 'POST',
        headers,
        body: new Uint8Array(data),
      },
      options?.timeoutMs ?? 180_000
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Agent /api/files/upload failed for ${relPath} (HTTP ${res.status})${text ? `: ${text.slice(0, 200)}` : ''}`
      );
    }
    const raw = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      path: typeof raw.path === 'string' ? raw.path : relPath,
      bytes: typeof raw.bytes === 'number' ? raw.bytes : data.byteLength,
    };
  }

  /**
   * Executes a shell command on the remote host via `POST /api/exec` (chunked text stream)
   * and parses the trailing `__AF_EXEC_DONE__` JSON footer for exit code and duration.
   */
  async execStream(
    command: string,
    options?: {
      timeoutSec?: number;
      signal?: AbortSignal;
      onLine?: (line: string) => void;
    }
  ): Promise<{ code: number; durationMs: number; output: string }> {
    const timeoutSec = Math.max(5, Math.min(3600, Math.floor(options?.timeoutSec ?? 900)));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), (timeoutSec + 30) * 1000);
    const onAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const res = await fetch(`${this.baseUrl}/api/exec`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ command, timeoutSec }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(
          `Agent /api/exec failed (HTTP ${res.status})${text ? `: ${text.slice(0, 200)}` : ''}`
        );
      }

      const lines: string[] = [];
      let exitCode = 0;
      let durationMs = 0;
      let sawFooter = false;
      const footerPrefix = '__AF_EXEC_DONE__';

      const handleLine = (rawLine: string): void => {
        const line = rawLine.replace(/\r$/, '');
        if (line.startsWith(footerPrefix)) {
          sawFooter = true;
          try {
            const parsed = JSON.parse(line.slice(footerPrefix.length)) as {
              code?: number;
              durationMs?: number;
            };
            exitCode = typeof parsed.code === 'number' ? parsed.code : 0;
            durationMs = typeof parsed.durationMs === 'number' ? parsed.durationMs : 0;
          } catch {
            exitCode = 1;
          }
          return;
        }
        lines.push(line);
        options?.onLine?.(line);
      };

      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split('\n');
          buffer = parts.pop() ?? '';
          for (const part of parts) {
            handleLine(part);
          }
        }
        buffer += decoder.decode();
        if (buffer.length > 0) {
          handleLine(buffer);
        }
      } else {
        const text = await res.text();
        for (const part of text.split('\n')) {
          if (part.length > 0) handleLine(part);
        }
      }

      if (!sawFooter) {
        exitCode = 1;
      }

      return {
        code: exitCode,
        durationMs,
        output: lines.join('\n'),
      };
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onAbort);
    }
  }

  async getAgentStatus(): Promise<AgentStatusInfo> {
    const res = await this.request('/api/agent/status', { method: 'GET' }, 8000);
    if (!res.ok) {
      throw new Error(`Agent /api/agent/status failed (HTTP ${res.status})`);
    }
    const raw = (await res.json()) as Record<string, unknown>;
    const lastUpdateObj =
      raw.lastUpdate && typeof raw.lastUpdate === 'object'
        ? (raw.lastUpdate as Record<string, unknown>)
        : null;
    const agentRaw = typeof raw.agent === 'string' ? raw.agent : 'unknown';
    const semverMatch = agentRaw.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
    const agentVersion =
      typeof raw.agentVersion === 'string' && raw.agentVersion.trim()
        ? raw.agentVersion.trim()
        : semverMatch?.[1] ?? null;
    const telaBridgeVersion =
      typeof raw.telaBridgeVersion === 'string' && raw.telaBridgeVersion.trim()
        ? raw.telaBridgeVersion.trim()
        : null;
    const telaVersion =
      typeof raw.telaVersion === 'string' && raw.telaVersion.trim()
        ? raw.telaVersion.trim()
        : null;
    return {
      agent: agentRaw,
      agentVersion,
      telaBridgeVersion,
      telaVersion,
      uptimeSec: typeof raw.uptimeSec === 'number' ? raw.uptimeSec : undefined,
      hasBackup:
        typeof raw.hasBackup === 'boolean'
          ? raw.hasBackup
          : Boolean(raw.backup),
      lastUpdateAt:
        typeof raw.lastUpdateAt === 'string'
          ? raw.lastUpdateAt
          : typeof lastUpdateObj?.at === 'string'
            ? lastUpdateObj.at
            : null,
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

  /**
   * Deletes a single model file or empty folder relative to `models/` via `POST /api/models/delete`.
   */
  async deleteModel(relPath: string): Promise<DeleteRemoteModelResult> {
    const res = await this.request(
      '/api/models/delete',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relPath }),
      },
      20000
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const nestedErr =
        body.error && typeof body.error === 'object'
          ? (body.error as Record<string, unknown>).message
          : undefined;
      return {
        ok: false,
        relPath,
        message:
          typeof nestedErr === 'string' && nestedErr
            ? nestedErr
            : typeof body.message === 'string' && body.message
              ? body.message
              : `Delete model failed (HTTP ${res.status})`,
      };
    }
    return {
      ok: true,
      relPath,
      message: typeof body.message === 'string' ? body.message : `Deleted ${relPath}`,
    };
  }
}

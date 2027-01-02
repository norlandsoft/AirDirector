import type { ChannelProbeStatus } from '@airdirector/shared';

export interface ComfyClientOptions {
  comfyUrl: string;
  authToken?: string;
  timeoutMs?: number;
  /** Optional Agent WS-ticket endpoint (e.g. `<agentUrl>/api/auth/ws-ticket`) for authenticated WS tunneling. */
  wsTicketUrl?: string;
  /** Target service name when requesting WS ticket (default `'comfy'`). */
  wsTicketTarget?: string;
  /** True when `comfyUrl` points to Agent `/api/proxy/comfy`. */
  viaAgentBridge?: boolean;
}

export interface ComfyOutputFile {
  filename: string;
  subfolder?: string;
  type?: string;
  media: 'image' | 'video' | 'audio';
}

interface WsLike {
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  onclose: (() => void) | null;
  close(): void;
}
type WsCtor = new (url: string) => WsLike;

export function pickComfyImageOutputs(outputs: Record<string, unknown>): ComfyOutputFile[] {
  const files: ComfyOutputFile[] = [];
  for (const value of Object.values(outputs)) {
    if (!value || typeof value !== 'object') continue;
    const item = value as {
      images?: Array<{ filename: string; subfolder?: string; type?: string }>;
    };
    for (const f of item.images ?? []) {
      if (!f?.filename || f.type === 'input' || f.type === 'temp') continue;
      files.push({
        filename: f.filename,
        subfolder: f.subfolder,
        type: f.type,
        media: 'image',
      });
    }
  }
  return files.sort((a, b) => a.filename.localeCompare(b.filename));
}

const VIDEO_OUTPUT_EXT = /\.(mp4|mov|webm|mkv|avi|m4v)$/i;

/**
 * Extracts video outputs from ComfyUI `/history/:promptId` outputs.
 * Supports `VHS_VideoCombine` (which reports `.mp4` under `gifs`), native `SaveVideo` (`videos`),
 * and fallback video files listed under `images`.
 */
export function pickComfyVideoOutputs(outputs: Record<string, unknown>): ComfyOutputFile[] {
  const files: ComfyOutputFile[] = [];
  const seen = new Set<string>();
  const pushItem = (f: { filename?: string; subfolder?: string; type?: string }): void => {
    if (!f?.filename || f.type === 'input' || f.type === 'temp') return;
    if (!VIDEO_OUTPUT_EXT.test(f.filename)) return;
    const key = `${f.type ?? 'output'}:${f.subfolder ?? ''}:${f.filename}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push({
      filename: f.filename,
      subfolder: f.subfolder,
      type: f.type,
      media: 'video',
    });
  };

  for (const value of Object.values(outputs)) {
    if (!value || typeof value !== 'object') continue;
    const item = value as {
      videos?: Array<{ filename?: string; subfolder?: string; type?: string }>;
      gifs?: Array<{ filename?: string; subfolder?: string; type?: string }>;
      images?: Array<{ filename?: string; subfolder?: string; type?: string }>;
    };
    for (const f of item.videos ?? []) pushItem(f);
    for (const f of item.gifs ?? []) pushItem(f);
    for (const f of item.images ?? []) pushItem(f);
  }

  return files.sort((a, b) => {
    const aMp4 = a.filename.toLowerCase().endsWith('.mp4') ? 0 : 1;
    const bMp4 = b.filename.toLowerCase().endsWith('.mp4') ? 0 : 1;
    if (aMp4 !== bMp4) return aMp4 - bMp4;
    return a.filename.localeCompare(b.filename);
  });
}

function extractComfyStatusErrorMessage(status: unknown): string | null {
  if (!status || typeof status !== 'object') return null;
  const messages = (status as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const entry = messages[i];
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [eventType, payload] = entry as [unknown, unknown];
    if (eventType === 'execution_error' && payload && typeof payload === 'object') {
      const p = payload as {
        node_type?: string;
        node_id?: string;
        exception_message?: string;
      };
      const detail = typeof p.exception_message === 'string' ? p.exception_message.trim() : '';
      const nodeLabel = p.node_type
        ? `${p.node_type}${p.node_id ? `#${p.node_id}` : ''}`
        : p.node_id
          ? `node#${p.node_id}`
          : '';
      if (detail) {
        return nodeLabel ? `ComfyUI 节点报错 (${nodeLabel}): ${detail}` : `ComfyUI 节点报错: ${detail}`;
      }
    }
  }
  return null;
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
  private readonly wsTicketUrl?: string;
  private readonly wsTicketTarget: string;
  private readonly viaAgentBridge: boolean;

  constructor(options: ComfyClientOptions) {
    this.baseUrl = options.comfyUrl.replace(/\/+$/, '');
    this.authToken = options.authToken;
    this.timeoutMs = options.timeoutMs ?? 20000;
    this.wsTicketUrl = options.wsTicketUrl?.replace(/\/+$/, '');
    this.wsTicketTarget = options.wsTicketTarget ?? 'comfy';
    this.viaAgentBridge = Boolean(options.viaAgentBridge || this.baseUrl.includes('/api/proxy/'));
  }

  private async fetchWsTicket(): Promise<string | null> {
    if (!this.wsTicketUrl) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(this.wsTicketUrl, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ target: this.wsTicketTarget }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const body = (await res.json().catch(() => ({}))) as { ticket?: unknown };
      return typeof body.ticket === 'string' && body.ticket.trim() ? body.ticket.trim() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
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
      const authFailed = res.status === 401 || res.status === 403;
      const reachable = res.ok;
      return {
        reachable,
        statusCode: res.status,
        latencyMs,
        ...(authFailed ? { authFailed: true } : {}),
        message: res.ok
          ? this.viaAgentBridge
            ? `ComfyUI online via Agent bridge (HTTP ${res.status})`
            : `ComfyUI online (HTTP ${res.status})`
          : authFailed
            ? `Agent/ComfyUI 鉴权失败，请检查访问令牌 (HTTP ${res.status})`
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

  async getObjectInfoKeys(timeoutMs = 15000): Promise<Set<string> | null> {
    try {
      const res = await this.request('/object_info', { method: 'GET' }, timeoutMs);
      if (!res.ok) return null;
      const data = (await res.json()) as Record<string, unknown>;
      if (!data || typeof data !== 'object') return null;
      return new Set(Object.keys(data));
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
      const hasOutputs =
        entry.outputs !== null &&
        typeof entry.outputs === 'object' &&
        Object.keys(entry.outputs as Record<string, unknown>).length > 0;
      if (entry.status?.completed || entry.status?.status_str === 'success' || hasOutputs) {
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

  async cancelPrompt(promptId: string): Promise<void> {
    try {
      await this.request('/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delete: [promptId] }),
      });
    } catch {
      // Ignore if already dequeued
    }
    try {
      await this.interrupt();
    } catch {
      // Ignore interrupt failure
    }
  }

  /**
   * Uploads a reference image to ComfyUI's input directory via `/upload/image`.
   * Rebuilds FormData on each retry so consumed streams never break retries.
   */
  async uploadImage(
    filename: string,
    data: Buffer,
    mimeType = 'image/png',
    signal?: AbortSignal
  ): Promise<string> {
    const maxAttempts = 3;
    let lastErr: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) {
        throw new Error('已取消生成任务');
      }
      const form = new FormData();
      form.append('image', new Blob([new Uint8Array(data)], { type: mimeType }), filename || 'reference.png');
      form.append('overwrite', 'true');

      try {
        const res = await this.request(
          '/upload/image',
          { method: 'POST', body: form },
          120_000
        );
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`上传参考图失败 (HTTP ${res.status})${text ? `: ${text.slice(0, 200)}` : ''}`);
        }
        const json = (await res.json()) as { name?: string; subfolder?: string };
        if (!json.name) {
          throw new Error('ComfyUI /upload/image 未返回文件名');
        }
        return json.subfolder ? `${json.subfolder}/${json.name}` : json.name;
      } catch (err) {
        lastErr = err;
        if (attempt < maxAttempts && !signal?.aborted) {
          await new Promise((r) => setTimeout(r, 700 * attempt));
        }
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  /**
   * Submits an API-format workflow to ComfyUI `/prompt` and returns `prompt_id`.
   */
  async submitPrompt(
    workflow: Record<string, unknown>,
    clientId: string
  ): Promise<string> {
    const res = await this.request(
      '/prompt',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow, client_id: clientId }),
      },
      30_000
    );

    const rawText = await res.text();
    let payload: {
      prompt_id?: string;
      error?: { message?: string; details?: string } | string;
      node_errors?: Record<string, unknown>;
    } = {};
    try {
      payload = JSON.parse(rawText) as typeof payload;
    } catch {
      // non-JSON response
    }

    if (!res.ok || !payload.prompt_id) {
      const errMsg =
        typeof payload.error === 'string'
          ? payload.error
          : payload.error?.message || payload.error?.details || '';
      const nodeErrKeys = payload.node_errors ? Object.keys(payload.node_errors) : [];
      const nodeDetail =
        nodeErrKeys.length > 0
          ? ` [节点错误: ${nodeErrKeys.join(', ')}]`
          : '';
      throw new Error(
        `提交 ComfyUI 工作流失败 (HTTP ${res.status})${errMsg ? `: ${errMsg}` : ''}${nodeDetail}`
      );
    }

    return payload.prompt_id;
  }

  /**
   * Waits for a submitted prompt to finish using WebSocket progress + `/queue` & `/history` reconciliation.
   * Detects backend crashes and auto-restarts quickly instead of waiting until the full timeout.
   */
  async waitForPrompt(
    promptId: string,
    options: {
      clientId: string;
      timeoutMs?: number;
      pollIntervalMs?: number;
      /** Consecutive confirmed-missing polls (neither in /queue nor /history) before failing fast. */
      missingFailThreshold?: number;
      /** Consecutive unreachable/gateway-error polls before failing fast. */
      unreachableFailThreshold?: number;
      /** Grace window after submit before missing polls count as fatal (avoids enqueue race). */
      missingGraceMs?: number;
      /** Optional hook (e.g. Agent /api/service/status) to enrich crash/restart errors. */
      getCrashDiagnostic?: () => Promise<string | null>;
      onProgress?: (step: number, maxSteps: number) => void;
      signal?: AbortSignal;
    }
  ): Promise<Record<string, unknown>> {
    const timeoutMs = options.timeoutMs ?? 600_000;
    const pollIntervalMs = Math.max(250, options.pollIntervalMs ?? 1500);
    const missingFailThreshold = Math.max(2, options.missingFailThreshold ?? 4);
    const unreachableFailThreshold = Math.max(3, options.unreachableFailThreshold ?? 20);
    const missingGraceMs = Math.max(0, options.missingGraceMs ?? 4000);
    const submittedAt = Date.now();
    const deadline = submittedAt + timeoutMs;
    const wsTicket =
      this.wsTicketUrl && !options.signal?.aborted
        ? await this.fetchWsTicket().catch(() => null)
        : null;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let polling = false;
      let seenActive = false;
      let consecutiveMissing = 0;
      let consecutiveUnknown = 0;
      let lastUnknownReason = '';
      let ws: WsLike | null = null;
      let pollTimer: NodeJS.Timeout | null = null;
      let closeCheckTimer: NodeJS.Timeout | null = null;
      let timeoutTimer: NodeJS.Timeout | null = null;

      const cleanup = (): void => {
        if (pollTimer) clearInterval(pollTimer);
        if (closeCheckTimer) clearTimeout(closeCheckTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (options.signal) {
          options.signal.removeEventListener('abort', onAbort);
        }
        try {
          ws?.close();
        } catch {
          // ignore
        }
        ws = null;
      };

      const finish = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const readDiagnosticSafe = async (): Promise<string | null> => {
        if (!options.getCrashDiagnostic) return null;
        try {
          return await options.getCrashDiagnostic();
        } catch {
          return null;
        }
      };

      const onAbort = (): void => {
        void this.cancelPrompt(promptId);
        fail(new Error('已取消生成任务'));
      };

      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      options.signal?.addEventListener('abort', onAbort, { once: true });

      timeoutTimer = setTimeout(() => {
        fail(new Error(`ComfyUI 执行超时 (${Math.round(timeoutMs / 1000)}s)`));
      }, timeoutMs);
      timeoutTimer.unref?.();

      const pollState = async (): Promise<void> => {
        if (settled || polling) return;
        polling = true;
        try {
          const state = await this.readPromptState(promptId);
          if (settled) return;

          if (state.state === 'completed') {
            finish();
            return;
          }
          if (state.state === 'error') {
            const detail = extractComfyStatusErrorMessage(state.error);
            fail(
              new Error(
                detail ?? 'ComfyUI 执行失败（节点报错或任务被中断，请检查算力节点日志）'
              )
            );
            return;
          }
          if (state.state === 'queued' || state.state === 'running') {
            seenActive = true;
            consecutiveMissing = 0;
            consecutiveUnknown = 0;
            return;
          }
          if (state.state === 'missing') {
            consecutiveUnknown = 0;
            if (seenActive || Date.now() - submittedAt >= missingGraceMs) {
              consecutiveMissing += 1;
              if (consecutiveMissing >= missingFailThreshold) {
                const diag = await readDiagnosticSafe();
                fail(
                  new Error(
                    diag
                      ? `ComfyUI 任务已丢失（${diag}）`
                      : 'ComfyUI 后端进程疑似崩溃或已重启，当前任务已从队列与历史记录中丢失（请检查算力节点内存与日志）'
                  )
                );
                return;
              }
            }
          } else if (state.state === 'unknown') {
            consecutiveMissing = 0;
            consecutiveUnknown += 1;
            lastUnknownReason = state.reason;
            if (consecutiveUnknown >= unreachableFailThreshold) {
              const diag = await readDiagnosticSafe();
              fail(
                new Error(
                  diag
                    ? `ComfyUI 算力节点连接中断（${diag}）`
                    : `ComfyUI 算力节点持续无响应（${lastUnknownReason}），后端进程可能已崩溃`
                )
              );
              return;
            }
          }

          if (!settled && Date.now() >= deadline) {
            fail(new Error('等待 ComfyUI 产物超时'));
          }
        } finally {
          polling = false;
        }
      };

      pollTimer = setInterval(() => void pollState(), pollIntervalMs);
      void pollState();

      const WsConstructor = (globalThis as unknown as { WebSocket?: WsCtor }).WebSocket;
      if (WsConstructor) {
        try {
          const ticketSuffix = wsTicket ? `&ticket=${encodeURIComponent(wsTicket)}` : '';
          const wsUrl = `${this.baseUrl.replace(/^http/, 'ws')}/ws?clientId=${encodeURIComponent(options.clientId)}${ticketSuffix}`;
          ws = new WsConstructor(wsUrl);
          ws.onmessage = (ev) => {
            if (settled || typeof ev.data !== 'string') return;
            try {
              const msg = JSON.parse(ev.data) as {
                type?: string;
                data?: {
                  prompt_id?: string;
                  value?: number;
                  max?: number;
                  node?: string | null;
                  exception_message?: string;
                };
              };
              const d = msg.data;
              if (d?.prompt_id && d.prompt_id !== promptId) return;
              if (msg.type === 'progress' && typeof d?.value === 'number' && typeof d?.max === 'number') {
                seenActive = true;
                consecutiveMissing = 0;
                consecutiveUnknown = 0;
                options.onProgress?.(d.value, d.max);
              } else if (msg.type === 'execution_error') {
                fail(
                  new Error(
                    d?.exception_message
                      ? `ComfyUI 节点报错: ${d.exception_message}`
                      : 'ComfyUI 执行异常'
                  )
                );
              } else if (msg.type === 'executing' && d?.prompt_id === promptId && d.node === null) {
                finish();
              }
            } catch {
              // ignore non-JSON frames
            }
          };
          ws.onerror = () => {
            // Polling fallback remains active
          };
          ws.onclose = () => {
            if (settled) return;
            // Probe immediately after WS drops so backend crashes are surfaced quickly
            if (closeCheckTimer) clearTimeout(closeCheckTimer);
            closeCheckTimer = setTimeout(() => {
              void pollState();
            }, 800);
            closeCheckTimer.unref?.();
          };
        } catch {
          ws = null;
        }
      }
    });

    // Fetch final outputs from /history/:promptId
    for (let attempt = 0; attempt < 10; attempt++) {
      const res = await this.request(`/history/${encodeURIComponent(promptId)}`, {
        method: 'GET',
      });
      if (res.ok) {
        const data = (await res.json()) as Record<
          string,
          { outputs?: Record<string, unknown> }
        >;
        const outputs = data[promptId]?.outputs;
        if (outputs && Object.keys(outputs).length > 0) {
          return outputs;
        }
      }
      await new Promise((r) => setTimeout(r, 800));
    }

    throw new Error('ComfyUI 已完成但未返回输出产物');
  }

  /**
   * Downloads a generated file from ComfyUI `/view` with retries.
   */
  async downloadOutput(file: ComfyOutputFile, signal?: AbortSignal): Promise<Buffer> {
    const query = new URLSearchParams({
      filename: file.filename,
      subfolder: file.subfolder ?? '',
      type: file.type ?? 'output',
    });
    const maxAttempts = 3;
    let lastErr: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) {
        throw new Error('已取消生成任务');
      }
      try {
        const res = await this.request(`/view?${query.toString()}`, { method: 'GET' }, 300_000);
        if (!res.ok) {
          throw new Error(`下载产物失败 (HTTP ${res.status})`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length === 0) {
          throw new Error('下载的产物文件为空');
        }
        return buf;
      } catch (err) {
        lastErr = err;
        if (attempt < maxAttempts && !signal?.aborted) {
          await new Promise((r) => setTimeout(r, attempt * 1500));
        }
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}

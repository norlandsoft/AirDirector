import type { ChannelProbeStatus, TelaMode } from '@airdirector/shared';

export interface TelaAdapterOptions {
  mode: TelaMode;
  comfyUrl: string;
  telaUrl?: string;
  authToken?: string;
}

/**
 * Dual-mode Tela inference engine adapter:
 * - Mode A (`embedded`): runs via ComfyUI Tela nodes on :6006 (zero extra port).
 * - Mode B (`standalone`): runs as a dedicated service on :6009 with VRAM mutex.
 */
export class TelaEngineAdapter {
  constructor(private readonly options: TelaAdapterOptions) {}

  get mode(): TelaMode {
    return this.options.mode;
  }

  async probe(): Promise<ChannelProbeStatus> {
    if (this.options.mode === 'embedded') {
      return {
        reachable: true,
        statusCode: null,
        latencyMs: 0,
        message: 'Embedded mode (shares ComfyUI :6006 queue)',
      };
    }

    if (!this.options.telaUrl) {
      return {
        reachable: false,
        statusCode: null,
        latencyMs: null,
        message: 'Tela standalone URL not configured',
      };
    }

    const url = `${this.options.telaUrl.replace(/\/+$/, '')}/health`;
    const headers: Record<string, string> = {};
    if (this.options.authToken) {
      headers.Authorization = `Bearer ${this.options.authToken}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const started = Date.now();
    try {
      const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
      const latencyMs = Date.now() - started;
      const reachable = res.ok || res.status === 401 || res.status === 403;
      return {
        reachable,
        statusCode: res.status,
        latencyMs,
        message: res.ok
          ? `Tela online (HTTP ${res.status})`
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
    } finally {
      clearTimeout(timer);
    }
  }
}

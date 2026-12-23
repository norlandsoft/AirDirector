import type { ChannelProbeStatus, TelaMode } from '@airdirector/shared';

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

/**
 * Dual-mode Tela inference engine adapter:
 * - Mode A (`embedded`): runs via ComfyUI Tela nodes on :6006 (zero extra port).
 * - Mode B (`standalone`): runs as a dedicated local service on :6009, relayed through
 *   Agent (`/api/proxy/tela/...`) when no dedicated public port is exposed.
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

    const headers: Record<string, string> = {};
    if (this.options.authToken) {
      headers.Authorization = `Bearer ${this.options.authToken}`;
    }

    const viaAgent = !this.options.telaUrl && Boolean(this.options.agentUrl);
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
    } finally {
      clearTimeout(timer);
    }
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
    return this.probeStandalone();
  }
}

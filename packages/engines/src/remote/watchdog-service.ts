import type { WorkstationServiceStatus } from '@airdirector/shared';

export interface WatchdogDeps {
  getServiceStatus: () => WorkstationServiceStatus;
  probeComfy: () => Promise<boolean>;
  getQueueActiveCount: () => Promise<number>;
  isAgentReachable: () => Promise<boolean>;
  startService: () => Promise<boolean>;
  nowMs?: () => number;
}

export interface WatchdogTickResult {
  action: 'skipped_not_running' | 'healthy' | 'busy_queue_saved' | 'cooldown' | 'failure_recorded' | 'restarted';
  failCount: number;
}

export const WATCHDOG_INTERVAL_MS = 40_000;
export const WATCHDOG_FAIL_THRESHOLD = 2;
export const WATCHDOG_COOLDOWN_MS = 180_000;

/**
 * Crash self-healing watchdog matching docs/ENGINE_DESIGN.md §6.2:
 * - Only guards instances where `service_status === 'running'`.
 * - On probe timeout/failure, checks `/queue`; if non-empty, resets fail count
 *   and NEVER kills/restarts a heavy-load video generation job.
 * - Restarts via Agent :6008 only after 2 consecutive failures + 180s cooldown.
 */
export class ComfyWatchdogService {
  private failCount = 0;
  private lastRestartAtMs = 0;

  constructor(private readonly deps: WatchdogDeps) {}

  get currentFailCount(): number {
    return this.failCount;
  }

  async tick(): Promise<WatchdogTickResult> {
    if (this.deps.getServiceStatus() !== 'running') {
      this.failCount = 0;
      return { action: 'skipped_not_running', failCount: 0 };
    }

    const healthy = await this.deps.probeComfy();
    if (healthy) {
      this.failCount = 0;
      return { action: 'healthy', failCount: 0 };
    }

    // Anti-false-kill: if ComfyUI queue is non-empty, treat timeout as heavy sampling.
    const activeJobs = await this.deps.getQueueActiveCount();
    if (activeJobs > 0) {
      this.failCount = 0;
      return { action: 'busy_queue_saved', failCount: 0 };
    }

    this.failCount += 1;
    if (this.failCount < WATCHDOG_FAIL_THRESHOLD) {
      return { action: 'failure_recorded', failCount: this.failCount };
    }

    const now = (this.deps.nowMs ?? Date.now)();
    if (this.lastRestartAtMs > 0 && now - this.lastRestartAtMs < WATCHDOG_COOLDOWN_MS) {
      return { action: 'cooldown', failCount: this.failCount };
    }

    const agentOk = await this.deps.isAgentReachable();
    if (!agentOk) {
      return { action: 'failure_recorded', failCount: this.failCount };
    }

    const restarted = await this.deps.startService();
    if (restarted) {
      this.lastRestartAtMs = now;
      this.failCount = 0;
      return { action: 'restarted', failCount: 0 };
    }

    return { action: 'failure_recorded', failCount: this.failCount };
  }
}

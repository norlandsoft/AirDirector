import type { TaskKind, TaskPriority, TaskProgress, TaskStatus } from '@airdirector/shared';

export interface RegisterTaskInput {
  taskId: string;
  kind: TaskKind;
  projectId: string | null;
  shotId?: string;
  scope?: 'global' | 'project';
  workstationId?: string;
  priority?: TaskPriority;
  label: string;
  percent?: number;
  status?: TaskStatus;
  message?: string;
}

export interface UpdateTaskPatch {
  label?: string;
  percent?: number;
  step?: number;
  maxSteps?: number;
  status?: TaskStatus;
  message?: string;
  error?: string;
  resultSummary?: string;
}

export type TaskCancelHandler = () => void | boolean | Promise<void | boolean>;

const TERMINAL_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'completed',
  'failed',
  'cancelled',
]);

/**
 * Process-wide authoritative registry for all asynchronous background tasks
 * (video shooting, asset image generation, agent CLI runs, workstation sync).
 * Keeps active tasks + bounded recent history so renderer views can unmount/remount
 * freely without losing live progress or cancellation handles.
 */
export class GlobalTaskRegistry {
  private readonly tasks = new Map<string, TaskProgress>();
  private readonly cancelHandlers = new Map<string, TaskCancelHandler>();
  private readonly listeners = new Set<(task: TaskProgress) => void>();
  private readonly maxFinishedHistory: number;

  constructor(options?: { maxFinishedHistory?: number }) {
    this.maxFinishedHistory = Math.max(5, options?.maxFinishedHistory ?? 30);
  }

  subscribe(listener: (task: TaskProgress) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(task: TaskProgress): void {
    const snapshot = { ...task };
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  register(input: RegisterTaskInput, onCancel?: TaskCancelHandler): TaskProgress {
    const now = new Date().toISOString();
    const status: TaskStatus = input.status ?? 'queued';
    const record: TaskProgress = {
      taskId: input.taskId,
      kind: input.kind,
      projectId: input.projectId,
      shotId: input.shotId,
      scope: input.scope,
      workstationId: input.workstationId,
      priority: input.priority ?? 'interactive',
      label: input.label,
      percent: Math.max(0, Math.min(100, Math.round(input.percent ?? 0))),
      status,
      message: input.message,
      createdAt: now,
      updatedAt: now,
      ...(TERMINAL_STATUSES.has(status) ? { finishedAt: now } : {}),
    };
    this.tasks.set(record.taskId, record);
    if (onCancel && !TERMINAL_STATUSES.has(status)) {
      this.cancelHandlers.set(record.taskId, onCancel);
    }
    this.emit(record);
    return { ...record };
  }

  update(taskId: string, patch: UpdateTaskPatch): TaskProgress | null {
    const existing = this.tasks.get(taskId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextStatus = patch.status ?? existing.status;
    const isTerminal = TERMINAL_STATUSES.has(nextStatus);

    const updated: TaskProgress = {
      ...existing,
      ...(patch.label !== undefined ? { label: patch.label } : {}),
      ...(patch.percent !== undefined
        ? { percent: Math.max(0, Math.min(100, Math.round(patch.percent))) }
        : {}),
      ...(patch.step !== undefined ? { step: patch.step } : {}),
      ...(patch.maxSteps !== undefined ? { maxSteps: patch.maxSteps } : {}),
      status: nextStatus,
      ...(patch.message !== undefined ? { message: patch.message } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      ...(patch.resultSummary !== undefined ? { resultSummary: patch.resultSummary } : {}),
      updatedAt: now,
      ...(isTerminal && !existing.finishedAt ? { finishedAt: now } : {}),
    };

    this.tasks.set(taskId, updated);
    if (isTerminal) {
      this.cancelHandlers.delete(taskId);
      this.pruneFinished();
    }
    this.emit(updated);
    return { ...updated };
  }

  async cancel(taskId: string): Promise<boolean> {
    const existing = this.tasks.get(taskId);
    if (!existing || TERMINAL_STATUSES.has(existing.status)) {
      return false;
    }
    const handler = this.cancelHandlers.get(taskId);
    if (!handler) {
      return false;
    }
    this.cancelHandlers.delete(taskId);
    try {
      await handler();
    } catch {
      // Handler error still marks cancellation attempted
    }
    const latest = this.tasks.get(taskId);
    if (latest && !TERMINAL_STATUSES.has(latest.status)) {
      this.update(taskId, {
        status: 'cancelled',
        message: '正在取消任务…',
      });
    }
    return true;
  }

  get(taskId: string): TaskProgress | null {
    const t = this.tasks.get(taskId);
    return t ? { ...t } : null;
  }

  list(): TaskProgress[] {
    const active: TaskProgress[] = [];
    const finished: TaskProgress[] = [];
    for (const task of this.tasks.values()) {
      if (TERMINAL_STATUSES.has(task.status)) {
        finished.push({ ...task });
      } else {
        active.push({ ...task });
      }
    }
    active.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    finished.sort((a, b) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt));
    return [...active, ...finished];
  }

  clearFinished(): TaskProgress[] {
    for (const [id, task] of this.tasks.entries()) {
      if (TERMINAL_STATUSES.has(task.status)) {
        this.tasks.delete(id);
        this.cancelHandlers.delete(id);
      }
    }
    return this.list();
  }

  private pruneFinished(): void {
    const finished = Array.from(this.tasks.values())
      .filter((t) => TERMINAL_STATUSES.has(t.status))
      .sort((a, b) => (b.finishedAt ?? b.updatedAt).localeCompare(a.finishedAt ?? a.updatedAt));
    for (const stale of finished.slice(this.maxFinishedHistory)) {
      this.tasks.delete(stale.taskId);
    }
  }
}

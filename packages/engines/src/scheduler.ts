import type { TaskPriority, TaskProgress } from '@airdirector/shared';

const PRIORITY_RANK: Record<TaskPriority, number> = {
  interactive: 0,
  export: 1,
  mediaPrep: 2,
  maintenance: 3,
};

export interface ScheduledTaskInput {
  id: string;
  projectId: string | null;
  priority: TaskPriority;
  label: string;
  run: (signal: AbortSignal, report: (percent: number, message?: string) => void) => Promise<void>;
}

interface InternalTask extends ScheduledTaskInput {
  controller: AbortController;
}

/**
 * Four-tier priority async task queue with AbortController cancellation
 * and real-time progress notifications.
 */
export class TaskScheduler {
  private readonly queue: InternalTask[] = [];
  private readonly active = new Map<string, InternalTask>();
  private readonly listeners = new Set<(progress: TaskProgress) => void>();

  constructor(private readonly maxConcurrency = 2) {}

  subscribe(listener: (progress: TaskProgress) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  enqueue(input: ScheduledTaskInput): void {
    const task: InternalTask = { ...input, controller: new AbortController() };
    this.queue.push(task);
    this.queue.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    this.emit(task, 'queued', 0);
    this.pump();
  }

  cancel(taskId: string): boolean {
    const queuedIdx = this.queue.findIndex((t) => t.id === taskId);
    if (queuedIdx >= 0) {
      const [removed] = this.queue.splice(queuedIdx, 1);
      if (removed) {
        this.emit(removed, 'cancelled', 0, 'Cancelled before start.');
      }
      return true;
    }

    const running = this.active.get(taskId);
    if (running) {
      running.controller.abort();
      return true;
    }
    return false;
  }

  cancelByProject(projectId: string): number {
    let count = 0;
    const ids = [
      ...this.queue.filter((t) => t.projectId === projectId).map((t) => t.id),
      ...[...this.active.values()].filter((t) => t.projectId === projectId).map((t) => t.id),
    ];
    for (const id of ids) {
      if (this.cancel(id)) count += 1;
    }
    return count;
  }

  private pump(): void {
    while (this.active.size < this.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.active.set(task.id, task);
      this.emit(task, 'running', 0);

      void task
        .run(task.controller.signal, (percent, message) => {
          this.emit(task, 'running', percent, message);
        })
        .then(() => {
          if (task.controller.signal.aborted) {
            this.emit(task, 'cancelled', 0, 'Task cancelled.');
          } else {
            this.emit(task, 'completed', 100);
          }
        })
        .catch((err: unknown) => {
          if (task.controller.signal.aborted) {
            this.emit(task, 'cancelled', 0, 'Task cancelled.');
          } else {
            const msg = err instanceof Error ? err.message : String(err);
            this.emit(task, 'failed', 0, msg);
          }
        })
        .finally(() => {
          this.active.delete(task.id);
          this.pump();
        });
    }
  }

  private emit(
    task: InternalTask,
    status: TaskProgress['status'],
    percent: number,
    message?: string
  ): void {
    const now = new Date().toISOString();
    const payload: TaskProgress = {
      taskId: task.id,
      kind: 'other',
      projectId: task.projectId,
      priority: task.priority,
      label: task.label,
      percent: Math.max(0, Math.min(100, percent)),
      status,
      message,
      createdAt: now,
      updatedAt: now,
    };
    for (const listener of this.listeners) {
      listener(payload);
    }
  }
}

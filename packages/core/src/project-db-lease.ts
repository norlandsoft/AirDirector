import path from 'node:path';
import { ProjectDB } from './database.js';

/**
 * Coordinates the currently active `ProjectDB` with long-running background tasks
 * that may finish after the user closes or switches projects:
 * - When `(projectId, projectRoot)` still matches the active project, leases the
 *   active `ProjectDB` with reference counting so `closeActive()` waits for any
 *   in-flight callbacks to finish before closing and checkpointing WAL.
 * - When the project was closed or switched away, opens a detached `ProjectDB`
 *   for `projectRoot/project.db` (serialized per project root), executes `fn`,
 *   and cleanly runs `closeSafely()` (`PRAGMA wal_checkpoint(TRUNCATE)`).
 */
export class ProjectDbCoordinator {
  private activeProjectId: string | null = null;
  private activeProjectRoot: string | null = null;
  private activeDb: ProjectDB | null = null;
  private readonly inFlightByDb = new Map<ProjectDB, number>();
  private readonly drainWaitersByDb = new Map<ProjectDB, Array<() => void>>();
  private readonly detachedQueueByRoot = new Map<string, Promise<unknown>>();

  get id(): string | null {
    return this.activeProjectId;
  }

  get root(): string | null {
    return this.activeProjectRoot;
  }

  get db(): ProjectDB | null {
    return this.activeDb;
  }

  async openActive(projectId: string, projectRoot: string): Promise<ProjectDB> {
    await this.closeActive();
    const db = new ProjectDB(path.join(projectRoot, 'project.db'));
    this.activeProjectId = projectId;
    this.activeProjectRoot = projectRoot;
    this.activeDb = db;
    return db;
  }

  async closeActive(): Promise<void> {
    const dbToClose = this.activeDb;
    this.activeDb = null;
    this.activeProjectId = null;
    this.activeProjectRoot = null;
    if (!dbToClose) return;

    const activeUsers = this.inFlightByDb.get(dbToClose) ?? 0;
    if (activeUsers > 0) {
      await new Promise<void>((resolve) => {
        const list = this.drainWaitersByDb.get(dbToClose) ?? [];
        list.push(resolve);
        this.drainWaitersByDb.set(dbToClose, list);
      });
    }
    await dbToClose.closeSafely();
  }

  async withProjectDb<T>(
    projectId: string,
    projectRoot: string,
    fn: (db: ProjectDB) => T | Promise<T>
  ): Promise<T> {
    if (this.activeDb && this.activeProjectId === projectId) {
      const leased = this.activeDb;
      this.inFlightByDb.set(leased, (this.inFlightByDb.get(leased) ?? 0) + 1);
      try {
        return await fn(leased);
      } finally {
        const nextCount = (this.inFlightByDb.get(leased) ?? 1) - 1;
        if (nextCount <= 0) {
          this.inFlightByDb.delete(leased);
          const waiters = this.drainWaitersByDb.get(leased);
          if (waiters) {
            this.drainWaitersByDb.delete(leased);
            for (const resolve of waiters) resolve();
          }
        } else {
          this.inFlightByDb.set(leased, nextCount);
        }
      }
    }

    const normalizedRoot = path.resolve(projectRoot);
    const prev = this.detachedQueueByRoot.get(normalizedRoot) ?? Promise.resolve();
    const run = prev.then(
      () => this.runDetached(normalizedRoot, fn),
      () => this.runDetached(normalizedRoot, fn)
    );
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    this.detachedQueueByRoot.set(normalizedRoot, tail);
    void tail.finally(() => {
      if (this.detachedQueueByRoot.get(normalizedRoot) === tail) {
        this.detachedQueueByRoot.delete(normalizedRoot);
      }
    });
    return run;
  }

  private async runDetached<T>(
    projectRoot: string,
    fn: (db: ProjectDB) => T | Promise<T>
  ): Promise<T> {
    const tempDb = new ProjectDB(path.join(projectRoot, 'project.db'));
    try {
      return await fn(tempDb);
    } finally {
      await tempDb.closeSafely();
    }
  }
}

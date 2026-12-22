import { TaskScheduler, createDefaultEngineRegistry } from '@airdirector/engines';

/**
 * Isolated backend worker entry (Electron Utility Process host).
 * Hosts background task scheduling, engine adapters, and serialized SQLite access
 * without blocking the Main or Renderer processes.
 */
export const workerScheduler = new TaskScheduler(2);
export const workerEngines = createDefaultEngineRegistry();

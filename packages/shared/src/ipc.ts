import type {
  BudgetSummary,
  CreateProjectInput,
  EngineHealthStatus,
  TaskProgress,
} from './engine.js';
import type { ChapterRecord, ProjectSummary, ShotRecord } from './project.js';
import type {
  DisplaySettings,
  WorkstationInput,
  WorkstationRecord,
  WorkstationTestResult,
} from './settings.js';

export const IPC_CHANNELS = {
  APP_LIST_PROJECTS: 'app:listProjects',
  APP_GET_ACTIVE_PROJECT: 'app:getActiveProject',
  PROJECT_CREATE: 'project:create',
  PROJECT_OPEN: 'project:open',
  PROJECT_CLOSE: 'project:close',
  CHAPTER_LIST: 'chapter:list',
  CHAPTER_CREATE: 'chapter:create',
  SHOT_LIST_BY_CHAPTER: 'shot:listByChapter',
  BUDGET_GET_SUMMARY: 'budget:getSummary',
  ENGINE_HEALTH_STREAM: 'engine:healthStream',
  TASKS_SUBSCRIBE: 'tasks:subscribe',
  TASKS_CANCEL: 'tasks:cancel',
  PROJECT_MUTATED: 'project:mutated',
  DB_WAL_CHECKPOINT: 'db:walCheckpoint',
  DIALOG_SELECT_DIRECTORY: 'dialog:selectDirectory',
  SETTINGS_GET_DISPLAY: 'settings:getDisplay',
  SETTINGS_SET_DISPLAY: 'settings:setDisplay',
  WORKSTATION_LIST: 'workstation:list',
  WORKSTATION_UPSERT: 'workstation:upsert',
  WORKSTATION_DELETE: 'workstation:delete',
  WORKSTATION_TEST: 'workstation:testConnection',
} as const;

export interface AirDirectorBridgeApi {
  listProjects(): Promise<ProjectSummary[]>;
  getActiveProject(): Promise<ProjectSummary | null>;
  createProject(input: CreateProjectInput): Promise<ProjectSummary>;
  openProject(projectId: string): Promise<ProjectSummary>;
  closeProject(): Promise<void>;
  listChapters(): Promise<ChapterRecord[]>;
  createChapter(code: string, title: string): Promise<ChapterRecord>;
  listShotsByChapter(chapterId: string): Promise<ShotRecord[]>;
  getBudgetSummary(): Promise<BudgetSummary | null>;
  cancelTask(taskId: string): Promise<boolean>;
  walCheckpoint(): Promise<void>;
  selectDirectory(): Promise<string | null>;
  getDisplaySettings(): Promise<DisplaySettings>;
  setDisplaySettings(patch: Partial<DisplaySettings>): Promise<DisplaySettings>;
  listWorkstations(): Promise<WorkstationRecord[]>;
  upsertWorkstation(input: WorkstationInput): Promise<WorkstationRecord>;
  deleteWorkstation(id: string): Promise<void>;
  testWorkstation(id: string): Promise<WorkstationTestResult>;
  onEngineHealth(cb: (statuses: EngineHealthStatus[]) => void): () => void;
  onTaskProgress(cb: (task: TaskProgress) => void): () => void;
  onProjectMutated(cb: (projectId: string) => void): () => void;
}

declare global {
  interface Window {
    airDirector: AirDirectorBridgeApi;
  }
}

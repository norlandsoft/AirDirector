import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type AirDirectorBridgeApi,
  type EngineHealthStatus,
  type TaskProgress,
} from '@airdirector/shared';

const api: AirDirectorBridgeApi = {
  listProjects: () => ipcRenderer.invoke(IPC_CHANNELS.APP_LIST_PROJECTS),
  getActiveProject: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_ACTIVE_PROJECT),
  getDefaultProjectsDir: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_DEFAULT_PROJECTS_DIR),
  createProject: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_CREATE, input),
  openProject: (projectId) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_OPEN, projectId),
  closeProject: () => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_CLOSE),
  listChapters: () => ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_LIST),
  createChapter: (code, title) => ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_CREATE, code, title),
  listShotsByChapter: (chapterId) =>
    ipcRenderer.invoke(IPC_CHANNELS.SHOT_LIST_BY_CHAPTER, chapterId),
  getBudgetSummary: () => ipcRenderer.invoke(IPC_CHANNELS.BUDGET_GET_SUMMARY),
  cancelTask: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_CANCEL, taskId),
  walCheckpoint: () => ipcRenderer.invoke(IPC_CHANNELS.DB_WAL_CHECKPOINT),
  selectDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_DIRECTORY),
  getDisplaySettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_DISPLAY),
  setDisplaySettings: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SET_DISPLAY, patch),
  listWorkstations: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_LIST),
  upsertWorkstation: (input) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_UPSERT, input),
  deleteWorkstation: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_DELETE, id),
  testWorkstation: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_TEST, id),
  workstationServiceAction: (id, action) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_SERVICE_ACTION, id, action),
  getWorkstationTelemetry: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_GET_TELEMETRY, id),
  getWorkstationLogs: (id, tail) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_GET_LOGS, id, tail),
  getWorkstationAgentStatus: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_AGENT_STATUS, id),
  updateWorkstationAgent: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_UPDATE_AGENT, id),
  rollbackWorkstationAgent: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_ROLLBACK_AGENT, id),
  getWorkspaceConfig: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GET_CONFIG),
  setWorkspaceDir: (input) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_SET_DIR, input),
  resetWorkspaceDir: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_RESET_DEFAULT),
  openWorkspacePath: (subdir) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_OPEN_PATH, subdir),
  onEngineHealth: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, statuses: EngineHealthStatus[]) => cb(statuses);
    ipcRenderer.on(IPC_CHANNELS.ENGINE_HEALTH_STREAM, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.ENGINE_HEALTH_STREAM, listener);
  },
  onTaskProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, task: TaskProgress) => cb(task);
    ipcRenderer.on(IPC_CHANNELS.TASKS_SUBSCRIBE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TASKS_SUBSCRIBE, listener);
  },
  onProjectMutated: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, projectId: string) => cb(projectId);
    ipcRenderer.on(IPC_CHANNELS.PROJECT_MUTATED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PROJECT_MUTATED, listener);
  },
};

contextBridge.exposeInMainWorld('airDirector', api);

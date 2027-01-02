import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type AirDirectorBridgeApi,
  type AssetGenerationProgress,
  type BatchShootProgress,
  type DeliverExportProgress,
  type EngineHealthStatus,
  type ShootGenerationProgress,
  type TaskProgress,
  type WorkstationProvisionProgress,
} from '@airdirector/shared';

const api: AirDirectorBridgeApi = {
  getAppVersionInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_VERSION_INFO),
  listProjects: () => ipcRenderer.invoke(IPC_CHANNELS.APP_LIST_PROJECTS),
  getActiveProject: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_ACTIVE_PROJECT),
  getDefaultProjectsDir: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_DEFAULT_PROJECTS_DIR),
  createProject: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_CREATE, input),
  openProject: (projectId) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_OPEN, projectId),
  closeProject: () => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_CLOSE),
  listChapters: () => ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_LIST),
  createChapter: (code, title) => ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_CREATE, code, title),
  deleteChapter: (chapterId) => ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_DELETE, chapterId),
  reorderChapters: (orderedIds) => ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_REORDER, orderedIds),
  updateChapterContinuity: (chapterId, continuityNote) =>
    ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_UPDATE_CONTINUITY, chapterId, continuityNote),
  updateChapterStoryline: (chapterId, storyline) =>
    ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_UPDATE_STORYLINE, chapterId, storyline),
  updateChapterAnchorPack: (chapterId, anchorPack) =>
    ipcRenderer.invoke(IPC_CHANNELS.CHAPTER_UPDATE_ANCHOR_PACK, chapterId, anchorPack),
  runSceneBlenderMultiCam: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORYLINE_RUN_BLENDER_MULTICAM, input),
  generateShotFrame: (input) => ipcRenderer.invoke(IPC_CHANNELS.FRAMES_GENERATE, input),
  listShotFramesByShot: (chapterId, shotId) =>
    ipcRenderer.invoke(IPC_CHANNELS.FRAMES_LIST_BY_SHOT, chapterId, shotId),
  listShotFramesByChapter: (chapterId) =>
    ipcRenderer.invoke(IPC_CHANNELS.FRAMES_LIST_BY_CHAPTER, chapterId),
  deleteShotFrame: (frameId, deleteFile) =>
    ipcRenderer.invoke(IPC_CHANNELS.FRAMES_DELETE, frameId, deleteFile),
  runShotFrameQa: (shotId) => ipcRenderer.invoke(IPC_CHANNELS.FRAMES_RUN_QA, shotId),
  saveStorylineSketchPng: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORYLINE_SAVE_SKETCH_PNG, input),
  saveStorylineBlenderScript: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORYLINE_SAVE_BLENDER_SCRIPT, input),
  readStorylineTextAsset: (relPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORYLINE_READ_TEXT_ASSET, relPath),
  listShotsByChapter: (chapterId) =>
    ipcRenderer.invoke(IPC_CHANNELS.SHOT_LIST_BY_CHAPTER, chapterId),
  listAllShots: () => ipcRenderer.invoke(IPC_CHANNELS.SHOT_LIST_ALL),
  createShot: (input) => ipcRenderer.invoke(IPC_CHANNELS.SHOT_CREATE, input),
  deleteShot: (shotId) => ipcRenderer.invoke(IPC_CHANNELS.SHOT_DELETE, shotId),
  updateShotBrief: (shotId, patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.SHOT_UPDATE_BRIEF, shotId, patch),
  reorderShots: (chapterId, orderedShotIds) =>
    ipcRenderer.invoke(IPC_CHANNELS.SHOT_REORDER, chapterId, orderedShotIds),
  listTakesByShot: (shotId) => ipcRenderer.invoke(IPC_CHANNELS.TAKE_LIST_BY_SHOT, shotId),
  approveTake: (shotId, takeId) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAKE_APPROVE, shotId, takeId),
  rejectShotTake: (shotId, takeId) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAKE_REJECT, shotId, takeId),
  deleteTake: (shotId, takeId) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAKE_DELETE, shotId, takeId),
  downloadTake: (shotId, takeId) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAKE_DOWNLOAD, shotId, takeId),
  generateShotVideo: (input) => ipcRenderer.invoke(IPC_CHANNELS.SHOOT_GENERATE_SHOT, input),
  cancelShotGeneration: (jobId) =>
    ipcRenderer.invoke(IPC_CHANNELS.SHOOT_CANCEL_GENERATION, jobId),
  onShootGenerationProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, progress: ShootGenerationProgress) =>
      cb(progress);
    ipcRenderer.on(IPC_CHANNELS.SHOOT_GENERATION_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.SHOOT_GENERATION_PROGRESS, listener);
  },
  startBatchShoot: (input) => ipcRenderer.invoke(IPC_CHANNELS.SHOOT_BATCH_START, input),
  cancelBatchShoot: (batchId) => ipcRenderer.invoke(IPC_CHANNELS.SHOOT_BATCH_CANCEL, batchId),
  getBatchShootStatus: () => ipcRenderer.invoke(IPC_CHANNELS.SHOOT_BATCH_STATUS),
  onBatchShootProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, progress: BatchShootProgress) =>
      cb(progress);
    ipcRenderer.on(IPC_CHANNELS.SHOOT_BATCH_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.SHOOT_BATCH_PROGRESS, listener);
  },
  buildAssetRefmod: (input) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_BUILD_REFMOD, input),
  retryTask: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_RETRY, taskId),
  getEditTimeline: () => ipcRenderer.invoke(IPC_CHANNELS.EDIT_TIMELINE_GET),
  saveEditTimeline: (doc) => ipcRenderer.invoke(IPC_CHANNELS.EDIT_TIMELINE_SAVE, doc),
  autoColorMatchClip: (input) => ipcRenderer.invoke(IPC_CHANNELS.EDIT_AUTO_COLOR_MATCH, input),
  generateVoiceClone: (input) => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_GENERATE_VOICE_CLONE, input),
  extractAudioWaveform: (input) => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_EXTRACT_WAVEFORM, input),
  getDeliverPreflight: (profileId) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELIVER_PREFLIGHT, profileId),
  startDeliverExport: (input) => ipcRenderer.invoke(IPC_CHANNELS.DELIVER_EXPORT, input),
  startBatchAspectExport: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELIVER_BATCH_ASPECT_EXPORT, input),
  upscaleApprovedTakes4k: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELIVER_UPSCALE_TAKES_4K, input),
  promoteMasterToLibrary: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELIVER_PROMOTE_TO_LIBRARY, input),
  cancelDeliverExport: (jobId) => ipcRenderer.invoke(IPC_CHANNELS.DELIVER_CANCEL_EXPORT, jobId),
  onDeliverExportProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, progress: DeliverExportProgress) =>
      cb(progress);
    ipcRenderer.on(IPC_CHANNELS.DELIVER_EXPORT_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.DELIVER_EXPORT_PROGRESS, listener);
  },
  revealDeliverExport: (relPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELIVER_REVEAL_EXPORT, relPath),
  buildMediaProxies: (input) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_BUILD_PROXIES, input),
  probeLocalAsr: () => ipcRenderer.invoke(IPC_CHANNELS.ASR_PROBE),
  transcribeAudioAsr: (input) => ipcRenderer.invoke(IPC_CHANNELS.ASR_TRANSCRIBE_AUDIO, input),
  importSrtAsr: (input) => ipcRenderer.invoke(IPC_CHANNELS.ASR_IMPORT_SRT, input),
  listAsrSegments: () => ipcRenderer.invoke(IPC_CHANNELS.ASR_LIST_SEGMENTS),
  getSystemReadiness: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_GET_READINESS),
  planSmartArchive: (options) => ipcRenderer.invoke(IPC_CHANNELS.ARCHIVE_PLAN, options),
  executeSmartArchive: (options) => ipcRenderer.invoke(IPC_CHANNELS.ARCHIVE_EXECUTE, options),
  updateBudgetLimits: (input) => ipcRenderer.invoke(IPC_CHANNELS.BUDGET_UPDATE_LIMITS, input),
  getProjectScript: () => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_GET),
  saveProjectScript: (doc) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_SAVE, doc),
  getScriptIndex: () => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_GET_INDEX),
  saveScriptIndex: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_SAVE_INDEX, patch),
  readScriptUnit: (unitId) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_READ_UNIT, unitId),
  readScriptUnitVersion: (unitId, version) =>
    ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_READ_UNIT_VERSION, unitId, version),
  saveScriptUnit: (input) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_SAVE_UNIT, input),
  createScriptUnit: (input) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_CREATE_UNIT, input),
  updateScriptUnitMeta: (input) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_UPDATE_UNIT_META, input),
  deleteScriptUnit: (unitId) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_DELETE_UNIT, unitId),
  reorderScriptUnits: (orderedUnitIds) =>
    ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_REORDER_UNITS, orderedUnitIds),
  mergeScriptUnits: (input) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_MERGE_UNITS, input),
  splitScriptUnit: (input) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_SPLIT_UNIT, input),
  lockScriptUnit: (input) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_LOCK_UNIT, input),
  importScriptTextFiles: () => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_IMPORT_TEXT_FILES),
  archivePastedScriptText: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_ARCHIVE_PASTED_TEXT, input),
  commitSplitScriptUnits: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_COMMIT_SPLIT_UNITS, input),
  exportShootingScriptJson: () => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_EXPORT_SHOOTING_JSON),
  importStoryboard: (payload) => ipcRenderer.invoke(IPC_CHANNELS.STORYBOARD_IMPORT, payload),
  getBudgetSummary: () => ipcRenderer.invoke(IPC_CHANNELS.BUDGET_GET_SUMMARY),
  listTasks: () => ipcRenderer.invoke(IPC_CHANNELS.TASKS_LIST),
  cancelTask: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_CANCEL, taskId),
  deleteTask: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_DELETE, taskId),
  clearFinishedTasks: () => ipcRenderer.invoke(IPC_CHANNELS.TASKS_CLEAR_FINISHED),
  walCheckpoint: () => ipcRenderer.invoke(IPC_CHANNELS.DB_WAL_CHECKPOINT),
  selectDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_DIRECTORY),
  selectFiles: () => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_FILES),
  readLocalImagePreview: (absPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.DIALOG_READ_IMAGE_PREVIEW, absPath),
  queryGlobalAssets: (query) => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_QUERY, query),
  importGlobalAssets: (input) => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_IMPORT, input),
  updateGlobalAsset: (input) => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_UPDATE, input),
  deleteGlobalAsset: (sha256, deleteFile) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_DELETE, sha256, deleteFile),
  linkGlobalAssetToProject: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_LINK_TO_PROJECT, input),
  verifyGlobalChecksums: () => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_VERIFY_CHECKSUMS),
  relinkGlobalOffline: (rootDir) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_RELINK_OFFLINE, rootDir),
  revealGlobalAssetFile: (relPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_REVEAL_FILE, relPath),
  queryProjectAssets: (query) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_QUERY, query),
  importProjectAssets: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_IMPORT, input),
  updateProjectAsset: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_UPDATE, input),
  deleteProjectAsset: (id, deleteFile) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_DELETE, id, deleteFile),
  unlinkProjectAsset: (linkId) => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_UNLINK, linkId),
  promoteProjectAssetToLibrary: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_PROMOTE, input),
  verifyProjectAssetChecksums: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_VERIFY_CHECKSUMS),
  relinkProjectAssetsOffline: (rootDir) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_RELINK_OFFLINE, rootDir),
  revealProjectAssetFile: (relPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ASSETS_REVEAL_FILE, relPath),
  downloadAssetFile: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_DOWNLOAD_FILE, input),
  createAssetTag: (scope, tag) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_TAG_CREATE, scope, tag),
  renameAssetTag: (scope, oldTag, newTag) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_TAG_RENAME, scope, oldTag, newTag),
  deleteAssetTag: (scope, tag) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_TAG_DELETE, scope, tag),
  generateAssetImg2Img: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_GENERATE_IMG2IMG, input),
  cancelAssetGeneration: (jobId) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_CANCEL_GENERATION, jobId),
  onAssetGenerationProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, progress: AssetGenerationProgress) =>
      cb(progress);
    ipcRenderer.on(IPC_CHANNELS.ASSETS_GENERATION_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.ASSETS_GENERATION_PROGRESS, listener);
  },
  getVenue3dStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ASSETS_VENUE_3D_STATUS),
  generateVenue3d: (input) => ipcRenderer.invoke(IPC_CHANNELS.ASSETS_GENERATE_VENUE_3D, input),
  saveVenue3dCameras: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_VENUE_3D_SAVE_CAMERAS, input),
  saveVenue3dSnapshot: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_VENUE_3D_SAVE_SNAPSHOT, input),
  openVenue3dInBlender: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASSETS_VENUE_3D_OPEN_IN_BLENDER, input),
  getDisplaySettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_DISPLAY),
  setDisplaySettings: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SET_DISPLAY, patch),
  getWorkstationSecuritySettings: () =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_WORKSTATION_SECURITY),
  setWorkstationSecuritySettings: (patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SET_WORKSTATION_SECURITY, patch),
  listWorkstations: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_LIST),
  upsertWorkstation: (input) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_UPSERT, input),
  deleteWorkstation: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_DELETE, id),
  testWorkstation: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_TEST, id),
  openWorkstationComfyConsole: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_OPEN_COMFY_CONSOLE, id),
  getWorkstationComfyExternalAccess: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_GET_COMFY_EXTERNAL_ACCESS, id),
  setWorkstationComfyExternalAccess: (id, enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_SET_COMFY_EXTERNAL_ACCESS, id, enabled),
  workstationServiceAction: (id, action) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_SERVICE_ACTION, id, action),
  listWorkstationServices: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_LIST_SERVICES, id),
  registerWorkstationService: (id, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_REGISTER_SERVICE, id, input),
  unregisterWorkstationService: (id, serviceName) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_UNREGISTER_SERVICE, id, serviceName),
  getWorkstationTelemetry: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_GET_TELEMETRY, id),
  getServerResources: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_GET_ALL_RESOURCES),
  getWorkstationLogs: (id, tail) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_GET_LOGS, id, tail),
  getWorkstationAgentStatus: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_AGENT_STATUS, id),
  updateWorkstationAgent: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_UPDATE_AGENT, id),
  rollbackWorkstationAgent: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_ROLLBACK_AGENT, id),
  listWorkstationModels: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_LIST_MODELS, id),
  deleteWorkstationModel: (id, relPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_DELETE_MODEL, id, relPath),
  inspectWorkstationResources: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_INSPECT_RESOURCES, id),
  syncWorkstationResources: (id, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSTATION_SYNC_RESOURCES, id, input),
  onWorkstationProvisionProgress: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      progress: WorkstationProvisionProgress
    ) => cb(progress);
    ipcRenderer.on(IPC_CHANNELS.WORKSTATION_PROVISION_PROGRESS, listener);
    return () =>
      ipcRenderer.removeListener(IPC_CHANNELS.WORKSTATION_PROVISION_PROGRESS, listener);
  },
  getWorkspaceConfig: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GET_CONFIG),
  setWorkspaceDir: (input) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_SET_DIR, input),
  resetWorkspaceDir: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_RESET_DEFAULT),
  openWorkspacePath: (subdir) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_OPEN_PATH, subdir),
  getAgentCliSettings: () => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_GET_SETTINGS),
  setAgentCliSettings: (patch) => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_SET_SETTINGS, patch),
  probeAgentCli: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_PROBE, agentId),
  listAgentCliModels: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_LIST_MODELS, agentId),
  installAgentCli: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_INSTALL, agentId),
  getAgentCliAuthStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_GET_AUTH_STATUS),
  setAgentCliSecret: (input) => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_SET_SECRET, input),
  openAgentCliLogin: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_OPEN_LOGIN, agentId),
  runAgentCliTask: (request) => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_RUN_TASK, request),
  cancelAgentCliRun: (runId) => ipcRenderer.invoke(IPC_CHANNELS.AGENTS_CANCEL_RUN, runId),
  getPromptSettings: () => ipcRenderer.invoke(IPC_CHANNELS.PROMPTS_GET_SETTINGS),
  updatePromptSettings: (action) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPTS_UPDATE_SETTINGS, action),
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
  isFullScreen: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_IS_FULLSCREEN),
  onFullScreenChange: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, isFullScreen: boolean) => cb(isFullScreen);
    ipcRenderer.on(IPC_CHANNELS.WINDOW_FULLSCREEN_CHANGED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_FULLSCREEN_CHANGED, listener);
  },
};

contextBridge.exposeInMainWorld('airDirector', api);

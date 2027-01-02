import type {
  AssetGenerationProgress,
  AssetQueryInput,
  GenerateAssetImg2ImgInput,
  GenerateAssetImg2ImgResult,
  GenerateShotFrameInput,
  GenerateShotFrameResult,
  GenerateVenue3DInput,
  GenerateVenue3DResult,
  GlobalAssetListResponse,
  GlobalAssetRecord,
  ImportAssetsResult,
  ImportGlobalAssetsInput,
  ImportProjectAssetsInput,
  LinkGlobalAssetInput,
  ProjectAssetListResponse,
  ProjectAssetRecord,
  PromoteProjectAssetInput,
  RelinkOfflineResult,
  SaveVenue3DCamerasInput,
  SaveVenue3DSnapshotInput,
  SaveVenue3DSnapshotResult,
  UpdateGlobalAssetInput,
  UpdateProjectAssetInput,
  Venue3DAssetMetadata,
  Venue3DEnvironmentStatus,
  VerifyChecksumsResult,
} from './assets.js';
import type {
  BudgetSummary,
  CreateProjectInput,
  EngineHealthStatus,
  TaskProgress,
} from './engine.js';
import type {
  CommitSplitUnitsInput,
  CreateScriptUnitInput,
  ExportShootingScriptResult,
  ImportedTextFilePayload,
  LockUnitInput,
  MergeUnitsInput,
  ProjectScriptIndexV2,
  SaveScriptIndexPatch,
  SaveUnitContentInput,
  ScriptUnitContent,
  SplitUnitInput,
  UpdateScriptUnitMetaInput,
} from './script.js';
import type {
  ClipColorGrade,
  EditTimelineDoc,
  EditTimelineDocInput,
  VoiceCloneGenerateInput,
  VoiceCloneGenerateResult,
} from './timeline.js';
import type {
  AsrImportSrtInput,
  AsrSegmentRecord,
  AsrTranscribeInput,
  AsrTranscribeResult,
  BrollGapItem,
  BudgetLimitsInput,
  DeliverBatchAspectExportInput,
  DeliverBatchAspectExportResult,
  DeliverExportInput,
  DeliverExportProgress,
  DeliverExportResult,
  DeliverPreflightSummary,
  DeliverPromoteMasterInput,
  DeliverPromoteMasterResult,
  DeliverUpscaleTakesInput,
  DeliverUpscaleTakesResult,
  MediaBuildProxiesInput,
  MediaBuildProxiesResult,
  SmartArchiveExecuteResult,
  SmartArchiveOptions,
  SmartArchivePlanResult,
  SystemReadinessReport,
} from './deliver.js';
import type {
  BatchShootInput,
  BatchShootProgress,
  BuildRefmodInput,
  BuildRefmodResult,
  ChapterRecord,
  ChapterStorylineDoc,
  ProjectScriptDoc,
  ProjectScriptDocInput,
  ProjectSummary,
  SceneAnchorPack,
  SceneBlenderCameraPlate,
  ShootGenerationProgress,
  ShootShotInput,
  ShootShotResult,
  ShotBriefMeta,
  ShotFrameQaResult,
  ShotFrameRecord,
  ShotRecord,
  StoryboardImportPayload,
  StoryboardImportResult,
  TakeRecord,
} from './project.js';
import type {
  PromptSettingsAction,
  PromptTemplateSettings,
} from './prompts.js';
import type {
  AgentCliAuthStatus,
  AgentCliInstallResult,
  AgentCliModelsResult,
  AgentCliProbeResult,
  AgentCliProvider,
  AgentCliRunRequest,
  AgentCliRunResult,
  AgentCliSettings,
  AgentCliSettingsPatch,
  AgentRollbackResult,
  AgentStatusInfo,
  AgentUpdateResult,
  AppVersionInfo,
  ComfyExternalAccessStatus,
  DeleteRemoteModelResult,
  DisplaySettings,
  PlatformWorkspaceSubdir,
  RegisterRemoteServiceInput,
  RemoteModelStorageInfo,
  RemoteRegisteredService,
  RemoteServiceAction,
  RemoteServiceActionResult,
  RemoteSystemTelemetry,
  ServerResourcesSnapshot,
  SetAgentCliSecretInput,
  SetWorkspaceDirInput,
  SetWorkspaceDirResult,
  WorkspaceConfigInfo,
  WorkstationInput,
  WorkstationProvisionProgress,
  WorkstationProvisionSyncInput,
  WorkstationProvisionSyncResult,
  WorkstationRecord,
  WorkstationResourceInspection,
  WorkstationSecuritySettings,
  WorkstationTestResult,
} from './settings.js';

export const IPC_CHANNELS = {
  APP_GET_VERSION_INFO: 'app:getVersionInfo',
  APP_LIST_PROJECTS: 'app:listProjects',
  APP_GET_ACTIVE_PROJECT: 'app:getActiveProject',
  APP_GET_DEFAULT_PROJECTS_DIR: 'app:getDefaultProjectsDir',
  PROJECT_CREATE: 'project:create',
  PROJECT_OPEN: 'project:open',
  PROJECT_CLOSE: 'project:close',
  CHAPTER_LIST: 'chapter:list',
  CHAPTER_CREATE: 'chapter:create',
  CHAPTER_DELETE: 'chapter:delete',
  CHAPTER_REORDER: 'chapter:reorder',
  CHAPTER_UPDATE_CONTINUITY: 'chapter:updateContinuity',
  CHAPTER_UPDATE_STORYLINE: 'chapter:updateStoryline',
  CHAPTER_UPDATE_ANCHOR_PACK: 'chapter:updateAnchorPack',
  STORYLINE_SAVE_SKETCH_PNG: 'storyline:saveSketchPng',
  STORYLINE_SAVE_BLENDER_SCRIPT: 'storyline:saveBlenderScript',
  STORYLINE_RUN_BLENDER_MULTICAM: 'storyline:runBlenderMultiCam',
  STORYLINE_READ_TEXT_ASSET: 'storyline:readTextAsset',
  FRAMES_GENERATE: 'frames:generate',
  FRAMES_LIST_BY_SHOT: 'frames:listByShot',
  FRAMES_LIST_BY_CHAPTER: 'frames:listByChapter',
  FRAMES_DELETE: 'frames:delete',
  FRAMES_RUN_QA: 'frames:runQa',
  SHOT_LIST_BY_CHAPTER: 'shot:listByChapter',
  SHOT_LIST_ALL: 'shot:listAll',
  SHOT_CREATE: 'shot:create',
  SHOT_DELETE: 'shot:delete',
  SHOT_UPDATE_BRIEF: 'shot:updateBrief',
  SHOT_REORDER: 'shot:reorder',
  TAKE_LIST_BY_SHOT: 'take:listByShot',
  TAKE_APPROVE: 'take:approve',
  TAKE_REJECT: 'take:reject',
  TAKE_DELETE: 'take:delete',
  TAKE_DOWNLOAD: 'take:download',
  SHOOT_GENERATE_SHOT: 'shoot:generateShot',
  SHOOT_CANCEL_GENERATION: 'shoot:cancelGeneration',
  SHOOT_GENERATION_PROGRESS: 'shoot:generationProgress',
  SHOOT_BATCH_START: 'shoot:batchStart',
  SHOOT_BATCH_CANCEL: 'shoot:batchCancel',
  SHOOT_BATCH_STATUS: 'shoot:batchStatus',
  SHOOT_BATCH_PROGRESS: 'shoot:batchProgress',
  WORKSTATION_BUILD_REFMOD: 'workstation:buildRefmod',
  TASKS_RETRY: 'tasks:retry',
  EDIT_TIMELINE_GET: 'edit:getTimeline',
  EDIT_TIMELINE_SAVE: 'edit:saveTimeline',
  EDIT_AUTO_COLOR_MATCH: 'edit:autoColorMatch',
  AUDIO_GENERATE_VOICE_CLONE: 'audio:generateVoiceClone',
  AUDIO_EXTRACT_WAVEFORM: 'audio:extractWaveform',
  DELIVER_PREFLIGHT: 'deliver:preflight',
  DELIVER_EXPORT: 'deliver:export',
  DELIVER_BATCH_ASPECT_EXPORT: 'deliver:batchAspectExport',
  DELIVER_UPSCALE_TAKES_4K: 'deliver:upscaleTakes4k',
  DELIVER_PROMOTE_TO_LIBRARY: 'deliver:promoteToLibrary',
  DELIVER_CANCEL_EXPORT: 'deliver:cancelExport',
  DELIVER_EXPORT_PROGRESS: 'deliver:exportProgress',
  DELIVER_REVEAL_EXPORT: 'deliver:revealExport',
  MEDIA_BUILD_PROXIES: 'media:buildProxies',
  ASR_PROBE: 'asr:probe',
  ASR_TRANSCRIBE_AUDIO: 'asr:transcribeAudio',
  ASR_IMPORT_SRT: 'asr:importSrt',
  ASR_LIST_SEGMENTS: 'asr:listSegments',
  SYSTEM_GET_READINESS: 'system:getReadiness',
  ARCHIVE_PLAN: 'archive:plan',
  ARCHIVE_EXECUTE: 'archive:execute',
  BUDGET_UPDATE_LIMITS: 'budget:updateLimits',
  SCRIPT_GET: 'script:get',
  SCRIPT_SAVE: 'script:save',
  SCRIPT_GET_INDEX: 'script:getIndex',
  SCRIPT_SAVE_INDEX: 'script:saveIndex',
  SCRIPT_READ_UNIT: 'script:readUnitContent',
  SCRIPT_READ_UNIT_VERSION: 'script:readUnitScriptVersion',
  SCRIPT_SAVE_UNIT: 'script:saveUnitContent',
  SCRIPT_CREATE_UNIT: 'script:createUnit',
  SCRIPT_UPDATE_UNIT_META: 'script:updateUnitMeta',
  SCRIPT_DELETE_UNIT: 'script:deleteUnit',
  SCRIPT_REORDER_UNITS: 'script:reorderUnits',
  SCRIPT_MERGE_UNITS: 'script:mergeUnits',
  SCRIPT_SPLIT_UNIT: 'script:splitUnit',
  SCRIPT_LOCK_UNIT: 'script:lockUnit',
  SCRIPT_IMPORT_TEXT_FILES: 'script:importTextFiles',
  SCRIPT_ARCHIVE_PASTED_TEXT: 'script:archivePastedText',
  SCRIPT_COMMIT_SPLIT_UNITS: 'script:commitSplitUnits',
  SCRIPT_EXPORT_SHOOTING_JSON: 'script:exportShootingJson',
  STORYBOARD_IMPORT: 'storyboard:import',
  BUDGET_GET_SUMMARY: 'budget:getSummary',
  ENGINE_HEALTH_STREAM: 'engine:healthStream',
  TASKS_LIST: 'tasks:list',
  TASKS_SUBSCRIBE: 'tasks:subscribe',
  TASKS_CANCEL: 'tasks:cancel',
  TASKS_DELETE: 'tasks:delete',
  TASKS_CLEAR_FINISHED: 'tasks:clearFinished',
  PROJECT_MUTATED: 'project:mutated',
  DB_WAL_CHECKPOINT: 'db:walCheckpoint',
  DIALOG_SELECT_DIRECTORY: 'dialog:selectDirectory',
  DIALOG_SELECT_FILES: 'dialog:selectFiles',
  DIALOG_READ_IMAGE_PREVIEW: 'dialog:readImagePreview',
  LIBRARY_QUERY: 'library:queryAssets',
  LIBRARY_IMPORT: 'library:importFiles',
  LIBRARY_UPDATE: 'library:updateAsset',
  LIBRARY_DELETE: 'library:deleteAsset',
  LIBRARY_LINK_TO_PROJECT: 'library:linkToProject',
  LIBRARY_VERIFY_CHECKSUMS: 'library:verifyChecksums',
  LIBRARY_RELINK_OFFLINE: 'library:relinkOffline',
  LIBRARY_REVEAL_FILE: 'library:revealFile',
  PROJECT_ASSETS_QUERY: 'projectAssets:query',
  PROJECT_ASSETS_IMPORT: 'projectAssets:importFiles',
  PROJECT_ASSETS_UPDATE: 'projectAssets:update',
  PROJECT_ASSETS_DELETE: 'projectAssets:delete',
  PROJECT_ASSETS_UNLINK: 'projectAssets:unlink',
  PROJECT_ASSETS_PROMOTE: 'projectAssets:promoteToLibrary',
  PROJECT_ASSETS_VERIFY_CHECKSUMS: 'projectAssets:verifyChecksums',
  PROJECT_ASSETS_RELINK_OFFLINE: 'projectAssets:relinkOffline',
  PROJECT_ASSETS_REVEAL_FILE: 'projectAssets:revealFile',
  ASSETS_DOWNLOAD_FILE: 'assets:downloadFile',
  ASSETS_TAG_CREATE: 'assets:createTag',
  ASSETS_TAG_RENAME: 'assets:renameTag',
  ASSETS_TAG_DELETE: 'assets:deleteTag',
  ASSETS_GENERATE_IMG2IMG: 'assets:generateImg2Img',
  ASSETS_CANCEL_GENERATION: 'assets:cancelGeneration',
  ASSETS_GENERATION_PROGRESS: 'assets:generationProgress',
  ASSETS_VENUE_3D_STATUS: 'assets:getVenue3dStatus',
  ASSETS_GENERATE_VENUE_3D: 'assets:generateVenue3d',
  ASSETS_VENUE_3D_SAVE_CAMERAS: 'assets:saveVenue3dCameras',
  ASSETS_VENUE_3D_SAVE_SNAPSHOT: 'assets:saveVenue3dSnapshot',
  ASSETS_VENUE_3D_OPEN_IN_BLENDER: 'assets:openVenue3dInBlender',
  SETTINGS_GET_DISPLAY: 'settings:getDisplay',
  SETTINGS_SET_DISPLAY: 'settings:setDisplay',
  SETTINGS_GET_WORKSTATION_SECURITY: 'settings:getWorkstationSecurity',
  SETTINGS_SET_WORKSTATION_SECURITY: 'settings:setWorkstationSecurity',
  WORKSTATION_LIST: 'workstation:list',
  WORKSTATION_UPSERT: 'workstation:upsert',
  WORKSTATION_DELETE: 'workstation:delete',
  WORKSTATION_TEST: 'workstation:testConnection',
  WORKSTATION_OPEN_COMFY_CONSOLE: 'workstation:openComfyConsole',
  WORKSTATION_GET_COMFY_EXTERNAL_ACCESS: 'workstation:getComfyExternalAccess',
  WORKSTATION_SET_COMFY_EXTERNAL_ACCESS: 'workstation:setComfyExternalAccess',
  WORKSTATION_SERVICE_ACTION: 'workstation:serviceAction',
  WORKSTATION_LIST_SERVICES: 'workstation:listServices',
  WORKSTATION_REGISTER_SERVICE: 'workstation:registerService',
  WORKSTATION_UNREGISTER_SERVICE: 'workstation:unregisterService',
  WORKSTATION_GET_TELEMETRY: 'workstation:getTelemetry',
  WORKSTATION_GET_ALL_RESOURCES: 'workstation:getAllResources',
  WORKSTATION_GET_LOGS: 'workstation:getLogs',
  WORKSTATION_AGENT_STATUS: 'workstation:agentStatus',
  WORKSTATION_UPDATE_AGENT: 'workstation:updateAgent',
  WORKSTATION_ROLLBACK_AGENT: 'workstation:rollbackAgent',
  WORKSTATION_LIST_MODELS: 'workstation:listModels',
  WORKSTATION_DELETE_MODEL: 'workstation:deleteModel',
  WORKSTATION_INSPECT_RESOURCES: 'workstation:inspectResources',
  WORKSTATION_SYNC_RESOURCES: 'workstation:syncResources',
  WORKSTATION_PROVISION_PROGRESS: 'workstation:provisionProgress',
  WORKSPACE_GET_CONFIG: 'workspace:getConfig',
  WORKSPACE_SET_DIR: 'workspace:setDir',
  WORKSPACE_RESET_DEFAULT: 'workspace:resetDefault',
  WORKSPACE_OPEN_PATH: 'workspace:openPath',
  AGENTS_GET_SETTINGS: 'agents:getSettings',
  AGENTS_SET_SETTINGS: 'agents:setSettings',
  AGENTS_PROBE: 'agents:probe',
  AGENTS_LIST_MODELS: 'agents:listModels',
  AGENTS_INSTALL: 'agents:install',
  AGENTS_GET_AUTH_STATUS: 'agents:getAuthStatus',
  AGENTS_SET_SECRET: 'agents:setSecret',
  AGENTS_OPEN_LOGIN: 'agents:openLogin',
  AGENTS_RUN_TASK: 'agents:runTask',
  AGENTS_CANCEL_RUN: 'agents:cancelRun',
  PROMPTS_GET_SETTINGS: 'prompts:getSettings',
  PROMPTS_UPDATE_SETTINGS: 'prompts:updateSettings',
  WINDOW_IS_FULLSCREEN: 'window:isFullScreen',
  WINDOW_FULLSCREEN_CHANGED: 'window:fullScreenChanged',
} as const;

export interface AirDirectorBridgeApi {
  getAppVersionInfo(): Promise<AppVersionInfo>;
  listProjects(): Promise<ProjectSummary[]>;
  getActiveProject(): Promise<ProjectSummary | null>;
  getDefaultProjectsDir(): Promise<string>;
  createProject(input: CreateProjectInput): Promise<ProjectSummary>;
  openProject(projectId: string): Promise<ProjectSummary>;
  closeProject(): Promise<void>;
  listChapters(): Promise<ChapterRecord[]>;
  createChapter(code: string, title: string): Promise<ChapterRecord>;
  deleteChapter(chapterId: string): Promise<boolean>;
  reorderChapters(orderedIds: string[]): Promise<ChapterRecord[]>;
  updateChapterContinuity(chapterId: string, continuityNote: string): Promise<ChapterRecord | null>;
  updateChapterStoryline(
    chapterId: string,
    storyline: ChapterStorylineDoc | null
  ): Promise<ChapterRecord | null>;
  updateChapterAnchorPack(
    chapterId: string,
    anchorPack: SceneAnchorPack
  ): Promise<ChapterRecord | null>;
  runSceneBlenderMultiCam(input: {
    chapterId: string;
    sceneTitle: string;
    sceneDescription?: string;
    pythonCode?: string;
    cameraCount?: number;
  }): Promise<{
    blenderAvailable: boolean;
    scriptRelPath: string;
    blendRelPath?: string | null;
    cameras: SceneBlenderCameraPlate[];
    blenderError?: string | null;
    chapter?: ChapterRecord | null;
  }>;
  generateShotFrame(input: GenerateShotFrameInput): Promise<GenerateShotFrameResult>;
  listShotFramesByShot(chapterId: string, shotId: string): Promise<ShotFrameRecord[]>;
  listShotFramesByChapter(chapterId: string): Promise<ShotFrameRecord[]>;
  deleteShotFrame(frameId: string, deleteFile?: boolean): Promise<boolean>;
  runShotFrameQa(shotId: string): Promise<ShotFrameQaResult>;
  saveStorylineSketchPng(input: {
    base64Png: string;
    fileName: string;
    title: string;
    tags?: string[];
    conceptKey?: string;
  }): Promise<{
    assetId: string;
    sha256: string;
    relPath: string;
    fileName: string;
    title: string;
  }>;
  saveStorylineBlenderScript(input: {
    pythonCode: string;
    fileName: string;
    title: string;
    tags?: string[];
    derivedFromSha256?: string;
    derivedFromTitle?: string;
    runLocalBlender?: boolean;
  }): Promise<{
    blenderAvailable: boolean;
    scriptAsset: {
      assetId: string;
      sha256: string;
      relPath: string;
      fileName: string;
      title: string;
    };
    blendAsset?: {
      assetId: string;
      sha256: string;
      relPath: string;
      fileName: string;
      title: string;
    } | null;
    clayImageAsset?: {
      assetId: string;
      sha256: string;
      relPath: string;
      fileName: string;
      title: string;
    } | null;
    blenderError?: string | null;
  }>;
  readStorylineTextAsset(relPath: string): Promise<string>;
  listShotsByChapter(chapterId: string): Promise<ShotRecord[]>;
  listAllShots(): Promise<ShotRecord[]>;
  createShot(input: {
    chapterId: string;
    title: string;
    brief?: Partial<ShotBriefMeta>;
  }): Promise<ShotRecord>;
  deleteShot(shotId: string): Promise<boolean>;
  updateShotBrief(
    shotId: string,
    patch: Partial<ShotBriefMeta> & { title?: string }
  ): Promise<ShotRecord | null>;
  reorderShots(chapterId: string, orderedShotIds: string[]): Promise<ShotRecord[]>;
  listTakesByShot(shotId: string): Promise<TakeRecord[]>;
  approveTake(shotId: string, takeId: string): Promise<boolean>;
  rejectShotTake(
    shotId: string,
    takeId?: string
  ): Promise<{
    failStreak: number;
    shouldSuggestFallback: boolean;
    suggestion?: string;
  }>;
  deleteTake(shotId: string, takeId: string): Promise<boolean>;
  downloadTake(
    shotId: string,
    takeId: string
  ): Promise<{ saved: boolean; filePath?: string; error?: string }>;
  generateShotVideo(input: ShootShotInput): Promise<ShootShotResult>;
  cancelShotGeneration(jobId: string): Promise<boolean>;
  onShootGenerationProgress(cb: (progress: ShootGenerationProgress) => void): () => void;
  startBatchShoot(input: BatchShootInput): Promise<BatchShootProgress>;
  cancelBatchShoot(batchId: string): Promise<boolean>;
  getBatchShootStatus(): Promise<BatchShootProgress | null>;
  onBatchShootProgress(cb: (progress: BatchShootProgress) => void): () => void;
  buildAssetRefmod(input: BuildRefmodInput): Promise<BuildRefmodResult>;
  retryTask(taskId: string): Promise<{ ok: boolean; message: string }>;
  getEditTimeline(): Promise<EditTimelineDoc | null>;
  saveEditTimeline(doc: EditTimelineDocInput): Promise<EditTimelineDoc>;
  autoColorMatchClip(input: {
    referenceRelPath: string;
    targetRelPath: string;
  }): Promise<ClipColorGrade>;
  generateVoiceClone(input: VoiceCloneGenerateInput): Promise<VoiceCloneGenerateResult>;
  extractAudioWaveform(input: {
    relPath: string;
    source: 'project' | 'library';
    buckets?: number;
  }): Promise<number[]>;
  getDeliverPreflight(profileId?: string): Promise<DeliverPreflightSummary>;
  startDeliverExport(input: DeliverExportInput): Promise<DeliverExportResult>;
  startBatchAspectExport(
    input: DeliverBatchAspectExportInput
  ): Promise<DeliverBatchAspectExportResult>;
  upscaleApprovedTakes4k(input?: DeliverUpscaleTakesInput): Promise<DeliverUpscaleTakesResult>;
  promoteMasterToLibrary(input: DeliverPromoteMasterInput): Promise<DeliverPromoteMasterResult>;
  cancelDeliverExport(jobId: string): Promise<boolean>;
  onDeliverExportProgress(cb: (progress: DeliverExportProgress) => void): () => void;
  revealDeliverExport(relPath: string): Promise<boolean>;
  buildMediaProxies(input?: MediaBuildProxiesInput): Promise<MediaBuildProxiesResult>;
  probeLocalAsr(): Promise<{ available: boolean; executable?: string; kind?: string }>;
  transcribeAudioAsr(input: AsrTranscribeInput): Promise<AsrTranscribeResult>;
  importSrtAsr(input: AsrImportSrtInput): Promise<AsrTranscribeResult>;
  listAsrSegments(): Promise<{ segments: AsrSegmentRecord[]; brollGaps: BrollGapItem[] }>;
  getSystemReadiness(): Promise<SystemReadinessReport>;
  planSmartArchive(options: SmartArchiveOptions): Promise<SmartArchivePlanResult>;
  executeSmartArchive(options: SmartArchiveOptions): Promise<SmartArchiveExecuteResult>;
  updateBudgetLimits(input: BudgetLimitsInput): Promise<BudgetSummary>;
  getProjectScript(): Promise<ProjectScriptDoc | null>;
  saveProjectScript(doc: ProjectScriptDocInput): Promise<ProjectScriptDoc>;
  getScriptIndex(): Promise<ProjectScriptIndexV2 | null>;
  saveScriptIndex(patch: SaveScriptIndexPatch): Promise<ProjectScriptIndexV2>;
  readScriptUnit(unitId: string): Promise<ScriptUnitContent>;
  readScriptUnitVersion(unitId: string, version: number): Promise<string>;
  saveScriptUnit(input: SaveUnitContentInput): Promise<{
    index: ProjectScriptIndexV2;
    content: ScriptUnitContent;
  }>;
  createScriptUnit(input: CreateScriptUnitInput): Promise<{
    index: ProjectScriptIndexV2;
    unitId: string;
  }>;
  updateScriptUnitMeta(input: UpdateScriptUnitMetaInput): Promise<ProjectScriptIndexV2>;
  deleteScriptUnit(unitId: string): Promise<ProjectScriptIndexV2>;
  reorderScriptUnits(orderedUnitIds: string[]): Promise<ProjectScriptIndexV2>;
  mergeScriptUnits(input: MergeUnitsInput): Promise<ProjectScriptIndexV2>;
  splitScriptUnit(input: SplitUnitInput): Promise<{
    index: ProjectScriptIndexV2;
    newUnitId: string;
  }>;
  lockScriptUnit(input: LockUnitInput): Promise<{
    index: ProjectScriptIndexV2;
    content: ScriptUnitContent;
  }>;
  importScriptTextFiles(): Promise<ImportedTextFilePayload[]>;
  archivePastedScriptText(input: {
    fileName?: string;
    text: string;
  }): Promise<ImportedTextFilePayload>;
  commitSplitScriptUnits(input: CommitSplitUnitsInput): Promise<ProjectScriptIndexV2>;
  exportShootingScriptJson(): Promise<ExportShootingScriptResult>;
  importStoryboard(payload: StoryboardImportPayload): Promise<StoryboardImportResult>;
  getBudgetSummary(): Promise<BudgetSummary | null>;
  listTasks(): Promise<TaskProgress[]>;
  cancelTask(taskId: string): Promise<boolean>;
  deleteTask(taskId: string): Promise<TaskProgress[]>;
  clearFinishedTasks(): Promise<TaskProgress[]>;
  walCheckpoint(): Promise<void>;
  selectDirectory(): Promise<string | null>;
  selectFiles(): Promise<string[]>;
  readLocalImagePreview(absPath: string): Promise<string | null>;
  queryGlobalAssets(query?: AssetQueryInput): Promise<GlobalAssetListResponse>;
  importGlobalAssets(input: ImportGlobalAssetsInput): Promise<ImportAssetsResult>;
  updateGlobalAsset(input: UpdateGlobalAssetInput): Promise<GlobalAssetRecord | null>;
  deleteGlobalAsset(sha256: string, deleteFile?: boolean): Promise<boolean>;
  linkGlobalAssetToProject(input: LinkGlobalAssetInput): Promise<boolean>;
  verifyGlobalChecksums(): Promise<VerifyChecksumsResult>;
  relinkGlobalOffline(rootDir: string): Promise<RelinkOfflineResult>;
  revealGlobalAssetFile(relPath: string): Promise<boolean>;
  queryProjectAssets(query?: AssetQueryInput): Promise<ProjectAssetListResponse>;
  importProjectAssets(input: ImportProjectAssetsInput): Promise<ImportAssetsResult>;
  updateProjectAsset(input: UpdateProjectAssetInput): Promise<ProjectAssetRecord | null>;
  deleteProjectAsset(id: string, deleteFile?: boolean): Promise<boolean>;
  unlinkProjectAsset(linkId: string): Promise<boolean>;
  promoteProjectAssetToLibrary(input: PromoteProjectAssetInput): Promise<GlobalAssetRecord>;
  verifyProjectAssetChecksums(): Promise<VerifyChecksumsResult>;
  relinkProjectAssetsOffline(rootDir: string): Promise<RelinkOfflineResult>;
  revealProjectAssetFile(relPath: string): Promise<boolean>;
  downloadAssetFile(input: {
    scope: 'global' | 'project';
    relPath: string;
    suggestedFileName?: string;
  }): Promise<{ saved: boolean; filePath?: string; error?: string }>;
  createAssetTag(
    scope: 'global' | 'project',
    tag: string
  ): Promise<{ tag: string; created: boolean }>;
  renameAssetTag(
    scope: 'global' | 'project',
    oldTag: string,
    newTag: string
  ): Promise<{ oldTag: string; newTag: string; updatedAssets: number }>;
  deleteAssetTag(
    scope: 'global' | 'project',
    tag: string
  ): Promise<{ tag: string; updatedAssets: number }>;
  generateAssetImg2Img(input: GenerateAssetImg2ImgInput): Promise<GenerateAssetImg2ImgResult>;
  cancelAssetGeneration(jobId: string): Promise<boolean>;
  onAssetGenerationProgress(cb: (progress: AssetGenerationProgress) => void): () => void;
  getVenue3dStatus(): Promise<Venue3DEnvironmentStatus>;
  generateVenue3d(input: GenerateVenue3DInput): Promise<GenerateVenue3DResult>;
  saveVenue3dCameras(input: SaveVenue3DCamerasInput): Promise<Venue3DAssetMetadata | null>;
  saveVenue3dSnapshot(input: SaveVenue3DSnapshotInput): Promise<SaveVenue3DSnapshotResult>;
  openVenue3dInBlender(input: { scope: 'global' | 'project'; blendRelPath: string }): Promise<{ ok: boolean; error?: string }>;
  getDisplaySettings(): Promise<DisplaySettings>;
  setDisplaySettings(patch: Partial<DisplaySettings>): Promise<DisplaySettings>;
  getWorkstationSecuritySettings(): Promise<WorkstationSecuritySettings>;
  setWorkstationSecuritySettings(
    patch: Partial<WorkstationSecuritySettings>
  ): Promise<WorkstationSecuritySettings>;
  listWorkstations(): Promise<WorkstationRecord[]>;
  upsertWorkstation(input: WorkstationInput): Promise<WorkstationRecord>;
  deleteWorkstation(id: string): Promise<void>;
  testWorkstation(id: string): Promise<WorkstationTestResult>;
  openWorkstationComfyConsole(
    id: string
  ): Promise<{ ok: boolean; url?: string; error?: string }>;
  getWorkstationComfyExternalAccess(id: string): Promise<ComfyExternalAccessStatus | null>;
  setWorkstationComfyExternalAccess(
    id: string,
    enabled: boolean
  ): Promise<ComfyExternalAccessStatus>;
  workstationServiceAction(
    id: string,
    action: RemoteServiceAction
  ): Promise<RemoteServiceActionResult>;
  listWorkstationServices(id: string): Promise<RemoteRegisteredService[]>;
  registerWorkstationService(
    id: string,
    input: RegisterRemoteServiceInput
  ): Promise<RemoteRegisteredService>;
  unregisterWorkstationService(id: string, serviceName: string): Promise<boolean>;
  getWorkstationTelemetry(id: string): Promise<RemoteSystemTelemetry | null>;
  getServerResources(): Promise<ServerResourcesSnapshot>;
  getWorkstationLogs(id: string, tail?: number): Promise<string>;
  getWorkstationAgentStatus(id: string): Promise<AgentStatusInfo | null>;
  updateWorkstationAgent(id: string): Promise<AgentUpdateResult>;
  rollbackWorkstationAgent(id: string): Promise<AgentRollbackResult>;
  listWorkstationModels(id: string): Promise<RemoteModelStorageInfo>;
  deleteWorkstationModel(id: string, relPath: string): Promise<DeleteRemoteModelResult>;
  inspectWorkstationResources(id: string): Promise<WorkstationResourceInspection>;
  syncWorkstationResources(
    id: string,
    input: WorkstationProvisionSyncInput
  ): Promise<WorkstationProvisionSyncResult>;
  onWorkstationProvisionProgress(
    cb: (progress: WorkstationProvisionProgress) => void
  ): () => void;
  getWorkspaceConfig(): Promise<WorkspaceConfigInfo>;
  setWorkspaceDir(input: SetWorkspaceDirInput): Promise<SetWorkspaceDirResult>;
  resetWorkspaceDir(): Promise<SetWorkspaceDirResult>;
  openWorkspacePath(subdir?: PlatformWorkspaceSubdir): Promise<boolean>;
  getAgentCliSettings(): Promise<AgentCliSettings>;
  setAgentCliSettings(patch: AgentCliSettingsPatch): Promise<AgentCliSettings>;
  probeAgentCli(agentId?: AgentCliProvider): Promise<AgentCliProbeResult[]>;
  listAgentCliModels(agentId: AgentCliProvider): Promise<AgentCliModelsResult>;
  installAgentCli(agentId: AgentCliProvider): Promise<AgentCliInstallResult>;
  getAgentCliAuthStatus(): Promise<Record<AgentCliProvider, AgentCliAuthStatus>>;
  setAgentCliSecret(input: SetAgentCliSecretInput): Promise<AgentCliAuthStatus>;
  openAgentCliLogin(agentId: AgentCliProvider): Promise<{ ok: boolean; message: string }>;
  runAgentCliTask(request: AgentCliRunRequest): Promise<AgentCliRunResult>;
  cancelAgentCliRun(runId: string): Promise<boolean>;
  getPromptSettings(): Promise<PromptTemplateSettings>;
  updatePromptSettings(action: PromptSettingsAction): Promise<PromptTemplateSettings>;
  onEngineHealth(cb: (statuses: EngineHealthStatus[]) => void): () => void;
  onTaskProgress(cb: (task: TaskProgress) => void): () => void;
  onProjectMutated(cb: (projectId: string) => void): () => void;
  isFullScreen(): Promise<boolean>;
  onFullScreenChange(cb: (isFullScreen: boolean) => void): () => void;
}

declare global {
  interface Window {
    airDirector: AirDirectorBridgeApi;
  }
}

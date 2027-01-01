import crypto from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  safeStorage,
  shell,
} from 'electron';
import {
  AGENT_CLI_PROVIDERS,
  AgentCliProviderSchema,
  AgentCliRunRequestSchema,
  AgentCliSettingsPatchSchema,
  AsrImportSrtInputSchema,
  AsrTranscribeInputSchema,
  AssetQueryInputSchema,
  BatchShootInputSchema,
  BudgetLimitsInputSchema,
  BuildRefmodInputSchema,
  ChapterStorylineDocSchema,
  CommitSplitUnitsInputSchema,
  CreateProjectInputSchema,
  CreateScriptUnitInputSchema,
  DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
  DeliverBatchAspectExportInputSchema,
  DeliverExportInputSchema,
  DeliverPromoteMasterInputSchema,
  DeliverUpscaleTakesInputSchema,
  EXPORT_PROFILES,
  GenerateAssetImg2ImgInputSchema,
  GenerateShotFrameInputSchema,
  GenerateVenue3DInputSchema,
  GlobalAssetCategorySchema,
  IPC_CHANNELS,
  ImportGlobalAssetsInputSchema,
  ImportProjectAssetsInputSchema,
  LinkGlobalAssetInputSchema,
  LockUnitInputSchema,
  MediaBuildProxiesInputSchema,
  MergeUnitsInputSchema,
  PLATFORM_WORKSPACE_SUBDIRS,
  PORTRAIT_SHEET_4K_SPEC,
  ProjectAssetCategorySchema,
  ProjectScriptDocSchema,
  PromoteProjectAssetInputSchema,
  SaveScriptIndexPatchSchema,
  SaveUnitContentInputSchema,
  SaveVenue3DCamerasInputSchema,
  SaveVenue3DSnapshotInputSchema,
  SceneAnchorPackSchema,
  SetAgentCliSecretInputSchema,
  SetWorkspaceDirInputSchema,
  ShootShotInputSchema,
  ShotBriefSchema,
  SmartArchiveOptionsSchema,
  SplitUnitInputSchema,
  StoryboardImportPayloadSchema,
  UpdateGlobalAssetInputSchema,
  UpdateProjectAssetInputSchema,
  UpdateScriptUnitMetaInputSchema,
  VoiceCloneGenerateInputSchema,
  WorkstationProvisionSyncInputSchema,
  extractBlenderPythonScript,
  inferWorkstationProvider,
  parseVenue3DMetadata,
  resolveShotShootMode,
  type AgentCliAuthStatus,
  type AgentCliProfile,
  type AgentCliProvider,
  type AppVersionInfo,
  type AssetGenerationProgress,
  type BatchShootProgress,
  type BuildRefmodResult,
  type DeliverBatchAspectExportResult,
  type DeliverExportProgress,
  type DeliverPreflightSummary,
  type DeliverPromoteMasterResult,
  type DeliverUpscaleTakesItemResult,
  type DeliverUpscaleTakesResult,
  type ExportProfileId,
  type MediaBuildProxiesResult,
  type SceneBlenderCameraPlate,
  type DisplaySettings,
  type GenerateAssetImg2ImgResult,
  type GenerateShotFrameResult,
  type GenerateVenue3DResult,
  type LocalHostTelemetry,
  type PlatformWorkspaceSubdir,
  type ProjectSummary,
  type RemoteServiceAction,
  type RemoteServiceActionResult,
  type RemoteSystemTelemetry,
  type SaveVenue3DSnapshotResult,
  type ServerResourcesSnapshot,
  type SetWorkspaceDirResult,
  type ShootGenerationProgress,
  type ShootShotResult,
  type ShotFrameRecord,
  type TelaMode,
  type TelaQualityPreset,
  type Venue3DAssetMetadata,
  type Venue3DEnvironmentStatus,
  type VoiceCloneGenerateResult,
  type WorkspaceConfigInfo,
  type WorkstationInput,
  type WorkstationProvisionProgress,
  type WorkstationResourceSnapshot,
  type WorkstationTestResult,
} from '@airdirector/shared';
import {
  AgentCliRunner,
  AgentClient,
  ComfyClient,
  ComfyWatchdogService,
  GlobalTaskRegistry,
  GpuJobScheduler,
  TelaEngineAdapter,
  VENUE_3D_PRESETS,
  WATCHDOG_INTERVAL_MS,
  analyzeShotFramePairQa,
  balanceTakeAudioFile,
  buildA21VoiceCloneWorkflow,
  buildDefaultSceneMultiCamBpyScript,
  buildDshRuntimePatchYaml,
  buildProxyArgs,
  buildShotVideoWorkflow,
  buildTelaImageRequest,
  buildTelaShotVideoRequest,
  buildVideoUpscaleWorkflow,
  computeAutoColorMatchGrade,
  computeWorkflowShape,
  detectBrollGaps,
  detectPortraitSheetLayout,
  extractAudioWaveformPeaks,
  extractPortraitSheetLeftZoneForTarget,
  formatComfyCrashDiagnostic,
  getBundledAgentVersionInfo,
  inspectWorkstationResources,
  isDefaultFailoverError,
  isStylePromptOnlyAsset,
  normalizeH3ReferenceTags,
  packAgentBundle,
  parseSrtToAsrSegments,
  pickComfyAudioOutputs,
  pickComfyVideoOutputs,
  planPortraitSheetExpansion,
  probeFfmpegAvailable,
  probeLocalAsrBinary,
  probeMediaStreams,
  renderTimelineExport,
  resolveAgentAssetsDir,
  resolveChapterRenderGroups,
  resolveCliExecutable,
  resolveComfyBundleDir,
  rewriteH3PromptForExpandedSheets,
  runBlenderMultiCamStage,
  runBlenderVenueStage,
  runFfmpegCommand,
  runLocalWhisperAsr,
  sampleMediaColorStats,
  splitPortraitSheet4kZones,
  stitchPortraitSheet4k,
  syncWorkstationResources,
} from '@airdirector/engines';
import {
  BudgetGuard,
  CircuitBreaker,
  LibraryDB,
  ProjectDB,
  ProjectScriptService,
  RelativePathGuard,
  SettingsDB,
  buildInitialTimelineFromShots,
  buildProjectArchivePlan,
  cleanupOrphanedStorylineFiles,
  computeFileSha256,
  computeRecipeHash,
  createProjectScaffold,
  deleteGlobalAsset,
  deleteProjectAsset,
  deleteShotFrameResource,
  detectMimeType,
  ensurePlatformWorkspaceScaffold,
  evaluateChapterCacheState,
  executeSmartArchive,
  extractStorylineFileRelPaths,
  importGlobalAssets,
  importProjectAssets,
  linkGlobalAssetToProject,
  migrateSettingsDbFile,
  promoteProjectAssetToLibrary,
  queryGlobalAssets,
  queryProjectAssets,
  readBootstrapWorkspaceDir,
  readEditTimeline,
  readProjectJson,
  relinkGlobalOffline,
  relinkProjectAssetsOffline,
  resolveWorkspaceLayout,
  saveEditTimeline,
  saveGeneratedGlobalAsset,
  saveGeneratedProjectAsset,
  saveGeneratedShotFrame,
  saveIsolatedStorySketchFile,
  scanProjects,
  toProjectSummary,
  unlinkProjectAsset,
  updateGlobalAsset,
  updateProjectAsset,
  validateWorkspaceDirCandidate,
  verifyGlobalChecksums,
  verifyProjectAssetChecksums,
  writeBootstrapWorkspaceDir,
  writeJsonAtomic,
} from '@airdirector/core';
import { ThumbnailService, isThumbnailableMedia } from './thumbnail-service.js';

function resolveAppRoot(): string {
  const candidates = [path.resolve(app.getAppPath(), '../..'), '/opt/AirDirector'];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'pnpm-workspace.yaml'))) {
      return candidate;
    }
  }
  return '/opt/AirDirector';
}

function getDefaultWorkspaceDir(): string {
  return process.env.AIRDIRECTOR_WORKSPACE_DIR
    ? path.resolve(process.env.AIRDIRECTOR_WORKSPACE_DIR)
    : path.join(resolveAppRoot(), 'workspace');
}

function getBootstrapFilePath(): string {
  return path.join(app.getPath('userData'), 'workspace-bootstrap.json');
}

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.blend': 'application/x-blender',
  '.json': 'application/json',
  '.srt': 'text/plain; charset=utf-8',
};

let mainWindow: BrowserWindow | null = null;
let activeProjectId: string | null = null;
let activeProjectRoot: string | null = null;
let activeProjectDb: ProjectDB | null = null;
let activeWorkspaceLayout: WorkspaceConfigInfo | null = null;
let settingsDb: SettingsDB | null = null;
let libraryDb: LibraryDB | null = null;
let isQuitting = false;
const appSessionId = `sess_${crypto.randomUUID().slice(0, 12)}`;
const agentCliRunner = new AgentCliRunner();
const quitAbortHooks: Array<() => void> = [];
let watchdogInterval: NodeJS.Timeout | null = null;
const workstationWatchdogs = new Map<string, ComfyWatchdogService>();

const ENC_TOKEN_PREFIX = 'enc:';

function encryptWorkstationToken(plain: string): string {
  const trimmed = plain.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith(ENC_TOKEN_PREFIX)) return trimmed;
  if (safeStorage.isEncryptionAvailable()) {
    return `${ENC_TOKEN_PREFIX}${safeStorage.encryptString(trimmed).toString('base64')}`;
  }
  return trimmed;
}

function decryptWorkstationToken(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith(ENC_TOKEN_PREFIX)) return stored;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(
        Buffer.from(stored.slice(ENC_TOKEN_PREFIX.length), 'base64')
      );
    }
  } catch {
    return '';
  }
  return '';
}

function startWorkstationWatchdogLoop(): void {
  if (watchdogInterval) return;
  watchdogInterval = setInterval(() => {
    if (isQuitting) return;
    let workstations: ReturnType<SettingsDB['listWorkstations']>;
    try {
      workstations = getSettingsDb().listWorkstations().filter((w) => w.enabled);
    } catch {
      return;
    }
    for (const ws of workstations) {
      if (!ws.agentUrl) continue;
      let wd = workstationWatchdogs.get(ws.id);
      if (!wd) {
        const wsId = ws.id;
        wd = new ComfyWatchdogService({
          getServiceStatus: () => getSettingsDb().getWorkstation(wsId)?.serviceStatus ?? 'unknown',
          probeComfy: async () => {
            const cur = getSettingsDb().getWorkstation(wsId);
            if (!cur) return true;
            const token = decryptWorkstationToken(cur.authToken) || undefined;
            const client = new ComfyClient({ comfyUrl: cur.baseUrl, authToken: token, timeoutMs: 20_000 });
            const stats = await client.getSystemStats(20_000).catch(() => null);
            return Boolean(stats);
          },
          getQueueActiveCount: async () => {
            const cur = getSettingsDb().getWorkstation(wsId);
            if (!cur) return 0;
            const token = decryptWorkstationToken(cur.authToken) || undefined;
            const client = new ComfyClient({ comfyUrl: cur.baseUrl, authToken: token, timeoutMs: 10_000 });
            const q = await client.getQueueCount().catch(() => null);
            return q ? q.running + q.pending : 0;
          },
          isAgentReachable: async () => {
            const cur = getSettingsDb().getWorkstation(wsId);
            if (!cur?.agentUrl) return false;
            const token = decryptWorkstationToken(cur.authToken) || undefined;
            const agent = new AgentClient({ agentUrl: cur.agentUrl, authToken: token, timeoutMs: 6000 });
            const probeRes = await agent.probe().catch(() => null);
            return Boolean(probeRes?.reachable);
          },
          startService: async () => {
            const cur = getSettingsDb().getWorkstation(wsId);
            if (!cur?.agentUrl) return false;
            const token = decryptWorkstationToken(cur.authToken) || undefined;
            const agent = new AgentClient({ agentUrl: cur.agentUrl, authToken: token, timeoutMs: 30_000 });
            return agent.startService().catch(() => false);
          },
        });
        workstationWatchdogs.set(ws.id, wd);
      }
      void wd.tick().catch(() => {});
    }
  }, WATCHDOG_INTERVAL_MS);
  watchdogInterval.unref();
}

function getWorkspaceLayout(): WorkspaceConfigInfo {
  if (!activeWorkspaceLayout) {
    const defaultDir = getDefaultWorkspaceDir();
    activeWorkspaceLayout = ensurePlatformWorkspaceScaffold(defaultDir, defaultDir);
  }
  return resolveWorkspaceLayout(activeWorkspaceLayout.workspaceDir, getDefaultWorkspaceDir());
}

function getSettingsDb(): SettingsDB {
  if (!settingsDb) {
    const layout = getWorkspaceLayout();
    settingsDb = new SettingsDB(layout.settingsDbPath);
  }
  return settingsDb;
}

function getLibraryDb(): LibraryDB {
  if (!libraryDb) {
    const layout = getWorkspaceLayout();
    libraryDb = new LibraryDB(layout.libraryDbPath);
  }
  return libraryDb;
}

async function initializePlatformWorkspace(): Promise<void> {
  const defaultDir = getDefaultWorkspaceDir();
  const customDir = process.env.AIRDIRECTOR_WORKSPACE_DIR
    ? path.resolve(process.env.AIRDIRECTOR_WORKSPACE_DIR)
    : readBootstrapWorkspaceDir(getBootstrapFilePath());
  const targetDir = customDir ?? defaultDir;

  try {
    activeWorkspaceLayout = ensurePlatformWorkspaceScaffold(targetDir, defaultDir);
  } catch {
    // Fallback to default workspace if a custom external volume is currently unavailable.
    activeWorkspaceLayout = ensurePlatformWorkspaceScaffold(defaultDir, defaultDir);
  }

  // One-time safe migration from legacy <appRoot>/config/settings.db into <workspace>/config/settings.db
  const legacySettingsDbPath = process.env.AIRDIRECTOR_CONFIG_DIR
    ? path.join(path.resolve(process.env.AIRDIRECTOR_CONFIG_DIR), 'settings.db')
    : path.join(resolveAppRoot(), 'config', 'settings.db');
  if (!fs.existsSync(activeWorkspaceLayout.settingsDbPath) && fs.existsSync(legacySettingsDbPath)) {
    try {
      await migrateSettingsDbFile(legacySettingsDbPath, activeWorkspaceLayout.settingsDbPath);
    } catch {
      // If legacy migration fails, continue with a fresh settings.db rather than blocking startup.
    }
  }

  settingsDb = new SettingsDB(activeWorkspaceLayout.settingsDbPath);
}

async function switchWorkspaceDirectory(
  targetDir: string,
  options: { migrateSettings: boolean; persistAsCustom: boolean }
): Promise<SetWorkspaceDirResult> {
  const defaultDir = getDefaultWorkspaceDir();
  const resolvedTarget = validateWorkspaceDirCandidate(targetDir);
  const prevLayout = getWorkspaceLayout();

  if (resolvedTarget === prevLayout.workspaceDir) {
    activeWorkspaceLayout = ensurePlatformWorkspaceScaffold(resolvedTarget, defaultDir);
    if (!options.persistAsCustom) {
      writeBootstrapWorkspaceDir(getBootstrapFilePath(), null);
    }
    return {
      config: getWorkspaceLayout(),
      migratedSettings: false,
      reloadedExistingSettings: false,
    };
  }

  const nextLayout = ensurePlatformWorkspaceScaffold(resolvedTarget, defaultDir);
  const targetHasExistingDb = fs.existsSync(nextLayout.settingsDbPath);

  if (settingsDb) {
    await settingsDb.closeSafely();
    settingsDb = null;
  }
  if (libraryDb) {
    await libraryDb.closeSafely();
    libraryDb = null;
  }

  let migratedSettings = false;
  if (!targetHasExistingDb && options.migrateSettings) {
    migratedSettings = await migrateSettingsDbFile(
      prevLayout.settingsDbPath,
      nextLayout.settingsDbPath
    );
  }

  writeBootstrapWorkspaceDir(
    getBootstrapFilePath(),
    options.persistAsCustom && nextLayout.workspaceDir !== defaultDir ? nextLayout.workspaceDir : null
  );

  activeWorkspaceLayout = nextLayout;
  settingsDb = new SettingsDB(nextLayout.settingsDbPath);
  mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId ?? '');

  return {
    config: getWorkspaceLayout(),
    migratedSettings,
    reloadedExistingSettings: targetHasExistingDb,
  };
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'airmedia',
    privileges: {
      secure: true,
      standard: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

function getActiveSummary(): ProjectSummary | null {
  if (!activeProjectRoot) return null;
  try {
    return toProjectSummary(activeProjectRoot, readProjectJson(activeProjectRoot));
  } catch {
    return null;
  }
}

async function closeActiveProject(): Promise<void> {
  if (activeProjectDb) {
    await activeProjectDb.closeSafely();
    activeProjectDb = null;
  }
  activeProjectId = null;
  activeProjectRoot = null;
}

async function closeAllOnQuit(): Promise<void> {
  if (watchdogInterval) {
    clearInterval(watchdogInterval);
    watchdogInterval = null;
  }
  for (const hook of quitAbortHooks) {
    try {
      hook();
    } catch {
      // ignore abort hook errors
    }
  }
  agentCliRunner.cancelAll();
  await closeActiveProject();
  if (libraryDb) {
    await libraryDb.closeSafely();
    libraryDb = null;
  }
  if (settingsDb) {
    await settingsDb.closeSafely();
    settingsDb = null;
  }
}

function formatDetectedGpu(gpuName?: string, vramTotalGb?: number): string | undefined {
  if (!gpuName) return undefined;
  // Normalize ComfyUI device strings such as "cuda:0 NVIDIA GeForce RTX 5090 : cudaMallocAsync"
  const cleaned = gpuName
    .replace(/^cuda:\d+\s+/i, '')
    .replace(/\s*:\s*cuda\w+$/i, '')
    .trim();
  if (!cleaned) return undefined;
  if (vramTotalGb && vramTotalGb > 0 && !/\d+\s*gb/i.test(cleaned)) {
    return `${cleaned} ${Math.round(vramTotalGb)}GB`;
  }
  return cleaned;
}

async function testWorkstationEndpoint(id: string): Promise<WorkstationTestResult> {
  const db = getSettingsDb();
  const ws = db.getWorkstation(id);
  const checkedAt = new Date().toISOString();
  if (!ws) {
    return {
      workstationId: id,
      online: false,
      statusCode: null,
      latencyMs: 0,
      message: 'Workstation not found.',
      checkedAt,
    };
  }

  const comfyClient = new ComfyClient({ comfyUrl: ws.baseUrl, authToken: decryptWorkstationToken(ws.authToken) });
  const agentClient = ws.agentUrl
    ? new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) })
    : null;
  const telaAdapter = new TelaEngineAdapter({
    mode: ws.telaMode,
    comfyUrl: ws.baseUrl,
    telaUrl: ws.telaUrl || undefined,
    agentUrl: ws.agentUrl || undefined,
    authToken: decryptWorkstationToken(ws.authToken),
  });

  const [comfy, agent] = await Promise.all([
    comfyClient.probe(5000),
    agentClient ? agentClient.probe() : Promise.resolve(undefined),
  ]);

  let detectedGpuModel: string | undefined;
  let detectedTelaMode: TelaMode = 'embedded';
  let tela = await telaAdapter.probe();

  if (agentClient && agent?.reachable) {
    const [telemetry, proxyServices] = await Promise.all([
      agentClient.getSystemTelemetry().catch(() => null),
      agentClient.listProxyServices().catch(() => null),
    ]);
    if (telemetry?.gpuName) {
      detectedGpuModel = formatDetectedGpu(telemetry.gpuName, telemetry.vramTotalGb);
    }
    if (proxyServices?.tela?.reachable) {
      detectedTelaMode = 'standalone';
      tela = {
        reachable: true,
        statusCode: 200,
        latencyMs: agent.latencyMs,
        message: `Tela online via Agent relay (127.0.0.1:${proxyServices.tela.port})`,
      };
    } else {
      detectedTelaMode = 'embedded';
      tela = {
        reachable: comfy.reachable,
        statusCode: comfy.statusCode,
        latencyMs: comfy.latencyMs,
        message: 'Embedded mode (shares ComfyUI queue)',
      };
    }
  }

  if (!detectedGpuModel && comfy.reachable) {
    const stats = await comfyClient.getSystemStats(5000);
    if (stats?.gpuName) {
      detectedGpuModel = formatDetectedGpu(stats.gpuName, stats.vramTotalGb);
    }
  }

  const detectedProvider = inferWorkstationProvider(ws.baseUrl, ws.agentUrl);
  const online = comfy.reachable || Boolean(agent?.reachable);
  const latencyMs = comfy.latencyMs ?? agent?.latencyMs ?? 0;
  const parts: string[] = [];
  if (agent) parts.push(`Agent: ${agent.reachable ? 'OK' : 'Offline'}`);
  parts.push(`ComfyUI: ${comfy.reachable ? 'OK' : 'Offline'}`);
  if (detectedTelaMode === 'standalone') {
    parts.push('Tela: Agent Relay OK');
  }
  if (detectedGpuModel) {
    parts.push(detectedGpuModel);
  }

  await db.updateWorkstationStatus(
    id,
    online ? 'online' : 'offline',
    online ? latencyMs : null,
    checkedAt,
    comfy.reachable ? 'running' : 'stopped',
    {
      gpuModel: detectedGpuModel,
      provider: detectedProvider,
      telaMode: detectedTelaMode,
    }
  );

  return {
    workstationId: id,
    online,
    statusCode: comfy.statusCode ?? agent?.statusCode ?? null,
    latencyMs,
    message: parts.join(' · '),
    checkedAt,
    agent,
    comfy,
    tela,
    detectedGpuModel,
    detectedTelaMode,
    detectedProvider,
  };
}

async function performWorkstationAction(
  id: string,
  action: RemoteServiceAction
): Promise<RemoteServiceActionResult> {
  const db = getSettingsDb();
  const ws = db.getWorkstation(id);
  if (!ws) {
    return { ok: false, action, message: 'Workstation not found.' };
  }

  if (action === 'free_vram') {
    const comfy = new ComfyClient({ comfyUrl: ws.baseUrl, authToken: decryptWorkstationToken(ws.authToken) });
    const tela =
      ws.agentUrl || ws.telaUrl
        ? new TelaEngineAdapter({
            mode: ws.telaMode,
            comfyUrl: ws.baseUrl,
            telaUrl: ws.telaUrl || undefined,
            agentUrl: ws.agentUrl || undefined,
            authToken: decryptWorkstationToken(ws.authToken) || undefined,
          })
        : null;
    const [comfyOk, telaOk] = await Promise.all([
      comfy.freeVram(),
      tela ? tela.freeVram() : Promise.resolve(false),
    ]);
    const ok = comfyOk || telaOk;
    const parts: string[] = [];
    if (comfyOk) parts.push('ComfyUI');
    if (telaOk) parts.push('Tela');
    return {
      ok,
      action,
      message: ok
        ? `VRAM unloaded (/free: ${parts.join(' + ')}).`
        : 'Failed to call /free on ComfyUI / Tela.',
    };
  }

  if (action === 'tela_free_vram') {
    const tela = new TelaEngineAdapter({
      mode: ws.telaMode,
      comfyUrl: ws.baseUrl,
      telaUrl: ws.telaUrl || undefined,
      agentUrl: ws.agentUrl || undefined,
      authToken: decryptWorkstationToken(ws.authToken) || undefined,
    });
    const ok = await tela.freeVram();
    return {
      ok,
      action,
      message: ok ? 'Tela VRAM unloaded (/free).' : 'Failed to call Tela /free.',
    };
  }

  if (!ws.agentUrl) {
    return { ok: false, action, message: 'Agent (:6008) URL is required for lifecycle actions.' };
  }

  const agent = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });

  if (action === 'tela_start' || action === 'tela_stop' || action === 'tela_restart') {
    if (action === 'tela_start') {
      const res = await agent.startTela();
      return { ok: res.ok, action, message: res.message };
    }
    if (action === 'tela_stop') {
      const ok = await agent.stopTela();
      return { ok, action, message: ok ? 'Tela serve stopped.' : 'Failed to stop Tela serve.' };
    }
    const ok = await agent.restartTela();
    return { ok, action, message: ok ? 'Tela serve restarted.' : 'Failed to restart Tela serve.' };
  }

  const ok =
    action === 'start'
      ? await agent.startService()
      : action === 'stop'
        ? await agent.stopService()
        : await agent.restartService();

  if (ok) {
    await db.updateWorkstationStatus(
      id,
      action === 'stop' ? 'offline' : 'online',
      ws.lastLatencyMs,
      new Date().toISOString(),
      action === 'stop' ? 'stopped' : 'running'
    );
  }
  return {
    ok,
    action,
    message: ok ? `Agent action "${action}" succeeded.` : `Agent action "${action}" failed.`,
  };
}

function streamFileWithRange(
  filePath: string,
  request: Request,
  options?: { immutableCache?: boolean }
): Response {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return new Response('Not a file', { status: 404 });
    }
  } catch {
    return new Response('Media file not found', { status: 404 });
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const totalSize = stat.size;
  const rangeHeader = request.headers.get('range');
  const cacheHeaders: Record<string, string> = options?.immutableCache
    ? {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Access-Control-Allow-Origin': '*',
      }
    : { 'Access-Control-Allow-Origin': '*' };

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return new Response('Invalid Range header', {
        status: 416,
        headers: { 'Content-Range': `bytes */${totalSize}` },
      });
    }

    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalSize - 1) : totalSize - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
      return new Response('Range Not Satisfiable', {
        status: 416,
        headers: { 'Content-Range': `bytes */${totalSize}` },
      });
    }

    const nodeStream = fs.createReadStream(filePath, { start, end });
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

    return new Response(webStream, {
      status: 206,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
        ...cacheHeaders,
      },
    });
  }

  const nodeStream = fs.createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

  return new Response(webStream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(totalSize),
      'Accept-Ranges': 'bytes',
      ...cacheHeaders,
    },
  });
}

const thumbnailService = new ThumbnailService(() => getWorkspaceLayout().cacheDir);

function cleanupThumbnailIfUnreferenced(sha256: string | null | undefined): void {
  if (!sha256) return;
  try {
    if (getLibraryDb().getAsset(sha256)) return;
  } catch {
    // ignore if library db not ready
  }
  try {
    if (activeProjectDb?.findProjectAssetBySha256(sha256)) return;
  } catch {
    // ignore
  }
  try {
    if (activeProjectDb?.findShotFrameBySha256(sha256)) return;
  } catch {
    // ignore
  }
  thumbnailService.deleteThumbnail(sha256);
}

async function serveAirMediaFile(
  resolvedAbs: string,
  url: URL,
  request: Request
): Promise<Response> {
  const wantsThumb = url.searchParams.get('thumb') === '1';
  if (!wantsThumb) {
    return streamFileWithRange(resolvedAbs, request);
  }

  const shaHint = url.searchParams.get('sha');
  if (shaHint) {
    const cached = thumbnailService.getExistingThumbnailPath(shaHint);
    if (cached) {
      return streamFileWithRange(cached, request, { immutableCache: true });
    }
  }

  if (isThumbnailableMedia(resolvedAbs)) {
    const thumbPath = await thumbnailService.ensureThumbnail(resolvedAbs, shaHint);
    if (thumbPath) {
      return streamFileWithRange(thumbPath, request, { immutableCache: true });
    }
  }

  return streamFileWithRange(resolvedAbs, request);
}

function registerAirMediaProtocol(): void {
  protocol.handle('airmedia', async (request) => {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);

    if (url.host === 'library') {
      const relPath = parts.map((segment) => decodeURIComponent(segment)).join('/');
      if (!relPath) {
        return new Response('Missing path', { status: 400 });
      }
      try {
        const resolvedAbs = RelativePathGuard.resolveInsideProject(
          getWorkspaceLayout().libraryDir,
          relPath
        );
        return await serveAirMediaFile(resolvedAbs, url, request);
      } catch {
        return new Response('Forbidden path', { status: 403 });
      }
    }

    if (url.host === 'shot-frame') {
      const reqProjectId = parts.shift();
      const relPath = parts.map((segment) => decodeURIComponent(segment)).join('/');

      if (!reqProjectId || reqProjectId !== activeProjectId || !activeProjectRoot) {
        return new Response('Project not active (isolated)', { status: 403 });
      }

      try {
        const safeRel = RelativePathGuard.assertShotFrameRelPath(relPath);
        const resolvedAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, safeRel);
        return await serveAirMediaFile(resolvedAbs, url, request);
      } catch {
        return new Response('Forbidden shot frame path', { status: 403 });
      }
    }

    if (url.host !== 'project') {
      return new Response('Unsupported airmedia host', { status: 404 });
    }
    const reqProjectId = parts.shift();
    const relPath = parts.map((segment) => decodeURIComponent(segment)).join('/');

    // Strict project isolation: only serve media belonging to the currently active project.
    if (!reqProjectId || reqProjectId !== activeProjectId || !activeProjectRoot) {
      return new Response('Project not active (isolated)', { status: 403 });
    }

    // Strict mutual isolation: resource asset URLs cannot access isolated shot frame storage (02_frames/).
    if (RelativePathGuard.isShotFrameRelPath(relPath)) {
      return new Response('Shot frames are isolated from project resource assets', { status: 403 });
    }

    // Security allowlist: only expose project media/asset directories (never project.db, -wal, -shm, or project.json).
    const allowedMediaPrefixes = ['01_brief/', '02_takes/', '03_edit/', '04_out/', 'archive/'];
    if (
      !allowedMediaPrefixes.some((prefix) => relPath.startsWith(prefix)) ||
      /\.(db|db-wal|db-shm|sqlite|sqlite3)$/i.test(relPath)
    ) {
      return new Response('Forbidden project file', { status: 403 });
    }

    try {
      const resolvedAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, relPath);
      return await serveAirMediaFile(resolvedAbs, url, request);
    } catch {
      return new Response('Forbidden path', { status: 403 });
    }
  });
}

function registerIpcHandlers(): void {
  let cachedGitMeta: { commit: string | null; branch: string | null } | null = null;
  const readGitMeta = (): { commit: string | null; branch: string | null } => {
    if (cachedGitMeta) return cachedGitMeta;
    const repoDir = resolveAppRoot();
    let commit: string | null = null;
    let branch: string | null = null;
    try {
      commit =
        execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
          cwd: repoDir,
          encoding: 'utf8',
          timeout: 1500,
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim() || null;
      branch =
        execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: repoDir,
          encoding: 'utf8',
          timeout: 1500,
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim() || null;
    } catch {
      // Running outside a git checkout or git unavailable
    }
    cachedGitMeta = { commit, branch };
    return cachedGitMeta;
  };

  ipcMain.handle(IPC_CHANNELS.APP_GET_VERSION_INFO, (): AppVersionInfo => {
    const git = readGitMeta();
    const agentDirCandidates = [
      resolveAgentAssetsDir(),
      path.join(resolveAppRoot(), 'packages', 'engines', 'assets', 'agent'),
      path.resolve(app.getAppPath(), '../../packages/engines/assets/agent'),
    ];
    const agentDir =
      agentDirCandidates.find((p) => p && fs.existsSync(path.join(p, 'comfy_agent.py'))) ??
      agentDirCandidates[0];
    return {
      appName: app.getName() || 'AirDirector',
      appVersion: app.getVersion() || '0.1.0',
      gitCommit: git.commit,
      gitBranch: git.branch,
      electronVersion: process.versions.electron ?? '',
      nodeVersion: process.versions.node ?? '',
      chromeVersion: process.versions.chrome ?? '',
      platform: process.platform,
      arch: process.arch,
      bundledProbe: getBundledAgentVersionInfo(agentDir),
    };
  });

  ipcMain.handle(IPC_CHANNELS.APP_LIST_PROJECTS, () => {
    const map = new Map<string, ProjectSummary>();
    const workspaceProjectsDir = getWorkspaceLayout().projectsDir;
    for (const summary of scanProjects(workspaceProjectsDir)) {
      map.set(summary.projectId, summary);
    }
    const legacyProjectsDir = process.env.AIRDIRECTOR_PROJECTS_DIR
      ? path.resolve(process.env.AIRDIRECTOR_PROJECTS_DIR)
      : path.join(resolveAppRoot(), 'projects');
    if (legacyProjectsDir !== workspaceProjectsDir && fs.existsSync(legacyProjectsDir)) {
      for (const summary of scanProjects(legacyProjectsDir)) {
        if (!map.has(summary.projectId)) {
          map.set(summary.projectId, summary);
        }
      }
    }
    for (const loc of getSettingsDb().listProjectLocations()) {
      if (map.has(loc.projectId)) continue;
      try {
        if (fs.existsSync(path.join(loc.rootPath, 'project.json'))) {
          const summary = toProjectSummary(loc.rootPath, readProjectJson(loc.rootPath));
          map.set(summary.projectId, summary);
        }
      } catch {
        // Skip unreachable or corrupted external folders safely.
      }
    }
    return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });

  ipcMain.handle(IPC_CHANNELS.APP_GET_ACTIVE_PROJECT, () => getActiveSummary());

  ipcMain.handle(IPC_CHANNELS.APP_GET_DEFAULT_PROJECTS_DIR, () => getWorkspaceLayout().projectsDir);

  ipcMain.handle(IPC_CHANNELS.PROJECT_CREATE, async (_event, rawInput: unknown) => {
    const input = CreateProjectInputSchema.parse(rawInput);
    const targetParent = input.parentDir
      ? path.resolve(input.parentDir)
      : getWorkspaceLayout().projectsDir;
    const created = await createProjectScaffold(targetParent, input);
    await getSettingsDb().registerProjectLocation(created.summary.projectId, created.projectRoot);
    await closeActiveProject();
    activeProjectId = created.summary.projectId;
    activeProjectRoot = created.projectRoot;
    activeProjectDb = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return created.summary;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_OPEN, async (_event, projectId: string) => {
    if (!projectId || projectId.includes('/') || projectId.includes('..')) {
      throw new Error('Invalid project id.');
    }
    const registered = getSettingsDb().getProjectLocation(projectId);
    const workspaceProjectPath = path.join(getWorkspaceLayout().projectsDir, projectId);
    const legacyProjectPath = path.join(resolveAppRoot(), 'projects', projectId);
    const projectRoot =
      registered && fs.existsSync(path.join(registered, 'project.json'))
        ? registered
        : fs.existsSync(path.join(workspaceProjectPath, 'project.json'))
          ? workspaceProjectPath
          : legacyProjectPath;
    const summary = toProjectSummary(projectRoot, readProjectJson(projectRoot));
    await closeActiveProject();
    activeProjectId = summary.projectId;
    activeProjectRoot = projectRoot;
    activeProjectDb = new ProjectDB(path.join(projectRoot, 'project.db'));
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return summary;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_CLOSE, async () => {
    await closeActiveProject();
  });

  ipcMain.handle(IPC_CHANNELS.CHAPTER_LIST, () => {
    return activeProjectDb ? activeProjectDb.listChapters() : [];
  });

  ipcMain.handle(IPC_CHANNELS.CHAPTER_CREATE, async (_event, code: string, title: string) => {
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const cleanCode = String(code ?? '').trim();
    const cleanTitle = String(title ?? '').trim();
    if (!cleanCode || !cleanTitle) {
      throw new Error('Scene code and title are required.');
    }
    const existing = activeProjectDb.listChapters();
    const nextSortOrder =
      existing.length > 0 ? Math.max(...existing.map((c) => c.sortOrder)) + 1 : 1;
    const chapter = await activeProjectDb.createChapter({
      id: `${activeProjectId}-${cleanCode}`,
      code: cleanCode,
      title: cleanTitle,
      sortOrder: nextSortOrder,
    });
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return chapter;
  });

  ipcMain.handle(IPC_CHANNELS.CHAPTER_DELETE, async (_event, chapterId: unknown) => {
    if (!activeProjectDb || !activeProjectId || !activeProjectRoot) {
      throw new Error('No active project.');
    }
    if (typeof chapterId !== 'string' || !chapterId.trim()) {
      throw new Error('chapterId is required.');
    }
    const prevChapter = activeProjectDb.listChapters().find((c) => c.id === chapterId);
    const prevStorylinePaths = extractStorylineFileRelPaths(prevChapter?.storyline);
    const deleted = await activeProjectDb.deleteChapter(chapterId);
    if (deleted) {
      if (prevStorylinePaths.length > 0) {
        await cleanupOrphanedStorylineFiles(
          activeProjectRoot,
          activeProjectDb,
          prevStorylinePaths
        );
      }
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    }
    return deleted;
  });

  ipcMain.handle(IPC_CHANNELS.CHAPTER_REORDER, async (_event, orderedIds: unknown) => {
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    if (!Array.isArray(orderedIds) || !orderedIds.every((id) => typeof id === 'string')) {
      throw new Error('Invalid chapter order payload.');
    }
    const reordered = await activeProjectDb.reorderChapters(orderedIds);
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return reordered;
  });

  ipcMain.handle(
    IPC_CHANNELS.CHAPTER_UPDATE_CONTINUITY,
    async (_event, chapterId: unknown, continuityNote: unknown) => {
      if (!activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      if (typeof chapterId !== 'string' || !chapterId.trim()) {
        throw new Error('chapterId is required.');
      }
      if (typeof continuityNote !== 'string') {
        throw new Error('continuityNote must be a string.');
      }
      const updated = await activeProjectDb.updateChapterContinuity(
        chapterId,
        continuityNote.slice(0, 4000)
      );
      if (updated) {
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return updated;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.CHAPTER_UPDATE_STORYLINE,
    async (_event, chapterId: unknown, rawStoryline: unknown) => {
      if (!activeProjectDb || !activeProjectId || !activeProjectRoot) {
        throw new Error('No active project.');
      }
      if (typeof chapterId !== 'string' || !chapterId.trim()) {
        throw new Error('chapterId is required.');
      }
      const prevChapter = activeProjectDb.listChapters().find((c) => c.id === chapterId);
      const prevPaths = extractStorylineFileRelPaths(prevChapter?.storyline);
      const parsedStoryline =
        rawStoryline === null || rawStoryline === undefined
          ? null
          : ChapterStorylineDocSchema.parse(rawStoryline);
      const updated = await activeProjectDb.updateChapterStoryline(chapterId, parsedStoryline);
      if (updated) {
        if (prevPaths.length > 0) {
          const nextSet = new Set(extractStorylineFileRelPaths(parsedStoryline));
          const removedPaths = prevPaths.filter((p) => !nextSet.has(p));
          if (removedPaths.length > 0) {
            await cleanupOrphanedStorylineFiles(activeProjectRoot, activeProjectDb, removedPaths);
          }
        }
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return updated;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.CHAPTER_UPDATE_ANCHOR_PACK,
    async (_event, chapterId: unknown, rawPack: unknown) => {
      if (!activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      if (typeof chapterId !== 'string' || !chapterId.trim()) {
        throw new Error('chapterId is required.');
      }
      const parsedPack = SceneAnchorPackSchema.parse(rawPack);
      const updated = await activeProjectDb.updateChapterAnchorPack(chapterId, parsedPack);
      if (updated) {
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return updated;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.STORYLINE_RUN_BLENDER_MULTICAM,
    async (_event, rawInput: unknown) => {
      if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
        throw new Error('请先打开一个项目后再生成场景多机位 Blender 白模。');
      }
      const payload = (rawInput ?? {}) as {
        chapterId?: unknown;
        sceneTitle?: unknown;
        sceneDescription?: unknown;
        pythonCode?: unknown;
      };
      const chapterId = typeof payload.chapterId === 'string' ? payload.chapterId.trim() : '';
      if (!chapterId) {
        throw new Error('chapterId 不能为空');
      }
      const chapter = activeProjectDb.listChapters().find((c) => c.id === chapterId);
      if (!chapter) {
        throw new Error('未找到对应场次章节');
      }
      const sceneTitle =
        typeof payload.sceneTitle === 'string' && payload.sceneTitle.trim()
          ? payload.sceneTitle.trim()
          : chapter.title;
      const sceneDescription =
        typeof payload.sceneDescription === 'string' ? payload.sceneDescription.trim() : '';
      const rawCustomPy =
        typeof payload.pythonCode === 'string' && payload.pythonCode.trim()
          ? extractBlenderPythonScript(payload.pythonCode) ?? payload.pythonCode.trim()
          : '';
      const pythonCode =
        rawCustomPy ||
        buildDefaultSceneMultiCamBpyScript({
          sceneTitle,
          sceneDescription: sceneDescription || chapter.continuityNote,
        });

      const slug = chapter.code.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'scene';
      const scriptAsset = await saveGeneratedProjectAsset(
        activeProjectRoot,
        activeProjectDb,
        'concept_drafts',
        {
          data: Buffer.from(pythonCode, 'utf8'),
          fileName: `${slug}_multicam_stage.py`,
          title: `${chapter.code} ${sceneTitle} · Blender 多机位白模脚本`,
          tags: ['blender白模', '多机位白模', 'bpy', chapter.code.toLowerCase()],
          metadata: {
            generator: rawCustomPy ? 'agent-cli:blender-multicam' : 'airdirector:blender-multicam',
            conceptRole: 'scene_sketch',
            chapterId,
          },
        }
      );

      const blenderBin = findLocalBlenderExecutable();
      const blenderAvailable = Boolean(blenderBin);
      let blendRelPath: string | null = null;
      let blenderError: string | null = null;
      const nowIso = new Date().toISOString();
      const prevPack = chapter.storyline?.anchorPack;
      const prevCams = prevPack?.blenderStage?.cameras ?? [];
      const nextCameras: SceneBlenderCameraPlate[] = [];

      if (blenderBin) {
        try {
          const rendered = await runBlenderMultiCamStage({
            blenderBin,
            pythonCode,
            timeoutMs: 120_000,
          });
          if (rendered.blendBuffer && rendered.blendBuffer.length > 0) {
            const blendAsset = await saveGeneratedProjectAsset(
              activeProjectRoot,
              activeProjectDb,
              'concept_drafts',
              {
                data: rendered.blendBuffer,
                fileName: `${slug}_multicam_stage.blend`,
                title: `${chapter.code} ${sceneTitle} · Blender 场景工程`,
                tags: ['blender白模', '多机位白模', 'blend', chapter.code.toLowerCase()],
                metadata: {
                  generator: 'blender:multicam-cli',
                  chapterId,
                },
              }
            );
            blendRelPath = blendAsset.relPath;
          }
          for (const cam of rendered.cameras) {
            const savedCam = await saveGeneratedProjectAsset(
              activeProjectRoot,
              activeProjectDb,
              'concept_drafts',
              {
                data: cam.pngBuffer,
                fileName: `${slug}_${cam.id.toLowerCase()}_clay.png`,
                title: `${chapter.code} · ${cam.label} 白模`,
                tags: ['blender白模', '多机位白模', '机位白模', chapter.code.toLowerCase()],
                metadata: {
                  generator: 'blender:multicam-cli',
                  chapterId,
                  cameraId: cam.id,
                  lensMm: cam.lensMm,
                  cameraRole: cam.role,
                },
              }
            );
            const savedAbs = RelativePathGuard.resolveInsideProject(
              activeProjectRoot,
              savedCam.relPath
            );
            void thumbnailService.ensureThumbnail(savedAbs, savedCam.sha256).catch(() => {});
            const prevMatch = prevCams.find((p) => p.id === cam.id);
            nextCameras.push({
              id: cam.id,
              label: cam.label,
              lensMm: cam.lensMm,
              role: cam.role,
              clayRelPath: savedCam.relPath,
              claySha256: savedCam.sha256,
              photorealRelPath: prevMatch?.photorealRelPath ?? null,
              photorealSha256: prevMatch?.photorealSha256 ?? null,
              photorealAssetId: prevMatch?.photorealAssetId ?? null,
              updatedAt: nowIso,
            });
          }
        } catch (err) {
          blenderError = err instanceof Error ? err.message : String(err);
        }
      } else {
        blenderError =
          '本机未检测到 Blender（支持 /Applications/Blender.app 或 Homebrew blender）。已保存多机位 .py 脚本，安装 Blender 后点击重渲即可秒出全部机位白模。';
      }

      const masterCameraId =
        nextCameras.find((c) => c.role === 'master_wide')?.id ??
        nextCameras[0]?.id ??
        prevPack?.blenderStage?.masterCameraId ??
        'CAM_01_WIDE';

      const updatedChapter = await activeProjectDb.updateChapterAnchorPack(chapterId, {
        defaultReferences: prevPack?.defaultReferences ?? [],
        opticalStyleSuffix:
          prevPack?.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
        lockedAt: prevPack?.lockedAt ?? null,
        blenderStage: {
          scriptRelPath: scriptAsset.relPath,
          blendRelPath: blendRelPath ?? prevPack?.blenderStage?.blendRelPath ?? null,
          masterCameraId,
          cameras: nextCameras.length > 0 ? nextCameras : prevCams,
          updatedAt: nowIso,
        },
      });
      if (updatedChapter) {
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }

      return {
        blenderAvailable,
        scriptRelPath: scriptAsset.relPath,
        blendRelPath,
        cameras: nextCameras.length > 0 ? nextCameras : prevCams,
        blenderError,
        chapter: updatedChapter,
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.FRAMES_LIST_BY_SHOT,
    (_event, rawChapterId: unknown, rawShotId: unknown): ShotFrameRecord[] => {
      if (!activeProjectDb) return [];
      const chapterId = typeof rawChapterId === 'string' ? rawChapterId.trim() : '';
      const shotId = typeof rawShotId === 'string' ? rawShotId.trim() : '';
      if (!chapterId || !shotId) return [];
      return activeProjectDb.listShotFramesByShot(chapterId, shotId);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.FRAMES_LIST_BY_CHAPTER,
    (_event, rawChapterId: unknown): ShotFrameRecord[] => {
      if (!activeProjectDb) return [];
      const chapterId = typeof rawChapterId === 'string' ? rawChapterId.trim() : '';
      if (!chapterId) return [];
      return activeProjectDb.listShotFramesByChapter(chapterId);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.FRAMES_DELETE,
    async (_event, rawFrameId: unknown, deleteFile = true): Promise<boolean> => {
      if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
        throw new Error('请先打开一个项目后再删除首尾帧。');
      }
      const frameId = typeof rawFrameId === 'string' ? rawFrameId.trim() : '';
      if (!frameId) return false;
      const res = await deleteShotFrameResource(
        activeProjectRoot,
        activeProjectDb,
        frameId,
        Boolean(deleteFile)
      );
      if (res.deleted) {
        cleanupThumbnailIfUnreferenced(res.sha256);
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return res.deleted;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.FRAMES_GENERATE,
    async (_event, rawInput: unknown): Promise<GenerateShotFrameResult> => {
      if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
        throw new Error('请先打开一个项目后再进行镜头首尾帧布景。');
      }
      const input = GenerateShotFrameInputSchema.parse(rawInput);
      const chapter = activeProjectDb.listChapters().find((c) => c.id === input.chapterId);
      if (!chapter) {
        throw new Error('未找到目标场景，无法定位首尾帧存储路径。');
      }
      const shot = activeProjectDb
        .listShotsByChapter(input.chapterId)
        .find((s) => s.id === input.shotId);
      if (!shot) {
        throw new Error('未在当前场景下找到对应镜头。');
      }

      const workstations = getSettingsDb().listWorkstations().filter((w) => w.enabled);
      const targetWs =
        (input.workstationId
          ? workstations.find((w) => w.id === input.workstationId)
          : undefined) ??
        workstations.find((w) => w.isDefault) ??
        workstations[0];
      if (!targetWs) {
        throw new Error('未找到可用的远程算力节点，请先在「设置 → 算力工作站」中启用 Tela 节点。');
      }

      const refBuffers: Array<{
        fileName: string;
        mimeType: string;
        data: Buffer;
        sha256: string;
        remotePath?: string | null;
      }> = [];
      for (const ref of input.references) {
        let absPath: string;
        if (ref.kind === 'shot_frame') {
          const safeFrameRel = RelativePathGuard.assertShotFrameRelPath(ref.relPath);
          absPath = RelativePathGuard.resolveInsideProject(activeProjectRoot, safeFrameRel);
        } else if (ref.kind === 'project') {
          const safeAssetRel = RelativePathGuard.assertResourceAssetRelPath(ref.relPath);
          absPath = RelativePathGuard.resolveInsideProject(activeProjectRoot, safeAssetRel);
        } else if (ref.kind === 'global') {
          absPath = RelativePathGuard.resolveInsideProject(
            getWorkspaceLayout().libraryDir,
            ref.relPath
          );
        } else {
          if (!path.isAbsolute(ref.absPath)) {
            throw new Error('本地参考图路径无效。');
          }
          absPath = path.resolve(ref.absPath);
        }
        if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
          throw new Error(`参考图文件不存在：${ref.fileName ?? path.basename(absPath)}`);
        }
        const data = fs.readFileSync(absPath);
        const fileName = ref.fileName || path.basename(absPath);
        const mimeType = detectMimeType(absPath);
        const sha256 = crypto.createHash('sha256').update(data).digest('hex');
        refBuffers.push({ fileName, mimeType, data, sha256 });
      }

      const seed =
        typeof input.seed === 'number' && input.seed >= 0
          ? input.seed
          : crypto.randomInt(1, 2_147_483_647);
      const jobId =
        input.jobId ?? `frame-${input.slot}-${crypto.randomUUID().slice(0, 10)}`;
      const startedAt = Date.now();

      const telaImgAdapter =
        targetWs.agentUrl || targetWs.telaUrl
          ? new TelaEngineAdapter({
              mode: targetWs.telaMode,
              comfyUrl: targetWs.baseUrl,
              telaUrl: targetWs.telaUrl || undefined,
              agentUrl: targetWs.agentUrl || undefined,
              authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
            })
          : null;
      const agentForTelaImg = targetWs.agentUrl
        ? new AgentClient({
            agentUrl: targetWs.agentUrl,
            authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
          })
        : null;
      if (!telaImgAdapter) {
        throw new Error(
          '当前算力工作站未配置 Agent (:6008) 或 Tela 地址，无法调用 Tela H3-Image 引擎。'
        );
      }

      let probe = await telaImgAdapter.probeStandalone();
      if (!probe.reachable && agentForTelaImg) {
        const startRes = await agentForTelaImg.startTela().catch(() => null);
        if (startRes?.ok) {
          probe = await telaImgAdapter.probeStandalone();
        }
      }
      if (!probe.reachable) {
        throw new Error(
          `Tela 推理引擎未就绪（${probe.message}）。请先在「设置 → 算力工作站 → 巡检/对齐」中部署并启动 Tela。`
        );
      }

      const installedCards = await telaImgAdapter.listModels().catch(() => []);
      const telaImgModels = installedCards.map((c) => c.id);
      const effectiveSteps = input.steps ?? 6;
      let builtTelaImage = buildTelaImageRequest({
        prompt: input.prompt,
        seed,
        aspectRatio: input.aspectRatio,
        upscale4k: input.upscale4k,
        refImages: refBuffers,
        availableModels: telaImgModels,
        steps: effectiveSteps,
        negativePrompt: input.negativePrompt,
      });

      const controller = new AbortController();
      activeAssetGenJobs.set(jobId, controller);
      const shotCode = `S${String(shot.shotNo).padStart(3, '0')}`;
      const slotLabel =
        input.slot === 'scene_ref' ? '参考场景' : input.slot === 'start' ? '首帧' : '尾帧';
      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'asset_image',
          projectId: activeProjectId,
          scope: 'project',
          workstationId: targetWs.id,
          priority: 'interactive',
          label: `布景${slotLabel} · ${chapter.code} ${shotCode}`,
          percent: 5,
          status: 'queued',
          message: `等待算力节点「${targetWs.name}」空闲…`,
        },
        () => {
          controller.abort();
        }
      );

      emitAssetGenProgress({
        jobId,
        stage: 'queued',
        percent: 5,
        message: `等待算力节点「${targetWs.name}」空闲…`,
      });

      let result: GenerateShotFrameResult | null = null;
      try {
        await gpuJobScheduler.enqueue({
          jobId,
          serverId: targetWs.id,
          workflowShape: builtTelaImage.workflowShape,
          run: async ({ previousShape }) => {
            if (controller.signal.aborted) {
              throw new Error('已取消布景生成任务');
            }
            const client = new ComfyClient({
              comfyUrl: targetWs.baseUrl,
              authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
            });
            if (previousShape === null || !previousShape.startsWith('tela:')) {
              try {
                await client.freeVram();
              } catch {
                // Non-fatal
              }
            }

            const extFromName = (name: string): string => {
              const m = /\.([a-z0-9]+)$/i.exec(name);
              return m ? m[1].toLowerCase() : 'png';
            };
            if (agentForTelaImg && refBuffers.length > 0) {
              emitAssetGenProgress({
                jobId,
                stage: 'uploading',
                percent: 14,
                message: `正在按 SHA-256 同步 ${refBuffers.length} 张参考图至 Tela 缓存…`,
              });
              for (const rf of refBuffers) {
                const remotePath = await agentForTelaImg.ensureTelaRefUploaded(
                  rf.sha256,
                  extFromName(rf.fileName),
                  rf.data,
                  controller.signal
                );
                if (remotePath) {
                  rf.remotePath = remotePath;
                }
              }
              builtTelaImage = buildTelaImageRequest({
                prompt: input.prompt,
                seed,
                aspectRatio: input.aspectRatio,
                upscale4k: input.upscale4k,
                refImages: refBuffers,
                availableModels: telaImgModels,
                steps: effectiveSteps,
                negativePrompt: input.negativePrompt,
              });
            }

            emitAssetGenProgress({
              jobId,
              stage: 'submitting',
              percent: 24,
              message: `正在提交 Tela H3-Image 布景${slotLabel} (${builtTelaImage.width}×${builtTelaImage.height})…`,
            });

            const stageLabelMap: Record<string, string> = {
              queued: '队列等待',
              preparing: '准备参考图',
              calibrating: 'CUDA 校准',
              encoding: '编码多模态条件',
              sampling: 'H3-Image 采样',
              decoding: '图像 VAE 解码',
              muxing: '无损 PNG 封装',
            };

            const submitted = await telaImgAdapter.submitImage(
              builtTelaImage.payload,
              controller.signal
            );
            let completedImgJob: Awaited<ReturnType<typeof telaImgAdapter.waitForImage>>;
            let finalBuffer: Buffer;
            try {
              completedImgJob = await telaImgAdapter.waitForImage(submitted.id, {
                pollIntervalMs: 800,
                timeoutMs: 600_000,
                useSse: true,
                signal: controller.signal,
                onProgress: (prog, status, elapsedSec, detail) => {
                  const pct = Math.round(26 + (prog / 100) * 60);
                  const stageText = detail?.stage
                    ? stageLabelMap[detail.stage] ?? detail.stage
                    : status === 'queued'
                      ? '队列等待'
                      : '推理中';
                  const stepText =
                    detail?.steps && detail.steps > 0
                      ? ` (${detail.step ?? 0}/${detail.steps})`
                      : '';
                  emitAssetGenProgress({
                    jobId,
                    stage: 'running',
                    percent: pct,
                    step: detail?.step ?? prog,
                    maxSteps:
                      detail?.steps && detail.steps > 0 ? detail.steps : builtTelaImage.steps,
                    message: `Tela ${stageText}${stepText} ${prog}%${typeof elapsedSec === 'number' ? ` · ${elapsedSec.toFixed(1)}s` : ''}…`,
                  });
                },
              });

              emitAssetGenProgress({
                jobId,
                stage: 'downloading',
                percent: 88,
                message: '正在从 Tela 回传首尾帧图像…',
              });
              finalBuffer = await telaImgAdapter.downloadImage(submitted.id, controller.signal);
            } finally {
              await telaImgAdapter.deleteImage(submitted.id);
            }

            const finalWidth = completedImgJob.metrics?.output_width ?? builtTelaImage.width;
            const finalHeight = completedImgJob.metrics?.output_height ?? builtTelaImage.height;
            const upscaled4k = builtTelaImage.upscaled4k;
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const outFileName = `${input.slot}_${timestamp}_${seed}.png`;

            emitAssetGenProgress({
              jobId,
              stage: 'saving',
              percent: 96,
              message: `正在按场景与镜头落盘至 02_frames/…`,
            });

            const saved = await saveGeneratedShotFrame(activeProjectRoot!, activeProjectDb!, {
              chapterId: input.chapterId,
              shotId: input.shotId,
              slot: input.slot,
              data: finalBuffer,
              fileName: outFileName,
              seed,
              width: finalWidth,
              height: finalHeight,
              engine: 'tela',
              prompt: input.prompt,
              metadata: {
                generator: 'tela:h3-image:shot-frame',
                model: builtTelaImage.model,
                telaMetrics: completedImgJob.metrics ?? null,
                aspectRatio: input.aspectRatio,
                upscaled4k,
                steps: effectiveSteps,
                referenceCount: refBuffers.length,
                workstationId: targetWs.id,
                workstationName: targetWs.name,
                normalizedPrompt: builtTelaImage.normalizedPrompt,
                negativePrompt: input.negativePrompt,
              },
            });

            if (input.autoBind) {
              await activeProjectDb!.updateShotBrief(input.shotId, {
                shootMode: input.slot === 'scene_ref' ? 'ingredients' : 'frames',
                ...(input.slot === 'scene_ref'
                  ? { sceneRefRelPath: saved.record.relPath }
                  : input.slot === 'start'
                    ? { startFrameRelPath: saved.record.relPath, startFrameSource: 'local' }
                    : { endFrameRelPath: saved.record.relPath, endFrameSource: 'local' }),
              });
            }

            const savedAbs = RelativePathGuard.resolveInsideProject(
              activeProjectRoot!,
              saved.record.relPath
            );
            void thumbnailService.ensureThumbnail(savedAbs, saved.record.sha256).catch(() => {});
            mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId!);

            result = {
              jobId,
              frameId: saved.record.id,
              chapterId: saved.record.chapterId,
              shotId: saved.record.shotId,
              slot: saved.record.slot,
              sha256: saved.record.sha256,
              relPath: saved.record.relPath,
              fileName: path.basename(saved.record.relPath),
              seed: saved.record.seed,
              width: finalWidth,
              height: finalHeight,
              durationMs: Date.now() - startedAt,
              deduplicated: saved.deduplicated,
              upscaled4k,
              engine: 'tela',
              createdAt: saved.record.createdAt,
            };

            emitAssetGenProgress({
              jobId,
              stage: 'completed',
              percent: 100,
              message: `布景${slotLabel}已独立存入 ${saved.record.relPath}`,
            });
          },
        });
      } catch (err) {
        const cancelled = controller.signal.aborted;
        emitAssetGenProgress({
          jobId,
          stage: cancelled ? 'cancelled' : 'failed',
          percent: 0,
          message: cancelled
            ? '已取消布景生成任务'
            : err instanceof Error
              ? err.message
              : String(err),
        });
        throw err;
      } finally {
        activeAssetGenJobs.delete(jobId);
      }

      if (!result) {
        throw new Error('首尾帧布景任务未产生结果。');
      }
      return result;
    }
  );

  ipcMain.handle(IPC_CHANNELS.FRAMES_RUN_QA, async (_event, rawShotId: unknown) => {
    if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
      throw new Error('请先打开一个项目后再执行首尾帧质检。');
    }
    const shotId = typeof rawShotId === 'string' ? rawShotId.trim() : '';
    if (!shotId) {
      throw new Error('shotId 不能为空');
    }
    const shot = activeProjectDb.listAllShots().find((s) => s.id === shotId);
    if (!shot) {
      throw new Error('未找到对应镜头');
    }
    const resolveFrameAbs = (
      relPath?: string | null,
      source?: 'local' | 'global_link'
    ): string | null => {
      if (!relPath) return null;
      try {
        const root =
          source === 'global_link' ? getWorkspaceLayout().libraryDir : activeProjectRoot!;
        return RelativePathGuard.resolveInsideProject(root, relPath);
      } catch {
        return null;
      }
    };
    const startPath = resolveFrameAbs(shot.brief?.startFrameRelPath, shot.brief?.startFrameSource);
    const endPath = resolveFrameAbs(shot.brief?.endFrameRelPath, shot.brief?.endFrameSource);
    const qa = await analyzeShotFramePairQa({ startPath, endPath });
    await activeProjectDb.updateShotBrief(shotId, { frameQa: qa });
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return qa;
  });

  const findLocalBlenderExecutable = (): string | null => {
    const macCandidates = [
      '/Applications/Blender.app/Contents/MacOS/Blender',
      path.join(os.homedir(), 'Applications/Blender.app/Contents/MacOS/Blender'),
      '/opt/homebrew/bin/blender',
      '/usr/local/bin/blender',
    ];
    for (const candidate of macCandidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    for (const dir of pathDirs) {
      const binName = process.platform === 'win32' ? 'blender.exe' : 'blender';
      const full = path.join(dir, binName);
      if (fs.existsSync(full)) {
        return full;
      }
    }
    return null;
  };

  ipcMain.handle(
    IPC_CHANNELS.STORYLINE_SAVE_SKETCH_PNG,
    async (_event, rawInput: unknown) => {
      if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
        throw new Error('请先打开一个项目后再保存故事手稿。');
      }
      const payload = rawInput as {
        base64Png?: unknown;
        fileName?: unknown;
        title?: unknown;
        tags?: unknown;
        conceptKey?: unknown;
      };
      const rawBase64 =
        typeof payload?.base64Png === 'string'
          ? payload.base64Png.replace(/^data:image\/png;base64,/i, '').trim()
          : '';
      if (!rawBase64) {
        throw new Error('素描手稿 PNG 数据为空');
      }
      const pngBuffer = Buffer.from(rawBase64, 'base64');
      if (pngBuffer.length < 32 || pngBuffer.length > 25 * 1024 * 1024) {
        throw new Error('素描手稿 PNG 文件体积异常');
      }
      const rawFileName =
        typeof payload?.fileName === 'string' && payload.fileName.trim()
          ? payload.fileName.trim()
          : `story_sketch_${Date.now()}.png`;
      const safeFileName = rawFileName.toLowerCase().endsWith('.png')
        ? rawFileName
        : `${rawFileName}.png`;
      const title =
        typeof payload?.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 200)
          : safeFileName;

      const saved = saveIsolatedStorySketchFile(activeProjectRoot, {
        data: pngBuffer,
        fileName: safeFileName,
        title,
      });
      const savedAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, saved.relPath);
      void thumbnailService.ensureThumbnail(savedAbs, saved.sha256).catch(() => {});

      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      return {
        assetId: '',
        sha256: saved.sha256,
        relPath: saved.relPath,
        fileName: saved.fileName,
        title: saved.title,
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.STORYLINE_SAVE_BLENDER_SCRIPT,
    async (_event, rawInput: unknown) => {
      if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
        throw new Error('请先打开一个项目后再生成 Blender 白模。');
      }
      const payload = rawInput as {
        pythonCode?: unknown;
        fileName?: unknown;
        title?: unknown;
        tags?: unknown;
        derivedFromSha256?: unknown;
        derivedFromTitle?: unknown;
        runLocalBlender?: unknown;
      };
      if (typeof payload?.pythonCode !== 'string' || !payload.pythonCode.trim()) {
        throw new Error('Blender 白模脚本内容为空');
      }
      // Re-validate safety in main process (defense in depth against renderer/LLM payload)
      const safeCode = extractBlenderPythonScript(payload.pythonCode);
      const rawFileName =
        typeof payload?.fileName === 'string' && payload.fileName.trim()
          ? payload.fileName.trim()
          : `story_clay_${Date.now()}.py`;
      const safeFileName = rawFileName.toLowerCase().endsWith('.py')
        ? rawFileName
        : `${rawFileName}.py`;
      const title =
        typeof payload?.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 200)
          : safeFileName;
      const tags = Array.isArray(payload?.tags)
        ? payload.tags
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .slice(0, 16)
        : [];
      const derivedFromSha256 =
        typeof payload?.derivedFromSha256 === 'string' && payload.derivedFromSha256.trim()
          ? payload.derivedFromSha256.trim().slice(0, 128)
          : undefined;
      const derivedFromTitle =
        typeof payload?.derivedFromTitle === 'string' && payload.derivedFromTitle.trim()
          ? payload.derivedFromTitle.trim().slice(0, 200)
          : undefined;

      const scriptSaved = await saveGeneratedProjectAsset(
        activeProjectRoot,
        activeProjectDb,
        'camera_designs',
        {
          data: Buffer.from(safeCode, 'utf8'),
          fileName: safeFileName,
          title: `${title} · Blender 白模脚本`,
          tags: Array.from(new Set(['blender白模', 'bpy', '白模脚本', ...tags])),
          metadata: {
            generator: 'agent-cli:blender-clay',
            conceptRole: 'scene_sketch',
            ...(derivedFromSha256 ? { derivedFromSha256 } : {}),
            ...(derivedFromTitle ? { derivedFromTitle } : {}),
            ...(derivedFromSha256 ? { derivedFromRole: 'scene_sketch' } : {}),
            createdAt: new Date().toISOString(),
          },
        }
      );

      const blenderBin = findLocalBlenderExecutable();
      let blendAsset: {
        assetId: string;
        sha256: string;
        relPath: string;
        fileName: string;
        title: string;
      } | null = null;
      let clayImageAsset: {
        assetId: string;
        sha256: string;
        relPath: string;
        fileName: string;
        title: string;
      } | null = null;
      let blenderError: string | null = null;

      if (blenderBin && payload?.runLocalBlender !== false) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-blender-'));
        const scriptAbs = RelativePathGuard.resolveInsideProject(
          activeProjectRoot,
          scriptSaved.relPath
        );
        const tmpBlend = path.join(tmpDir, 'scene.blend');
        const tmpPng = path.join(tmpDir, 'clay_render.png');
        try {
          await new Promise<void>((resolve, reject) => {
            execFile(
              blenderBin,
              [
                '--background',
                '--factory-startup',
                '--python',
                scriptAbs,
                '--',
                '--blend-out',
                tmpBlend,
                '--render-out',
                tmpPng,
              ],
              { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
              (err, _stdout, stderr) => {
                if (err) {
                  reject(new Error(stderr?.trim() || err.message));
                  return;
                }
                resolve();
              }
            );
          });

          const stem = safeFileName.replace(/\.py$/i, '');
          if (fs.existsSync(tmpBlend) && fs.statSync(tmpBlend).size > 0) {
            const blendSaved = await saveGeneratedProjectAsset(
              activeProjectRoot,
              activeProjectDb,
              'camera_designs',
              {
                data: fs.readFileSync(tmpBlend),
                fileName: `${stem}.blend`,
                title: `${title} · Blender 白模工程`,
                tags: Array.from(new Set(['blender白模', 'blend', ...tags])),
                metadata: {
                  generator: 'blender:cli',
                  derivedFromSha256: scriptSaved.sha256,
                  derivedFromTitle: scriptSaved.title,
                  derivedFromRole: 'scene_sketch',
                  createdAt: new Date().toISOString(),
                },
              }
            );
            blendAsset = {
              assetId: blendSaved.assetId ?? '',
              sha256: blendSaved.sha256,
              relPath: blendSaved.relPath,
              fileName: blendSaved.fileName,
              title: blendSaved.title,
            };
          }

          if (fs.existsSync(tmpPng) && fs.statSync(tmpPng).size > 0) {
            const pngSaved = await saveGeneratedProjectAsset(
              activeProjectRoot,
              activeProjectDb,
              'concept_drafts',
              {
                data: fs.readFileSync(tmpPng),
                fileName: `${stem}_clay.png`,
                title: `${title} · Blender 白模渲染`,
                tags: Array.from(new Set(['blender白模', '白模渲染', ...tags])),
                metadata: {
                  generator: 'blender:cli',
                  conceptRole: 'scene_sketch',
                  derivedFromSha256: derivedFromSha256 ?? scriptSaved.sha256,
                  derivedFromTitle: derivedFromTitle ?? scriptSaved.title,
                  derivedFromRole: 'scene_sketch',
                  createdAt: new Date().toISOString(),
                },
              }
            );
            clayImageAsset = {
              assetId: pngSaved.assetId ?? '',
              sha256: pngSaved.sha256,
              relPath: pngSaved.relPath,
              fileName: pngSaved.fileName,
              title: pngSaved.title,
            };
          }
        } catch (err) {
          blenderError = err instanceof Error ? err.message : String(err);
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }

      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      return {
        blenderAvailable: Boolean(blenderBin),
        scriptAsset: {
          assetId: scriptSaved.assetId ?? '',
          sha256: scriptSaved.sha256,
          relPath: scriptSaved.relPath,
          fileName: scriptSaved.fileName,
          title: scriptSaved.title,
        },
        blendAsset,
        clayImageAsset,
        blenderError,
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.STORYLINE_READ_TEXT_ASSET,
    async (_event, rawRelPath: unknown): Promise<string> => {
      if (!activeProjectRoot) {
        throw new Error('当前无打开项目。');
      }
      if (typeof rawRelPath !== 'string' || !rawRelPath.trim()) {
        throw new Error('relPath 不能为空');
      }
      const absPath = RelativePathGuard.resolveInsideProject(activeProjectRoot, rawRelPath.trim());
      if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
        throw new Error('目标资产文件不存在');
      }
      const stat = fs.statSync(absPath);
      if (stat.size > 2 * 1024 * 1024) {
        throw new Error('文本资产文件过大，无法直接预览');
      }
      return fs.readFileSync(absPath, 'utf8');
    }
  );

  ipcMain.handle(IPC_CHANNELS.SHOT_LIST_BY_CHAPTER, (_event, chapterId: string) => {
    return activeProjectDb ? activeProjectDb.listShotsByChapter(chapterId) : [];
  });

  ipcMain.handle(IPC_CHANNELS.SHOT_LIST_ALL, () => {
    return activeProjectDb ? activeProjectDb.listAllShots() : [];
  });

  ipcMain.handle(IPC_CHANNELS.SHOT_CREATE, async (_event, rawInput: unknown) => {
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const payload = rawInput as {
      chapterId?: unknown;
      title?: unknown;
      brief?: unknown;
    };
    const chapterId = typeof payload?.chapterId === 'string' ? payload.chapterId.trim() : '';
    const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
    if (!chapterId || !title) {
      throw new Error('Chapter ID and shot title are required.');
    }
    const brief =
      payload?.brief && typeof payload.brief === 'object'
        ? ShotBriefSchema.partial().parse(payload.brief)
        : undefined;

    const existing = activeProjectDb.listShotsByChapter(chapterId);
    const nextShotNo =
      existing.length > 0 ? Math.max(...existing.map((s) => s.shotNo)) + 1 : 1;
    const nextSortOrder =
      existing.length > 0 ? Math.max(...existing.map((s) => s.sortOrder)) + 1 : 1;
    const shotId = `${chapterId}-s${String(nextShotNo).padStart(3, '0')}-${crypto.randomUUID().slice(0, 6)}`;

    const created = await activeProjectDb.createShot({
      id: shotId,
      chapterId,
      shotNo: nextShotNo,
      title,
      sortOrder: nextSortOrder,
      ...(brief && Object.keys(brief).length > 0 ? { brief } : {}),
    });
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return created;
  });

  ipcMain.handle(IPC_CHANNELS.SHOT_DELETE, async (_event, shotId: unknown) => {
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    if (typeof shotId !== 'string' || !shotId.trim()) {
      throw new Error('shotId is required.');
    }
    const deleted = await activeProjectDb.deleteShot(shotId);
    if (deleted) {
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    }
    return deleted;
  });

  ipcMain.handle(
    IPC_CHANNELS.SHOT_UPDATE_BRIEF,
    async (_event, shotId: string, rawPatch: unknown) => {
      if (!activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      const rawObj = (rawPatch && typeof rawPatch === 'object' ? rawPatch : {}) as Record<
        string,
        unknown
      >;
      const title =
        typeof rawObj.title === 'string' && rawObj.title.trim().length > 0
          ? rawObj.title.trim().slice(0, 200)
          : undefined;
      const parsedBrief = ShotBriefSchema.partial().safeParse(rawObj);
      if (!parsedBrief.success) {
        const firstIssue = parsedBrief.error.issues[0];
        const field = firstIssue?.path?.join('.') || 'brief';
        throw new Error(`镜头参数校验失败 (${field}): ${firstIssue?.message ?? '格式错误'}`);
      }
      const briefPatch = parsedBrief.data;
      const updated = await activeProjectDb.updateShotBrief(shotId, {
        ...briefPatch,
        ...(title !== undefined ? { title } : {}),
      });
      if (updated) {
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return updated;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.SHOT_REORDER,
    async (_event, chapterId: unknown, orderedShotIds: unknown) => {
      if (!activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      if (
        typeof chapterId !== 'string' ||
        !chapterId.trim() ||
        !Array.isArray(orderedShotIds) ||
        !orderedShotIds.every((id) => typeof id === 'string')
      ) {
        throw new Error('Invalid shot order payload.');
      }
      const reordered = await activeProjectDb.reorderShots(chapterId, orderedShotIds);
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      return reordered;
    }
  );

  ipcMain.handle(IPC_CHANNELS.TAKE_LIST_BY_SHOT, (_event, shotId: unknown) => {
    if (!activeProjectDb || typeof shotId !== 'string' || !shotId.trim()) return [];
    return activeProjectDb.listTakesByShot(shotId);
  });

  ipcMain.handle(
    IPC_CHANNELS.TAKE_APPROVE,
    async (_event, shotId: unknown, takeId: unknown) => {
      if (
        !activeProjectDb ||
        !activeProjectId ||
        typeof shotId !== 'string' ||
        typeof takeId !== 'string'
      ) {
        return false;
      }
      const ok = await activeProjectDb.approveTake(shotId, takeId);
      if (ok) {
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return ok;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.TAKE_DELETE,
    async (_event, shotId: unknown, takeId: unknown) => {
      if (
        !activeProjectDb ||
        !activeProjectRoot ||
        !activeProjectId ||
        typeof shotId !== 'string' ||
        typeof takeId !== 'string'
      ) {
        return false;
      }
      const targetTake = activeProjectDb.listTakesByShot(shotId).find((t) => t.id === takeId);
      const res = await activeProjectDb.deleteTake(shotId, takeId);
      if (!res.deleted) return false;

      if (res.fileRelPath && !res.fileStillReferenced) {
        const absFile = RelativePathGuard.assertDeletable(activeProjectRoot, res.fileRelPath);
        if (fs.existsSync(absFile)) {
          fs.unlinkSync(absFile);
        }
        if (targetTake?.fileSha256) {
          cleanupThumbnailIfUnreferenced(targetTake.fileSha256);
        }
      }
      if (res.proxyRelPath) {
        try {
          const absProxy = RelativePathGuard.assertDeletable(activeProjectRoot, res.proxyRelPath);
          if (fs.existsSync(absProxy)) {
            fs.unlinkSync(absProxy);
          }
        } catch {
          // Ignore proxy path outside allowlist or already missing
        }
      }
      if (res.remainingCount === 0) {
        await activeProjectDb.setShotStatus(shotId, 'gap');
      }
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      return true;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.TAKE_DOWNLOAD,
    async (_e, shotId: unknown, takeId: unknown) => {
      if (
        !activeProjectDb ||
        !activeProjectRoot ||
        typeof shotId !== 'string' ||
        typeof takeId !== 'string'
      ) {
        return { saved: false, error: '当前没有打开的项目或参数无效' };
      }
      const targetTake = activeProjectDb.listTakesByShot(shotId).find((t) => t.id === takeId);
      if (!targetTake) {
        return { saved: false, error: '未找到对应的视频片段' };
      }
      let absFile: string;
      try {
        absFile = RelativePathGuard.resolveInsideProject(
          activeProjectRoot,
          targetTake.fileRelPath
        );
      } catch {
        return { saved: false, error: '视频文件路径不合法' };
      }
      if (!fs.existsSync(absFile)) {
        return { saved: false, error: '本地视频文件不存在' };
      }
      const baseName = path.basename(absFile);
      const ext = path.extname(baseName).replace(/^\./, '').toLowerCase() || 'mp4';
      const defaultDir = app.getPath('downloads');
      const saveOptions: Electron.SaveDialogOptions = {
        title: '保存视频到本地',
        defaultPath: path.join(defaultDir, baseName),
        filters: [
          { name: 'Video', extensions: [ext, 'mp4', 'mov', 'webm'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      };
      const saveRes = mainWindow
        ? await dialog.showSaveDialog(mainWindow, saveOptions)
        : await dialog.showSaveDialog(saveOptions);
      if (saveRes.canceled || !saveRes.filePath) {
        return { saved: false };
      }
      try {
        await fs.promises.copyFile(absFile, saveRes.filePath);
        return { saved: true, filePath: saveRes.filePath };
      } catch (err) {
        return {
          saved: false,
          error: err instanceof Error ? err.message : '保存视频失败',
        };
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.EDIT_TIMELINE_GET, () => {
    if (!activeProjectRoot) return null;
    try {
      return readEditTimeline(activeProjectRoot);
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC_CHANNELS.EDIT_TIMELINE_SAVE, (_e, doc: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project open');
    }
    return saveEditTimeline(activeProjectRoot, doc as Parameters<typeof saveEditTimeline>[1]);
  });

  ipcMain.handle(
    IPC_CHANNELS.EDIT_AUTO_COLOR_MATCH,
    async (_e, raw: { referenceRelPath: string; targetRelPath: string }) => {
      if (!activeProjectRoot) {
        throw new Error('No active project open');
      }
      const refAbs = RelativePathGuard.resolveInsideProject(
        activeProjectRoot,
        RelativePathGuard.assertValidRelPath(raw.referenceRelPath)
      );
      const tgtAbs = RelativePathGuard.resolveInsideProject(
        activeProjectRoot,
        RelativePathGuard.assertValidRelPath(raw.targetRelPath)
      );
      const [refStats, tgtStats] = await Promise.all([
        sampleMediaColorStats(refAbs),
        sampleMediaColorStats(tgtAbs),
      ]);
      return computeAutoColorMatchGrade(refStats, tgtStats);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.AUDIO_EXTRACT_WAVEFORM,
    async (_e, raw: { relPath: string; source: 'project' | 'library'; buckets?: number }) => {
      const baseRoot =
        raw.source === 'library' ? getWorkspaceLayout().libraryDir : activeProjectRoot;
      if (!baseRoot) return [];
      const abs = RelativePathGuard.resolveInsideProject(
        baseRoot,
        RelativePathGuard.assertValidRelPath(raw.relPath)
      );
      if (!fs.existsSync(abs)) return [];
      return extractAudioWaveformPeaks(abs, raw.buckets ?? 96);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.AUDIO_GENERATE_VOICE_CLONE,
    async (_e, rawInput: unknown): Promise<VoiceCloneGenerateResult> => {
      if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
        throw new Error('请先打开一个项目后再生成角色克隆配音。');
      }
      const input = VoiceCloneGenerateInputSchema.parse(rawInput);
      const startedAt = Date.now();

      const workstations = getSettingsDb().listWorkstations().filter((w) => w.enabled);
      let targetWs = input.workstationId
        ? workstations.find((w) => w.id === input.workstationId)
        : undefined;
      if (!targetWs && workstations.length > 0) {
        const bestId = gpuJobScheduler.pickBestNode(
          workstations.map((w) => w.id),
          'comfyui:a21'
        );
        targetWs =
          (bestId ? workstations.find((w) => w.id === bestId) : undefined) ??
          workstations.find((w) => w.isDefault) ??
          workstations[0];
      }
      if (!targetWs) {
        throw new Error('未找到可用的远程 5090 ComfyUI 节点，请先在设置中启用节点。');
      }

      const refBase =
        input.refAudioSource === 'library' ? getWorkspaceLayout().libraryDir : activeProjectRoot;
      const refAbs = RelativePathGuard.resolveInsideProject(refBase, input.refAudioRelPath);
      if (!fs.existsSync(refAbs)) {
        throw new Error(`参考音色音频不存在：${input.refAudioRelPath}`);
      }

      const bundleDir = resolveComfyBundleDir([
        path.join('/opt/AirDirector', 'packages', 'engines', 'assets', 'comfyui-bundle'),
        path.resolve(app.getAppPath(), '../../packages/engines/assets/comfyui-bundle'),
      ]);

      const jobId = `a21_${crypto.randomUUID().slice(0, 10)}`;
      const controller = new AbortController();
      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'other',
          projectId: activeProjectId,
          workstationId: targetWs.id,
          priority: 'interactive',
          label: `A21 角色音色克隆 · ${input.title ?? input.targetText.slice(0, 14)}`,
          percent: 5,
          status: 'running',
          message: `连接 ${targetWs.name} 上传参考音色...`,
        },
        () => controller.abort()
      );

      try {
        const comfy = new ComfyClient({
          comfyUrl: targetWs.baseUrl,
          authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
          timeoutMs: 300_000,
        });
        const refBuf = fs.readFileSync(refAbs);
        const uploadedAudioName = await comfy.uploadImage(
          `voice_ref_${Date.now()}_${path.basename(refAbs)}`,
          refBuf,
          detectMimeType(refAbs),
          controller.signal
        );

        const built = buildA21VoiceCloneWorkflow({
          bundleDir,
          refAudioFileName: uploadedAudioName,
          targetText: input.targetText,
          refText: input.refText,
          language: input.language,
          instruct: input.instruct,
          seed: input.seed,
          filenamePrefix: `audio/ad_voice_${jobId}`,
        });

        let downloadedAudio: Buffer | null = null;
        let outExt = '.wav';

        await gpuJobScheduler.enqueue({
          jobId,
          serverId: targetWs.id,
          workflowShape: 'comfyui:a21_qwen3_tts',
          skipModelFree: true,
          run: async () => {
            globalTaskRegistry.update(jobId, {
              percent: 25,
              message: `正在 ${targetWs!.name} 上运行 Qwen3-TTS 音色克隆...`,
            });
            const promptId = await comfy.submitPrompt(built.workflow, `ad-${jobId}`);
            const outputs = await comfy.waitForPrompt(promptId, {
              clientId: `ad-${jobId}`,
              onProgress: (step, maxSteps) => {
                if (maxSteps > 0) {
                  const pct = Math.min(85, Math.round(25 + (step / maxSteps) * 60));
                  globalTaskRegistry.update(jobId, { percent: pct });
                }
              },
              signal: controller.signal,
            });
            const audioOutputs = pickComfyAudioOutputs({ outputs });
            const chosen = audioOutputs[0];
            if (!chosen) {
              throw new Error('A21 音色克隆任务完成，但未返回音频文件输出。');
            }
            outExt = path.extname(chosen.filename) || '.wav';
            globalTaskRegistry.update(jobId, { percent: 90, message: '正在下载克隆对白音频...' });
            downloadedAudio = await comfy.downloadOutput(
              { ...chosen, media: 'audio' },
              controller.signal
            );
          },
        });

        if (!downloadedAudio) {
          throw new Error('未获取到克隆音频数据。');
        }
        const savedTitle =
          input.title?.trim() || `克隆对白 · ${input.targetText.slice(0, 18)}`;
        const fileName = `tts_${Date.now()}_${built.seed}${outExt}`;
        const saved = await saveGeneratedProjectAsset(
          activeProjectRoot,
          activeProjectDb,
          'audio_inputs',
          {
            title: savedTitle,
            fileName,
            data: downloadedAudio,
            tags: ['A21', 'TTS', '角色配音'],
            metadata: {
              workflowId: 'A21',
              targetText: input.targetText,
              language: input.language,
              refAudioRelPath: input.refAudioRelPath,
              seed: built.seed,
            },
          }
        );

        const absSaved = RelativePathGuard.resolveInsideProject(activeProjectRoot, saved.relPath);
        const probe = await probeMediaStreams(absSaved);
        const durationMs = Math.max(500, Math.round((probe.durationSec || 3) * 1000));
        const elapsedMs = Date.now() - startedAt;

        globalTaskRegistry.update(jobId, {
          status: 'completed',
          percent: 100,
          message: `已生成克隆对白 (${(durationMs / 1000).toFixed(1)}s)`,
          resultSummary: saved.relPath,
          engine: 'comfyui:A21',
        });
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);

        return {
          assetId: saved.assetId ?? saved.sha256,
          title: savedTitle,
          relPath: saved.relPath,
          sha256: saved.sha256,
          durationMs,
          workstationId: targetWs.id,
          elapsedMs,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        globalTaskRegistry.update(jobId, {
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          percent: 0,
          error: msg,
          message: msg,
        });
        throw err;
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.SCRIPT_GET, () => {
    if (!activeProjectRoot) return null;
    const scriptPath = RelativePathGuard.resolveInsideProject(
      activeProjectRoot,
      '01_brief/story_script.json'
    );
    if (fs.existsSync(scriptPath)) {
      try {
        const raw = fs.readFileSync(scriptPath, 'utf8');
        return ProjectScriptDocSchema.parse(JSON.parse(raw));
      } catch {
        // Fallback to clean initial structure if file is corrupted
      }
    }
    const summary = getActiveSummary();
    return ProjectScriptDocSchema.parse({
      title: summary?.title ?? '',
      logline: summary?.description ?? '',
      updatedAt: summary?.updatedAt ?? new Date().toISOString(),
    });
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_SAVE, (_event, rawDoc: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const scriptPath = RelativePathGuard.resolveInsideProject(
      activeProjectRoot,
      '01_brief/story_script.json'
    );
    // Guard against legacy v1 calls clobbering a v2 script index.
    if (fs.existsSync(scriptPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(scriptPath, 'utf8')) as { schemaVersion?: string };
        if (existing.schemaVersion === '2.0') {
          throw new Error('Project uses Script Index v2; use script:saveIndex / script:saveUnitContent instead.');
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('Script Index v2')) {
          throw err;
        }
      }
    }
    const parsed = ProjectScriptDocSchema.parse({
      ...(typeof rawDoc === 'object' && rawDoc !== null ? rawDoc : {}),
      updatedAt: new Date().toISOString(),
    });
    const dir = path.dirname(scriptPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    writeJsonAtomic(scriptPath, parsed);
    return parsed;
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_GET_INDEX, () => {
    if (!activeProjectRoot) return null;
    return ProjectScriptService.getIndex(activeProjectRoot);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_SAVE_INDEX, (_event, rawPatch: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const patch = SaveScriptIndexPatchSchema.parse(rawPatch);
    return ProjectScriptService.saveIndexMeta(activeProjectRoot, patch);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_READ_UNIT, (_event, unitId: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    if (typeof unitId !== 'string' || !unitId.trim()) {
      throw new Error('Invalid script unitId.');
    }
    return ProjectScriptService.readUnitContent(activeProjectRoot, unitId);
  });

  ipcMain.handle(
    IPC_CHANNELS.SCRIPT_READ_UNIT_VERSION,
    (_event, unitId: unknown, version: unknown) => {
      if (!activeProjectRoot) {
        throw new Error('No active project.');
      }
      if (typeof unitId !== 'string' || !unitId.trim() || typeof version !== 'number') {
        throw new Error('Invalid script version request.');
      }
      return ProjectScriptService.readUnitScriptVersion(activeProjectRoot, unitId, version);
    }
  );

  ipcMain.handle(IPC_CHANNELS.SCRIPT_SAVE_UNIT, (_event, rawInput: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const input = SaveUnitContentInputSchema.parse(rawInput);
    return ProjectScriptService.saveUnitContent(activeProjectRoot, input);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_CREATE_UNIT, (_event, rawInput: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const input = CreateScriptUnitInputSchema.parse(rawInput);
    return ProjectScriptService.createUnit(activeProjectRoot, input);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_UPDATE_UNIT_META, (_event, rawInput: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const input = UpdateScriptUnitMetaInputSchema.parse(rawInput);
    return ProjectScriptService.updateUnitMeta(activeProjectRoot, input);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_DELETE_UNIT, (_event, unitId: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    if (typeof unitId !== 'string' || !unitId.trim()) {
      throw new Error('Invalid script unitId.');
    }
    return ProjectScriptService.deleteUnit(activeProjectRoot, unitId);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_REORDER_UNITS, (_event, orderedIds: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    if (!Array.isArray(orderedIds) || !orderedIds.every((id) => typeof id === 'string')) {
      throw new Error('Invalid chapter order payload.');
    }
    return ProjectScriptService.reorderUnits(activeProjectRoot, orderedIds);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_MERGE_UNITS, (_event, rawInput: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const input = MergeUnitsInputSchema.parse(rawInput);
    return ProjectScriptService.mergeUnits(activeProjectRoot, input);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_SPLIT_UNIT, (_event, rawInput: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const input = SplitUnitInputSchema.parse(rawInput);
    return ProjectScriptService.splitUnit(activeProjectRoot, input);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_LOCK_UNIT, (_event, rawInput: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const input = LockUnitInputSchema.parse(rawInput);
    return ProjectScriptService.lockUnit(activeProjectRoot, input);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_IMPORT_TEXT_FILES, async () => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const options: Electron.OpenDialogOptions = {
      title: '选择外部小说或短文纯文本文件 (.txt / .md)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '纯文本小说/文章', extensions: ['txt', 'md', 'markdown', 'text'] },
      ],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return [];
    }
    const sortedPaths = [...result.filePaths].sort((a, b) =>
      path.basename(a).localeCompare(path.basename(b), 'zh-CN', { numeric: true })
    );
    return sortedPaths.map((filePath) =>
      ProjectScriptService.archiveImportedTextFile(activeProjectRoot!, filePath)
    );
  });

  ipcMain.handle(
    IPC_CHANNELS.SCRIPT_ARCHIVE_PASTED_TEXT,
    (_event, rawInput: unknown) => {
      if (!activeProjectRoot) {
        throw new Error('No active project.');
      }
      if (
        typeof rawInput !== 'object' ||
        rawInput === null ||
        typeof (rawInput as { text?: unknown }).text !== 'string'
      ) {
        throw new Error('Invalid pasted text payload.');
      }
      const { fileName, text } = rawInput as { fileName?: string; text: string };
      return ProjectScriptService.archivePastedText(activeProjectRoot, {
        ...(typeof fileName === 'string' ? { fileName } : {}),
        text,
      });
    }
  );

  ipcMain.handle(IPC_CHANNELS.SCRIPT_COMMIT_SPLIT_UNITS, (_event, rawInput: unknown) => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    const input = CommitSplitUnitsInputSchema.parse(rawInput);
    return ProjectScriptService.commitSplitUnits(activeProjectRoot, input);
  });

  ipcMain.handle(IPC_CHANNELS.SCRIPT_EXPORT_SHOOTING_JSON, () => {
    if (!activeProjectRoot) {
      throw new Error('No active project.');
    }
    return ProjectScriptService.exportShootingScriptV1_1(activeProjectRoot);
  });

  ipcMain.handle(IPC_CHANNELS.STORYBOARD_IMPORT, async (_event, rawPayload: unknown) => {
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const payload = StoryboardImportPayloadSchema.parse(rawPayload);
    const result = await activeProjectDb.importStoryboard(activeProjectId, payload);
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return result;
  });

  const computeLiveBudgetSummary = () => {
    const summary = getActiveSummary();
    if (!summary || !activeProjectDb) return null;
    const ledger = activeProjectDb.getBudgetLedgerTotals(appSessionId);
    const todaySpentCny = Math.max(ledger.todaySpentCny, 0);
    const sessionSpentCny = Math.max(ledger.sessionSpentCny, 0);
    const decision = BudgetGuard.evaluate(
      {
        todaySpentCny,
        dailyLimitCny: summary.budget.daily_limit_cny,
        sessionSpentCny,
        sessionLimitCny: summary.budget.session_limit_cny,
      },
      0
    );
    const ratioDaily =
      summary.budget.daily_limit_cny > 0 ? todaySpentCny / summary.budget.daily_limit_cny : 0;
    const ratioSession =
      summary.budget.session_limit_cny > 0 ? sessionSpentCny / summary.budget.session_limit_cny : 0;
    const maxRatio = Math.max(ratioDaily, ratioSession);
    const level: 'ok' | 'warn' | 'blocked' =
      maxRatio >= 1 ? 'blocked' : maxRatio >= 0.8 ? 'warn' : decision.level;
    return {
      projectId: summary.projectId,
      todaySpentCny,
      dailyLimitCny: summary.budget.daily_limit_cny,
      sessionSpentCny,
      sessionLimitCny: summary.budget.session_limit_cny,
      level,
    };
  };

  ipcMain.handle(IPC_CHANNELS.BUDGET_GET_SUMMARY, () => computeLiveBudgetSummary());

  ipcMain.handle(IPC_CHANNELS.BUDGET_UPDATE_LIMITS, (_event, rawInput: unknown) => {
    if (!activeProjectRoot || !activeProjectId) {
      throw new Error('No active project.');
    }
    const parsed = BudgetLimitsInputSchema.parse(rawInput);
    const pjson = readProjectJson(activeProjectRoot);
    pjson.budget.daily_limit_cny = parsed.dailyLimitCny;
    pjson.budget.session_limit_cny = parsed.sessionLimitCny;
    pjson.updated_at = new Date().toISOString();
    writeJsonAtomic(path.join(activeProjectRoot, 'project.json'), pjson);
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    const updated = computeLiveBudgetSummary();
    if (!updated) {
      throw new Error('Failed to refresh budget summary.');
    }
    return updated;
  });

  ipcMain.handle(
    IPC_CHANNELS.TAKE_REJECT,
    async (_event, shotId: string, _takeId?: string) => {
      if (!activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      const failStreak = await activeProjectDb.incrementShotFailStreak(shotId);
      const cb = CircuitBreaker.evaluate(failStreak);
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      return {
        failStreak: cb.failStreak,
        shouldSuggestFallback: cb.triggered,
        suggestion: cb.message,
      };
    }
  );

  ipcMain.handle(IPC_CHANNELS.TASKS_LIST, async () => {
    await taskHistoryReady;
    return globalTaskRegistry.list();
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_CANCEL, async (_event, taskId: unknown) => {
    if (typeof taskId !== 'string' || !taskId.trim()) return false;
    return globalTaskRegistry.cancel(taskId.trim());
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_DELETE, async (_event, taskId: unknown) => {
    if (typeof taskId !== 'string' || !taskId.trim()) return globalTaskRegistry.list();
    const id = taskId.trim();
    const next = globalTaskRegistry.deleteFinished(id);
    await getSettingsDb().deleteTaskHistory(id).catch(() => undefined);
    return next;
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_CLEAR_FINISHED, async () => {
    const next = globalTaskRegistry.clearFinished();
    await getSettingsDb().clearFinishedTaskHistory().catch(() => undefined);
    return next;
  });

  ipcMain.handle(IPC_CHANNELS.DB_WAL_CHECKPOINT, async () => {
    if (activeProjectDb) {
      await activeProjectDb.checkpointTruncate();
    }
  });

  ipcMain.handle(IPC_CHANNELS.DIALOG_SELECT_DIRECTORY, async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle(IPC_CHANNELS.DIALOG_SELECT_FILES, async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle(IPC_CHANNELS.DIALOG_READ_IMAGE_PREVIEW, (_event, absPath: string) => {
    try {
      const clean = String(absPath ?? '').trim();
      if (!clean || !path.isAbsolute(clean)) return null;
      const resolved = path.resolve(clean);
      if (!/\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(resolved)) return null;
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;
      const img = nativeImage.createFromPath(resolved);
      if (img.isEmpty()) return null;
      const size = img.getSize();
      const resized =
        size.width > 320 || size.height > 320
          ? img.resize(size.width >= size.height ? { width: 320 } : { height: 320 })
          : img;
      return `data:image/jpeg;base64,${resized.toJPEG(82).toString('base64')}`;
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC_CHANNELS.LIBRARY_QUERY, (_event, rawQuery?: unknown) => {
    const query = rawQuery ? AssetQueryInputSchema.parse(rawQuery) : undefined;
    return queryGlobalAssets(getLibraryDb(), query);
  });

  ipcMain.handle(IPC_CHANNELS.LIBRARY_IMPORT, async (_event, rawInput: unknown) => {
    const input = ImportGlobalAssetsInputSchema.parse(rawInput);
    const libDir = getWorkspaceLayout().libraryDir;
    const res = await importGlobalAssets(libDir, getLibraryDb(), input);
    if (res.imported > 0) {
      thumbnailService.prewarmBatch(
        getLibraryDb()
          .listAssets()
          .filter((a) => a.integrityState === 'ok')
          .map((a) => ({
            absPath: RelativePathGuard.resolveInsideProject(libDir, a.relPath),
            sha256: a.sha256,
          }))
      );
    }
    return res;
  });

  ipcMain.handle(IPC_CHANNELS.LIBRARY_UPDATE, async (_event, rawInput: unknown) => {
    const input = UpdateGlobalAssetInputSchema.parse(rawInput);
    return updateGlobalAsset(getWorkspaceLayout().libraryDir, getLibraryDb(), input);
  });

  ipcMain.handle(
    IPC_CHANNELS.LIBRARY_DELETE,
    async (_event, sha256: string, deleteFile = false) => {
      const deleted = await deleteGlobalAsset(
        getWorkspaceLayout().libraryDir,
        getLibraryDb(),
        sha256,
        Boolean(deleteFile)
      );
      if (deleted) {
        cleanupThumbnailIfUnreferenced(sha256);
      }
      return deleted;
    }
  );

  ipcMain.handle(IPC_CHANNELS.LIBRARY_LINK_TO_PROJECT, async (_event, rawInput: unknown) => {
    const summary = getActiveSummary();
    if (!activeProjectDb || !summary) {
      throw new Error('请先打开一个项目后再引用素材。');
    }
    const input = LinkGlobalAssetInputSchema.parse(rawInput);
    const created = await linkGlobalAssetToProject(
      getLibraryDb(),
      activeProjectDb,
      summary.projectId,
      summary.title,
      input
    );
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, summary.projectId);
    return created;
  });

  ipcMain.handle(IPC_CHANNELS.LIBRARY_VERIFY_CHECKSUMS, async () => {
    const libDir = getWorkspaceLayout().libraryDir;
    const res = await verifyGlobalChecksums(libDir, getLibraryDb());
    const all = getLibraryDb().listAssets();
    thumbnailService.prewarmBatch(
      all
        .filter((a) => a.integrityState === 'ok')
        .map((a) => ({
          absPath: RelativePathGuard.resolveInsideProject(libDir, a.relPath),
          sha256: a.sha256,
        }))
    );
    for (const a of all) {
      if (a.integrityState !== 'ok') {
        thumbnailService.deleteThumbnail(a.sha256);
      }
    }
    return res;
  });

  ipcMain.handle(IPC_CHANNELS.LIBRARY_RELINK_OFFLINE, async (_event, rootDir: string) => {
    if (!rootDir || !path.isAbsolute(rootDir)) {
      throw new Error('Invalid relink directory.');
    }
    const libDir = getWorkspaceLayout().libraryDir;
    const res = await relinkGlobalOffline(libDir, getLibraryDb(), rootDir);
    if (res.relinked > 0) {
      thumbnailService.prewarmBatch(
        getLibraryDb()
          .listAssets()
          .filter((a) => a.integrityState === 'ok')
          .map((a) => ({
            absPath: RelativePathGuard.resolveInsideProject(libDir, a.relPath),
            sha256: a.sha256,
          }))
      );
    }
    return res;
  });

  ipcMain.handle(IPC_CHANNELS.LIBRARY_REVEAL_FILE, (_event, relPath: string) => {
    const absPath = RelativePathGuard.resolveInsideProject(
      getWorkspaceLayout().libraryDir,
      relPath
    );
    if (!fs.existsSync(absPath)) return false;
    shell.showItemInFolder(absPath);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_ASSETS_QUERY, (_event, rawQuery?: unknown) => {
    if (!activeProjectDb) {
      return {
        assets: [],
        categoryCounts: {},
        tagCounts: [],
        totalCount: 0,
        localCount: 0,
        linkedCount: 0,
      };
    }
    const query = rawQuery ? AssetQueryInputSchema.parse(rawQuery) : undefined;
    return queryProjectAssets(activeProjectDb, getLibraryDb(), query);
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_ASSETS_IMPORT, async (_event, rawInput: unknown) => {
    if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
      throw new Error('No active project.');
    }
    const input = ImportProjectAssetsInputSchema.parse(rawInput);
    const result = await importProjectAssets(activeProjectRoot, activeProjectDb, input);
    if (result.imported > 0) {
      const projRoot = activeProjectRoot;
      thumbnailService.prewarmBatch(
        activeProjectDb
          .listProjectAssets()
          .filter((a) => a.integrityState === 'ok')
          .map((a) => ({
            absPath: RelativePathGuard.resolveInsideProject(projRoot, a.relPath),
            sha256: a.sha256,
          }))
      );
    }
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_ASSETS_UPDATE, async (_event, rawInput: unknown) => {
    if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
      throw new Error('No active project.');
    }
    const input = UpdateProjectAssetInputSchema.parse(rawInput);
    const updated = await updateProjectAsset(activeProjectRoot, activeProjectDb, input);
    if (!updated) return null;
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return {
      ...updated,
      source: 'local' as const,
      globalCategory: null,
      fileName: updated.relPath.split('/').pop() ?? updated.relPath,
      shotId: null,
      linkId: null,
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.PROJECT_ASSETS_DELETE,
    async (_event, id: string, deleteFile = false) => {
      if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
        throw new Error('No active project.');
      }
      const targetAsset = activeProjectDb.listProjectAssets().find((a) => a.id === id);
      const deleted = await deleteProjectAsset(
        activeProjectRoot,
        activeProjectDb,
        id,
        Boolean(deleteFile)
      );
      if (deleted) {
        if (targetAsset?.sha256) {
          cleanupThumbnailIfUnreferenced(targetAsset.sha256);
        }
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return deleted;
    }
  );

  ipcMain.handle(IPC_CHANNELS.PROJECT_ASSETS_UNLINK, async (_event, linkId: string) => {
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const unlinked = await unlinkProjectAsset(
      getLibraryDb(),
      activeProjectDb,
      activeProjectId,
      linkId
    );
    if (unlinked) {
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    }
    return unlinked;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_ASSETS_PROMOTE, async (_event, rawInput: unknown) => {
    const summary = getActiveSummary();
    if (!activeProjectDb || !activeProjectRoot || !summary) {
      throw new Error('No active project.');
    }
    const input = PromoteProjectAssetInputSchema.parse(rawInput);
    const record = await promoteProjectAssetToLibrary(
      activeProjectRoot,
      activeProjectDb,
      getWorkspaceLayout().libraryDir,
      getLibraryDb(),
      summary.projectId,
      summary.title,
      input
    );
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, summary.projectId);
    return record;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_ASSETS_VERIFY_CHECKSUMS, async () => {
    if (!activeProjectDb || !activeProjectRoot) {
      return { total: 0, ok: 0, missing: 0, corrupted: 0 };
    }
    const projRoot = activeProjectRoot;
    const res = await verifyProjectAssetChecksums(projRoot, activeProjectDb);
    const all = activeProjectDb.listProjectAssets();
    thumbnailService.prewarmBatch(
      all
        .filter((a) => a.integrityState === 'ok')
        .map((a) => ({
          absPath: RelativePathGuard.resolveInsideProject(projRoot, a.relPath),
          sha256: a.sha256,
        }))
    );
    for (const a of all) {
      if (a.integrityState !== 'ok') {
        cleanupThumbnailIfUnreferenced(a.sha256);
      }
    }
    return res;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_ASSETS_RELINK_OFFLINE, async (_event, rootDir: string) => {
    if (!activeProjectDb || !activeProjectRoot) {
      return { scannedFiles: 0, relinked: 0, stillMissing: 0 };
    }
    if (!rootDir || !path.isAbsolute(rootDir)) {
      throw new Error('Invalid relink directory.');
    }
    const projRoot = activeProjectRoot;
    const res = await relinkProjectAssetsOffline(projRoot, activeProjectDb, rootDir);
    if (res.relinked > 0) {
      thumbnailService.prewarmBatch(
        activeProjectDb
          .listProjectAssets()
          .filter((a) => a.integrityState === 'ok')
          .map((a) => ({
            absPath: RelativePathGuard.resolveInsideProject(projRoot, a.relPath),
            sha256: a.sha256,
          }))
      );
    }
    return res;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_ASSETS_REVEAL_FILE, (_event, relPath: string) => {
    if (!activeProjectRoot) return false;
    const absPath = RelativePathGuard.resolveInsideProject(activeProjectRoot, relPath);
    if (!fs.existsSync(absPath)) return false;
    shell.showItemInFolder(absPath);
    return true;
  });

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_DOWNLOAD_FILE,
    async (
      _event,
      rawInput: unknown
    ): Promise<{ saved: boolean; filePath?: string; error?: string }> => {
      const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as {
        scope?: unknown;
        relPath?: unknown;
        suggestedFileName?: unknown;
      };
      const scope = input.scope;
      const relPath = typeof input.relPath === 'string' ? input.relPath.trim() : '';
      if ((scope !== 'global' && scope !== 'project') || !relPath) {
        return { saved: false, error: '无效的文件下载参数' };
      }
      const rootDir =
        scope === 'global' ? getWorkspaceLayout().libraryDir : activeProjectRoot;
      if (!rootDir) {
        return { saved: false, error: '当前未打开项目' };
      }
      let absPath: string;
      try {
        absPath = RelativePathGuard.resolveInsideProject(rootDir, relPath);
      } catch {
        return { saved: false, error: '文件路径不合法' };
      }
      if (!fs.existsSync(absPath)) {
        return { saved: false, error: '本地源文件不存在' };
      }

      const rawSuggested =
        typeof input.suggestedFileName === 'string' && input.suggestedFileName.trim()
          ? path.basename(input.suggestedFileName.trim())
          : path.basename(absPath);
      const safeBase = rawSuggested.replace(/[\\/:*?"<>|]/g, '_') || path.basename(absPath);
      const srcExt = path.extname(absPath).replace(/^\./, '').toLowerCase();
      const baseWithExt =
        srcExt && !path.extname(safeBase) ? `${safeBase}.${srcExt}` : safeBase;
      const ext = path.extname(baseWithExt).replace(/^\./, '').toLowerCase() || srcExt;

      const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'tif', 'svg'].includes(ext);
      const isVideo = ['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(ext);
      const isAudio = ['wav', 'mp3', 'm4a', 'flac', 'ogg', 'aac'].includes(ext);
      const filters: Electron.FileFilter[] = isImage
        ? [
            { name: 'Image', extensions: Array.from(new Set([ext, 'png', 'jpg', 'jpeg', 'webp'])) },
            { name: 'All Files', extensions: ['*'] },
          ]
        : isVideo
          ? [
              { name: 'Video', extensions: Array.from(new Set([ext, 'mp4', 'mov', 'webm'])) },
              { name: 'All Files', extensions: ['*'] },
            ]
          : isAudio
            ? [
                { name: 'Audio', extensions: Array.from(new Set([ext, 'wav', 'mp3', 'm4a', 'flac'])) },
                { name: 'All Files', extensions: ['*'] },
              ]
            : ext
              ? [
                  { name: ext.toUpperCase(), extensions: [ext] },
                  { name: 'All Files', extensions: ['*'] },
                ]
              : [{ name: 'All Files', extensions: ['*'] }];

      const saveOptions: Electron.SaveDialogOptions = {
        title: '保存文件到本地',
        defaultPath: path.join(app.getPath('downloads'), baseWithExt),
        filters,
      };
      const saveRes = mainWindow
        ? await dialog.showSaveDialog(mainWindow, saveOptions)
        : await dialog.showSaveDialog(saveOptions);
      if (saveRes.canceled || !saveRes.filePath) {
        return { saved: false };
      }
      try {
        await fs.promises.copyFile(absPath, saveRes.filePath);
        return { saved: true, filePath: saveRes.filePath };
      } catch (err) {
        return {
          saved: false,
          error: err instanceof Error ? err.message : '保存文件失败',
        };
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_TAG_CREATE,
    async (_event, scope: unknown, rawTag: unknown) => {
      if ((scope !== 'global' && scope !== 'project') || typeof rawTag !== 'string') {
        throw new Error('Invalid tag create parameters.');
      }
      if (scope === 'global') {
        return getLibraryDb().createManagedTag(rawTag);
      }
      if (!activeProjectDb) {
        throw new Error('No active project.');
      }
      const res = await activeProjectDb.createManagedTag(rawTag);
      if (activeProjectId) {
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return res;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_TAG_RENAME,
    async (_event, scope: unknown, oldRaw: unknown, newRaw: unknown) => {
      if (
        (scope !== 'global' && scope !== 'project') ||
        typeof oldRaw !== 'string' ||
        typeof newRaw !== 'string'
      ) {
        throw new Error('Invalid tag rename parameters.');
      }
      if (scope === 'global') {
        return getLibraryDb().renameManagedTag(oldRaw, newRaw);
      }
      if (!activeProjectDb) {
        throw new Error('No active project.');
      }
      const res = await activeProjectDb.renameManagedTag(oldRaw, newRaw);
      if (activeProjectId) {
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return res;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_TAG_DELETE,
    async (_event, scope: unknown, rawTag: unknown) => {
      if ((scope !== 'global' && scope !== 'project') || typeof rawTag !== 'string') {
        throw new Error('Invalid tag delete parameters.');
      }
      if (scope === 'global') {
        return getLibraryDb().deleteManagedTag(rawTag);
      }
      if (!activeProjectDb) {
        throw new Error('No active project.');
      }
      const res = await activeProjectDb.deleteManagedTag(rawTag);
      if (activeProjectId) {
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      }
      return res;
    }
  );

  const globalTaskRegistry = new GlobalTaskRegistry({ maxFinishedHistory: 200 });
  // Hydrate persisted historical tasks from settings.db (non-blocking; awaited by TASKS_LIST)
  const taskHistoryReady: Promise<void> = (async () => {
    try {
      const db = getSettingsDb();
      await db.markOrphanedTasksInterrupted();
      const history = db.listTaskHistory(200);
      globalTaskRegistry.hydrateHistory(history);
    } catch {
      // Non-fatal: continue with empty history if settings.db unavailable
    }
  })();

  globalTaskRegistry.subscribe((task) => {
    void getSettingsDb()
      .upsertTaskHistory(task, 500)
      .catch(() => undefined);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.TASKS_SUBSCRIBE, task);
    }
  });

  const gpuJobScheduler = new GpuJobScheduler();
  const activeAssetGenJobs = new Map<string, AbortController>();
  const activeShootJobs = new Map<string, AbortController>();
  const activeDeliverExports = new Map<string, AbortController>();

  quitAbortHooks.push(() => {
    for (const c of activeAssetGenJobs.values()) c.abort();
    for (const c of activeShootJobs.values()) c.abort();
    for (const c of activeDeliverExports.values()) c.abort();
    activeAssetGenJobs.clear();
    activeShootJobs.clear();
    activeDeliverExports.clear();
  });

  const emitDeliverProgress = (progress: DeliverExportProgress): void => {
    mainWindow?.webContents.send(IPC_CHANNELS.DELIVER_EXPORT_PROGRESS, progress);
    globalTaskRegistry.update(progress.jobId, {
      status:
        progress.phase === 'done'
          ? 'completed'
          : progress.phase === 'error'
            ? 'failed'
            : progress.phase === 'cancelled'
              ? 'cancelled'
              : 'running',
      percent: progress.percent,
      message: progress.message,
      ...(progress.phase === 'error' ? { error: progress.message } : {}),
    });
  };

  const buildDeliverTimelineWithFallback = () => {
    if (!activeProjectRoot || !activeProjectDb) {
      throw new Error('No active project.');
    }
    const chapters = activeProjectDb.listChapters();
    const shots = activeProjectDb.listAllShots();
    const shotMediaFallback = new Map<string, { relPath: string; sha256: string }>();
    const allTakes = activeProjectDb.listAllTakes(false);
    const takesByShot = new Map<string, typeof allTakes>();
    for (const t of allTakes) {
      const list = takesByShot.get(t.shotId) ?? [];
      list.push(t);
      takesByShot.set(t.shotId, list);
    }
    for (const s of shots) {
      const takes = takesByShot.get(s.id) ?? [];
      const chosen =
        (s.approvedTakeId ? takes.find((t) => t.id === s.approvedTakeId) : undefined) ?? takes[0];
      if (chosen) {
        shotMediaFallback.set(s.id, {
          relPath: chosen.fileRelPath,
          sha256: chosen.fileSha256,
        });
      }
    }

    let timeline = readEditTimeline(activeProjectRoot);
    if (!timeline || timeline.videoClips.length === 0) {
      const summary = getActiveSummary();
      timeline = buildInitialTimelineFromShots(shots, summary?.videoSpec.fps ?? 24);
      timeline.videoClips = timeline.videoClips.map((c) => ({
        ...c,
        mediaRelPath: (c.shotId ? shotMediaFallback.get(c.shotId)?.relPath : null) ?? c.mediaRelPath,
      }));
    }
    const chapterLookup = new Map(
      chapters.map((c) => [
        c.id,
        {
          code: c.code,
          title: c.title,
          cacheHash: c.cacheHash ?? null,
          cacheRelPath: c.cacheRelPath ?? null,
        },
      ])
    );
    return { timeline, chapters, chapterLookup, shotMediaFallback };
  };

  ipcMain.handle(
    IPC_CHANNELS.DELIVER_PREFLIGHT,
    async (_event, rawProfileId?: unknown): Promise<DeliverPreflightSummary> => {
      if (!activeProjectRoot || !activeProjectDb) {
        throw new Error('No active project.');
      }
      const summary = getActiveSummary();
      const profileId: ExportProfileId =
        typeof rawProfileId === 'string' && rawProfileId in EXPORT_PROFILES
          ? (rawProfileId as ExportProfileId)
          : (summary?.defaultExportProfile ?? '1080p24_high_master');

      const [ffmpegInfo] = await Promise.all([probeFfmpegAvailable('ffmpeg')]);
      const { timeline, chapterLookup, shotMediaFallback } = buildDeliverTimelineWithFallback();
      const resolved = resolveChapterRenderGroups({
        projectRoot: activeProjectRoot,
        timeline,
        profileId,
        letterbox239: false,
        chapterLookup,
        shotMediaFallback,
        clipShaLookup: new Map(),
      });

      const chapterSummaries = resolved.groups.map((g) => {
        const stored = chapterLookup.get(g.chapterId);
        const segAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot!, g.cacheRelPath);
        const cacheStatus = evaluateChapterCacheState(
          stored?.cacheHash ?? null,
          g.contentHash,
          fs.existsSync(segAbs) && fs.statSync(segAbs).size > 0
        );
        return {
          chapterId: g.chapterId,
          code: g.chapterCode,
          title: g.chapterTitle,
          clipCount: g.clips.length,
          cacheStatus,
          cacheRelPath: cacheStatus === 'cached' ? g.cacheRelPath : null,
        };
      });

      const outDir = path.join(activeProjectRoot, '04_out');
      const existingExports: DeliverPreflightSummary['existingExports'] = [];
      if (fs.existsSync(outDir)) {
        for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
          if (!entry.isFile() || !/\.(mp4|mov|mkv)$/i.test(entry.name)) continue;
          const abs = path.join(outDir, entry.name);
          const stat = fs.statSync(abs);
          existingExports.push({
            relPath: RelativePathGuard.toProjectRelative(abs, activeProjectRoot),
            fileName: entry.name,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
          });
        }
        existingExports.sort((a, b) => b.mtimeMs - a.mtimeMs);
      }

      return {
        ffmpegAvailable: ffmpegInfo.available,
        ffmpegVersion: ffmpegInfo.versionLine,
        videoToolbox: ffmpegInfo.videoToolbox,
        totalClips: timeline.videoClips.length,
        readyClips: resolved.readyClips,
        missingMediaClips: resolved.missingMediaClips,
        estimatedDurationMs: resolved.estimatedDurationMs,
        chapters: chapterSummaries,
        existingExports,
      };
    }
  );

  ipcMain.handle(IPC_CHANNELS.DELIVER_EXPORT, async (_event, rawInput: unknown) => {
    if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const input = DeliverExportInputSchema.parse(rawInput);
    const summary = getActiveSummary();
    const jobId = `export_${crypto.randomUUID().slice(0, 10)}`;
    const controller = new AbortController();
    activeDeliverExports.set(jobId, controller);

    const profile = EXPORT_PROFILES[input.profileId];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const defaultName = `${summary?.rootName ?? activeProjectId}_${input.profileId}_${stamp}.mp4`;
    const outputFileName = input.outputFileName?.trim() || defaultName;

    globalTaskRegistry.register(
      {
        taskId: jobId,
        kind: 'other',
        projectId: activeProjectId,
        priority: 'export',
        label: `导出成片 · ${profile.label}`,
        percent: 0,
        status: 'running',
        message: '准备导出管线...',
      },
      () => controller.abort()
    );

    try {
      const { timeline, chapterLookup, shotMediaFallback } = buildDeliverTimelineWithFallback();
      const result = await renderTimelineExport({
        jobId,
        projectRoot: activeProjectRoot,
        libraryRoot: getWorkspaceLayout().libraryDir,
        timeline,
        profileId: input.profileId,
        outputFileName,
        aspectRatioOverride: input.aspectRatio,
        letterbox239: input.letterbox239 ?? false,
        burnSubtitles: input.burnSubtitles ?? true,
        normalizeLoudness: input.normalizeLoudness ?? true,
        forceReencodeAll: input.forceReencodeAll ?? false,
        interpolateFps: input.interpolateFps ?? false,
        chapterLookup,
        shotMediaFallback,
        onChapterCacheUpdated: async ({ chapterId, cacheRelPath, cacheHash }) => {
          await activeProjectDb?.updateChapterCache(chapterId, 'cached', cacheRelPath, cacheHash);
        },
        onProgress: emitDeliverProgress,
        signal: controller.signal,
      });

      try {
        const pjson = readProjectJson(activeProjectRoot);
        pjson.updated_at = new Date().toISOString();
        pjson.export_summary.last_export_at = pjson.updated_at;
        pjson.export_summary.default_profile = input.profileId;
        writeJsonAtomic(path.join(activeProjectRoot, 'project.json'), pjson);
      } catch {
        // non-fatal
      }

      globalTaskRegistry.update(jobId, {
        status: 'completed',
        percent: 100,
        message: `已导出 ${result.outputRelPath}`,
        resultSummary: `${result.outputRelPath} (${(result.fileSizeBytes / 1024 / 1024).toFixed(1)} MB · 复用 ${result.reusedChapters}/${result.totalChapters} 章)`,
      });
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      return result;
    } catch (err) {
      const aborted = controller.signal.aborted;
      const msg = aborted
        ? '导出已取消'
        : err instanceof Error
          ? err.message
          : String(err);
      emitDeliverProgress({
        jobId,
        phase: aborted ? 'cancelled' : 'error',
        percent: 0,
        message: msg,
        reusedChapters: 0,
        reencodedChapters: 0,
        totalChapters: 0,
      });
      throw err;
    } finally {
      activeDeliverExports.delete(jobId);
    }
  });

  ipcMain.handle(IPC_CHANNELS.DELIVER_CANCEL_EXPORT, (_event, jobId: string) => {
    const controller = activeDeliverExports.get(jobId);
    if (!controller) return false;
    controller.abort();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.DELIVER_REVEAL_EXPORT, (_event, relPath: string) => {
    if (!activeProjectRoot) return false;
    const safeRel = RelativePathGuard.assertValidRelPath(relPath);
    if (!safeRel.startsWith('04_out/')) {
      throw new Error('只能定位 04_out/ 下的导出成片文件');
    }
    const abs = RelativePathGuard.resolveInsideProject(activeProjectRoot, safeRel);
    if (!fs.existsSync(abs)) return false;
    shell.showItemInFolder(abs);
    return true;
  });

  ipcMain.handle(
    IPC_CHANNELS.DELIVER_BATCH_ASPECT_EXPORT,
    async (_event, rawInput: unknown): Promise<DeliverBatchAspectExportResult> => {
      if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      const input = DeliverBatchAspectExportInputSchema.parse(rawInput);
      const summary = getActiveSummary();
      const startedAt = Date.now();
      const jobId = `batch_export_${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      activeDeliverExports.set(jobId, controller);

      const uniqueAspects = Array.from(new Set(input.aspectRatios));
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const baseName = (
        input.baseFileName?.trim() || `${summary?.rootName ?? activeProjectId}_${input.profileId}_${stamp}`
      ).replace(/\.mp4$/i, '');

      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'other',
          projectId: activeProjectId,
          priority: 'export',
          label: `多画幅批量导出 (${uniqueAspects.join(' / ')})`,
          percent: 0,
          status: 'running',
          message: `准备导出 ${uniqueAspects.length} 种画幅...`,
        },
        () => controller.abort()
      );

      const items: DeliverBatchAspectExportResult['items'] = [];
      try {
        const { timeline, chapterLookup, shotMediaFallback } = buildDeliverTimelineWithFallback();
        for (let idx = 0; idx < uniqueAspects.length; idx += 1) {
          if (controller.signal.aborted) throw new Error('多画幅导出已取消');
          const aspect = uniqueAspects[idx];
          const aspectTag = aspect.replace(':', 'x');
          const outName = `${baseName}_${aspectTag}.mp4`;
          const subJobId = `${jobId}_${aspectTag}`;
          const res = await renderTimelineExport({
            jobId: subJobId,
            projectRoot: activeProjectRoot,
            libraryRoot: getWorkspaceLayout().libraryDir,
            timeline,
            profileId: input.profileId,
            outputFileName: outName,
            aspectRatioOverride: aspect,
            letterbox239: aspect === '16:9' ? (input.letterbox239 ?? false) : false,
            burnSubtitles: input.burnSubtitles ?? true,
            normalizeLoudness: input.normalizeLoudness ?? true,
            forceReencodeAll: input.forceReencodeAll ?? false,
            interpolateFps: input.interpolateFps ?? false,
            chapterLookup,
            shotMediaFallback,
            onProgress: (p) => {
              const overallPct = Math.round(((idx + p.percent / 100) / uniqueAspects.length) * 100);
              emitDeliverProgress({
                ...p,
                jobId,
                percent: overallPct,
                message: `[${aspect} · ${idx + 1}/${uniqueAspects.length}] ${p.message}`,
              });
            },
            signal: controller.signal,
          });
          items.push({ aspectRatio: aspect, result: res });
        }

        const elapsedMs = Date.now() - startedAt;
        emitDeliverProgress({
          jobId,
          phase: 'done',
          percent: 100,
          message: `多画幅批量导出完成（共 ${items.length} 个成片）`,
          reusedChapters: items.reduce((a, b) => a + b.result.reusedChapters, 0),
          reencodedChapters: items.reduce((a, b) => a + b.result.reencodedChapters, 0),
          totalChapters: items.reduce((a, b) => a + b.result.totalChapters, 0),
        });
        globalTaskRegistry.update(jobId, {
          status: 'completed',
          percent: 100,
          message: `已导出 ${items.length} 种画幅`,
          resultSummary: items.map((i) => i.result.outputRelPath).join(', '),
        });
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
        return { items, elapsedMs };
      } catch (err) {
        const msg = controller.signal.aborted
          ? '多画幅导出已取消'
          : err instanceof Error
            ? err.message
            : String(err);
        emitDeliverProgress({
          jobId,
          phase: controller.signal.aborted ? 'cancelled' : 'error',
          percent: 0,
          message: msg,
          reusedChapters: 0,
          reencodedChapters: 0,
          totalChapters: 0,
        });
        globalTaskRegistry.update(jobId, {
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          percent: 0,
          error: msg,
          message: msg,
        });
        throw err;
      } finally {
        activeDeliverExports.delete(jobId);
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.DELIVER_UPSCALE_TAKES_4K,
    async (_event, rawInput: unknown): Promise<DeliverUpscaleTakesResult> => {
      if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      const input = DeliverUpscaleTakesInputSchema.parse(rawInput ?? {});
      const startedAt = Date.now();
      const workstations = getSettingsDb().listWorkstations();
      const targetWs = input.workstationId
        ? workstations.find((w) => w.id === input.workstationId)
        : workstations.find((w) => w.isDefault) ?? workstations[0];
      if (!targetWs) {
        throw new Error('未配置可用的 5090 算力节点，请先在算力节点中配置 AutoDL 服务器。');
      }

      const chapters = activeProjectDb.listChapters();
      const chapterById = new Map(chapters.map((c) => [c.id, c]));
      const allShots = activeProjectDb.listAllShots();
      const targetShots = allShots.filter((s) => {
        if (!s.approvedTakeId) return false;
        if (input.shotIds?.length && !input.shotIds.includes(s.id)) return false;
        return true;
      });
      if (targetShots.length === 0) {
        throw new Error('当前项目没有已锁定的镜头可供 4K 超分。');
      }

      const jobId = `upscale4k_${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'other',
          projectId: activeProjectId,
          priority: 'export',
          label: `5090 批量 4K 超分 (${targetShots.length} 镜 · ${input.engine})`,
          percent: 0,
          status: 'running',
          engine: input.engine,
          message: `准备在 ${targetWs.name} 上超分 ${targetShots.length} 个镜头...`,
        },
        () => controller.abort()
      );

      const items: DeliverUpscaleTakesItemResult[] = [];
      let succeeded = 0;
      let skipped = 0;
      let failed = 0;

      try {
        for (let i = 0; i < targetShots.length; i += 1) {
          if (controller.signal.aborted) throw new Error('4K 超分已取消');
          const shot = targetShots[i];
          const shotLabel = shot.title || `Shot ${shot.shotNo}`;
          const takes = activeProjectDb.listTakesByShot(shot.id);
          const approved = takes.find((t) => t.id === shot.approvedTakeId);
          if (!approved) {
            skipped += 1;
            items.push({ shotId: shot.id, title: shotLabel, status: 'skipped', message: '未找到锁定 Take' });
            continue;
          }
          const srcAbs = RelativePathGuard.resolveInsideProject(
            activeProjectRoot,
            approved.fileRelPath
          );
          if (!fs.existsSync(srcAbs)) {
            failed += 1;
            items.push({ shotId: shot.id, title: shotLabel, status: 'failed', message: '源视频文件缺失' });
            continue;
          }

          const srcProbe = await probeMediaStreams(srcAbs);
          if (input.skipAlready4k && srcProbe.width >= 3200) {
            skipped += 1;
            items.push({
              shotId: shot.id,
              title: shotLabel,
              status: 'skipped',
              relPath: approved.fileRelPath,
              width: srcProbe.width,
              height: srcProbe.height,
              message: `已为 4K (${srcProbe.width}×${srcProbe.height})`,
            });
            continue;
          }

          globalTaskRegistry.update(jobId, {
            percent: Math.round((i / targetShots.length) * 95),
            message: `[${i + 1}/${targetShots.length}] 正在 4K 超分：${shotLabel}`,
          });

          try {
            const srcBuf = fs.readFileSync(srcAbs);
            let outBuf: Buffer | null = null;
            if (input.engine === 'tela') {
              if (!targetWs.agentUrl) {
                throw new Error(`节点 ${targetWs.name} 未配置 Agent URL，无法执行 Tela 4K 超分`);
              }
              const agent = new AgentClient({
                agentUrl: targetWs.agentUrl,
                authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
              });
              const remotePath = await agent.ensureTelaRefUploaded(approved.fileSha256, '.mp4', srcBuf);
              if (!remotePath) {
                throw new Error('上传视频至 Tela 算力节点失败');
              }
              const upRes = await agent.upscaleTelaVideo({
                inputPath: remotePath,
                upscaler: 'relayvsr',
              });
              const dl = await agent.downloadTelaArchived(upRes.jobId, controller.signal);
              if (!dl || dl.length === 0) {
                throw new Error('Tela 4K 超分未返回视频文件');
              }
              outBuf = dl;
            } else {
              const wfId = input.engine === 'a11_relayvsr' ? 'A11' : 'A12';
              const comfy = new ComfyClient({
                comfyUrl: targetWs.baseUrl,
                authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
                timeoutMs: 900_000,
              });
              const uploadedName = await comfy.uploadImage(
                path.basename(srcAbs),
                srcBuf,
                'video/mp4',
                controller.signal
              );
              const built = buildVideoUpscaleWorkflow({
                uploadedVideoName: uploadedName,
                workflowId: wfId,
                scale: 2,
                decoder: 'fcvae',
                bundleDir: resolveComfyBundleDir(),
              });
              const clientId = `ad_up4k_${crypto.randomUUID().slice(0, 8)}`;
              await gpuJobScheduler.enqueue({
                jobId,
                serverId: targetWs.id,
                workflowShape: `comfyui:${wfId.toLowerCase()}`,
                skipModelFree: true,
                run: async () => {
                  const promptId = await comfy.submitPrompt(built.workflow, clientId);
                  const outputs = await comfy.waitForPrompt(promptId, {
                    clientId,
                    signal: controller.signal,
                  });
                  const vids = pickComfyVideoOutputs(outputs);
                  if (vids.length === 0) {
                    throw new Error(`${wfId} 超分工作流未返回视频输出`);
                  }
                  outBuf = await comfy.downloadOutput(vids[0], controller.signal);
                },
              });
            }

            if (!outBuf || outBuf.length === 0) {
              throw new Error('4K 超分未产出有效视频数据');
            }

            const chCode = chapterById.get(shot.chapterId)?.code ?? 'ch01';
            const outRel = RelativePathGuard.assertValidRelPath(
              `02_takes/${chCode}/shot_${String(shot.shotNo).padStart(3, '0')}_4k_${Date.now().toString(36)}.mp4`
            );
            const outAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, outRel);
            fs.mkdirSync(path.dirname(outAbs), { recursive: true });
            fs.writeFileSync(outAbs, outBuf);

            const outSha = crypto.createHash('sha256').update(outBuf).digest('hex');
            const outProbe = await probeMediaStreams(outAbs);
            const newTakeId = `take_${crypto.randomUUID().slice(0, 12)}`;
            await activeProjectDb.addTake({
              id: newTakeId,
              shotId: shot.id,
              version: `v${takes.length + 1}_4k`,
              engine: `upscale:${input.engine}`,
              tier: 'master',
              prompt: approved.prompt ?? shot.brief?.prompt ?? null,
              paramsJson: JSON.stringify({
                sourceTakeId: approved.id,
                upscaleEngine: input.engine,
                width: outProbe.width,
                height: outProbe.height,
              }),
              fileRelPath: outRel,
              fileSha256: outSha,
              costCny: 0,
            });
            await activeProjectDb.approveTake(shot.id, newTakeId);
            await activeProjectDb.updateChapterCache(shot.chapterId, 'reencode', null, null);

            succeeded += 1;
            items.push({
              shotId: shot.id,
              title: shotLabel,
              status: 'succeeded',
              relPath: outRel,
              width: outProbe.width,
              height: outProbe.height,
            });
          } catch (shotErr) {
            failed += 1;
            items.push({
              shotId: shot.id,
              title: shotLabel,
              status: 'failed',
              message: shotErr instanceof Error ? shotErr.message : String(shotErr),
            });
          }
        }

        const elapsedMs = Date.now() - startedAt;
        globalTaskRegistry.update(jobId, {
          status: failed > 0 && succeeded === 0 ? 'failed' : 'completed',
          percent: 100,
          message: `4K 超分完成：成功 ${succeeded} / 跳过 ${skipped} / 失败 ${failed}`,
          resultSummary: `${succeeded}/${targetShots.length} 镜已升级 4K`,
        });
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
        return {
          total: targetShots.length,
          succeeded,
          skipped,
          failed,
          engine: input.engine,
          elapsedMs,
          items,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        globalTaskRegistry.update(jobId, {
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          percent: 0,
          error: msg,
          message: msg,
        });
        throw err;
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.DELIVER_PROMOTE_TO_LIBRARY,
    async (_event, rawInput: unknown): Promise<DeliverPromoteMasterResult> => {
      const summary = getActiveSummary();
      if (!activeProjectRoot || !summary) {
        throw new Error('No active project.');
      }
      const input = DeliverPromoteMasterInputSchema.parse(rawInput);
      const absPath = RelativePathGuard.resolveInsideProject(activeProjectRoot, input.relPath);
      if (!fs.existsSync(absPath)) {
        throw new Error(`找不到导出文件：${input.relPath}`);
      }
      const libDir = getWorkspaceLayout().libraryDir;
      const libDb = getLibraryDb();
      const autoTags = Array.from(
        new Set([
          summary.preset,
          'master',
          ...(input.tags ?? []),
        ].filter(Boolean))
      );
      const fileSha = await computeFileSha256(absPath);
      const imported = await importGlobalAssets(libDir, libDb, {
        filePaths: [absPath],
        category: input.category,
        tags: autoTags,
      });
      const rec = libDb.getAsset(fileSha);
      if (!rec) {
        throw new Error(imported.errors[0] ?? '沉淀至公共素材库失败');
      }
      if (input.title?.trim() && input.title.trim() !== rec.title) {
        await libDb.updateAsset({ sha256: rec.sha256, title: input.title.trim() });
      }
      return {
        sha256: rec.sha256,
        title: input.title?.trim() || rec.title,
        category: rec.category,
        libraryRelPath: rec.relPath,
        deduplicated: imported.deduplicated > 0,
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.MEDIA_BUILD_PROXIES,
    async (_event, rawInput: unknown): Promise<MediaBuildProxiesResult> => {
      if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
        throw new Error('No active project.');
      }
      const input = MediaBuildProxiesInputSchema.parse(rawInput ?? {});
      const startedAt = Date.now();
      const probe = await probeFfmpegAvailable();
      if (!probe.available) {
        throw new Error('本机未检测到 FFmpeg，无法生成 720p Proxy 代理文件。');
      }

      const shots = activeProjectDb.listAllShots();
      const targetPairs: Array<{ shotId: string; takeId: string; fileRelPath: string; proxyRelPath: string | null }> = [];
      for (const s of shots) {
        const takes = activeProjectDb.listTakesByShot(s.id);
        for (const t of takes) {
          if (input.takeIds?.length) {
            if (input.takeIds.includes(t.id)) {
              targetPairs.push({ shotId: s.id, takeId: t.id, fileRelPath: t.fileRelPath, proxyRelPath: t.proxyRelPath });
            }
          } else if (t.id === s.approvedTakeId) {
            targetPairs.push({ shotId: s.id, takeId: t.id, fileRelPath: t.fileRelPath, proxyRelPath: t.proxyRelPath });
          }
        }
      }

      const jobId = `proxy_${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'other',
          projectId: activeProjectId,
          priority: 'export',
          label: `生成 720p 剪辑代理 (${targetPairs.length} 个镜头)`,
          percent: 0,
          status: 'running',
          engine: probe.videoToolbox ? 'ffmpeg:videotoolbox' : 'ffmpeg:libx264',
          message: '正在批量生成 720p Proxy...',
        },
        () => controller.abort()
      );

      let built = 0;
      let skipped = 0;
      let failed = 0;
      const items: MediaBuildProxiesResult['items'] = [];

      try {
        for (let i = 0; i < targetPairs.length; i += 1) {
          if (controller.signal.aborted) throw new Error('Proxy 生成已取消');
          const pair = targetPairs[i];
          const srcAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, pair.fileRelPath);
          if (!fs.existsSync(srcAbs)) {
            failed += 1;
            items.push({ takeId: pair.takeId, shotId: pair.shotId, status: 'failed', message: '源视频不存在' });
            continue;
          }

          if (!input.forceRebuild && pair.proxyRelPath) {
            try {
              const existingAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, pair.proxyRelPath);
              if (fs.existsSync(existingAbs) && fs.statSync(existingAbs).size > 0) {
                skipped += 1;
                items.push({
                  takeId: pair.takeId,
                  shotId: pair.shotId,
                  proxyRelPath: pair.proxyRelPath,
                  status: 'skipped',
                });
                continue;
              }
            } catch {
              // rebuild
            }
          }

          globalTaskRegistry.update(jobId, {
            percent: Math.round((i / Math.max(1, targetPairs.length)) * 95),
            message: `[${i + 1}/${targetPairs.length}] 生成 720p Proxy...`,
          });

          const proxyRel = RelativePathGuard.assertValidRelPath(
            `03_proxy/${pair.takeId}_720p.mp4`
          );
          const proxyAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, proxyRel);
          fs.mkdirSync(path.dirname(proxyAbs), { recursive: true });
          const args = buildProxyArgs({
            inputAbsPath: srcAbs,
            outputAbsPath: proxyAbs,
            useVideoToolbox: probe.videoToolbox,
          });
          const res = await runFfmpegCommand(args, controller.signal);
          if (res.exitCode === 0 && fs.existsSync(proxyAbs) && fs.statSync(proxyAbs).size > 0) {
            await activeProjectDb.updateTakeProxyRelPath(pair.takeId, proxyRel);
            built += 1;
            items.push({
              takeId: pair.takeId,
              shotId: pair.shotId,
              proxyRelPath: proxyRel,
              status: 'built',
            });
          } else {
            failed += 1;
            items.push({
              takeId: pair.takeId,
              shotId: pair.shotId,
              status: 'failed',
              message: res.stderr.slice(-180) || `ffmpeg exit ${res.exitCode}`,
            });
          }
        }

        globalTaskRegistry.update(jobId, {
          status: 'completed',
          percent: 100,
          message: `720p Proxy 完成：新生成 ${built} / 复用 ${skipped} / 失败 ${failed}`,
        });
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
        return {
          total: targetPairs.length,
          built,
          skipped,
          failed,
          usedVideoToolbox: probe.videoToolbox,
          elapsedMs: Date.now() - startedAt,
          items,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        globalTaskRegistry.update(jobId, {
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          percent: 0,
          error: msg,
          message: msg,
        });
        throw err;
      }
    }
  );

  const computeCurrentBrollGaps = (segments: ReturnType<ProjectDB['listAsrSegments']>) => {
    if (!activeProjectRoot || !activeProjectDb) return [];
    const timeline = readEditTimeline(activeProjectRoot);
    const shots = activeProjectDb.listAllShots();
    const shotHasMedia = new Set<string>();
    for (const s of shots) {
      if (s.approvedTakeId) shotHasMedia.add(s.id);
    }
    return detectBrollGaps(segments, timeline, (shotId) => Boolean(shotId && shotHasMedia.has(shotId)));
  };

  ipcMain.handle(IPC_CHANNELS.ASR_PROBE, async () => {
    return probeLocalAsrBinary();
  });

  ipcMain.handle(IPC_CHANNELS.ASR_LIST_SEGMENTS, () => {
    if (!activeProjectDb) return { segments: [], brollGaps: [] };
    const segments = activeProjectDb.listAsrSegments();
    return {
      segments,
      brollGaps: computeCurrentBrollGaps(segments),
    };
  });

  ipcMain.handle(IPC_CHANNELS.ASR_IMPORT_SRT, async (_event, rawInput: unknown) => {
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const startedAt = Date.now();
    const input = AsrImportSrtInputSchema.parse(rawInput);
    const parsed = parseSrtToAsrSegments(input.srtText, input.chapterId ?? null);
    if (parsed.length === 0) {
      throw new Error('未能从该 SRT 文本中解析出有效字幕时间戳段落。');
    }
    const saved = await activeProjectDb.replaceAsrSegments(parsed, input.chapterId ?? null);
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return {
      engine: 'srt_import',
      segments: saved,
      brollGaps: computeCurrentBrollGaps(saved),
      elapsedMs: Date.now() - startedAt,
    };
  });

  ipcMain.handle(IPC_CHANNELS.ASR_TRANSCRIBE_AUDIO, async (_event, rawInput: unknown) => {
    if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const startedAt = Date.now();
    const input = AsrTranscribeInputSchema.parse(rawInput);
    const baseDir =
      input.source === 'library' ? getWorkspaceLayout().libraryDir : activeProjectRoot;
    const absInput = RelativePathGuard.resolveInsideProject(baseDir, input.relPath);
    if (!fs.existsSync(absInput)) {
      throw new Error(`找不到音频/视频源文件：${input.relPath}`);
    }

    const jobId = `asr_${crypto.randomUUID().slice(0, 8)}`;
    const controller = new AbortController();
    globalTaskRegistry.register(
      {
        taskId: jobId,
        kind: 'other',
        projectId: activeProjectId,
        priority: 'export',
        label: `本地 Whisper 语音转写 (${path.basename(input.relPath)})`,
        percent: 15,
        status: 'running',
        engine: 'local:whisper',
        message: '正在提取音轨并运行本地 Whisper 语音转写...',
      },
      () => controller.abort()
    );

    try {
      const res = await runLocalWhisperAsr({
        inputAbsPath: absInput,
        chapterId: input.chapterId ?? null,
        language: input.language,
        model: input.model,
        signal: controller.signal,
      });
      const saved = await activeProjectDb.replaceAsrSegments(res.segments, input.chapterId ?? null);
      globalTaskRegistry.update(jobId, {
        status: 'completed',
        percent: 100,
        message: `转写完成，共 ${saved.length} 段语音`,
        engine: `local:${res.engine}`,
      });
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      return {
        engine: res.engine,
        segments: saved,
        brollGaps: computeCurrentBrollGaps(saved),
        elapsedMs: Date.now() - startedAt,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      globalTaskRegistry.update(jobId, {
        status: controller.signal.aborted ? 'cancelled' : 'failed',
        percent: 0,
        error: msg,
        message: msg,
      });
      throw err;
    }
  });

  ipcMain.handle(IPC_CHANNELS.ARCHIVE_PLAN, (_event, rawOptions: unknown) => {
    if (!activeProjectRoot || !activeProjectDb) {
      throw new Error('No active project.');
    }
    const options = SmartArchiveOptionsSchema.parse(rawOptions ?? {});
    return buildProjectArchivePlan(activeProjectRoot, activeProjectDb, options);
  });

  ipcMain.handle(IPC_CHANNELS.ARCHIVE_EXECUTE, async (_event, rawOptions: unknown) => {
    if (!activeProjectRoot || !activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const options = SmartArchiveOptionsSchema.parse(rawOptions ?? {});
    const res = await executeSmartArchive({
      projectRoot: activeProjectRoot,
      projectDb: activeProjectDb,
      libraryRoot: getWorkspaceLayout().libraryDir,
      libraryDb: getLibraryDb(),
      options,
    });
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return res;
  });

  const mapStageToTaskStatus = (
    stage: AssetGenerationProgress['stage'] | ShootGenerationProgress['stage']
  ): 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' => {
    if (stage === 'queued') return 'queued';
    if (stage === 'completed') return 'completed';
    if (stage === 'failed') return 'failed';
    if (stage === 'cancelled') return 'cancelled';
    return 'running';
  };

  const emitAssetGenProgress = (progress: AssetGenerationProgress): void => {
    const status = mapStageToTaskStatus(progress.stage);
    globalTaskRegistry.update(progress.jobId, {
      status,
      percent: progress.percent,
      step: progress.step,
      maxSteps: progress.maxSteps,
      message: progress.message,
      ...(status === 'failed' ? { error: progress.message } : {}),
      ...(status === 'completed' ? { resultSummary: progress.message } : {}),
    });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.ASSETS_GENERATION_PROGRESS, progress);
    }
  };

  const emitShootProgress = (progress: ShootGenerationProgress): void => {
    const status = mapStageToTaskStatus(progress.stage);
    globalTaskRegistry.update(progress.jobId, {
      status,
      percent: progress.percent,
      step: progress.step,
      maxSteps: progress.maxSteps,
      message: progress.message,
      ...(status === 'failed' ? { error: progress.message } : {}),
      ...(status === 'completed' ? { resultSummary: progress.message } : {}),
    });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.SHOOT_GENERATION_PROGRESS, progress);
    }
  };

  ipcMain.handle(IPC_CHANNELS.SHOOT_CANCEL_GENERATION, (_event, jobId: string) => {
    const controller = activeShootJobs.get(jobId);
    if (!controller) return false;
    controller.abort();
    return true;
  });

  const runShotVideoGeneration = async (rawInput: unknown): Promise<ShootShotResult> => {
      if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
        throw new Error('请先打开一个项目后再开始拍摄。');
      }
      const input = ShootShotInputSchema.parse(rawInput);
      const allShots = activeProjectDb.listAllShots();
      const shot = allShots.find((s) => s.id === input.shotId);
      if (!shot) {
        throw new Error('未找到目标镜头，请刷新分镜后重试。');
      }

      const chapters = activeProjectDb.listChapters();
      const chapter = chapters.find((c) => c.id === shot.chapterId);
      const chSlug = (chapter?.code ?? 'ch01')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '_');

      const brief = shot.brief ?? {};
      const shootMode = resolveShotShootMode(brief);
      const workflowId: 'V78' | 'V80' = shootMode === 'frames' ? 'V80' : 'V78';
      const engine: 'comfyui' | 'tela' =
        input.engine ?? (brief.engine === 'tela' ? 'tela' : 'comfyui');
      const telaQuality: TelaQualityPreset =
        input.telaQuality ?? brief.telaQuality ?? '1080p';
      let prompt = (brief.prompt ?? '').trim();
      if (!prompt) {
        throw new Error('该镜头尚未填写提示词，请先在分镜中完善镜头提示词。');
      }
      const durationSec = Math.min(15, Math.max(3, Math.round(brief.durationSec ?? 5)));

      const workstations = getSettingsDb().listWorkstations().filter((w) => w.enabled);
      let targetWs = input.workstationId
        ? workstations.find((w) => w.id === input.workstationId)
        : undefined;
      if (!targetWs && workstations.length > 0) {
        const engineCandidates =
          engine === 'tela'
            ? workstations.filter((w) => Boolean(w.agentUrl || w.telaUrl))
            : workstations;
        const pool = engineCandidates.length > 0 ? engineCandidates : workstations;
        const bestId = gpuJobScheduler.pickBestNode(
          pool.map((w) => w.id),
          engine === 'tela' ? 'tela:' : 'comfyui:'
        );
        targetWs =
          (bestId ? pool.find((w) => w.id === bestId) : undefined) ??
          pool.find((w) => w.isDefault) ??
          pool[0];
      }

      if (!targetWs) {
        throw new Error('未找到可用的远程算力节点，请先在「设置 → 算力工作站」中添加并启用节点。');
      }

      const bundleDir = resolveComfyBundleDir([
        path.join('/opt/AirDirector', 'packages', 'engines', 'assets', 'comfyui-bundle'),
        path.resolve(app.getAppPath(), '../../packages/engines/assets/comfyui-bundle'),
      ]);

      const readAssetFile = (
        relPath: string,
        source: 'local' | 'global_link' | undefined,
        label: string
      ): { fileName: string; mimeType: string; data: Buffer } => {
        const baseDir =
          source === 'global_link' ? getWorkspaceLayout().libraryDir : activeProjectRoot!;
        const absPath = RelativePathGuard.resolveInsideProject(baseDir, relPath);
        if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
          throw new Error(`素材文件不存在（${label}）：${relPath}`);
        }
        return {
          fileName: path.basename(absPath),
          mimeType: detectMimeType(absPath),
          data: fs.readFileSync(absPath),
        };
      };

      const imageExtRe = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;
      const audioExtRe = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
      const videoExtRe = /\.(mp4|mov|webm|mkv|avi|m4v)$/i;
      const refFiles: Array<{
        fileName: string;
        mimeType: string;
        data: Buffer;
        sha256: string;
        promptOnly?: boolean;
        remotePath?: string | null;
      }> = [];
      let startFrameFile: {
        fileName: string;
        mimeType: string;
        data: Buffer;
        sha256?: string;
        remotePath?: string | null;
      } | null = null;
      let endFrameFile: {
        fileName: string;
        mimeType: string;
        data: Buffer;
        sha256?: string;
        remotePath?: string | null;
      } | null = null;
      let audioRefFile: {
        fileName: string;
        data: Buffer;
        sha256: string;
      } | null = null;
      let guideVideoFile: {
        fileName: string;
        data: Buffer;
        sha256: string;
      } | null = null;

      if (workflowId === 'V78') {
        const rawAudioRef = (brief.referenceAssets ?? []).find((r) => audioExtRe.test(r.relPath));
        if (rawAudioRef) {
          try {
            const loaded = readAssetFile(rawAudioRef.relPath, rawAudioRef.source, rawAudioRef.title);
            audioRefFile = { fileName: loaded.fileName, data: loaded.data, sha256: rawAudioRef.sha256 };
          } catch {
            // Optional audio ref
          }
        }
        const rawVideoRef = (brief.referenceAssets ?? []).find((r) => videoExtRe.test(r.relPath));
        if (rawVideoRef) {
          try {
            const loaded = readAssetFile(rawVideoRef.relPath, rawVideoRef.source, rawVideoRef.title);
            guideVideoFile = { fileName: loaded.fileName, data: loaded.data, sha256: rawVideoRef.sha256 };
          } catch {
            // Optional guide video ref
          }
        }
        const imageRefs = (brief.referenceAssets ?? [])
          .filter((r) => imageExtRe.test(r.relPath))
          .slice(0, 9);
        const hasStagedSceneRef = Boolean(
          brief.sceneRefRelPath && RelativePathGuard.isShotFrameRelPath(brief.sceneRefRelPath)
        );
        if (imageRefs.length === 0 && !hasStagedSceneRef) {
          throw new Error('参考图模式至少需要 1 张参考图片或布景参考场景，请先在「布景」中绘制或绑定参考图。');
        }

        // Detect 4K 3-zone character casting sheets so we transparently split strict zones at native
        // scale (eliminating 7.45MP INT8 VAE nose artifacts while keeping V78 within 6-ref max budget)
        const allProjAssets = queryProjectAssets(activeProjectDb!, getLibraryDb()).assets;
        const sheetPattern = /三区4k定妆卡|三区定妆母版|定妆母版|portrait_3zone_4k|3zone_4k/i;
        const sheetDetection = imageRefs.map((r) => {
          const asset = allProjAssets.find((a) => a.sha256 === r.sha256);
          const promptOnly = isStylePromptOnlyAsset({
            category: asset?.category,
            title: r.title || asset?.title,
            relPath: r.relPath,
            tags: asset?.tags,
          });
          if (asset?.metadataJson) {
            try {
              const meta = JSON.parse(asset.metadataJson) as Record<string, unknown>;
              if (meta.sheetType === 'portrait_3zone_4k') {
                return {
                  isSheet: true,
                  promptOnly: false,
                  layout: detectPortraitSheetLayout(asset.metadataJson),
                };
              }
            } catch {
              // ignore
            }
          }
          const hay = [r.title, r.relPath, asset?.title ?? '', ...(asset?.tags ?? [])].join(' ');
          const isSheet = sheetPattern.test(hay);
          return {
            isSheet,
            promptOnly: isSheet ? false : promptOnly,
            layout: isSheet ? detectPortraitSheetLayout(asset?.metadataJson) : undefined,
          };
        });

        const isSheetFlags = sheetDetection.map((d) => d.isSheet);
        const sheetLayouts = sheetDetection.map((d) => d.layout);
        const hasAnySheet = isSheetFlags.some(Boolean);
        if (hasAnySheet) {
          const expansionPlan = planPortraitSheetExpansion(isSheetFlags, sheetLayouts);
          const normalizedBase = normalizeH3ReferenceTags(
            prompt,
            imageRefs.map((r) => r.sha256)
          );
          prompt = rewriteH3PromptForExpandedSheets(normalizedBase, expansionPlan);

          for (let i = 0; i < imageRefs.length; i += 1) {
            const r = imageRefs[i]!;
            const loaded = readAssetFile(r.relPath, r.source, r.title);
            const planEntry = expansionPlan[i]!;
            if (isSheetFlags[i]) {
              const splitMode =
                planEntry.mode === 'all3'
                  ? 'all3'
                  : planEntry.mode === 'pair2'
                    ? 'pair2'
                    : 'downscale1080p';
              const panels = await splitPortraitSheet4kZones(loaded.data, splitMode, {
                layout: planEntry.layout,
              });
              for (const p of panels) {
                refFiles.push({
                  fileName: `${path.parse(loaded.fileName).name}_${p.suffix}.jpg`,
                  mimeType: p.mimeType,
                  data: p.data,
                  sha256: crypto.createHash('sha256').update(p.data).digest('hex'),
                  promptOnly: false,
                });
              }
            } else {
              refFiles.push({
                ...loaded,
                sha256: r.sha256,
                promptOnly: sheetDetection[i]?.promptOnly ?? false,
              });
            }
          }
        } else {
          for (let i = 0; i < imageRefs.length; i += 1) {
            const r = imageRefs[i]!;
            const loaded = readAssetFile(r.relPath, r.source, r.title);
            refFiles.push({
              ...loaded,
              sha256: r.sha256,
              promptOnly: sheetDetection[i]?.promptOnly ?? false,
            });
          }
        }

        // Append the shot's isolated staged reference scene (`02_frames/...`) without shifting existing asset tags
        if (hasStagedSceneRef && brief.sceneRefRelPath && refFiles.length < 9) {
          const loadedScene = readAssetFile(brief.sceneRefRelPath, 'local', '布景参考场景');
          const sceneSha = crypto.createHash('sha256').update(loadedScene.data).digest('hex');
          if (!refFiles.some((rf) => rf.sha256 === sceneSha)) {
            refFiles.push({
              ...loadedScene,
              sha256: sceneSha,
              promptOnly: false,
            });
          }
        }
      } else {
        if (brief.startFrameRelPath) {
          const loaded = readAssetFile(
            brief.startFrameRelPath,
            brief.startFrameSource,
            '首帧'
          );
          startFrameFile = {
            ...loaded,
            sha256: crypto.createHash('sha256').update(loaded.data).digest('hex'),
          };
        }
        if (brief.endFrameRelPath) {
          const loaded = readAssetFile(
            brief.endFrameRelPath,
            brief.endFrameSource,
            '尾帧'
          );
          endFrameFile = {
            ...loaded,
            sha256: crypto.createHash('sha256').update(loaded.data).digest('hex'),
          };
        }
      }

      const seed =
        typeof input.seed === 'number' && input.seed >= 0
          ? input.seed
          : crypto.randomInt(1, 2_147_483_647);

      const hasExplicitDeterministicSeed =
        typeof input.seed === 'number' && input.seed >= 0;
      const preflightRefShas = [
        ...refFiles.map((r) => r.sha256),
        ...(startFrameFile?.sha256 ? [`start:${startFrameFile.sha256}`] : []),
        ...(endFrameFile?.sha256 ? [`end:${endFrameFile.sha256}`] : []),
      ];
      const deterministicRecipeHash = computeRecipeHash({
        modelTier: `${engine}:${workflowId}:${engine === 'tela' ? telaQuality : '1080p'}`,
        prompt,
        params: {
          durationSec,
          seed,
          shootMode,
        },
        referenceSha256s: preflightRefShas,
      });

      // Guardrail 1: Content-addressed Recipe Hash cache hit (¥0.00, 0s wait)
      if (hasExplicitDeterministicSeed && !input.bypassRecipeCache) {
        const cachedHit = activeProjectDb.findTakeByRecipeHash(deterministicRecipeHash);
        if (cachedHit) {
          const cachedAbs = RelativePathGuard.resolveInsideProject(
            activeProjectRoot!,
            cachedHit.fileRelPath
          );
          if (fs.existsSync(cachedAbs)) {
            const matchedTake = activeProjectDb
              .listAllTakes(false)
              .find((t) => t.id === cachedHit.id);
            if (matchedTake) {
              await activeProjectDb.recordCostLedger({
                id: `cost_${crypto.randomUUID().slice(0, 12)}`,
                sessionId: appSessionId,
                engine,
                shotId: shot.id,
                takeId: matchedTake.id,
                amountCny: 0,
                cacheHit: true,
                note: `Recipe cache hit (${deterministicRecipeHash.slice(0, 12)})`,
              });
              return {
                jobId: input.jobId ?? `cache-${crypto.randomUUID().slice(0, 8)}`,
                shotId: shot.id,
                workflowId,
                engine,
                take: matchedTake,
                seed,
                durationMs: 0,
                deduplicated: true,
                reusedFromTakeId: matchedTake.id,
                estimatedCostCny: 0,
              };
            }
          }
        }
      }

      // Guardrail 2: Pre-flight Cost Estimation & Daily/Session Budget Cap
      const estimatedRenderSec =
        engine === 'tela' && telaQuality === 'draft' ? 25 : Math.max(45, durationSec * 14);
      const estimatedCostCny =
        (targetWs.hourlyRateCny ?? 0) > 0
          ? Number((((estimatedRenderSec / 3600) * (targetWs.hourlyRateCny ?? 0))).toFixed(4))
          : 0;
      const activeSummaryForBudget = getActiveSummary();
      if (activeSummaryForBudget && estimatedCostCny > 0 && !input.confirmBudgetOverride) {
        const ledgerTotals = activeProjectDb.getBudgetLedgerTotals(appSessionId);
        const budgetDecision = BudgetGuard.evaluate(
          {
            todaySpentCny: ledgerTotals.todaySpentCny,
            dailyLimitCny: activeSummaryForBudget.budget.daily_limit_cny,
            sessionSpentCny: ledgerTotals.sessionSpentCny,
            sessionLimitCny: activeSummaryForBudget.budget.session_limit_cny,
          },
          estimatedCostCny
        );
        if (!budgetDecision.allowed) {
          throw new Error(
            `[BUDGET_BLOCKED] ${budgetDecision.reason ?? '已超出今日或本次会话预算上限'}（预估本次 ¥${estimatedCostCny.toFixed(2)}，今日已花 ¥${ledgerTotals.todaySpentCny.toFixed(2)} / ¥${activeSummaryForBudget.budget.daily_limit_cny.toFixed(2)}）。请在顶栏调整预算上限后再试。`
          );
        }
      }

      const jobId = input.jobId ?? `${workflowId.toLowerCase()}-${crypto.randomUUID().slice(0, 10)}`;
      const startedAt = Date.now();
      const targetWsToken = decryptWorkstationToken(targetWs.authToken) || undefined;

      const telaAdapter =
        targetWs.agentUrl || targetWs.telaUrl
          ? new TelaEngineAdapter({
              mode: targetWs.telaMode,
              comfyUrl: targetWs.baseUrl,
              telaUrl: targetWs.telaUrl || undefined,
              agentUrl: targetWs.agentUrl || undefined,
              authToken: targetWsToken,
            })
          : null;

      let workflowShape: string;
      let builtTela: ReturnType<typeof buildTelaShotVideoRequest> | null = null;
      let telaInstalledModels: string[] = [];
      let telaAvailableLoras: string[] = [];
      let telaAvailableLatentUpscalers: string[] = [];
      const agentForTela = targetWs.agentUrl
        ? new AgentClient({
            agentUrl: targetWs.agentUrl,
            authToken: targetWsToken,
          })
        : null;

      if (engine === 'tela') {
        if (!telaAdapter) {
          throw new Error(
            '当前算力工作站未配置 Agent (:6008) 或 Tela 地址，无法调用 Tela 推理引擎。'
          );
        }
        let probe = await telaAdapter.probeStandalone();
        if (!probe.reachable && agentForTela) {
          const startRes = await agentForTela.startTela().catch(() => null);
          if (startRes?.ok) {
            probe = await telaAdapter.probeStandalone();
          }
        }
        if (!probe.reachable) {
          throw new Error(
            `Tela 推理引擎未就绪（${probe.message}）。请先在「设置 → 算力工作站 → 巡检/对齐」中点击「部署并启动 Tela」。`
          );
        }
        const [installedCards, remoteModelsMeta] = await Promise.all([
          telaAdapter.listModels().catch(() => []),
          agentForTela ? agentForTela.listModels().catch(() => null) : Promise.resolve(null),
        ]);
        const remoteItems = Array.isArray(remoteModelsMeta?.items) ? remoteModelsMeta.items : [];
        telaInstalledModels = installedCards.map((c) => c.id);
        telaAvailableLoras = remoteItems
          .filter((item) => item.folder === 'loras' && typeof item.filename === 'string')
          .map((item) => String(item.filename));
        telaAvailableLatentUpscalers = remoteItems
          .filter(
            (item) => item.folder === 'latent_upscale_models' && typeof item.filename === 'string'
          )
          .map((item) => String(item.filename));
        builtTela = buildTelaShotVideoRequest({
          mode: shootMode,
          prompt,
          durationSec,
          seed,
          quality: telaQuality,
          refImages: refFiles,
          startFrame: startFrameFile,
          endFrame: endFrameFile,
          availableModels: telaInstalledModels,
          availableLoras: telaAvailableLoras,
          availableLatentUpscalers: telaAvailableLatentUpscalers,
        });
        workflowShape = builtTela.workflowShape;
      } else {
        // Build placeholder workflow once to compute model fingerprint for GPU affinity
        const placeholder = buildShotVideoWorkflow({
          mode: shootMode,
          prompt,
          durationSec,
          seed,
          uploadedRefNames: refFiles.map((_, idx) => `ref_${idx + 1}.png`),
          refSha256Order: refFiles.map((r) => r.sha256),
          uploadedStartFrame: startFrameFile ? 'start.png' : null,
          uploadedEndFrame: endFrameFile ? 'end.png' : null,
          bundleDir,
        });
        workflowShape = `comfyui:${computeWorkflowShape(placeholder.workflow)}`;
      }

      const controller = new AbortController();
      activeShootJobs.set(jobId, controller);

      const shotLabel = `${chapter?.code ? `${chapter.code}-` : ''}S${String(shot.shotNo).padStart(2, '0')}${shot.title ? ` · ${shot.title}` : ''}`;
      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'shoot_video',
          projectId: activeProjectId,
          shotId: shot.id,
          workstationId: targetWs.id,
          priority: 'interactive',
          label: `拍摄 ${shotLabel}${engine === 'tela' ? ' (Tela)' : ''}`,
          percent: 4,
          status: 'queued',
          message: `等待算力节点「${targetWs.name}」空闲…`,
        },
        () => {
          controller.abort();
        }
      );

      emitShootProgress({
        jobId,
        shotId: shot.id,
        workflowId,
        stage: 'queued',
        percent: 4,
        message: `等待算力节点「${targetWs.name}」空闲…`,
      });

      let result: ShootShotResult | null = null;
      try {
        await gpuJobScheduler.enqueue({
          jobId,
          serverId: targetWs.id,
          workflowShape,
          run: async ({ needsModelFree, previousShape }) => {
            if (controller.signal.aborted) {
              throw new Error('已取消拍摄任务');
            }

            const comfyClient = new ComfyClient({
              comfyUrl: targetWs.baseUrl,
              authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
            });

            let videoBuffer: Buffer;
            let ext = 'mp4';
            let normalizedPrompt: string;
            let paramsMeta: Record<string, unknown>;

            if (engine === 'tela' && telaAdapter && builtTela) {
              // Single-GPU VRAM mutual exclusion: release ComfyUI VRAM before dispatching to Tela
              if (previousShape === null || !previousShape.startsWith('tela:')) {
                try {
                  await comfyClient.freeVram();
                } catch {
                  // Non-fatal if ComfyUI is stopped or already free
                }
              }

              // Content-addressed SHA-256 reference upload cache (eliminates Base64 33% bloat & 64MB cap)
              let remoteRefCacheCount = 0;
              let remoteAudioPath: string | null = null;
              let remoteGuidePath: string | null = null;
              if (agentForTela) {
                emitShootProgress({
                  jobId,
                  shotId: shot.id,
                  workflowId,
                  stage: 'uploading',
                  percent: 12,
                  message: '正在按 SHA-256 同步参考素材至 Tela 远端缓存…',
                });
                const extFromName = (name: string, fallback: string): string => {
                  const m = /\.([a-z0-9]+)$/i.exec(name);
                  return m ? m[1].toLowerCase() : fallback;
                };
                for (const rf of refFiles) {
                  const remotePath = await agentForTela.ensureTelaRefUploaded(
                    rf.sha256,
                    extFromName(rf.fileName, 'png'),
                    rf.data,
                    controller.signal
                  );
                  if (remotePath) {
                    rf.remotePath = remotePath;
                    remoteRefCacheCount += 1;
                  }
                }
                if (startFrameFile?.sha256) {
                  const remotePath = await agentForTela.ensureTelaRefUploaded(
                    startFrameFile.sha256,
                    extFromName(startFrameFile.fileName, 'png'),
                    startFrameFile.data,
                    controller.signal
                  );
                  if (remotePath) {
                    startFrameFile.remotePath = remotePath;
                    remoteRefCacheCount += 1;
                  }
                }
                if (endFrameFile?.sha256) {
                  const remotePath = await agentForTela.ensureTelaRefUploaded(
                    endFrameFile.sha256,
                    extFromName(endFrameFile.fileName, 'png'),
                    endFrameFile.data,
                    controller.signal
                  );
                  if (remotePath) {
                    endFrameFile.remotePath = remotePath;
                    remoteRefCacheCount += 1;
                  }
                }
                if (audioRefFile) {
                  remoteAudioPath = await agentForTela.ensureTelaRefUploaded(
                    audioRefFile.sha256,
                    extFromName(audioRefFile.fileName, 'wav'),
                    audioRefFile.data,
                    controller.signal
                  );
                }
                if (guideVideoFile) {
                  remoteGuidePath = await agentForTela.ensureTelaRefUploaded(
                    guideVideoFile.sha256,
                    extFromName(guideVideoFile.fileName, 'mp4'),
                    guideVideoFile.data,
                    controller.signal
                  );
                }

                // Rebuild final payload with cached remote paths (falls back to Data URI automatically if null)
                builtTela = buildTelaShotVideoRequest({
                  mode: shootMode,
                  prompt,
                  durationSec,
                  seed,
                  quality: telaQuality,
                  refImages: refFiles,
                  audioRefPath: remoteAudioPath,
                  guideVideoPath: remoteGuidePath,
                  startFrame: startFrameFile,
                  endFrame: endFrameFile,
                  availableModels: telaInstalledModels,
                  availableLoras: telaAvailableLoras,
                  availableLatentUpscalers: telaAvailableLatentUpscalers,
                });
              }

              const qualityLabel = telaQuality === 'draft' ? '极速' : '1080p';

              emitShootProgress({
                jobId,
                shotId: shot.id,
                workflowId,
                stage: 'submitting',
                percent: 18,
                message: `正在提交 Tela [${qualityLabel}] 任务 (${builtTela.model})…`,
              });

              // Optional Remix path: branch from a previous Tela take when requested and still live
              let submitted: Awaited<ReturnType<typeof telaAdapter.submitVideo>> | null = null;
              if (input.remixFromTakeId) {
                const srcTake = activeProjectDb!
                  .listTakesByShot(shot.id)
                  .find((t) => t.id === input.remixFromTakeId);
                if (srcTake?.paramsJson) {
                  try {
                    const srcMeta = JSON.parse(srcTake.paramsJson) as { telaJobId?: string };
                    if (srcMeta.telaJobId) {
                      submitted = await telaAdapter
                        .remixVideo(
                          srcMeta.telaJobId,
                          { prompt: builtTela.normalizedPrompt, seed },
                          controller.signal
                        )
                        .catch(() => null);
                    }
                  } catch {
                    // Fall back to fresh submission
                  }
                }
              }
              if (!submitted) {
                // Defense-in-depth: never send chained inline `upscaler` in Pass 1
                // (avoids Tela v0.6.1 bug #573/#577 even if external packages were stale).
                if (builtTela.payload.upscaler) {
                  delete builtTela.payload.upscaler;
                }
                submitted = await telaAdapter.submitVideo(
                  builtTela.payload,
                  controller.signal
                );
              }

              emitShootProgress({
                jobId,
                shotId: shot.id,
                workflowId,
                stage: 'running',
                percent: 24,
                message: `Tela [${qualityLabel}] 正在生成 ${durationSec}s (${builtTela.frames}f) 视频…`,
              });

              const stageLabelMap: Record<string, string> = {
                queued: '队列等待',
                preparing: '准备参考',
                calibrating: 'CUDA 校准',
                encoding: '编码条件',
                sampling: '采样去噪',
                decoding: '视频解码',
                muxing: '封装 1080p MP4',
              };

              let completedJob: Awaited<ReturnType<typeof telaAdapter.waitForVideo>>;
              try {
                completedJob = await telaAdapter.waitForVideo(submitted.id, {
                  pollIntervalMs: 1000,
                  timeoutMs: 900_000,
                  useSse: true,
                  fetchPreviews: true,
                  signal: controller.signal,
                  onProgress: (prog, status, elapsedSec, detail) => {
                    const pct = Math.round(24 + (prog / 100) * 62);
                    const stageText = detail?.stage
                      ? stageLabelMap[detail.stage] ?? detail.stage
                      : status === 'queued'
                        ? '队列等待'
                        : '推理中';
                    const stepText =
                      detail?.steps && detail.steps > 0
                        ? ` (${detail.step ?? 0}/${detail.steps})`
                        : '';
                    emitShootProgress({
                      jobId,
                      shotId: shot.id,
                      workflowId,
                      stage: 'running',
                      percent: pct,
                      step: detail?.step ?? prog,
                      maxSteps: detail?.steps && detail.steps > 0 ? detail.steps : 100,
                      telaStage: detail?.stage,
                      elapsedSec,
                      previewDataUrl: detail?.previewDataUrl,
                      message: `Tela ${stageText}${stepText} ${prog}%${typeof elapsedSec === 'number' ? ` · ${elapsedSec.toFixed(1)}s` : ''}…`,
                    });
                  },
                });

                emitShootProgress({
                  jobId,
                  shotId: shot.id,
                  workflowId,
                  stage: 'downloading',
                  percent: 88,
                  message: '正在从 Tela 回传生成的视频文件…',
                });

                try {
                  videoBuffer = await telaAdapter.downloadVideo(submitted.id, controller.signal);
                } catch (dlErr) {
                  // Fallback to Agent's harvested archive if Tela stopped/restarted right after completion
                  const archived = agentForTela
                    ? await agentForTela
                        .downloadTelaArchived(submitted.id, controller.signal)
                        .catch(() => null)
                    : null;
                  if (!archived || archived.length === 0) {
                    throw dlErr;
                  }
                  videoBuffer = archived;
                }
              } finally {
                await telaAdapter.deleteVideo(submitted.id);
              }

              normalizedPrompt = builtTela.normalizedPrompt;
              paramsMeta = {
                workflowId,
                shootMode,
                telaQuality,
                durationSec,
                frames: builtTela.frames,
                seed,
                model: builtTela.model,
                loras: builtTela.loras,
                sampler: builtTela.sampler,
                steps: builtTela.steps,
                shift: builtTela.shift,
                knots: builtTela.knots,
                cfg: builtTela.cfg,
                size: builtTela.size,
                outputSize: builtTela.outputSize,
                latentUpscaler: builtTela.latentUpscaler,
                spark: builtTela.payload.spark ?? 'on',
                sparkWarmup: builtTela.payload['spark-warmup'] ?? 0,
                crf: builtTela.payload.crf ?? 12,
                promptOnlyRefs: refFiles.filter((r) => r.promptOnly).length,
                remoteRefCacheHits: remoteRefCacheCount,
                workstationId: targetWs.id,
                workstationName: targetWs.name,
                telaJobId: submitted.id,
                telaMetrics: completedJob.metrics ?? null,
              };
            } else {
              const agentForComfy = targetWs.agentUrl
                ? new AgentClient({
                    agentUrl: targetWs.agentUrl,
                    authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
                  })
                : null;

              // Dual-engine RAM & VRAM mutual exclusion:
              // `tela serve` keeps ~21 GiB of model weights resident in host RAM even when idle
              // (`POST /free` only unloads VRAM). On 90 GiB AutoDL containers, leaving Tela resident
              // alongside ComfyUI's MiniMax-H3 (40+ GiB) + 15s Video VAE decode triggers SIGKILL OOM.
              // Stop idle Tela via Agent before dispatching ComfyUI video jobs (Tela auto-starts on demand).
              if (agentForComfy) {
                try {
                  const telaStatus = await agentForComfy.getTelaStatus();
                  const health = telaStatus.health as
                    | { jobs_in_progress?: number; jobs_queued?: number }
                    | null
                    | undefined;
                  const telaIdle =
                    (health?.jobs_in_progress ?? 0) === 0 && (health?.jobs_queued ?? 0) === 0;
                  if (telaStatus.running && telaIdle) {
                    emitShootProgress({
                      jobId,
                      shotId: shot.id,
                      workflowId,
                      stage: 'uploading',
                      percent: 6,
                      message: '正在释放 Tela 驻留内存以保障 ComfyUI 视频生成…',
                    });
                    await agentForComfy.stopTela();
                  }
                } catch {
                  if (previousShape?.startsWith('tela:') && telaAdapter) {
                    await telaAdapter.freeVram().catch(() => false);
                  }
                }
              } else if (previousShape?.startsWith('tela:') && telaAdapter) {
                try {
                  await telaAdapter.freeVram();
                } catch {
                  // Non-fatal VRAM clear before switching back to ComfyUI
                }
              }

              // Clear stale ComfyUI models from VRAM & RAM cache on model switch or fresh session
              if (previousShape === null || needsModelFree || previousShape.startsWith('tela:')) {
                try {
                  await comfyClient.freeVram();
                } catch {
                  // Non-fatal VRAM/RAM pre-clear before loading heavy H3 weights
                }
              }

              const uploadedRefNames: string[] = [];
              let uploadedStartFrame: string | null = null;
              let uploadedEndFrame: string | null = null;

              if (workflowId === 'V78') {
                for (let i = 0; i < refFiles.length; i++) {
                  const rf = refFiles[i];
                  emitShootProgress({
                    jobId,
                    shotId: shot.id,
                    workflowId,
                    stage: 'uploading',
                    percent: Math.round(8 + ((i + 1) / refFiles.length) * 12),
                    message: `正在上传参考图 ${i + 1}/${refFiles.length}…`,
                  });
                  const remoteName = await comfyClient.uploadImage(
                    `ad_${jobId}_ref${i + 1}_${rf.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
                    rf.data,
                    rf.mimeType,
                    controller.signal
                  );
                  uploadedRefNames.push(remoteName);
                }
              } else {
                if (startFrameFile) {
                  emitShootProgress({
                    jobId,
                    shotId: shot.id,
                    workflowId,
                    stage: 'uploading',
                    percent: 12,
                    message: '正在上传首帧参考图…',
                  });
                  uploadedStartFrame = await comfyClient.uploadImage(
                    `ad_${jobId}_start_${startFrameFile.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
                    startFrameFile.data,
                    startFrameFile.mimeType,
                    controller.signal
                  );
                }
                if (endFrameFile) {
                  emitShootProgress({
                    jobId,
                    shotId: shot.id,
                    workflowId,
                    stage: 'uploading',
                    percent: 18,
                    message: '正在上传尾帧参考图…',
                  });
                  uploadedEndFrame = await comfyClient.uploadImage(
                    `ad_${jobId}_end_${endFrameFile.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
                    endFrameFile.data,
                    endFrameFile.mimeType,
                    controller.signal
                  );
                }
              }

              emitShootProgress({
                jobId,
                shotId: shot.id,
                workflowId,
                stage: 'submitting',
                percent: 22,
                message:
                  workflowId === 'V78'
                    ? '正在提交参考图生视频任务…'
                    : '正在提交首尾帧生视频任务…',
              });

              const built = buildShotVideoWorkflow({
                mode: shootMode,
                prompt,
                durationSec,
                seed,
                uploadedRefNames,
                refSha256Order: refFiles.map((r) => r.sha256),
                uploadedStartFrame,
                uploadedEndFrame,
                filenamePrefix: `ad_${workflowId.toLowerCase()}_s${String(shot.shotNo).padStart(3, '0')}_${jobId.slice(-6)}`,
                bundleDir,
              });

              const clientId = `ad-shoot-${jobId}`;
              const promptSubmittedAt = Date.now();
              const promptId = await comfyClient.submitPrompt(built.workflow, clientId);

              emitShootProgress({
                jobId,
                shotId: shot.id,
                workflowId,
                stage: 'running',
                percent: 26,
                message: `正在生成 ${durationSec}s 视频…`,
              });

              const outputs = await comfyClient.waitForPrompt(promptId, {
                clientId,
                timeoutMs: 900_000,
                signal: controller.signal,
                getCrashDiagnostic: agentForComfy
                  ? async () =>
                      formatComfyCrashDiagnostic(
                        await agentForComfy.getServiceStatus(),
                        promptSubmittedAt
                      )
                  : undefined,
                onProgress: (step, maxSteps) => {
                  const ratio = maxSteps > 0 ? Math.min(1, step / maxSteps) : 0;
                  emitShootProgress({
                    jobId,
                    shotId: shot.id,
                    workflowId,
                    stage: 'running',
                    percent: Math.round(26 + ratio * 60),
                    step,
                    maxSteps,
                    message: `视频采样中 ${step}/${maxSteps}…`,
                  });
                },
              });

              const videoFile = pickComfyVideoOutputs(outputs)[0];
              if (!videoFile) {
                throw new Error('视频生成已完成，但未检测到输出视频文件。');
              }

              emitShootProgress({
                jobId,
                shotId: shot.id,
                workflowId,
                stage: 'downloading',
                percent: 88,
                message: '正在回传生成的视频文件…',
              });

              videoBuffer = await comfyClient.downloadOutput(videoFile, controller.signal);
              const extMatch = /\.([a-z0-9]+)$/i.exec(videoFile.filename);
              ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
              normalizedPrompt = built.normalizedPrompt;
              paramsMeta = {
                workflowId,
                shootMode,
                durationSec,
                seed,
                workstationId: targetWs.id,
                workstationName: targetWs.name,
                branch: built.branch ?? null,
              };
            }

            emitShootProgress({
              jobId,
              shotId: shot.id,
              workflowId,
              stage: 'saving',
              percent: 94,
              message: '正在落盘至 02_takes、均衡音轨并登记版本…',
            });

            const existingTakes = activeProjectDb!.listTakesByShot(shot.id);
            const maxVerNum = existingTakes.reduce((max, t) => {
              const m = /^v(\d+)$/i.exec(t.version.trim());
              return m ? Math.max(max, Number(m[1])) : max;
            }, 0);
            const nextVerNum = Math.max(existingTakes.length, maxVerNum) + 1;
            const version = `v${String(nextVerNum).padStart(2, '0')}`;
            const shotCode = `shot_${String(shot.shotNo).padStart(3, '0')}`;
            const fileRelPath = `02_takes/${chSlug}/${shotCode}_${version}.${ext}`;
            const absOut = RelativePathGuard.resolveInsideProject(activeProjectRoot!, fileRelPath);
            fs.mkdirSync(path.dirname(absOut), { recursive: true });
            fs.writeFileSync(absOut, videoBuffer);

            const audioBalance =
              engine === 'tela' && telaQuality === 'draft'
                ? { balanced: false }
                : await balanceTakeAudioFile(absOut, controller.signal).catch(() => ({
                    balanced: false,
                  }));
            if (audioBalance.balanced) {
              paramsMeta.audioBalanced = true;
            }
            const finalBuffer = audioBalance.balanced ? fs.readFileSync(absOut) : videoBuffer;
            const fileSha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex');

            const recipeHash = deterministicRecipeHash;

            const elapsedMs = Date.now() - startedAt;
            paramsMeta.elapsedMs = elapsedMs;
            const hourlyRate = targetWs.hourlyRateCny ?? 0;
            const costCny =
              hourlyRate > 0 ? Number(((elapsedMs / 3_600_000) * hourlyRate).toFixed(4)) : 0;

            const take = await activeProjectDb!.addTake({
              id: `take_${crypto.randomUUID().slice(0, 12)}`,
              shotId: shot.id,
              version,
              engine,
              tier: engine === 'tela' ? (telaQuality === 'draft' ? 'draft' : 'master') : 'master',
              prompt: normalizedPrompt,
              paramsJson: JSON.stringify(paramsMeta),
              recipeHash,
              fileRelPath,
              fileSha256,
              costCny,
            });

            await activeProjectDb!.recordCostLedger({
              id: `cost_${crypto.randomUUID().slice(0, 12)}`,
              sessionId: appSessionId,
              engine,
              shotId: shot.id,
              takeId: take.id,
              amountCny: costCny,
              cacheHit: false,
              note: `${workflowId} ${version} (${Math.round(elapsedMs / 1000)}s)`,
            });
            try {
              const totals = activeProjectDb!.getBudgetLedgerTotals(appSessionId);
              const pjson = readProjectJson(activeProjectRoot!);
              pjson.budget.total_spent_cny = totals.totalSpentCny;
              pjson.updated_at = new Date().toISOString();
              writeJsonAtomic(path.join(activeProjectRoot!, 'project.json'), pjson);
            } catch {
              // non-fatal
            }

            void thumbnailService
              .ensureThumbnail(
                RelativePathGuard.resolveInsideProject(activeProjectRoot!, fileRelPath),
                fileSha256
              )
              .catch(() => {});

            if (shot.status !== 'approved') {
              await activeProjectDb!.setShotStatus(shot.id, 'reviewing');
            }
            mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);

            result = {
              jobId,
              shotId: shot.id,
              workflowId,
              engine,
              take,
              seed,
              durationMs: elapsedMs,
              deduplicated: false,
              estimatedCostCny,
            };

            globalTaskRegistry.update(jobId, {
              engine: `${engine}:${workflowId}:${engine === 'tela' ? telaQuality : '1080p'}`,
              costCny,
            });
            emitShootProgress({
              jobId,
              shotId: shot.id,
              workflowId,
              stage: 'completed',
              percent: 100,
              message: `拍摄完成，已保存 ${version} (${fileRelPath})`,
            });
          },
        });
      } catch (err) {
        const aborted = controller.signal.aborted;
        let finalMessage = aborted
          ? '已取消拍摄任务'
          : err instanceof Error
            ? err.message
            : String(err);

        // Guardrail 3: Continuous failure circuit breaker (fail_streak >= 2 suggests Previz/Keyframe fallback)
        if (!aborted && activeProjectDb) {
          try {
            const streak = await activeProjectDb.incrementShotFailStreak(shot.id);
            const cb = CircuitBreaker.evaluate(streak);
            if (cb.triggered && cb.message) {
              finalMessage = `${finalMessage}\n[熔断回退建议] ${cb.message}`;
            }
            mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
          } catch {
            // ignore fail-streak update error
          }
        }

        emitShootProgress({
          jobId,
          shotId: shot.id,
          workflowId,
          stage: aborted ? 'cancelled' : 'failed',
          percent: 0,
          message: finalMessage,
        });
        throw new Error(finalMessage);
      } finally {
        activeShootJobs.delete(jobId);
      }

      if (!result) {
        throw new Error('拍摄任务未返回有效视频产物。');
      }
      return result;
  };

  ipcMain.handle(
    IPC_CHANNELS.SHOOT_GENERATE_SHOT,
    async (_event, rawInput: unknown): Promise<ShootShotResult> =>
      runShotVideoGeneration(rawInput)
  );

  let activeBatchProgress: BatchShootProgress | null = null;
  let activeBatchAbort: AbortController | null = null;

  quitAbortHooks.push(() => {
    activeBatchAbort?.abort();
    activeBatchAbort = null;
  });

  const emitBatchProgress = (snapshot: BatchShootProgress): void => {
    activeBatchProgress = snapshot;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.SHOOT_BATCH_PROGRESS, snapshot);
    }
    const pct =
      snapshot.totalShots > 0
        ? Math.round(((snapshot.completedShots + snapshot.failedShots) / snapshot.totalShots) * 100)
        : 0;
    globalTaskRegistry.update(snapshot.batchId, {
      status:
        snapshot.status === 'completed'
          ? 'completed'
          : snapshot.status === 'cancelled'
            ? 'cancelled'
            : snapshot.status === 'failed'
              ? 'failed'
              : 'running',
      percent: pct,
      step: snapshot.completedShots + snapshot.failedShots,
      maxSteps: snapshot.totalShots,
      message: snapshot.message,
      ...(snapshot.status === 'completed' ? { resultSummary: snapshot.message } : {}),
    });
  };

  ipcMain.handle(IPC_CHANNELS.SHOOT_BATCH_STATUS, () => activeBatchProgress);

  ipcMain.handle(IPC_CHANNELS.SHOOT_BATCH_CANCEL, (_event, batchId: string) => {
    if (!activeBatchAbort || activeBatchProgress?.batchId !== batchId) return false;
    activeBatchAbort.abort();
    // Abort any currently running individual shoot jobs belonging to this batch
    for (const [jid, ctrl] of activeShootJobs.entries()) {
      if (jid.startsWith(`${batchId}_`)) {
        ctrl.abort();
      }
    }
    return true;
  });

  ipcMain.handle(
    IPC_CHANNELS.SHOOT_BATCH_START,
    async (_event, rawInput: unknown): Promise<BatchShootProgress> => {
      if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
        throw new Error('请先打开一个项目后再启动集群批拍。');
      }
      if (activeBatchProgress?.status === 'running') {
        throw new Error('当前已有一个集群批拍任务正在运行，请等待完成或先停止后再启动。');
      }

      const input = BatchShootInputSchema.parse(rawInput);
      const allEnabled = getSettingsDb().listWorkstations().filter((w) => w.enabled);
      const requestedPool =
        input.workstationIds && input.workstationIds.length > 0
          ? allEnabled.filter((w) => input.workstationIds!.includes(w.id))
          : allEnabled;
      const engineFiltered =
        input.engine === 'tela'
          ? requestedPool.filter((w) => Boolean(w.agentUrl || w.telaUrl))
          : requestedPool;
      const clusterNodes = engineFiltered.length > 0 ? engineFiltered : requestedPool;

      if (clusterNodes.length === 0) {
        throw new Error('未找到可用的 5090 算力节点，请先在「设置 → 算力工作站」启用至少一台节点。');
      }

      const batchId = `batch_${crypto.randomUUID().slice(0, 10)}`;
      const batchAbort = new AbortController();
      activeBatchAbort = batchAbort;

      const shotStatuses: BatchShootProgress['shotStatuses'] = {};
      for (const shotId of input.shotIds) {
        shotStatuses[shotId] = { shotId, status: 'queued' };
      }

      const initial: BatchShootProgress = {
        batchId,
        projectId: activeProjectId,
        chapterId: input.chapterId,
        engine: input.engine,
        telaQuality: input.telaQuality,
        status: 'running',
        totalShots: input.shotIds.length,
        completedShots: 0,
        failedShots: 0,
        activeShots: 0,
        nodeCount: clusterNodes.length,
        nodeNames: clusterNodes.map((n) => n.name),
        message: `集群批拍已启动：${clusterNodes.length} 台 5090 节点并发处理 ${input.shotIds.length} 个镜头...`,
        startedAt: new Date().toISOString(),
        shotStatuses,
      };

      globalTaskRegistry.register(
        {
          taskId: batchId,
          kind: 'shoot_video',
          projectId: activeProjectId,
          priority: 'interactive',
          label: `集群批拍 · ${input.engine === 'tela' ? (input.telaQuality === 'draft' ? 'Tela Draft' : 'Tela 1080p') : 'ComfyUI'} (${input.shotIds.length}镜 · ${clusterNodes.length}节点)`,
          percent: 0,
          step: 0,
          maxSteps: input.shotIds.length,
          status: 'running',
          message: initial.message,
        },
        () => {
          batchAbort.abort();
          for (const [jid, ctrl] of activeShootJobs.entries()) {
            if (jid.startsWith(`${batchId}_`)) ctrl.abort();
          }
        }
      );

      emitBatchProgress(initial);

      // Run detached N-node parallel worker pool in Main process (survives modal close / route switch)
      void (async () => {
        const pendingQueue: Array<{ shotId: string; failedNodes: Set<string> }> =
          input.shotIds.map((shotId) => ({ shotId, failedNodes: new Set<string>() }));
        let completed = 0;
        let failed = 0;
        let active = 0;

        const pushState = (msg: string, finalStatus?: BatchShootProgress['status']): void => {
          emitBatchProgress({
            ...initial,
            status: finalStatus ?? 'running',
            completedShots: completed,
            failedShots: failed,
            activeShots: active,
            message: msg,
            ...(finalStatus ? { finishedAt: new Date().toISOString() } : {}),
            shotStatuses: { ...shotStatuses },
          });
        };

        const runWorkerForNode = async (node: (typeof clusterNodes)[number]): Promise<void> => {
          while (!batchAbort.signal.aborted) {
            const idx = pendingQueue.findIndex((item) => !item.failedNodes.has(node.id));
            if (idx < 0) break;
            const item = pendingQueue.splice(idx, 1)[0]!;
            const shotId = item.shotId;

            active += 1;
            shotStatuses[shotId] = {
              shotId,
              status: 'running',
              workstationId: node.id,
              workstationName: node.name,
            };
            pushState(
              `[${node.name}] 正在拍摄镜头 (${completed + failed}/${input.shotIds.length} 完成，${active} 镜并发中)...`
            );

            try {
              if (activeProjectDb) {
                const shotRec = activeProjectDb.listAllShots().find((s) => s.id === shotId);
                if (shotRec) {
                  await activeProjectDb.updateShotBrief(shotId, {
                    ...(shotRec.brief ?? {}),
                    engine: input.engine,
                    telaQuality: input.telaQuality,
                  });
                }
              }

              await runShotVideoGeneration({
                jobId: `${batchId}_${shotId.slice(-8)}_${crypto.randomUUID().slice(0, 4)}`,
                shotId,
                workstationId: node.id,
                engine: input.engine,
                telaQuality: input.telaQuality,
                confirmBudgetOverride: input.confirmBudgetOverride,
              });

              completed += 1;
              shotStatuses[shotId] = {
                shotId,
                status: 'completed',
                workstationId: node.id,
                workstationName: node.name,
              };
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              const canFailover =
                !batchAbort.signal.aborted &&
                clusterNodes.length > 1 &&
                item.failedNodes.size + 1 < clusterNodes.length &&
                isDefaultFailoverError(err);

              if (canFailover) {
                item.failedNodes.add(node.id);
                gpuJobScheduler.markNodeDegraded(node.id, 60_000);
                pendingQueue.push(item);
                shotStatuses[shotId] = {
                  shotId,
                  status: 'queued',
                  workstationId: node.id,
                  workstationName: node.name,
                  error: `节点 ${node.name} 异常，已自动漂移至其他健康节点重试`,
                };
              } else {
                failed += 1;
                shotStatuses[shotId] = {
                  shotId,
                  status: batchAbort.signal.aborted ? 'cancelled' : 'failed',
                  workstationId: node.id,
                  workstationName: node.name,
                  error: errMsg,
                };
              }
            } finally {
              active -= 1;
              pushState(
                `进度 ${completed}/${input.shotIds.length} 成功${failed > 0 ? ` · ${failed} 失败` : ''}（${active} 镜运行中）`
              );
            }
          }
        };

        await Promise.all(clusterNodes.map((node) => runWorkerForNode(node)));

        // Mark any remaining queued items as cancelled/failed
        for (const leftover of pendingQueue) {
          if (batchAbort.signal.aborted) {
            shotStatuses[leftover.shotId] = { shotId: leftover.shotId, status: 'cancelled' };
          } else {
            failed += 1;
            shotStatuses[leftover.shotId] = {
              shotId: leftover.shotId,
              status: 'failed',
              error: '所有可用算力节点均执行失败',
            };
          }
        }

        const finalStatus: BatchShootProgress['status'] = batchAbort.signal.aborted
          ? 'cancelled'
          : failed > 0 && completed === 0
            ? 'failed'
            : 'completed';
        const finalMsg =
          finalStatus === 'cancelled'
            ? `集群批拍已停止（已完成 ${completed}/${input.shotIds.length}）`
            : `集群批拍完成：${completed}/${input.shotIds.length} 成功${failed > 0 ? `，${failed} 失败` : ''}（${clusterNodes.length} 台节点协同）`;
        pushState(finalMsg, finalStatus);
        activeBatchAbort = null;
      })();

      return initial;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.WORKSTATION_BUILD_REFMOD,
    async (_event, rawInput: unknown): Promise<BuildRefmodResult> => {
      const input = BuildRefmodInputSchema.parse(rawInput);
      const allEnabled = getSettingsDb()
        .listWorkstations()
        .filter((w) => w.enabled && Boolean(w.agentUrl));
      const targets =
        input.workstationIds && input.workstationIds.length > 0
          ? allEnabled.filter((w) => input.workstationIds!.includes(w.id))
          : allEnabled;
      if (targets.length === 0) {
        throw new Error('没有启用且配置了 Agent (:6008) 的 Tela 节点。');
      }

      let absPath: string;
      let sha256: string;
      let rawName: string;
      if (input.scope === 'project') {
        if (!activeProjectDb || !activeProjectRoot) {
          throw new Error('请先打开项目。');
        }
        const asset = activeProjectDb.getProjectAsset(input.assetId);
        if (!asset) throw new Error('未找到项目资产。');
        absPath = RelativePathGuard.resolveInsideProject(activeProjectRoot, asset.relPath);
        sha256 = asset.sha256;
        rawName = asset.title || path.basename(asset.relPath);
      } else {
        const asset = getLibraryDb().getAsset(input.assetId);
        if (!asset) throw new Error('未找到全局资产。');
        absPath = RelativePathGuard.resolveInsideProject(
          getWorkspaceLayout().libraryDir,
          asset.relPath
        );
        sha256 = asset.sha256;
        rawName = asset.title || path.basename(asset.relPath);
      }

      if (!fs.existsSync(absPath)) {
        throw new Error(`资产文件不存在：${absPath}`);
      }
      const data = fs.readFileSync(absPath);
      const safeName = `${rawName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || 'asset'}_${sha256.slice(0, 8)}`;

      const results = await Promise.all(
        targets.map(async (ws) => {
          try {
            const agent = new AgentClient({
              agentUrl: ws.agentUrl,
              authToken: decryptWorkstationToken(ws.authToken) || undefined,
              timeoutMs: 180_000,
            });
            const ext = path.extname(absPath) || '.png';
            const uploadedPath = await agent.ensureTelaRefUploaded(sha256, ext, data);
            if (!uploadedPath) {
              return {
                workstationId: ws.id,
                workstationName: ws.name,
                ok: false,
                message: '参考图上传失败',
              };
            }
            const built = await agent.buildTelaRefmod(safeName, [uploadedPath]);
            return {
              workstationId: ws.id,
              workstationName: ws.name,
              ok: built.ok,
              path: built.path,
              message: built.ok ? `已预编码 ${built.name} (${(built.bytes / 1024 / 1024).toFixed(1)} MB)` : '构建失败',
            };
          } catch (err) {
            return {
              workstationId: ws.id,
              workstationName: ws.name,
              ok: false,
              message: err instanceof Error ? err.message : String(err),
            };
          }
        })
      );

      return { name: safeName, sha256, results };
    }
  );

  ipcMain.handle(IPC_CHANNELS.TASKS_RETRY, async (_event, taskId: unknown) => {
    if (typeof taskId !== 'string' || !taskId.trim()) {
      return { ok: false, message: '无效任务 ID' };
    }
    const task = globalTaskRegistry.list().find((t) => t.taskId === taskId.trim());
    if (!task) {
      return { ok: false, message: '未找到历史任务记录' };
    }
    if (task.kind === 'shoot_video' && task.shotId) {
      void runShotVideoGeneration({
        shotId: task.shotId,
        workstationId: task.workstationId,
      }).catch(() => {});
      return { ok: true, message: `已重新提交拍摄任务：${task.label}` };
    }
    return {
      ok: false,
      message: '当前任务类型暂不支持一键重试，请返回原视图重新触发。',
    };
  });

  ipcMain.handle(IPC_CHANNELS.ASSETS_CANCEL_GENERATION, (_event, jobId: string) => {
    const controller = activeAssetGenJobs.get(jobId);
    if (!controller) return false;
    controller.abort();
    return true;
  });

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_GENERATE_IMG2IMG,
    async (_event, rawInput: unknown): Promise<GenerateAssetImg2ImgResult> => {
      const input = GenerateAssetImg2ImgInputSchema.parse(rawInput);
      const jobId = input.jobId ?? `gen-${crypto.randomUUID().slice(0, 12)}`;
      const startedAt = Date.now();

      if (input.scope === 'project' && (!activeProjectDb || !activeProjectRoot || !activeProjectId)) {
        throw new Error('请先打开一个项目后再在项目资产库中生成资产。');
      }

      const validatedCategory =
        input.scope === 'global'
          ? GlobalAssetCategorySchema.parse(input.category)
          : ProjectAssetCategorySchema.parse(input.category);

      const workstations = getSettingsDb().listWorkstations().filter((w) => w.enabled);
      const targetWs =
        (input.workstationId
          ? workstations.find((w) => w.id === input.workstationId)
          : undefined) ??
        workstations.find((w) => w.isDefault) ??
        workstations[0];

      if (!targetWs) {
        throw new Error('未找到可用的远程算力节点，请先在「设置 → 算力节点」中添加并启用 ComfyUI 节点。');
      }

      // Read all reference image buffers upfront with strict path validation
      const refBuffers: Array<{
        fileName: string;
        mimeType: string;
        data: Buffer;
        sha256: string;
        remotePath?: string | null;
        isPortraitSheet?: boolean;
        sheetLayout?: 'v2_433' | 'legacy_375';
      }> = [];
      const sheetNamePattern = /三区4k定妆卡|三区定妆母版|定妆母版|portrait_3zone_4k|3zone_4k/i;
      const knownAssetsForSheetDetect = [
        ...(activeProjectDb ? queryProjectAssets(activeProjectDb, getLibraryDb()).assets : []),
        ...queryGlobalAssets(getLibraryDb(), {}).assets,
      ];
      for (let i = 0; i < input.references.length; i++) {
        const ref = input.references[i];
        let absPath: string;
        if (ref.kind === 'global') {
          absPath = RelativePathGuard.resolveInsideProject(
            getWorkspaceLayout().libraryDir,
            ref.relPath
          );
        } else if (ref.kind === 'project') {
          if (!activeProjectRoot) {
            throw new Error('当前无打开项目，无法读取项目参考图。');
          }
          const safeAssetRel = RelativePathGuard.assertResourceAssetRelPath(ref.relPath);
          absPath = RelativePathGuard.resolveInsideProject(activeProjectRoot, safeAssetRel);
        } else {
          if (!path.isAbsolute(ref.absPath)) {
            throw new Error('本地参考图路径无效。');
          }
          absPath = path.resolve(ref.absPath);
        }

        if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
          throw new Error(`参考图文件不存在：${ref.fileName ?? path.basename(absPath)}`);
        }
        const data = fs.readFileSync(absPath);
        const fileName = ref.fileName || path.basename(absPath);
        const mimeType = detectMimeType(absPath);
        const sha256 = crypto.createHash('sha256').update(data).digest('hex');

        const matchedAsset = knownAssetsForSheetDetect.find((a) => a.sha256 === sha256);
        let isPortraitSheet = false;
        let sheetLayout: 'v2_433' | 'legacy_375' | undefined;
        if (matchedAsset?.metadataJson) {
          try {
            const meta = JSON.parse(matchedAsset.metadataJson) as Record<string, unknown>;
            if (meta.sheetType === 'portrait_3zone_4k') {
              isPortraitSheet = true;
              sheetLayout = detectPortraitSheetLayout(matchedAsset.metadataJson);
            }
          } catch {
            // ignore
          }
        }
        if (!isPortraitSheet) {
          const hay = [
            fileName,
            ref.kind !== 'local_file' ? ref.relPath : '',
            matchedAsset?.title ?? '',
            ...(matchedAsset?.tags ?? []),
          ].join(' ');
          if (sheetNamePattern.test(hay)) {
            isPortraitSheet = true;
            sheetLayout = detectPortraitSheetLayout(matchedAsset?.metadataJson);
          }
        }
        refBuffers.push({ fileName, mimeType, data, sha256, isPortraitSheet, sheetLayout });
      }

      const seed =
        typeof input.seed === 'number' && input.seed >= 0
          ? input.seed
          : crypto.randomInt(1, 2_147_483_647);

      const isPortraitSheetJob = Boolean(input.portraitSheetMode && input.portraitSheetPrompts);
      const conceptRole = input.conceptMeta?.conceptRole;
      const isClaySheetJob = Boolean(isPortraitSheetJob && conceptRole === 'character_clay');
      const imageEngine = 'tela' as const;
      const effectiveSteps =
        rawInput && typeof rawInput === 'object' && 'steps' in rawInput && typeof (rawInput as Record<string, unknown>).steps === 'number'
          ? input.steps
          : 6;

      const telaImgAdapter =
        targetWs.agentUrl || targetWs.telaUrl
          ? new TelaEngineAdapter({
              mode: targetWs.telaMode,
              comfyUrl: targetWs.baseUrl,
              telaUrl: targetWs.telaUrl || undefined,
              agentUrl: targetWs.agentUrl || undefined,
              authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
            })
          : null;
      const agentForTelaImg = targetWs.agentUrl
        ? new AgentClient({
            agentUrl: targetWs.agentUrl,
            authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
          })
        : null;

      if (!telaImgAdapter) {
        throw new Error(
          '当前算力工作站未配置 Agent (:6008) 或 Tela 地址，无法调用 Tela H3-Image 引擎。'
        );
      }
      let probe = await telaImgAdapter.probeStandalone();
      if (!probe.reachable && agentForTelaImg) {
        const startRes = await agentForTelaImg.startTela().catch(() => null);
        if (startRes?.ok) {
          probe = await telaImgAdapter.probeStandalone();
        }
      }
      if (!probe.reachable) {
        throw new Error(
          `Tela 推理引擎未就绪（${probe.message}）。请先在「设置 → 算力工作站 → 巡检/对齐」中部署并启动 Tela。`
        );
      }
      const installedCards = await telaImgAdapter.listModels().catch(() => []);
      const telaImgModels = installedCards.map((c) => c.id);
      let builtTelaImage = buildTelaImageRequest({
        prompt: isPortraitSheetJob ? input.portraitSheetPrompts!.closeup : input.prompt,
        seed,
        aspectRatio: isPortraitSheetJob ? '3:4' : input.aspectRatio,
        upscale4k: isPortraitSheetJob ? false : input.upscale4k,
        fastMode: isPortraitSheetJob ? false : input.fastMode,
        ...(isPortraitSheetJob
          ? {
              size: `${PORTRAIT_SHEET_4K_SPEC.zones.left.width}x${Math.ceil(PORTRAIT_SHEET_4K_SPEC.zones.left.height / 32) * 32}`,
              outputSize: `${PORTRAIT_SHEET_4K_SPEC.zones.left.width}x${PORTRAIT_SHEET_4K_SPEC.zones.left.height}`,
            }
          : {}),
        refImages: refBuffers,
        availableModels: telaImgModels,
        steps: effectiveSteps,
        negativePrompt: isPortraitSheetJob
          ? (input.portraitSheetPrompts!.negativeCloseup ?? input.portraitSheetPrompts!.negative)
          : input.negativePrompt,
      });
      const schedulerWorkflowShape = builtTelaImage.workflowShape;

      const controller = new AbortController();
      activeAssetGenJobs.set(jobId, controller);

      const promptPreview = (input.title?.trim() || input.prompt.trim()).slice(0, 22);
      const taskLabel = isClaySheetJob
        ? `Tela 4K 三视图白模 · ${promptPreview}`
        : isPortraitSheetJob
          ? `Tela 4K 三区定妆母版 · ${promptPreview}${input.prompt.trim().length > 22 && !input.title ? '…' : ''}`
          : conceptRole === 'scene_sketch'
            ? `${input.fastMode ? 'Tela 快速写实素描' : 'Tela 场景素描'} · ${promptPreview}`
            : conceptRole === 'character_clay'
              ? `Tela 人物白模 · ${promptPreview}`
              : `Tela H3-Image${input.upscale4k ? ' 4K' : ''} · ${promptPreview}${input.prompt.trim().length > 22 && !input.title ? '…' : ''}`;
      globalTaskRegistry.register(
        {
          taskId: jobId,
          kind: 'asset_image',
          projectId: input.scope === 'project' ? activeProjectId : null,
          scope: input.scope,
          workstationId: targetWs.id,
          priority: 'interactive',
          label: taskLabel,
          percent: 5,
          status: 'queued',
          message: `等待算力节点「${targetWs.name}」空闲…`,
        },
        () => {
          controller.abort();
        }
      );

      emitAssetGenProgress({
        jobId,
        stage: 'queued',
        percent: 5,
        message: `等待算力节点「${targetWs.name}」空闲…`,
      });

      let result: GenerateAssetImg2ImgResult | null = null;
      try {
        await gpuJobScheduler.enqueue({
          jobId,
          serverId: targetWs.id,
          workflowShape: schedulerWorkflowShape,
          run: async ({ previousShape }) => {
            if (controller.signal.aborted) {
              throw new Error('已取消生成任务');
            }

            const client = new ComfyClient({
              comfyUrl: targetWs.baseUrl,
              authToken: decryptWorkstationToken(targetWs.authToken) || undefined,
            });

            let finalBuffer: Buffer;
            let finalFileName: string;
            let finalWidth: number;
            let finalHeight: number;
            let upscaled4k = false;
            const effectiveWorkflowId = 'H3-IMAGE' as const;
            let normalizedPromptForMeta = input.prompt;
            let sheetType: 'portrait_3zone_4k' | 'clay_3zone_4k' | undefined;
            let telaImageModelName: string | undefined;
            let telaImageMetrics: unknown;

            {
              // Single-GPU VRAM mutual exclusion: release ComfyUI VRAM before dispatching to Tela
              if (previousShape === null || !previousShape.startsWith('tela:')) {
                try {
                  await client.freeVram();
                } catch {
                  // Non-fatal if ComfyUI is stopped or already free
                }
              }

              const extFromName = (name: string): string => {
                const m = /\.([a-z0-9]+)$/i.exec(name);
                return m ? m[1].toLowerCase() : 'png';
              };

              if (agentForTelaImg && refBuffers.length > 0) {
                emitAssetGenProgress({
                  jobId,
                  stage: 'uploading',
                  percent: 14,
                  message: `正在按 SHA-256 同步 ${refBuffers.length} 张参考图至 Tela 缓存…`,
                });
                for (let i = 0; i < refBuffers.length; i++) {
                  const rf = refBuffers[i];
                  const remotePath = await agentForTelaImg.ensureTelaRefUploaded(
                    rf.sha256,
                    extFromName(rf.fileName),
                    rf.data,
                    controller.signal
                  );
                  if (remotePath) {
                    rf.remotePath = remotePath;
                  }
                }
              }

              const stageLabelMap: Record<string, string> = {
                queued: '队列等待',
                preparing: '准备参考图',
                calibrating: 'CUDA 校准',
                encoding: '编码多模态条件',
                sampling: 'H3-Image 采样',
                decoding: '图像 VAE 解码',
                muxing: '无损 PNG 封装',
              };

              if (isPortraitSheetJob && input.portraitSheetPrompts) {
                const sheetPrompts = input.portraitSheetPrompts;
                const panelMetrics: Array<Record<string, unknown>> = [];

                const uploadTelaAnchor = async (
                  buf: Buffer,
                  fileName: string
                ): Promise<{
                  fileName: string;
                  mimeType: string;
                  data: Buffer;
                  sha256: string;
                  remotePath?: string | null;
                }> => {
                  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
                  const remotePath = agentForTelaImg
                    ? await agentForTelaImg.ensureTelaRefUploaded(
                        sha256,
                        'png',
                        buf,
                        controller.signal
                      )
                    : null;
                  return { fileName, mimeType: 'image/png', data: buf, sha256, remotePath };
                };

                const runTelaPanel = async (panelOpts: {
                  stageIndex: number;
                  stageLabel: string;
                  aspectRatio: '3:4' | '9:16';
                  panelSize: string;
                  panelOutputSize: string;
                  promptText: string;
                  negativePrompt: string;
                  panelSeed: number;
                  panelRefs: Array<{
                    fileName: string;
                    mimeType: string;
                    data: Buffer;
                    sha256: string;
                    remotePath?: string | null;
                  }>;
                  pctStart: number;
                  pctEnd: number;
                }): Promise<Buffer> => {
                  const panelReq = buildTelaImageRequest({
                    prompt: panelOpts.promptText,
                    negativePrompt: panelOpts.negativePrompt,
                    aspectRatio: panelOpts.aspectRatio,
                    upscale4k: false,
                    size: panelOpts.panelSize,
                    outputSize: panelOpts.panelOutputSize,
                    seed: panelOpts.panelSeed,
                    steps: effectiveSteps,
                    refImages: panelOpts.panelRefs.slice(0, 9),
                    availableModels: telaImgModels,
                    model: builtTelaImage!.model,
                  });
                  emitAssetGenProgress({
                    jobId,
                    stage: 'running',
                    percent: panelOpts.pctStart,
                    message: `(${panelOpts.stageIndex}/3) Tela H3-Image 正在生成${panelOpts.stageLabel}…`,
                  });
                  const sub = await telaImgAdapter.submitImage(panelReq.payload, controller.signal);
                  try {
                    const done = await telaImgAdapter.waitForImage(sub.id, {
                      pollIntervalMs: 600,
                      timeoutMs: 600_000,
                      useSse: true,
                      signal: controller.signal,
                      onProgress: (prog, status, elapsedSec, detail) => {
                        const pct = Math.round(
                          panelOpts.pctStart +
                            (prog / 100) * (panelOpts.pctEnd - panelOpts.pctStart)
                        );
                        const stageText = detail?.stage
                          ? stageLabelMap[detail.stage] ?? detail.stage
                          : status === 'queued'
                            ? '队列等待'
                            : '采样中';
                        const stepText =
                          detail?.steps && detail.steps > 0
                            ? ` (${detail.step ?? 0}/${detail.steps})`
                            : '';
                        emitAssetGenProgress({
                          jobId,
                          stage: 'running',
                          percent: pct,
                          step: detail?.step ?? prog,
                          maxSteps:
                            detail?.steps && detail.steps > 0 ? detail.steps : panelReq.steps,
                          message: `(${panelOpts.stageIndex}/3) ${panelOpts.stageLabel} · Tela ${stageText}${stepText} ${prog}%${typeof elapsedSec === 'number' ? ` · ${elapsedSec.toFixed(1)}s` : ''}…`,
                        });
                      },
                    });
                    if (done.metrics) {
                      panelMetrics.push({
                        panel: panelOpts.stageIndex,
                        ...(done.metrics as unknown as Record<string, unknown>),
                      });
                    }
                    return await telaImgAdapter.downloadImage(sub.id, controller.signal);
                  } finally {
                    await telaImgAdapter.deleteImage(sub.id);
                  }
                };

                const { left: leftZoneSpec, center: centerZoneSpec, right: rightZoneSpec } =
                  PORTRAIT_SHEET_4K_SPEC.zones;
                const align32 = (n: number): number => Math.ceil(n / 32) * 32;

                // If any user reference is an existing 3-zone casting sheet (e.g. legacy 1440x2160 2:3 left panel),
                // pre-extract its left close-up zone with aspect-preserving studio padding into exact 1536x2160
                // for Panel 1 so H3-Image never stretches a 2:3 face horizontally into the 40% zone.
                // Panel 2 & 3 keep the full original user references so outfit/shoes/accessories stay intact.
                const panel1Refs = await Promise.all(
                  refBuffers.map(async (rf, idx) => {
                    if (!rf.isPortraitSheet || isClaySheetJob) return rf;
                    try {
                      const paddedBuf = await extractPortraitSheetLeftZoneForTarget(
                        rf.data,
                        leftZoneSpec.width,
                        leftZoneSpec.height,
                        { layout: rf.sheetLayout }
                      );
                      return await uploadTelaAnchor(
                        paddedBuf,
                        `tela_${jobId}_ref${idx + 1}_leftpad.png`
                      );
                    } catch {
                      return rf;
                    }
                  })
                );

                // 1/3: Left Zone (40% · exact 1:1 native 1536x2160 rendered at 1536x2176 -> 1536x2160)
                const leftCloseup = await runTelaPanel({
                  stageIndex: 1,
                  stageLabel: isClaySheetJob ? '左区·胸部以上白模特写' : '左区·正面胸部以上特写',
                  aspectRatio: '3:4',
                  panelSize: `${align32(leftZoneSpec.width)}x${align32(leftZoneSpec.height)}`,
                  panelOutputSize: `${leftZoneSpec.width}x${leftZoneSpec.height}`,
                  promptText: sheetPrompts.closeup,
                  negativePrompt: sheetPrompts.negativeCloseup ?? sheetPrompts.negative,
                  panelSeed: seed,
                  panelRefs: panel1Refs,
                  pctStart: 20,
                  pctEnd: 45,
                });
                const anchorCloseupRef = await uploadTelaAnchor(
                  leftCloseup,
                  `tela_${jobId}_anchor_closeup.png`
                );

                // 2/3: Center Zone (30% · exact 1:1 native 1152x2160 rendered at 1152x2176 -> 1152x2160 locked to <Picture 1>)
                const centerFullFront = await runTelaPanel({
                  stageIndex: 2,
                  stageLabel: isClaySheetJob ? '中区·全身正面（去头）白模' : '中区·全身正面照',
                  aspectRatio: '9:16',
                  panelSize: `${align32(centerZoneSpec.width)}x${align32(centerZoneSpec.height)}`,
                  panelOutputSize: `${centerZoneSpec.width}x${centerZoneSpec.height}`,
                  promptText: sheetPrompts.fullFront,
                  negativePrompt: sheetPrompts.negativeFullFront ?? sheetPrompts.negative,
                  panelSeed: seed + 1,
                  panelRefs: [anchorCloseupRef, ...refBuffers],
                  pctStart: 47,
                  pctEnd: 70,
                });
                const anchorFullFrontRef = await uploadTelaAnchor(
                  centerFullFront,
                  `tela_${jobId}_anchor_full_front.png`
                );

                // 3/3: Right Zone (30% · exact 1:1 native 1152x2160 rendered at 1152x2176 -> 1152x2160 locked to <Picture 1> + <Picture 2>)
                const rightFullBack = await runTelaPanel({
                  stageIndex: 3,
                  stageLabel: isClaySheetJob ? '右区·全身背面白模' : '右区·全身背面照',
                  aspectRatio: '9:16',
                  panelSize: `${align32(rightZoneSpec.width)}x${align32(rightZoneSpec.height)}`,
                  panelOutputSize: `${rightZoneSpec.width}x${rightZoneSpec.height}`,
                  promptText: sheetPrompts.fullBack,
                  negativePrompt: sheetPrompts.negativeFullBack ?? sheetPrompts.negative,
                  panelSeed: seed + 2,
                  panelRefs: [anchorCloseupRef, anchorFullFrontRef, ...refBuffers],
                  pctStart: 72,
                  pctEnd: 92,
                });

                emitAssetGenProgress({
                  jobId,
                  stage: 'upscaling',
                  percent: 94,
                  message: isClaySheetJob
                    ? '正在按 4:3:3 严格分区拼接 Tela 4K 16:9（3840×2160）三视图人物白模…'
                    : '正在统一正背面全身高度、对正面面部施加高斯模糊遮罩并按 4:3:3 拼接 Tela 4K 定妆母版…',
                });

                finalBuffer = await stitchPortraitSheet4k(
                  {
                    leftCloseup,
                    centerFullFront,
                    rightFullBack,
                  },
                  {
                    alignFullBodyHeight: !isClaySheetJob,
                    blurCenterFace: !isClaySheetJob,
                  }
                );
                finalFileName = isClaySheetJob
                  ? `clay_3zone_4k_${jobId.slice(-6)}.jpg`
                  : `portrait_3zone_4k_${jobId.slice(-6)}.jpg`;
                finalWidth = PORTRAIT_SHEET_4K_SPEC.width;
                finalHeight = PORTRAIT_SHEET_4K_SPEC.height;
                upscaled4k = true;
                normalizedPromptForMeta = sheetPrompts.closeup;
                sheetType = isClaySheetJob ? 'clay_3zone_4k' : 'portrait_3zone_4k';
                telaImageModelName = builtTelaImage.model;
                telaImageMetrics = panelMetrics.length > 0 ? { panels: panelMetrics } : null;
              } else {
                if (refBuffers.length > 0) {
                  builtTelaImage = buildTelaImageRequest({
                    prompt: input.prompt,
                    seed,
                    aspectRatio: input.aspectRatio,
                    upscale4k: input.upscale4k,
                    fastMode: input.fastMode,
                    refImages: refBuffers,
                    availableModels: telaImgModels,
                    steps: effectiveSteps,
                    negativePrompt: input.negativePrompt,
                  });
                }

                emitAssetGenProgress({
                  jobId,
                  stage: 'submitting',
                  percent: 24,
                  message: `正在提交 Tela H3-Image (${builtTelaImage.width}×${builtTelaImage.height})…`,
                });

                const submitted = await telaImgAdapter.submitImage(
                  builtTelaImage.payload,
                  controller.signal
                );

                let completedImgJob: Awaited<ReturnType<typeof telaImgAdapter.waitForImage>>;
                try {
                  completedImgJob = await telaImgAdapter.waitForImage(submitted.id, {
                    pollIntervalMs: 800,
                    timeoutMs: 600_000,
                    useSse: true,
                    signal: controller.signal,
                    onProgress: (prog, status, elapsedSec, detail) => {
                      const pct = Math.round(26 + (prog / 100) * 60);
                      const stageText = detail?.stage
                        ? stageLabelMap[detail.stage] ?? detail.stage
                        : status === 'queued'
                          ? '队列等待'
                          : '推理中';
                      const stepText =
                        detail?.steps && detail.steps > 0
                          ? ` (${detail.step ?? 0}/${detail.steps})`
                          : '';
                      emitAssetGenProgress({
                        jobId,
                        stage: 'running',
                        percent: pct,
                        step: detail?.step ?? prog,
                        maxSteps:
                          detail?.steps && detail.steps > 0 ? detail.steps : builtTelaImage!.steps,
                        message: `Tela ${stageText}${stepText} ${prog}%${typeof elapsedSec === 'number' ? ` · ${elapsedSec.toFixed(1)}s` : ''}…`,
                      });
                    },
                  });

                  emitAssetGenProgress({
                    jobId,
                    stage: 'downloading',
                    percent: 88,
                    message: '正在从 Tela 回传无损 PNG 图像…',
                  });

                  finalBuffer = await telaImgAdapter.downloadImage(submitted.id, controller.signal);
                } finally {
                  await telaImgAdapter.deleteImage(submitted.id);
                }

                finalFileName = `tela_h3_image_${jobId.slice(-6)}.png`;
                finalWidth = completedImgJob.metrics?.output_width ?? builtTelaImage.width;
                finalHeight = completedImgJob.metrics?.output_height ?? builtTelaImage.height;
                upscaled4k = builtTelaImage.upscaled4k;
                normalizedPromptForMeta = builtTelaImage.normalizedPrompt;
                telaImageModelName = builtTelaImage.model;
                telaImageMetrics = completedImgJob.metrics ?? null;
              }
            }

            emitAssetGenProgress({
              jobId,
              stage: 'saving',
              percent: 96,
              message: '正在计算 SHA-256 并写入资产库…',
            });

            const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const ext = path.extname(finalFileName).toLowerCase() || (upscaled4k ? '.jpg' : '.png');
            const prefix =
              sheetType === 'clay_3zone_4k'
                ? 'clay_3zone_4k'
                : sheetType === 'portrait_3zone_4k'
                  ? 'portrait_3zone_4k'
                  : conceptRole === 'scene_sketch'
                    ? 'scene_sketch'
                    : conceptRole === 'character_clay'
                      ? 'character_clay'
                      : refBuffers.length > 0
                        ? 'h3_img2img'
                        : 'h3_txt2img';
            const outFileName = `${prefix}_${upscaled4k && !sheetType ? '4k_' : ''}${timestamp}_${seed}${ext}`;
            const defaultTitle =
              input.title?.trim() ||
              (sheetType === 'clay_3zone_4k'
                ? `人物白模 4K三视图 · ${input.prompt.trim().slice(0, 20)}${input.prompt.trim().length > 20 ? '…' : ''}`
                : sheetType === 'portrait_3zone_4k'
                  ? `定妆母版 4K · ${input.prompt.trim().slice(0, 20)}${input.prompt.trim().length > 20 ? '…' : ''}`
                  : conceptRole === 'scene_sketch'
                    ? `场景素描 · ${input.prompt.trim().slice(0, 22)}${input.prompt.trim().length > 22 ? '…' : ''}`
                    : conceptRole === 'character_clay'
                      ? `人物白模 · ${input.prompt.trim().slice(0, 22)}${input.prompt.trim().length > 22 ? '…' : ''}`
                      : `H3-Image${upscaled4k ? ' 4K' : ''} · ${input.prompt.trim().slice(0, 22)}${input.prompt.trim().length > 22 ? '…' : ''}`);
            const baseRoleTags =
              sheetType === 'clay_3zone_4k'
                ? ['人物白模', '三视图白模', '4k']
                : sheetType === 'portrait_3zone_4k'
                  ? ['定妆母版', '三区4k定妆卡', '4k']
                  : conceptRole === 'scene_sketch'
                    ? ['场景素描', '概念线稿', 'h3-image']
                    : conceptRole === 'character_clay'
                      ? ['人物白模', '单视图白模', 'h3-image']
                      : [prefix, 'h3-image', 'tela'];
            const mergedTags = Array.from(
              new Set([
                ...baseRoleTags,
                ...(upscaled4k ? ['4k'] : []),
                'generated',
                ...(input.tags ?? []),
              ])
            );
            const metadata = {
              generator:
                sheetType === 'clay_3zone_4k'
                  ? imageEngine === 'tela'
                    ? 'tela:clay_3zone_4k'
                    : 'comfyui:clay_3zone_4k'
                  : sheetType === 'portrait_3zone_4k'
                    ? imageEngine === 'tela'
                      ? 'tela:portrait_3zone_4k'
                      : 'comfyui:portrait_3zone_4k'
                    : effectiveWorkflowId === 'H3-IMAGE'
                      ? 'tela:h3-image'
                      : upscaled4k
                        ? `comfyui:${effectiveWorkflowId}+A01`
                        : `comfyui:${effectiveWorkflowId}`,
              engine: imageEngine,
              workflowId: effectiveWorkflowId,
              ...(telaImageModelName ? { model: telaImageModelName } : {}),
              ...(telaImageMetrics ? { telaMetrics: telaImageMetrics } : {}),
              ...(sheetType
                ? {
                    sheetType,
                    layoutVersion: PORTRAIT_SHEET_4K_SPEC.layoutVersion,
                    widthRatios: PORTRAIT_SHEET_4K_SPEC.widthRatios,
                    zones: PORTRAIT_SHEET_4K_SPEC.zones,
                  }
                : {}),
              ...(input.conceptMeta?.conceptRole ? { conceptRole: input.conceptMeta.conceptRole } : {}),
              ...(input.conceptMeta?.conceptKey ? { conceptKey: input.conceptMeta.conceptKey } : {}),
              ...(input.conceptMeta?.clayLayout ? { clayLayout: input.conceptMeta.clayLayout } : {}),
              ...(input.conceptMeta?.derivedFromSha256
                ? { derivedFromSha256: input.conceptMeta.derivedFromSha256 }
                : {}),
              ...(input.conceptMeta?.derivedFromTitle
                ? { derivedFromTitle: input.conceptMeta.derivedFromTitle }
                : {}),
              ...(input.conceptMeta?.derivedFromRole
                ? { derivedFromRole: input.conceptMeta.derivedFromRole }
                : {}),
              ...(input.conceptMeta?.sourceScriptUnitIds &&
              input.conceptMeta.sourceScriptUnitIds.length > 0
                ? { sourceScriptUnitIds: input.conceptMeta.sourceScriptUnitIds }
                : {}),
              upscaled4k,
              workstationId: targetWs.id,
              workstationName: targetWs.name,
              prompt: input.prompt,
              normalizedPrompt: normalizedPromptForMeta,
              negativePrompt: isPortraitSheetJob
                ? input.portraitSheetPrompts!.negative
                : input.negativePrompt,
              aspectRatio: sheetType ? '16:9' : input.aspectRatio,
              width: finalWidth,
              height: finalHeight,
              steps: effectiveSteps,
              seed,
              referenceCount: refBuffers.length,
              generatedAt: new Date().toISOString(),
            };

            const isIsolatedStorySketch =
              input.scope === 'project' && input.storageTarget === 'story_sketches';
            const saved =
              input.scope === 'global'
                ? await saveGeneratedGlobalAsset(
                    getWorkspaceLayout().libraryDir,
                    getLibraryDb(),
                    validatedCategory as ReturnType<typeof GlobalAssetCategorySchema.parse>,
                    {
                      data: finalBuffer,
                      fileName: outFileName,
                      title: defaultTitle,
                      tags: mergedTags,
                      metadata,
                    }
                  )
                : isIsolatedStorySketch
                  ? saveIsolatedStorySketchFile(activeProjectRoot!, {
                      data: finalBuffer,
                      fileName: outFileName,
                      title: defaultTitle,
                    })
                  : await saveGeneratedProjectAsset(
                      activeProjectRoot!,
                      activeProjectDb!,
                      validatedCategory as ReturnType<typeof ProjectAssetCategorySchema.parse>,
                      {
                        data: finalBuffer,
                        fileName: outFileName,
                        title: defaultTitle,
                        tags: mergedTags,
                        metadata,
                      }
                    );

            if (input.scope === 'project' && activeProjectId) {
              mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
            }

            const savedAbs =
              input.scope === 'global'
                ? RelativePathGuard.resolveInsideProject(
                    getWorkspaceLayout().libraryDir,
                    saved.relPath
                  )
                : RelativePathGuard.resolveInsideProject(activeProjectRoot!, saved.relPath);
            void thumbnailService.ensureThumbnail(savedAbs, saved.sha256).catch(() => {});

            result = {
              jobId,
              workflowId: effectiveWorkflowId,
              engine: imageEngine,
              scope: input.scope,
              sha256: saved.sha256,
              relPath: saved.relPath,
              fileName: saved.fileName,
              title: saved.title,
              category: saved.category,
              seed,
              width: finalWidth,
              height: finalHeight,
              durationMs: Date.now() - startedAt,
              deduplicated: saved.deduplicated,
              upscaled4k,
              ...(sheetType ? { sheetType } : {}),
              assetId: saved.assetId,
            };

            emitAssetGenProgress({
              jobId,
              stage: 'completed',
              percent: 100,
              message:
                sheetType === 'clay_3zone_4k'
                  ? '4K 16:9 三视图人物白模已完成拼接并入库'
                  : sheetType === 'portrait_3zone_4k'
                    ? '4K 16:9 三区定妆母版已完成拼接并入库'
                    : isIsolatedStorySketch
                      ? '故事写实素描已完成'
                      : conceptRole === 'scene_sketch'
                        ? '场景素描图已完成并入库'
                      : conceptRole === 'character_clay'
                        ? '人物白模已完成并入库'
                        : upscaled4k
                          ? 'Tela H3-Image 4K 图像已完成并入库'
                          : 'Tela H3-Image 图像已完成并入库',
            });
          },
        });
      } catch (err) {
        const cancelled = controller.signal.aborted;
        emitAssetGenProgress({
          jobId,
          stage: cancelled ? 'cancelled' : 'failed',
          percent: 0,
          message: cancelled
            ? '已取消生成任务'
            : err instanceof Error
              ? err.message
              : String(err),
        });
        throw err;
      } finally {
        activeAssetGenJobs.delete(jobId);
      }

      if (!result) {
        throw new Error('图生图任务未产生结果。');
      }
      return result;
    }
  );

  // =========================================================================
  // 3D Venue / Location Model Generation (AI + Blender) & Camera Staging
  // =========================================================================

  let cachedBlenderStatus: { checkedAt: number; status: Venue3DEnvironmentStatus } | null = null;
  const detectLocalBlenderStatus = (): Venue3DEnvironmentStatus => {
    if (cachedBlenderStatus && Date.now() - cachedBlenderStatus.checkedAt < 15_000) {
      return cachedBlenderStatus.status;
    }
    const bin = findLocalBlenderExecutable();
    if (!bin) {
      const status: Venue3DEnvironmentStatus = {
        blenderAvailable: false,
        blenderPath: null,
        blenderVersion: null,
      };
      cachedBlenderStatus = { checkedAt: Date.now(), status };
      return status;
    }
    let version: string | null = null;
    try {
      const out = execFileSync(bin, ['--version'], {
        encoding: 'utf8',
        timeout: 4000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const firstLine = out.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
      if (firstLine) version = firstLine;
    } catch {
      // Ignore version probe errors
    }
    const status: Venue3DEnvironmentStatus = {
      blenderAvailable: true,
      blenderPath: bin,
      blenderVersion: version,
    };
    cachedBlenderStatus = { checkedAt: Date.now(), status };
    return status;
  };

  ipcMain.handle(IPC_CHANNELS.ASSETS_VENUE_3D_STATUS, (): Venue3DEnvironmentStatus =>
    detectLocalBlenderStatus()
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_GENERATE_VENUE_3D,
    async (_event, rawInput: unknown): Promise<GenerateVenue3DResult> => {
      const input = GenerateVenue3DInputSchema.parse(rawInput);
      const startedAt = Date.now();
      const jobId =
        input.jobId ??
        `venue3d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

      if (input.scope === 'project' && (!activeProjectDb || !activeProjectRoot || !activeProjectId)) {
        throw new Error('请先打开一个项目后再生成项目 3D 场地资产。');
      }

      const blenderBin = findLocalBlenderExecutable();
      if (!blenderBin) {
        throw new Error(
          '本机未检测到 Blender（支持 /Applications/Blender.app 或 Homebrew blender）。请先安装 Blender 4.x/5.x 后再生成 3D 场地模型。'
        );
      }

      const presetInfo =
        VENUE_3D_PRESETS.find((p) => p.id === input.preset) ?? VENUE_3D_PRESETS[5];
      const baseTitle =
        input.title?.trim() ||
        (input.prompt.trim()
          ? `${presetInfo.zh} · ${input.prompt.trim().slice(0, 18)}${input.prompt.trim().length > 18 ? '…' : ''}`
          : presetInfo.defaultTitleZh);

      globalTaskRegistry.register({
        taskId: jobId,
        kind: 'asset_image',
        projectId: input.scope === 'project' ? activeProjectId : null,
        scope: input.scope,
        priority: 'interactive',
        label: `3D 场地建模 · ${baseTitle.slice(0, 22)}`,
        percent: 15,
        status: 'running',
        message: '正在启动本地 Blender 构建 3D 场地模型与机位…',
      });

      emitAssetGenProgress({
        jobId,
        stage: 'running',
        percent: 55,
        message: '正在启动本地 Blender 执行 AI 建模脚本并导出 3D 场地…',
      });

      if (!input.pythonCode || !input.pythonCode.trim()) {
        const msg = '未收到 AI 生成的 Blender 建模脚本，请检查「设置 → Agent」配置后重试。';
        emitAssetGenProgress({ jobId, stage: 'failed', percent: 0, message: msg });
        throw new Error(msg);
      }

      let effectiveCode: string;
      try {
        effectiveCode = extractBlenderPythonScript(input.pythonCode);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        emitAssetGenProgress({ jobId, stage: 'failed', percent: 0, message: msg });
        throw new Error(msg);
      }

      const effectiveGeneratedBy = 'ai_blender' as const;

      try {
        const rendered = await runBlenderVenueStage({
          blenderBin,
          pythonCode: effectiveCode,
          timeoutMs: 600_000,
        });

        emitAssetGenProgress({
          jobId,
          stage: 'saving',
          percent: 85,
          message: '正在写入 .glb 3D 资产、缩略图与机位元数据…',
        });

        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const safeSlug = `venue3d_${input.preset}_${timestamp}`;

        // Persist optional companion .blend & .py inside a dedicated relative companion directory
        // (zero absolute paths — strictly POSIX relative paths stored inside metadataJson)
        let blendRelPath: string | null = null;
        let scriptRelPath: string | null = null;
        const rootDir =
          input.scope === 'global' ? getWorkspaceLayout().libraryDir : activeProjectRoot!;
        const companionSubdir =
          input.scope === 'global' ? '_venue3d_sources' : '01_brief/assets/_venue3d_sources';
        const companionDirAbs = RelativePathGuard.resolveInsideProject(rootDir, companionSubdir);
        fs.mkdirSync(companionDirAbs, { recursive: true });

        try {
          const scriptAbs = path.join(companionDirAbs, `${safeSlug}.py`);
          fs.writeFileSync(scriptAbs, effectiveCode, 'utf8');
          scriptRelPath = RelativePathGuard.toProjectRelative(scriptAbs, rootDir);
        } catch {
          // Best-effort companion script persistence
        }
        if (rendered.blendBuffer && rendered.blendBuffer.length > 0) {
          try {
            const blendAbs = path.join(companionDirAbs, `${safeSlug}.blend`);
            fs.writeFileSync(blendAbs, rendered.blendBuffer);
            blendRelPath = RelativePathGuard.toProjectRelative(blendAbs, rootDir);
          } catch {
            // Best-effort companion .blend persistence
          }
        }

        const nowIso = new Date().toISOString();
        const metadata: Venue3DAssetMetadata = {
          kind: 'venue_3d',
          preset: input.preset,
          prompt: input.prompt,
          styleMode: input.preset === 'street' ? 'exterior' : input.styleMode,
          generatedBy: effectiveGeneratedBy,
          dimensionsMeters: rendered.dimensionsMeters,
          cameras: rendered.cameras,
          blendRelPath,
          scriptRelPath,
          blenderVersion: rendered.blenderVersion,
          aiNote: null,
          updatedAt: nowIso,
        };

        const mergedTags = Array.from(
          new Set(['3d场地', 'glb', presetInfo.zh, 'blender', ...input.tags])
        );

        const saved =
          input.scope === 'global'
            ? await saveGeneratedGlobalAsset(
                getWorkspaceLayout().libraryDir,
                getLibraryDb(),
                GlobalAssetCategorySchema.parse(input.category),
                {
                  data: rendered.glbBuffer,
                  fileName: `${safeSlug}.glb`,
                  title: baseTitle,
                  tags: mergedTags,
                  metadata: metadata as unknown as Record<string, unknown>,
                }
              )
            : await saveGeneratedProjectAsset(
                activeProjectRoot!,
                activeProjectDb!,
                ProjectAssetCategorySchema.parse(input.category),
                {
                  data: rendered.glbBuffer,
                  fileName: `${safeSlug}.glb`,
                  title: baseTitle,
                  tags: mergedTags,
                  metadata: metadata as unknown as Record<string, unknown>,
                }
              );

        if (rendered.previewPngBuffer && rendered.previewPngBuffer.length > 0) {
          thumbnailService.storeThumbnailFromBuffer(saved.sha256, rendered.previewPngBuffer);
        }

        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId ?? '');

        emitAssetGenProgress({
          jobId,
          stage: 'completed',
          percent: 100,
          message: `3D 场地「${saved.title}」已生成并入库（${rendered.cameras.length} 个预设机位）`,
        });

        return {
          jobId,
          scope: input.scope,
          sha256: saved.sha256,
          relPath: saved.relPath,
          fileName: saved.fileName,
          title: saved.title,
          category: saved.category,
          fileSizeBytes: rendered.glbBuffer.length,
          durationMs: Date.now() - startedAt,
          deduplicated: saved.deduplicated,
          assetId: saved.assetId,
          metadata,
          usedFallbackTemplate: false,
          fallbackReason: null,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        emitAssetGenProgress({
          jobId,
          stage: 'failed',
          percent: 0,
          message: msg,
        });
        throw err;
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_VENUE_3D_SAVE_CAMERAS,
    async (_event, rawInput: unknown): Promise<Venue3DAssetMetadata | null> => {
      const input = SaveVenue3DCamerasInputSchema.parse(rawInput);
      const nowIso = new Date().toISOString();

      if (input.scope === 'global') {
        const db = getLibraryDb();
        const existing = db.getAsset(input.sha256);
        if (!existing) return null;
        const prevMeta = parseVenue3DMetadata(existing.metadataJson);
        const nextMeta: Venue3DAssetMetadata = {
          kind: 'venue_3d',
          preset: prevMeta?.preset ?? 'custom',
          prompt: prevMeta?.prompt ?? '',
          styleMode: prevMeta?.styleMode ?? 'cutaway',
          generatedBy: prevMeta?.generatedBy ?? 'template_blender',
          dimensionsMeters: prevMeta?.dimensionsMeters,
          cameras: input.cameras,
          blendRelPath: prevMeta?.blendRelPath ?? null,
          scriptRelPath: prevMeta?.scriptRelPath ?? null,
          blenderVersion: prevMeta?.blenderVersion ?? null,
          aiNote: prevMeta?.aiNote ?? null,
          updatedAt: nowIso,
        };
        await db.updateAsset({
          sha256: input.sha256,
          metadataJson: JSON.stringify(nextMeta),
        });
        mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId ?? '');
        return nextMeta;
      }

      if (!activeProjectDb || !activeProjectId) {
        throw new Error('请先打开项目再保存机位配置。');
      }
      const existing = input.assetId
        ? activeProjectDb.getProjectAsset(input.assetId)
        : activeProjectDb.findProjectAssetBySha256(input.sha256);
      if (!existing) return null;
      const prevMeta = parseVenue3DMetadata(existing.metadataJson);
      const nextMeta: Venue3DAssetMetadata = {
        kind: 'venue_3d',
        preset: prevMeta?.preset ?? 'custom',
        prompt: prevMeta?.prompt ?? '',
        styleMode: prevMeta?.styleMode ?? 'cutaway',
        generatedBy: prevMeta?.generatedBy ?? 'template_blender',
        dimensionsMeters: prevMeta?.dimensionsMeters,
        cameras: input.cameras,
        blendRelPath: prevMeta?.blendRelPath ?? null,
        scriptRelPath: prevMeta?.scriptRelPath ?? null,
        blenderVersion: prevMeta?.blenderVersion ?? null,
        aiNote: prevMeta?.aiNote ?? null,
        updatedAt: nowIso,
      };
      await activeProjectDb.updateProjectAsset({
        id: existing.id,
        metadataJson: JSON.stringify(nextMeta),
      });
      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
      return nextMeta;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_VENUE_3D_SAVE_SNAPSHOT,
    async (_event, rawInput: unknown): Promise<SaveVenue3DSnapshotResult> => {
      const input = SaveVenue3DSnapshotInputSchema.parse(rawInput);
      const base64 = input.dataUrl.replace(/^data:image\/png;base64,/i, '').trim();
      if (!base64) {
        throw new Error('机位截图 PNG 数据为空');
      }
      const pngBuffer = Buffer.from(base64, 'base64');
      if (pngBuffer.length < 32 || pngBuffer.length > 25 * 1024 * 1024) {
        throw new Error('机位截图文件体积异常');
      }
      const safeFileName = input.fileName.toLowerCase().endsWith('.png')
        ? input.fileName
        : `${input.fileName}.png`;
      const mergedTags = Array.from(
        new Set([
          '3d机位图',
          '场景参考',
          ...(input.lensMm ? [`${Math.round(input.lensMm)}mm`] : []),
          ...input.tags,
        ])
      );
      const metadata: Record<string, unknown> = {
        generator: 'airdirector:venue3d-camera-plate',
        conceptRole: 'scene_sketch',
        derivedFromSha256: input.venueSha256,
        derivedFromTitle: input.venueTitle,
        derivedFromRole: 'scene_sketch',
        cameraName: input.cameraName ?? '',
        lensMm: input.lensMm ?? 35,
        createdAt: new Date().toISOString(),
      };

      let saved;
      if (input.scope === 'global') {
        const libDir = getWorkspaceLayout().libraryDir;
        saved = await saveGeneratedGlobalAsset(
          libDir,
          getLibraryDb(),
          GlobalAssetCategorySchema.parse(input.category),
          {
            data: pngBuffer,
            fileName: safeFileName,
            title: input.title,
            tags: mergedTags,
            metadata,
          }
        );
        const abs = RelativePathGuard.resolveInsideProject(libDir, saved.relPath);
        void thumbnailService.ensureThumbnail(abs, saved.sha256).catch(() => {});
      } else {
        if (!activeProjectDb || !activeProjectRoot || !activeProjectId) {
          throw new Error('请先打开项目再保存机位参考图。');
        }
        saved = await saveGeneratedProjectAsset(
          activeProjectRoot,
          activeProjectDb,
          ProjectAssetCategorySchema.parse(input.category),
          {
            data: pngBuffer,
            fileName: safeFileName,
            title: input.title,
            tags: mergedTags,
            metadata,
          }
        );
        const abs = RelativePathGuard.resolveInsideProject(activeProjectRoot, saved.relPath);
        void thumbnailService.ensureThumbnail(abs, saved.sha256).catch(() => {});
      }

      mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId ?? '');
      return {
        scope: input.scope,
        sha256: saved.sha256,
        relPath: saved.relPath,
        fileName: saved.fileName,
        title: saved.title,
        category: saved.category,
        deduplicated: saved.deduplicated,
        assetId: saved.assetId,
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.ASSETS_VENUE_3D_OPEN_IN_BLENDER,
    async (
      _event,
      rawInput: { scope?: unknown; blendRelPath?: unknown }
    ): Promise<{ ok: boolean; error?: string }> => {
      const scope = rawInput?.scope === 'global' ? 'global' : 'project';
      const rel = typeof rawInput?.blendRelPath === 'string' ? rawInput.blendRelPath.trim() : '';
      if (!rel || !rel.toLowerCase().endsWith('.blend')) {
        return { ok: false, error: '无效的 .blend 相对路径' };
      }
      const rootDir =
        scope === 'global' ? getWorkspaceLayout().libraryDir : activeProjectRoot;
      if (!rootDir) {
        return { ok: false, error: '未打开项目' };
      }
      try {
        const absPath = RelativePathGuard.resolveInsideProject(rootDir, rel);
        if (!fs.existsSync(absPath)) {
          return { ok: false, error: '关联的 .blend 工程文件不存在' };
        }
        const openErr = await shell.openPath(absPath);
        return openErr ? { ok: false, error: openErr } : { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET_DISPLAY, () => getSettingsDb().getDisplaySettings());

  ipcMain.handle(
    IPC_CHANNELS.SETTINGS_SET_DISPLAY,
    async (_event, patch: Partial<DisplaySettings>) => getSettingsDb().setDisplaySettings(patch)
  );

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_LIST, () =>
    getSettingsDb()
      .listWorkstations()
      .map((ws) => ({ ...ws, authToken: '' }))
  );

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_UPSERT, async (_event, input: WorkstationInput) => {
    const encryptedInput: WorkstationInput = {
      ...input,
      ...(input.authToken !== undefined
        ? { authToken: input.authToken.trim() ? encryptWorkstationToken(input.authToken) : '' }
        : {}),
    };
    const saved = await getSettingsDb().upsertWorkstation(encryptedInput);
    return { ...saved, authToken: '' };
  });

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_DELETE, async (_event, id: string) => {
    await getSettingsDb().deleteWorkstation(id);
  });

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_TEST, async (_event, id: string) =>
    testWorkstationEndpoint(id)
  );

  ipcMain.handle(
    IPC_CHANNELS.WORKSTATION_SERVICE_ACTION,
    async (_event, id: string, action: RemoteServiceAction) => performWorkstationAction(id, action)
  );

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_GET_TELEMETRY, async (_event, id: string) => {
    const ws = getSettingsDb().getWorkstation(id);
    if (!ws || !ws.agentUrl) return null;
    const agent = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
    return agent.getSystemTelemetry();
  });

  ipcMain.handle(
    IPC_CHANNELS.WORKSTATION_GET_ALL_RESOURCES,
    async (): Promise<ServerResourcesSnapshot> => {
      const collectedAt = new Date().toISOString();
      const cpus = os.cpus();
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const loadRaw = os.loadavg();
      const local: LocalHostTelemetry = {
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch(),
        cpuModel: cpus[0]?.model?.trim() || 'Unknown CPU',
        cpuCores: cpus.length || 1,
        loadAvg: [
          Number((loadRaw[0] ?? 0).toFixed(2)),
          Number((loadRaw[1] ?? 0).toFixed(2)),
          Number((loadRaw[2] ?? 0).toFixed(2)),
        ],
        memoryUsedGb: Number(((totalMem - freeMem) / 1024 ** 3).toFixed(1)),
        memoryTotalGb: Number((totalMem / 1024 ** 3).toFixed(1)),
        uptimeSec: Math.max(0, Math.floor(os.uptime())),
        appRssMb: Math.round(process.memoryUsage().rss / 1024 ** 2),
        checkedAt: collectedAt,
      };

      const workstations = getSettingsDb().listWorkstations();
      const snapshots = await Promise.all(
        workstations.map(async (ws): Promise<WorkstationResourceSnapshot> => {
          const startedAt = Date.now();
          const checkedAt = new Date().toISOString();
          const comfyClient = new ComfyClient({
            comfyUrl: ws.baseUrl,
            authToken: decryptWorkstationToken(ws.authToken) || undefined,
            timeoutMs: 5000,
          });
          const agentClient = ws.agentUrl
            ? new AgentClient({
                agentUrl: ws.agentUrl,
                authToken: decryptWorkstationToken(ws.authToken) || undefined,
                timeoutMs: 5000,
              })
            : null;

          const [comfyProbe, comfyStats, comfyQueue, agentTelemetryRes, telaStatus] =
            await Promise.all([
              comfyClient.probe(4500).catch(() => null),
              comfyClient.getSystemStats(4500).catch(() => null),
              comfyClient.getQueueCount().catch(() => null),
              agentClient
                ? agentClient
                    .getSystemTelemetry()
                    .then((data) => ({ ok: true as const, data }))
                    .catch((err) => ({
                      ok: false as const,
                      error: err instanceof Error ? err.message : String(err),
                    }))
                : Promise.resolve(null),
              agentClient ? agentClient.getTelaStatus().catch(() => null) : Promise.resolve(null),
            ]);

          const agentOnline = Boolean(agentTelemetryRes && agentTelemetryRes.ok);
          const comfyOnline = Boolean(comfyProbe?.reachable);
          const telaOnline = Boolean(telaStatus?.healthy);
          const telaInstalled = Boolean(telaStatus?.installed);
          const latencyMs =
            comfyProbe?.latencyMs ??
            (agentOnline ? Date.now() - startedAt : ws.lastLatencyMs);

          let telemetry: RemoteSystemTelemetry | null =
            agentTelemetryRes && agentTelemetryRes.ok ? agentTelemetryRes.data : null;

          // Filter out redundant /root/ComfyUI/models mount if other mounts exist
          if (telemetry?.disks && telemetry.disks.length > 1) {
            telemetry = {
              ...telemetry,
              disks: telemetry.disks.filter((d) => d.mount !== '/root/ComfyUI/models'),
            };
          }

          // Fallback to ComfyUI /system_stats if Agent is not configured or unreachable
          if (!telemetry && comfyStats && (comfyStats.gpuName || comfyStats.vramTotalGb)) {
            const vramUsedGb =
              typeof comfyStats.vramTotalGb === 'number' &&
              typeof comfyStats.vramFreeGb === 'number'
                ? Number(Math.max(0, comfyStats.vramTotalGb - comfyStats.vramFreeGb).toFixed(1))
                : undefined;
            telemetry = {
              gpuName: comfyStats.gpuName,
              vramUsedGb,
              vramTotalGb: comfyStats.vramTotalGb,
              gpus:
                comfyStats.gpuName || comfyStats.vramTotalGb
                  ? [
                      {
                        index: 0,
                        name: comfyStats.gpuName ?? ws.gpuModel ?? 'GPU 0',
                        vramUsedGb: vramUsedGb ?? 0,
                        vramTotalGb: comfyStats.vramTotalGb ?? 0,
                        utilPercent: 0,
                        tempC: 0,
                      },
                    ]
                  : undefined,
            };
          }

          const error =
            !agentOnline && !comfyOnline
              ? (agentTelemetryRes && !agentTelemetryRes.ok
                  ? agentTelemetryRes.error
                  : comfyProbe?.message) || '节点离线或无法连接'
              : undefined;

          return {
            workstationId: ws.id,
            name: ws.name,
            provider: ws.provider,
            gpuModel:
              telemetry?.gpuName ||
              comfyStats?.gpuName ||
              ws.gpuModel ||
              '',
            enabled: ws.enabled,
            isDefault: ws.isDefault,
            baseUrl: ws.baseUrl,
            agentUrl: ws.agentUrl,
            checkedAt,
            latencyMs,
            agentOnline,
            comfyOnline,
            telaOnline,
            telaInstalled,
            telaVersion: telaStatus?.version ?? null,
            comfyVersion: comfyStats?.comfyuiVersion ?? null,
            comfyQueue,
            telemetry,
            ...(error ? { error } : {}),
          };
        })
      );

      return {
        local,
        workstations: snapshots,
        collectedAt,
      };
    }
  );

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_GET_LOGS, async (_event, id: string, tail = 200) => {
    const ws = getSettingsDb().getWorkstation(id);
    if (!ws || !ws.agentUrl) {
      throw new Error('Agent (:6008) URL is required to fetch logs.');
    }
    const agent = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
    return agent.getLogs(tail);
  });

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_AGENT_STATUS, async (_event, id: string) => {
    const ws = getSettingsDb().getWorkstation(id);
    if (!ws || !ws.agentUrl) return null;
    const agent = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
    return agent.getAgentStatus();
  });

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_UPDATE_AGENT, async (_event, id: string) => {
    const ws = getSettingsDb().getWorkstation(id);
    if (!ws || !ws.agentUrl) {
      return {
        ok: false,
        updated: false,
        restarting: false,
        files: [],
        message: 'Agent (:6008) URL is required for online update.',
      };
    }
    const agentDirCandidates = [
      path.join('/opt/AirDirector', 'packages', 'engines', 'assets', 'agent'),
      path.resolve(app.getAppPath(), '../../packages/engines/assets/agent'),
    ];
    const agentDir = agentDirCandidates.find((p) => fs.existsSync(path.join(p, 'comfy_agent.py')));
    if (!agentDir) {
      return {
        ok: false,
        updated: false,
        restarting: false,
        files: [],
        message: 'Local Agent bundle not found (packages/engines/assets/agent).',
      };
    }
    const zipBuffer = await packAgentBundle(agentDir);
    const agent = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
    return agent.updateAgent(zipBuffer);
  });

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_ROLLBACK_AGENT, async (_event, id: string) => {
    const ws = getSettingsDb().getWorkstation(id);
    if (!ws || !ws.agentUrl) {
      return {
        ok: false,
        rollback: false,
        restarting: false,
        files: [],
        message: 'Agent (:6008) URL is required for rollback.',
      };
    }
    const agent = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
    return agent.rollbackAgent();
  });

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_LIST_MODELS, async (_event, id: string) => {
    const ws = getSettingsDb().getWorkstation(id);
    if (!ws) {
      throw new Error('未找到对应的远程工作站。');
    }
    if (!ws.agentUrl) {
      throw new Error('该工作站未配置 Agent (:6008) 地址，无法获取服务器端模型存储信息。');
    }
    const agent = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
    const [models, telemetry] = await Promise.all([
      agent.listModels(),
      agent.getSystemTelemetry().catch(() => null),
    ]);
    return {
      workstationId: ws.id,
      workstationName: ws.name,
      ...models,
      disks: telemetry?.disks,
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.WORKSTATION_DELETE_MODEL,
    async (_event, id: string, relPath: string) => {
      const ws = getSettingsDb().getWorkstation(id);
      if (!ws || !ws.agentUrl) {
        return {
          ok: false,
          relPath: String(relPath ?? ''),
          message: 'Agent (:6008) URL is required to delete remote models.',
        };
      }
      const cleanRel = String(relPath ?? '').trim();
      if (
        !cleanRel ||
        cleanRel.startsWith('/') ||
        cleanRel.startsWith('\\') ||
        cleanRel.split(/[\\/]/).some((seg) => seg === '..')
      ) {
        return {
          ok: false,
          relPath: cleanRel,
          message: 'Invalid relative model path.',
        };
      }
      const agent = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
      return agent.deleteModel(cleanRel);
    }
  );

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_INSPECT_RESOURCES, async (_event, id: string) => {
    const ws = getSettingsDb().getWorkstation(id);
    if (!ws) {
      throw new Error('Workstation not found.');
    }
    if (!ws.agentUrl) {
      throw new Error('Agent (:6008) URL is required for resource inspection.');
    }
    const bundleDir = resolveComfyBundleDir([
      path.join('/opt/AirDirector', 'packages', 'engines', 'assets', 'comfyui-bundle'),
      path.resolve(app.getAppPath(), '../../packages/engines/assets/comfyui-bundle'),
    ]);
    const agentClient = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
    const comfyClient = new ComfyClient({ comfyUrl: ws.baseUrl, authToken: decryptWorkstationToken(ws.authToken) });
    const telaAdapter = new TelaEngineAdapter({
      mode: ws.telaMode,
      comfyUrl: ws.baseUrl,
      telaUrl: ws.telaUrl || undefined,
      agentUrl: ws.agentUrl || undefined,
      authToken: decryptWorkstationToken(ws.authToken) || undefined,
    });
    return inspectWorkstationResources({
      workstationId: ws.id,
      agentClient,
      comfyClient,
      telaAdapter,
      bundleDir,
    });
  });

  ipcMain.handle(
    IPC_CHANNELS.WORKSTATION_SYNC_RESOURCES,
    async (event, id: string, rawInput: unknown) => {
      const ws = getSettingsDb().getWorkstation(id);
      if (!ws) {
        throw new Error('Workstation not found.');
      }
      if (!ws.agentUrl) {
        throw new Error('Agent (:6008) URL is required for resource sync.');
      }
      const parsed = WorkstationProvisionSyncInputSchema.parse(rawInput);
      const bundleDir = resolveComfyBundleDir([
        path.join('/opt/AirDirector', 'packages', 'engines', 'assets', 'comfyui-bundle'),
        path.resolve(app.getAppPath(), '../../packages/engines/assets/comfyui-bundle'),
      ]);
      const agentDir = resolveAgentAssetsDir([
        path.join('/opt/AirDirector', 'packages', 'engines', 'assets', 'agent'),
        path.resolve(app.getAppPath(), '../../packages/engines/assets/agent'),
      ]);
      const agentClient = new AgentClient({ agentUrl: ws.agentUrl, authToken: decryptWorkstationToken(ws.authToken) });
      const comfyClient = new ComfyClient({ comfyUrl: ws.baseUrl, authToken: decryptWorkstationToken(ws.authToken) });
      const telaAdapter = new TelaEngineAdapter({
        mode: ws.telaMode,
        comfyUrl: ws.baseUrl,
        telaUrl: ws.telaUrl || undefined,
        agentUrl: ws.agentUrl || undefined,
        authToken: decryptWorkstationToken(ws.authToken) || undefined,
      });
      const sender = event.sender;
      const syncTaskId = `sync-${ws.id}-${Date.now().toString(36)}`;
      globalTaskRegistry.register({
        taskId: syncTaskId,
        kind: 'workstation_sync',
        projectId: null,
        workstationId: ws.id,
        priority: 'maintenance',
        label: `算力节点同步 · ${ws.name}`,
        percent: 5,
        status: 'running',
        message: '正在对齐远端资源…',
      });
      const syncRes = await syncWorkstationResources({
        workstationId: ws.id,
        agentClient,
        comfyClient,
        telaAdapter,
        scopes: parsed.scopes,
        restartOnNodes: parsed.restartOnNodes,
        modelMirror: parsed.modelMirror,
        bundleDir,
        agentDir,
        onProgress: (progress: WorkstationProvisionProgress) => {
          const pct =
            progress.stage === 'done'
              ? 100
              : progress.total && progress.current
                ? Math.min(95, Math.round((progress.current / progress.total) * 90))
                : 45;
          globalTaskRegistry.update(syncTaskId, {
            status: progress.stage === 'error' ? 'failed' : progress.stage === 'done' ? 'completed' : 'running',
            percent: pct,
            message: progress.message,
          });
          if (!sender.isDestroyed()) {
            sender.send(IPC_CHANNELS.WORKSTATION_PROVISION_PROGRESS, progress);
          }
        },
      });
      globalTaskRegistry.update(syncTaskId, {
        status: syncRes.ok ? 'completed' : 'failed',
        percent: syncRes.ok ? 100 : 0,
        message: syncRes.message,
        ...(syncRes.ok ? { resultSummary: syncRes.message } : { error: syncRes.message }),
      });
      return syncRes;
    }
  );

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_GET_CONFIG, () => getWorkspaceLayout());

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_SET_DIR, async (_event, rawInput: unknown) => {
    const parsed = SetWorkspaceDirInputSchema.parse(rawInput);
    return switchWorkspaceDirectory(parsed.workspaceDir, {
      migrateSettings: parsed.migrateSettings,
      persistAsCustom: true,
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_RESET_DEFAULT, async () => {
    return switchWorkspaceDirectory(getDefaultWorkspaceDir(), {
      migrateSettings: true,
      persistAsCustom: false,
    });
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_GET_SETTINGS, () => {
    return getSettingsDb().getAgentCliSettings();
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_SET_SETTINGS, async (_event, rawPatch: unknown) => {
    const patch = AgentCliSettingsPatchSchema.parse(rawPatch);
    return getSettingsDb().setAgentCliSettings(patch);
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_PROBE, async (_event, rawAgentId?: unknown) => {
    const settings = getSettingsDb().getAgentCliSettings();
    const ids: AgentCliProvider[] =
      rawAgentId !== undefined && rawAgentId !== null && rawAgentId !== ''
        ? [AgentCliProviderSchema.parse(rawAgentId)]
        : [...AGENT_CLI_PROVIDERS];
    return Promise.all(ids.map((id) => agentCliRunner.probe(settings.agents[id])));
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_LIST_MODELS, async (_event, rawAgentId: unknown) => {
    const agentId = AgentCliProviderSchema.parse(rawAgentId);
    const settings = getSettingsDb().getAgentCliSettings();
    return agentCliRunner.listModels(settings.agents[agentId]);
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_INSTALL, async (_event, rawAgentId: unknown) => {
    const agentId = AgentCliProviderSchema.parse(rawAgentId);
    const settings = getSettingsDb().getAgentCliSettings();
    return agentCliRunner.install(settings.agents[agentId]);
  });

  const buildAgentAuthStatus = (agentId: AgentCliProvider): AgentCliAuthStatus => {
    const settings = getSettingsDb().getAgentCliSettings();
    const profile = settings.agents[agentId];
    const stored = getSettingsDb().getEncryptedSecret(`agent_cli:${agentId}`);
    const envVar = profile.authEnvVar.trim();
    const envVarDetected = Boolean(envVar && process.env[envVar]?.trim());
    return {
      agentId,
      authMode: profile.authMode,
      authEnvVar: envVar,
      hasStoredSecret: Boolean(stored),
      secretHint: stored?.hint ?? null,
      envVarDetected,
      secureStorageAvailable: safeStorage.isEncryptionAvailable(),
    };
  };

  const writeDshRuntimePatch = (profile: AgentCliProfile): string | null => {
    const content = buildDshRuntimePatchYaml(profile);
    if (!content) {
      return null;
    }
    const layout = getWorkspaceLayout();
    fs.mkdirSync(layout.configDir, { recursive: true });
    const patchPath = path.join(layout.configDir, 'dsh-runtime-override.patch.yml');
    fs.writeFileSync(patchPath, content, 'utf8');
    return patchPath;
  };

  ipcMain.handle(IPC_CHANNELS.AGENTS_GET_AUTH_STATUS, () => {
    return {
      dsh: buildAgentAuthStatus('dsh'),
      antigravity: buildAgentAuthStatus('antigravity'),
      codex: buildAgentAuthStatus('codex'),
    } satisfies Record<AgentCliProvider, AgentCliAuthStatus>;
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_SET_SECRET, async (_event, rawInput: unknown) => {
    const parsed = SetAgentCliSecretInputSchema.parse(rawInput);
    const trimmed = parsed.secret.trim();
    const secretKey = `agent_cli:${parsed.agentId}`;
    if (!trimmed) {
      await getSettingsDb().deleteEncryptedSecret(secretKey);
      return buildAgentAuthStatus(parsed.agentId);
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('系统钥匙串加密当前不可用，无法安全保存 API Key。');
    }
    const encrypted = safeStorage.encryptString(trimmed).toString('base64');
    const hint = trimmed.length >= 8 ? `••••${trimmed.slice(-4)}` : '••••';
    await getSettingsDb().setEncryptedSecret(secretKey, encrypted, hint);
    return buildAgentAuthStatus(parsed.agentId);
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_OPEN_LOGIN, async (_event, rawAgentId: unknown) => {
    const agentId = AgentCliProviderSchema.parse(rawAgentId);
    const settings = getSettingsDb().getAgentCliSettings();
    const profile = settings.agents[agentId];
    const resolvedBin = resolveCliExecutable(profile.executable, profile.id);
    if (!resolvedBin) {
      return {
        ok: false,
        message: `未检测到 ${profile.name}，请先点击「一键安装」或配置可执行路径。`,
      };
    }

    const shellQuote = (arg: string): string => `'${arg.replace(/'/g, "'\\''")}'`;
    const loginArgs =
      agentId === 'codex'
        ? `${shellQuote(resolvedBin)} login`
        : agentId === 'dsh'
          ? `${shellQuote(resolvedBin)} tui`
          : shellQuote(resolvedBin);

    if (process.platform === 'darwin') {
      const appleScript = `on run argv
  tell application "Terminal"
    activate
    do script (item 1 of argv)
  end tell
end run`;
      spawn('osascript', ['-e', appleScript, '--', loginArgs], {
        shell: false,
        detached: true,
        stdio: 'ignore',
      }).unref();
      return {
        ok: true,
        message: `已打开系统终端执行 ${profile.name} 登录流程，请在终端/浏览器中完成授权。`,
      };
    }

    return {
      ok: false,
      message: `请在终端手动运行: ${loginArgs}`,
    };
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_RUN_TASK, async (_event, rawRequest: unknown) => {
    const req = AgentCliRunRequestSchema.parse(rawRequest);
    const settings = getSettingsDb().getAgentCliSettings();
    const targetId = req.agentId ?? settings.defaultAgentId;
    const profile = settings.agents[targetId];
    const cwd = req.cwd ?? activeProjectRoot ?? getWorkspaceLayout().workspaceDir;

    const extraEnv: Record<string, string> = {};
    const extraLeadingArgs: string[] = [];

    if (profile.authMode === 'api_key' && profile.authEnvVar.trim()) {
      const stored = getSettingsDb().getEncryptedSecret(`agent_cli:${targetId}`);
      if (stored && safeStorage.isEncryptionAvailable()) {
        try {
          const decrypted = safeStorage.decryptString(Buffer.from(stored.encrypted, 'base64'));
          if (decrypted) {
            extraEnv[profile.authEnvVar.trim()] = decrypted;
          }
        } catch {
          // Ignore decryption failure; CLI will report missing credential cleanly
        }
      }
    }

    if (targetId === 'dsh') {
      const patchPath = writeDshRuntimePatch(profile);
      if (patchPath) {
        extraLeadingArgs.push('--patch', patchPath);
      }
    }

    const runTaskId = req.runId?.trim() || `agent-${crypto.randomUUID().slice(0, 10)}`;
    globalTaskRegistry.register(
      {
        taskId: runTaskId,
        kind: 'agent_cli',
        projectId: activeProjectId,
        priority: 'interactive',
        label: `智能体任务 · ${profile.name}`,
        percent: 15,
        status: 'running',
        message: '智能体正在思考与生成…',
      },
      () => {
        agentCliRunner.cancel(runTaskId);
      }
    );

    let effectivePrompt = req.prompt;
    if (req.referenceFiles && req.referenceFiles.length > 0) {
      const resolvedLines: string[] = [];
      const layout = getWorkspaceLayout();
      for (const ref of req.referenceFiles) {
        let resolvedAbs: string | null = null;
        try {
          if (ref.scope === 'project' && ref.relPath && activeProjectRoot) {
            resolvedAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, ref.relPath);
          } else if (ref.scope === 'global' && ref.relPath) {
            resolvedAbs = RelativePathGuard.resolveInsideProject(layout.libraryDir, ref.relPath);
          } else if (ref.scope === 'local_file' && ref.absPath) {
            const candidate = path.resolve(ref.absPath);
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
              resolvedAbs = candidate;
            }
          }
        } catch {
          resolvedAbs = null;
        }
        if (resolvedAbs && fs.existsSync(resolvedAbs)) {
          resolvedLines.push(`- ${ref.label}: ${resolvedAbs}`);
        }
      }
      if (resolvedLines.length > 0) {
        effectivePrompt = [
          req.prompt,
          '',
          '[ATTACHED_REFERENCE_IMAGE_FILES]',
          '请务必先实际读取以下本地参考图文件以获取真实视觉内容（包括真实色温/光照方向、人物外貌服装与配饰、家具与空间地标、是否三视图等）；若当前工具支持看图，必须以图片真实视觉为准，避免盲猜导致图文光色或布局冲突：',
          ...resolvedLines,
        ].join('\n');
      }
    }

    const runRes = await agentCliRunner.run(profile, {
      runId: runTaskId,
      prompt: effectivePrompt,
      cwd,
      timeoutSec: req.timeoutSec,
      extraEnv,
      extraLeadingArgs,
    });
    globalTaskRegistry.update(runTaskId, {
      status: runRes.cancelled ? 'cancelled' : runRes.ok ? 'completed' : 'failed',
      percent: runRes.ok ? 100 : 0,
      message: runRes.cancelled
        ? '已取消智能体任务'
        : runRes.ok
          ? `完成 (${(runRes.durationMs / 1000).toFixed(1)}s)`
          : runRes.error || '智能体执行失败',
      ...(!runRes.ok && !runRes.cancelled ? { error: runRes.error || runRes.stderr } : {}),
    });
    return runRes;
  });

  ipcMain.handle(IPC_CHANNELS.AGENTS_CANCEL_RUN, (_event, runId: string) => {
    if (typeof runId !== 'string' || !runId.trim()) return false;
    return agentCliRunner.cancel(runId.trim());
  });

  ipcMain.handle(IPC_CHANNELS.PROMPTS_GET_SETTINGS, () => {
    return getSettingsDb().getPromptSettings();
  });

  ipcMain.handle(IPC_CHANNELS.PROMPTS_UPDATE_SETTINGS, async (_event, rawAction: unknown) => {
    return getSettingsDb().updatePromptSettings(rawAction as never);
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_IS_FULLSCREEN, () => {
    return Boolean(mainWindow?.isFullScreen());
  });

  ipcMain.handle(
    IPC_CHANNELS.WORKSPACE_OPEN_PATH,
    async (_event, subdir?: PlatformWorkspaceSubdir) => {
      const layout = getWorkspaceLayout();
      let targetPath = layout.workspaceDir;
      if (subdir) {
        if (!PLATFORM_WORKSPACE_SUBDIRS.includes(subdir)) {
          throw new Error(`Invalid workspace subdirectory: ${subdir}`);
        }
        targetPath = path.join(layout.workspaceDir, subdir);
      }
      if (!fs.existsSync(targetPath)) {
        fs.mkdirSync(targetPath, { recursive: true });
      }
      const errMsg = await shell.openPath(targetPath);
      return errMsg === '';
    }
  );
}

function resolveAppIcon(): Electron.NativeImage | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'resources/icon.png'),
    path.join(__dirname, '../../resources/icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    }
  }
  return undefined;
}

function createWindow(): void {
  const icon = resolveAppIcon();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    title: 'AirDirector',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0f1115',
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  if (process.platform === 'darwin' && icon && app.dock) {
    app.dock.setIcon(icon);
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('close', (event) => {
    if (isQuitting || !mainWindow) return;
    event.preventDefault();
    const isEn = settingsDb?.getDisplaySettings().language === 'en';
    void dialog
      .showMessageBox(mainWindow, {
        type: 'question',
        buttons: isEn ? ['Cancel', 'Quit'] : ['取消', '退出'],
        defaultId: 1,
        cancelId: 0,
        title: isEn ? 'Quit AirDirector' : '退出 AirDirector',
        message: isEn ? 'Quit AirDirector?' : '确定要退出 AirDirector 吗？',
        detail: isEn
          ? 'All project data will be saved automatically.'
          : '退出前会自动保存所有项目数据。',
      })
      .then(({ response }) => {
        if (response === 1) {
          isQuitting = true;
          void closeAllOnQuit().finally(() => {
            app.exit(0);
          });
        }
      });
  });

  mainWindow.on('enter-full-screen', () => {
    mainWindow?.webContents.send(IPC_CHANNELS.WINDOW_FULLSCREEN_CHANGED, true);
  });

  mainWindow.on('leave-full-screen', () => {
    mainWindow?.webContents.send(IPC_CHANNELS.WINDOW_FULLSCREEN_CHANGED, false);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupApplicationMenu(): void {
  if (process.platform !== 'darwin') return;
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'AirDirector',
      submenu: [
        { role: 'about', label: 'About AirDirector' },
        { type: 'separator' },
        { role: 'hide', label: 'Hide AirDirector' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit AirDirector' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.setName('AirDirector');

app.whenReady().then(async () => {
  await initializePlatformWorkspace();
  setupApplicationMenu();
  registerAirMediaProtocol();
  registerIpcHandlers();
  startWorkstationWatchdogLoop();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  void closeAllOnQuit().finally(() => {
    app.exit(0);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

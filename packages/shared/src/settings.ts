import { z } from 'zod';

export const AppThemeModeSchema = z.enum(['dark', 'light', 'system']);
export type AppThemeMode = z.infer<typeof AppThemeModeSchema>;

export const AppLanguageSchema = z.enum(['zh', 'en']);
export type AppLanguage = z.infer<typeof AppLanguageSchema>;

export const DisplaySettingsSchema = z.object({
  themeMode: AppThemeModeSchema.default('dark'),
  language: AppLanguageSchema.default('zh'),
  fontFamily: z
    .string()
    .min(1)
    .default('-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", sans-serif'),
  fontSize: z.number().int().min(11).max(22).default(13),
});

export type DisplaySettings = z.infer<typeof DisplaySettingsSchema>;

export const WorkstationProviderSchema = z.enum(['autodl', 'runpod', 'local', 'custom']);
export type WorkstationProvider = z.infer<typeof WorkstationProviderSchema>;

export function inferWorkstationProvider(baseUrl: string, agentUrl = ''): WorkstationProvider {
  const urls = [baseUrl, agentUrl].filter(Boolean);
  for (const raw of urls) {
    try {
      const host = new URL(raw).hostname.toLowerCase();
      if (host.endsWith('.seetacloud.com') || host === 'seetacloud.com' || host.includes('autodl')) {
        return 'autodl';
      }
      if (host.endsWith('.runpod.net') || host.endsWith('.runpod.io') || host.includes('runpod')) {
        return 'runpod';
      }
      if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
        return 'local';
      }
    } catch {
      // Ignore invalid URL during inference
    }
  }
  return 'custom';
}

export const WorkstationServiceTypeSchema = z.enum(['comfyui', 'tela', 'custom']);
export type WorkstationServiceType = z.infer<typeof WorkstationServiceTypeSchema>;

export const TelaModeSchema = z.enum(['embedded', 'standalone']);
export type TelaMode = z.infer<typeof TelaModeSchema>;

export const WorkstationServiceStatusSchema = z.enum(['unknown', 'running', 'stopped']);
export type WorkstationServiceStatus = z.infer<typeof WorkstationServiceStatusSchema>;

const OptionalHttpUrlSchema = z
  .string()
  .trim()
  .refine(
    (u) => u === '' || u.startsWith('http://') || u.startsWith('https://'),
    '仅支持 http:// 或 https:// 协议'
  );

export const WorkstationSecuritySettingsSchema = z.object({
  /**
   * Whether direct connections to ComfyUI (:6008) are permitted when
   * Agent bridge is disabled on a workstation or no Agent URL is configured.
   * Turning this off enforces all traffic through the authenticated Agent (:6006) channel.
   */
  allowDirectComfyFallback: z.boolean().default(true),
});

export type WorkstationSecuritySettings = z.infer<typeof WorkstationSecuritySettingsSchema>;

export interface ComfyExternalAccessStatus {
  enabled: boolean;
  listenHost: string;
  port: number;
  online: boolean;
  changed?: boolean;
  restarted?: boolean;
}

export const RegisterRemoteServiceInputSchema = z.object({
  name: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_-]{0,31}$/, '服务名仅允许小写字母开头，含 a-z/0-9/-/_，最长 32 字符'),
  port: z.number().int().min(1024).max(65535),
  protocol: z.enum(['http', 'http+ws']).optional().default('http'),
  healthPath: z.string().trim().min(1).max(128).optional().default('/health'),
  allowWebSocket: z.boolean().optional(),
  description: z.string().trim().max(200).optional().default(''),
});

export type RegisterRemoteServiceInput = z.input<typeof RegisterRemoteServiceInputSchema>;

export interface RemoteRegisteredService {
  name: string;
  port: number;
  reachable: boolean;
  protocol: 'http' | 'http+ws';
  healthPath: string;
  allowWebSocket: boolean;
  managed: boolean;
  builtin: boolean;
  description: string;
  proxyPrefix: string;
}

export const WorkstationInputSchema = z
  .object({
    id: z.string().min(1).max(128).optional(),
    name: z.string().min(1).max(100),
    provider: WorkstationProviderSchema.optional(),
    serviceType: WorkstationServiceTypeSchema.optional().default('comfyui'),
    /** Optional external ComfyUI URL mapped by AutoDL (:6008). Controlled by remote external-access switch. */
    baseUrl: OptionalHttpUrlSchema.optional().default(''),
    /** Control-plane & unified gateway Python Agent URL mapped by AutoDL (:6006, Header Token auth). */
    agentUrl: OptionalHttpUrlSchema.optional().default(''),
    /** Whether to route ComfyUI API & WebSocket traffic through Agent `/api/proxy/comfy/*` (recommended). */
    useAgentBridge: z.boolean().optional().default(true),
    /** Optional standalone Tela inference service URL (legacy; normally relayed via Agent). */
    telaUrl: OptionalHttpUrlSchema.optional().default(''),
    telaMode: TelaModeSchema.optional().default('embedded'),
    gpuModel: z.string().max(100).optional().default(''),
    hourlyRateCny: z.number().nonnegative().optional().default(0),
    maxConcurrentPerNode: z.number().int().min(1).max(4).optional().default(1),
    serviceStatus: WorkstationServiceStatusSchema.optional().default('unknown'),
    /** Deprecated legacy field retained for backward compatibility. */
    sshHost: z.string().max(255).optional().default(''),
    sshPort: z.number().int().min(1).max(65535).nullable().optional().default(null),
    authToken: z.string().max(512).optional().default(''),
    enabled: z.boolean().optional().default(true),
    isDefault: z.boolean().optional().default(false),
    notes: z.string().max(500).optional().default(''),
  })
  .superRefine((val, ctx) => {
    if (!val.agentUrl && !val.baseUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['agentUrl'],
        message: '请至少填写 Agent 地址 (:6006) 或 ComfyUI 外网地址 (:6008)',
      });
    }
  });

export type WorkstationInput = z.input<typeof WorkstationInputSchema>;

export interface WorkstationRecord {
  id: string;
  name: string;
  provider: WorkstationProvider;
  serviceType: WorkstationServiceType;
  baseUrl: string;
  agentUrl: string;
  useAgentBridge: boolean;
  telaUrl: string;
  telaMode: TelaMode;
  gpuModel: string;
  hourlyRateCny: number;
  maxConcurrentPerNode: number;
  serviceStatus: WorkstationServiceStatus;
  sshHost: string;
  sshPort: number | null;
  authToken: string;
  /** True when a non-empty authToken is stored in encrypted settings (never exposes plaintext to renderer). */
  hasAuthToken?: boolean;
  enabled: boolean;
  isDefault: boolean;
  notes: string;
  lastStatus: 'unknown' | 'online' | 'offline';
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ResolvedWorkstationComfyTarget =
  | {
      mode: 'agent_bridge';
      comfyUrl: string;
      agentUrl: string;
      wsTicketUrl: string;
    }
  | {
      mode: 'direct_legacy';
      comfyUrl: string;
    }
  | {
      mode: 'blocked';
      reason: string;
    };

/**
 * Resolves the effective ComfyUI API endpoint for a workstation under the active
 * security policy:
 * - Prefers Agent bridge (`/api/proxy/comfy`) whenever `agentUrl` is configured and
 *   either `useAgentBridge` is enabled or global direct fallback is disabled.
 * - Blocks legacy direct `:6006` access immediately when `allowDirectComfyFallback` is false.
 */
export function resolveWorkstationComfyTarget(
  ws: Pick<WorkstationRecord, 'baseUrl' | 'agentUrl' | 'useAgentBridge'>,
  security: WorkstationSecuritySettings = { allowDirectComfyFallback: true }
): ResolvedWorkstationComfyTarget {
  const agentUrl = (ws.agentUrl ?? '').trim().replace(/\/+$/, '');
  const baseUrl = (ws.baseUrl ?? '').trim().replace(/\/+$/, '');
  const preferBridge = ws.useAgentBridge !== false;

  if (agentUrl && (preferBridge || !security.allowDirectComfyFallback)) {
    return {
      mode: 'agent_bridge',
      comfyUrl: `${agentUrl}/api/proxy/comfy`,
      agentUrl,
      wsTicketUrl: `${agentUrl}/api/auth/ws-ticket`,
    };
  }

  if (!security.allowDirectComfyFallback) {
    return {
      mode: 'blocked',
      reason: '已关闭 ComfyUI (:6008) 直连模式，请为该节点配置 Agent (:6006) 地址。',
    };
  }

  if (baseUrl) {
    return {
      mode: 'direct_legacy',
      comfyUrl: baseUrl,
    };
  }

  if (agentUrl) {
    return {
      mode: 'agent_bridge',
      comfyUrl: `${agentUrl}/api/proxy/comfy`,
      agentUrl,
      wsTicketUrl: `${agentUrl}/api/auth/ws-ticket`,
    };
  }

  return {
    mode: 'blocked',
    reason: '该节点未配置有效的 Agent (:6006) 或 ComfyUI (:6008) 地址。',
  };
}

export interface ChannelProbeStatus {
  reachable: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  message: string;
  authFailed?: boolean;
}

export interface WorkstationTestResult {
  workstationId: string;
  online: boolean;
  statusCode: number | null;
  latencyMs: number;
  message: string;
  checkedAt: string;
  agent?: ChannelProbeStatus;
  comfy?: ChannelProbeStatus;
  tela?: ChannelProbeStatus;
  detectedGpuModel?: string;
  detectedTelaMode?: TelaMode;
  detectedProvider?: WorkstationProvider;
}

export type RemoteServiceAction =
  | 'start'
  | 'stop'
  | 'restart'
  | 'free_vram'
  | 'tela_start'
  | 'tela_stop'
  | 'tela_restart'
  | 'tela_free_vram';

export interface RemoteServiceActionResult {
  ok: boolean;
  action: RemoteServiceAction;
  message: string;
}

export interface RemoteGpuTelemetry {
  index: number;
  name: string;
  vramUsedGb: number;
  vramTotalGb: number;
  utilPercent: number;
  tempC: number;
}

export interface RemoteDiskTelemetry {
  mount: string;
  usedGb?: number;
  freeGb: number;
  totalGb: number;
}

export interface RemoteSystemTelemetry {
  gpuName?: string;
  vramUsedGb?: number;
  vramTotalGb?: number;
  gpuTempC?: number;
  gpuUtilPercent?: number;
  gpus?: RemoteGpuTelemetry[];
  memoryUsedGb?: number;
  memoryTotalGb?: number;
  loadAvg?: [number, number, number];
  uptimeSec?: number;
  nvidiaSmiError?: string | null;
  disks?: RemoteDiskTelemetry[];
  autodlFsAvailable?: boolean;
  raw?: unknown;
}

export interface LocalHostTelemetry {
  hostname: string;
  platform: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  loadAvg: [number, number, number];
  memoryUsedGb: number;
  memoryTotalGb: number;
  uptimeSec: number;
  appRssMb: number;
  checkedAt: string;
}

export interface WorkstationResourceSnapshot {
  workstationId: string;
  name: string;
  provider: WorkstationProvider;
  gpuModel: string;
  enabled: boolean;
  isDefault: boolean;
  baseUrl: string;
  agentUrl: string;
  useAgentBridge?: boolean;
  comfyViaBridge?: boolean;
  checkedAt: string;
  latencyMs: number | null;
  agentOnline: boolean;
  comfyOnline: boolean;
  telaOnline: boolean;
  telaInstalled: boolean;
  telaVersion: string | null;
  comfyVersion: string | null;
  comfyQueue: { running: number; pending: number } | null;
  telemetry: RemoteSystemTelemetry | null;
  error?: string;
}

export interface ServerResourcesSnapshot {
  local: LocalHostTelemetry;
  workstations: WorkstationResourceSnapshot[];
  collectedAt: string;
}

export interface BundledProbeVersionInfo {
  agentRaw: string;
  agentVersion: string;
  bridgeVersion: string;
  files: string[];
}

export interface AppVersionInfo {
  appName: string;
  appVersion: string;
  gitCommit: string | null;
  gitBranch: string | null;
  electronVersion: string;
  nodeVersion: string;
  chromeVersion: string;
  platform: string;
  arch: string;
  bundledProbe: BundledProbeVersionInfo;
}

export interface AgentStatusInfo {
  agent: string;
  agentVersion?: string | null;
  telaBridgeVersion?: string | null;
  telaVersion?: string | null;
  uptimeSec?: number;
  hasBackup?: boolean;
  lastUpdateAt?: string | null;
  raw?: unknown;
}

export interface AgentUpdateResult {
  ok: boolean;
  updated: boolean;
  restarting: boolean;
  files: string[];
  message: string;
}

export interface AgentRollbackResult {
  ok: boolean;
  rollback: boolean;
  restarting: boolean;
  files: string[];
  message: string;
}

export interface RemoteModelFile {
  folder: string;
  filename: string;
  relPath: string;
  bytes: number;
}

export interface RemoteModelStorageHealth {
  modelsExists: boolean;
  modelsLink: string | null;
  autodlFsAvailable: boolean;
  autodlFsMount: string | null;
  autoCreatedModels: boolean;
  hint: string | null;
}

export interface RemoteModelStorageInfo {
  workstationId: string;
  workstationName: string;
  dir: string;
  realDir: string;
  items: RemoteModelFile[];
  folders: string[];
  totalBytes: number;
  storage: RemoteModelStorageHealth;
  disks?: Array<{ mount: string; freeGb: number; totalGb: number }>;
}

export interface DeleteRemoteModelResult {
  ok: boolean;
  relPath: string;
  message: string;
}

export const WorkstationProvisionScopeSchema = z.enum(['workflows', 'nodes', 'models', 'tela']);
export type WorkstationProvisionScope = z.infer<typeof WorkstationProvisionScopeSchema>;

export const WorkstationModelMirrorSchema = z.enum(['hf-mirror', 'modelscope']);
export type WorkstationModelMirror = z.infer<typeof WorkstationModelMirrorSchema>;

export const WorkstationProvisionSyncInputSchema = z.object({
  scopes: z.array(WorkstationProvisionScopeSchema).min(1),
  restartOnNodes: z.boolean().optional().default(true),
  modelMirror: WorkstationModelMirrorSchema.optional().default('hf-mirror'),
});

export type WorkstationProvisionSyncInput = z.input<typeof WorkstationProvisionSyncInputSchema>;

export interface WorkstationInspectedWorkflow {
  id: string;
  name: string;
  file: string;
  relPath: string;
  bytes: number;
  sha256: string;
  present: boolean;
  shaMatch: boolean;
  serverBytes: number | null;
}

export interface WorkstationInspectedNodeType {
  name: string;
  present: boolean;
}

export interface WorkstationInspectedNodePack {
  name: string;
  repo?: string;
  installed: boolean;
  nodeTypes: WorkstationInspectedNodeType[];
  ok: boolean;
}

export interface WorkstationInspectedModel {
  path: string;
  repo: string;
  sourcePath: string;
  sizeLabel: string;
  present: boolean;
  bytes: number | null;
  downloadable: boolean;
}

export interface WorkstationInspectedTela {
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  running: boolean;
  healthy: boolean;
  port: number;
  modelsDir?: string;
  availableModels: string[];
  agentSupported: boolean;
  error?: string;
}

export interface WorkstationResourceInspection {
  workstationId: string;
  checkedAt: string;
  objectInfoReachable: boolean;
  autodlFsAvailable: boolean | null;
  modelsRealDir?: string;
  workflows: WorkstationInspectedWorkflow[];
  customNodes: WorkstationInspectedNodePack[];
  coreNodes: WorkstationInspectedNodeType[];
  models: WorkstationInspectedModel[];
  tela?: WorkstationInspectedTela;
  summary: {
    workflows: { present: number; total: number };
    customNodes: { present: number; total: number };
    coreNodes: { present: number; total: number };
    models: { present: number; total: number; downloadableMissing: number };
    tela?: { installed: boolean; healthy: boolean; modelCount: number };
    inSync: boolean;
  };
  missing: string[];
}

export interface WorkstationProvisionProgress {
  workstationId: string;
  stage: 'inspect' | 'workflows' | 'nodes' | 'restart' | 'models' | 'tela' | 'done' | 'error';
  message: string;
  scope?: WorkstationProvisionScope;
  current?: number;
  total?: number;
  logLine?: string;
}

export interface WorkstationProvisionSyncResult {
  ok: boolean;
  workstationId: string;
  scopes: WorkstationProvisionScope[];
  workflowsPushed: string[];
  nodesUpdated: boolean;
  restartedComfy: boolean;
  modelsDownloaded: string[];
  modelsSkipped: string[];
  telaInstalled?: boolean;
  telaStarted?: boolean;
  log: string;
  inspection: WorkstationResourceInspection | null;
  message: string;
}

export const PLATFORM_WORKSPACE_SUBDIRS = [
  'config',
  'library',
  'projects',
  'cache',
  'logs',
] as const;

export type PlatformWorkspaceSubdir = (typeof PLATFORM_WORKSPACE_SUBDIRS)[number];

export const PLATFORM_LIBRARY_SUBDIRS = [
  'characters',
  'wardrobe',
  'props',
  'locations',
  'luts',
  'audio',
  'godot_rigs',
  'broll_archive',
  'palettes',
  'skills',
  'references',
] as const;

export type PlatformLibrarySubdir = (typeof PLATFORM_LIBRARY_SUBDIRS)[number];

export interface WorkspaceDirectoryEntry {
  key: PlatformWorkspaceSubdir;
  relPath: string;
  absPath: string;
  exists: boolean;
}

export interface WorkspaceConfigInfo {
  workspaceDir: string;
  defaultWorkspaceDir: string;
  isDefault: boolean;
  configDir: string;
  settingsDbPath: string;
  libraryDir: string;
  libraryDbPath: string;
  projectsDir: string;
  cacheDir: string;
  logsDir: string;
  directories: WorkspaceDirectoryEntry[];
}

export const SetWorkspaceDirInputSchema = z.object({
  workspaceDir: z.string().trim().min(1, '工作目录路径不能为空'),
  migrateSettings: z.boolean().optional().default(true),
});

export type SetWorkspaceDirInput = z.input<typeof SetWorkspaceDirInputSchema>;

export interface SetWorkspaceDirResult {
  config: WorkspaceConfigInfo;
  migratedSettings: boolean;
  reloadedExistingSettings: boolean;
}

export const AgentCliProviderSchema = z.enum(['dsh', 'antigravity', 'codex']);
export type AgentCliProvider = z.infer<typeof AgentCliProviderSchema>;

export const AGENT_CLI_PROVIDERS: readonly AgentCliProvider[] = [
  'dsh',
  'antigravity',
  'codex',
] as const;

export const AgentCliPromptModeSchema = z.enum(['stdin', 'arg']);
export type AgentCliPromptMode = z.infer<typeof AgentCliPromptModeSchema>;

export const AgentCliAuthModeSchema = z.enum(['api_key', 'oauth_login', 'desktop_account']);
export type AgentCliAuthMode = z.infer<typeof AgentCliAuthModeSchema>;

export const AgentCliReasoningEffortSchema = z.enum([
  '',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);
export type AgentCliReasoningEffort = z.infer<typeof AgentCliReasoningEffortSchema>;

export interface AgentCliModelOption {
  id: string;
  label: string;
  /**
   * When a CLI exposes thinking/effort levels as separate model IDs
   * (e.g. `gemini-4-neon-medium`), maps each effort level to its exact CLI model ID.
   */
  effortVariants?: Partial<Record<AgentCliReasoningEffort, string>>;
}

const MODEL_EFFORT_SUFFIX_RE = /-(none|minimal|low|medium|high|xhigh|max)$/i;

export function extractModelIdEffortSuffix(modelId: string): AgentCliReasoningEffort | null {
  const match = modelId.trim().match(MODEL_EFFORT_SUFFIX_RE);
  if (!match) return null;
  return match[1].toLowerCase() as AgentCliReasoningEffort;
}

export interface AgentCliModelsResult {
  agentId: AgentCliProvider;
  models: AgentCliModelOption[];
  source: 'cli' | 'preset';
  message?: string;
}

export const PRESET_AGENT_CLI_MODELS: Record<AgentCliProvider, readonly AgentCliModelOption[]> = {
  dsh: [
    { id: 'deepseek-flash', label: 'DeepSeek Flash' },
    { id: 'deepseek-chat', label: 'DeepSeek Chat' },
    { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner' },
  ],
  antigravity: [],
  codex: [
    { id: 'gpt-5.4', label: 'GPT-5.4' },
    { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
    { id: 'gpt-5.2-codex', label: 'GPT-5.2 Codex' },
    { id: 'gpt-5.1-codex', label: 'GPT-5.1 Codex' },
    { id: 'o3', label: 'o3' },
  ],
};

export const AGENT_CLI_REASONING_EFFORTS: Record<
  AgentCliProvider,
  readonly AgentCliReasoningEffort[]
> = {
  dsh: ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  antigravity: ['', 'none', 'low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
};

export const AgentCliProfileSchema = z.object({
  id: AgentCliProviderSchema,
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  executable: z.string().trim().min(1).max(512),
  args: z.array(z.string().max(1024)).max(32).default([]),
  promptMode: AgentCliPromptModeSchema.default('stdin'),
  authMode: AgentCliAuthModeSchema.default('api_key'),
  authEnvVar: z.string().trim().max(64).default(''),
  defaultModel: z
    .string()
    .trim()
    .max(128)
    .refine((v) => !/[\r\n\0]/.test(v), '模型名称不能包含换行符或控制字符')
    .default(''),
  reasoningEffort: AgentCliReasoningEffortSchema.default(''),
  timeoutSec: z.number().int().min(5).max(1800).default(180),
});

export type AgentCliProfile = z.infer<typeof AgentCliProfileSchema>;

export const DEFAULT_AGENT_CLI_PROFILES: Record<AgentCliProvider, AgentCliProfile> = {
  dsh: {
    id: 'dsh',
    name: 'DeepSeek',
    enabled: true,
    executable: 'dsh',
    args: ['--profile', 'headless', '-'],
    promptMode: 'stdin',
    authMode: 'api_key',
    authEnvVar: 'DEEPSEEK_API_KEY',
    defaultModel: '',
    reasoningEffort: '',
    timeoutSec: 180,
  },
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity',
    enabled: true,
    executable: 'agy',
    args: ['-p', '{{prompt}}'],
    promptMode: 'arg',
    authMode: 'oauth_login',
    authEnvVar: 'GEMINI_API_KEY',
    defaultModel: '',
    reasoningEffort: '',
    timeoutSec: 180,
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    enabled: true,
    executable: 'codex',
    args: ['exec', '-'],
    promptMode: 'stdin',
    authMode: 'api_key',
    authEnvVar: 'OPENAI_API_KEY',
    defaultModel: '',
    reasoningEffort: '',
    timeoutSec: 180,
  },
};

export function createDefaultAgentCliSettings(): AgentCliSettings {
  return {
    defaultAgentId: 'dsh',
    agents: {
      dsh: { ...DEFAULT_AGENT_CLI_PROFILES.dsh, args: [...DEFAULT_AGENT_CLI_PROFILES.dsh.args] },
      antigravity: {
        ...DEFAULT_AGENT_CLI_PROFILES.antigravity,
        args: [...DEFAULT_AGENT_CLI_PROFILES.antigravity.args],
      },
      codex: {
        ...DEFAULT_AGENT_CLI_PROFILES.codex,
        args: [...DEFAULT_AGENT_CLI_PROFILES.codex.args],
      },
    },
  };
}

export const AgentCliSettingsSchema = z.object({
  defaultAgentId: AgentCliProviderSchema.default('dsh'),
  agents: z
    .object({
      dsh: AgentCliProfileSchema.default(DEFAULT_AGENT_CLI_PROFILES.dsh),
      antigravity: AgentCliProfileSchema.default(DEFAULT_AGENT_CLI_PROFILES.antigravity),
      codex: AgentCliProfileSchema.default(DEFAULT_AGENT_CLI_PROFILES.codex),
    })
    .default(DEFAULT_AGENT_CLI_PROFILES),
});

export type AgentCliSettings = z.infer<typeof AgentCliSettingsSchema>;

export const AgentCliSettingsPatchSchema = z.object({
  defaultAgentId: AgentCliProviderSchema.optional(),
  agents: z
    .object({
      dsh: AgentCliProfileSchema.partial().optional(),
      antigravity: AgentCliProfileSchema.partial().optional(),
      codex: AgentCliProfileSchema.partial().optional(),
    })
    .optional(),
});

export type AgentCliSettingsPatch = z.input<typeof AgentCliSettingsPatchSchema>;

export interface AgentCliProbeResult {
  agentId: AgentCliProvider;
  available: boolean;
  resolvedPath: string | null;
  version: string | null;
  latencyMs: number;
  message: string;
  checkedAt: string;
}

export interface AgentCliInstallResult {
  agentId: AgentCliProvider;
  ok: boolean;
  installedPath: string | null;
  version: string | null;
  commandPreview: string;
  stdout: string;
  stderr: string;
  message: string;
}

export interface AgentCliAuthStatus {
  agentId: AgentCliProvider;
  authMode: AgentCliAuthMode;
  authEnvVar: string;
  hasStoredSecret: boolean;
  secretHint: string | null;
  envVarDetected: boolean;
  secureStorageAvailable: boolean;
}

export const SetAgentCliSecretInputSchema = z.object({
  agentId: AgentCliProviderSchema,
  secret: z.string().max(4096),
});

export type SetAgentCliSecretInput = z.input<typeof SetAgentCliSecretInputSchema>;

export const AgentCliReferenceFileSchema = z.object({
  label: z.string().trim().min(1).max(64),
  scope: z.enum(['project', 'global', 'local_file']),
  relPath: z.string().trim().min(1).max(1024).optional(),
  absPath: z.string().trim().min(1).max(1024).optional(),
});

export type AgentCliReferenceFile = z.infer<typeof AgentCliReferenceFileSchema>;

export const AgentCliRunRequestSchema = z.object({
  runId: z.string().trim().min(1).max(128).optional(),
  agentId: AgentCliProviderSchema.optional(),
  prompt: z.string().trim().min(1, '任务指令不能为空').max(64000),
  cwd: z.string().trim().min(1).max(1024).optional(),
  timeoutSec: z.number().int().min(5).max(1800).optional(),
  referenceFiles: z.array(AgentCliReferenceFileSchema).max(9).optional(),
});

export type AgentCliRunRequest = z.input<typeof AgentCliRunRequestSchema>;

export interface AgentCliRunResult {
  runId: string;
  agentId: AgentCliProvider;
  ok: boolean;
  cancelled: boolean;
  timedOut: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  cwd: string;
  commandPreview: string;
  error?: string;
}

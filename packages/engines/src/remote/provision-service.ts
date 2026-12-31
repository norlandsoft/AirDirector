import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  WorkstationInspectedModel,
  WorkstationInspectedNodePack,
  WorkstationInspectedNodeType,
  WorkstationInspectedTela,
  WorkstationInspectedWorkflow,
  WorkstationModelMirror,
  WorkstationProvisionProgress,
  WorkstationProvisionScope,
  WorkstationProvisionSyncResult,
  WorkstationResourceInspection,
} from '@airdirector/shared';
import { AgentClient } from './agent-client.js';
import { ComfyClient } from './comfy-client.js';
import { TelaEngineAdapter } from './tela-adapter.js';

export interface CustomNodePackSpec {
  readonly name: string;
  readonly repo: string;
  readonly nodes: readonly string[];
}

/**
 * Authoritative custom node packs required by the bundled RTX 5090 workflows.
 * Every pack must exist in `custom_nodes/` AND have all listed node types registered in `/object_info`.
 */
export const CUSTOM_NODES: readonly CustomNodePackSpec[] = [
  {
    name: 'ComfyUI-KJNodes',
    repo: 'https://github.com/kijai/ComfyUI-KJNodes',
    nodes: [
      'BlockSparseAttention',
      'MiniMaxLowVRAMAttention',
      'MiniMaxChunkFeedForward',
      'ModelPreviewOverrideKJ',
    ],
  },
  {
    name: 'ComfyUI-VideoHelperSuite',
    repo: 'https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite',
    nodes: ['VHS_VideoCombine'],
  },
  {
    name: 'ComfyUI-Qwen-TTS',
    repo: 'https://github.com/flybirdxx/ComfyUI-Qwen-TTS',
    nodes: ['FB_Qwen3TTSVoiceClone'],
  },
  {
    name: 'ComfyUI-Kandinsky-ImageSR2',
    repo: 'https://github.com/NidAll/ComfyUI-Kandinsky-ImageSR2',
    nodes: ['KandinskyImageSR2Loader', 'KandinskyImageSR2Upscale'],
  },
  {
    name: 'ItsGemTools',
    repo: 'https://github.com/gemBeBetter/ComfyUI-ItsGemTools',
    nodes: ['GemSaveImageAdvanced'],
  },
  {
    name: 'ComfyUI-YCNodes-MiniMax-H3',
    repo: 'https://github.com/yichengup/ComfyUI-YCNodes-MiniMax-H3',
    nodes: ['H3SigmaRefiner'],
  },
  {
    name: 'ComfyUI-H3-Hourglass',
    repo: 'https://github.com/alisson-anjos/ComfyUI-H3-Hourglass',
    nodes: ['MiniMaxH3TokenHourglass'],
  },
  {
    name: 'ComfyUI-VOVR',
    repo: 'https://github.com/slmonker/ComfyUI-VOVR',
    nodes: [
      'VOVRModelLoader',
      'VOVRVisionLoader',
      'VOVREncoderLoader',
      'VOVRDecoderLoader',
      'VOVRResize',
      'VOVREncode',
      'VOVRConditioning',
      'VOVRSampler',
      'VOVRDecode',
    ],
  },
] as const;

/**
 * ComfyUI built-in core nodes required by H3 video & RelayVSR pipelines.
 * Inspected via `/object_info`; never auto-updated via `git pull`.
 */
export const CORE_NODE_TYPES: readonly string[] = [
  'MiniMaxH3ReferenceToVideo',
  'MiniMaxH3LatentContrast',
  'MiniMaxH3LatentSharpen',
  'MiniMaxH3ImageToVideo',
  'SetLatentNoiseMask',
  'ResizeImageMaskNode',
  'RelayVSRConditioning',
  'VSRDecode',
] as const;

export interface BundleWorkflowEntry {
  id: string;
  name: string;
  file: string;
  bytes: number;
  sha256: string;
  api: Record<string, unknown>;
  ui: Record<string, unknown> | null;
}

export interface BundleModelEntry {
  target: string;
  repo: string;
  sourcePath: string;
  size: string;
  downloadable: boolean;
}

export function canonicalJsonSha256(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function resolveComfyBundleDir(extraCandidates: string[] = []): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    ...extraCandidates,
    path.resolve(moduleDir, '../../assets/comfyui-bundle'),
    path.resolve(moduleDir, '../../../assets/comfyui-bundle'),
    path.join('/opt/AirDirector', 'packages', 'engines', 'assets', 'comfyui-bundle'),
  ];
  const found = candidates.find((dir) => fs.existsSync(path.join(dir, 'models.txt')));
  if (!found) {
    throw new Error('Local ComfyUI bundle not found (packages/engines/assets/comfyui-bundle).');
  }
  return found;
}

export function resolveAgentAssetsDir(extraCandidates: string[] = []): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    ...extraCandidates,
    path.resolve(moduleDir, '../../assets/agent'),
    path.resolve(moduleDir, '../../../assets/agent'),
    path.join('/opt/AirDirector', 'packages', 'engines', 'assets', 'agent'),
  ];
  const found = candidates.find((dir) => fs.existsSync(path.join(dir, 'comfy_agent.py')));
  if (!found) {
    throw new Error('Local Agent assets directory not found (packages/engines/assets/agent).');
  }
  return found;
}

export function loadBundleWorkflows(bundleDir: string): BundleWorkflowEntry[] {
  const apiDir = path.join(bundleDir, 'workflows', 'api');
  const uiDir = path.join(bundleDir, 'workflows', 'ui');
  const manifestDir = path.join(bundleDir, 'manifests');
  if (!fs.existsSync(apiDir)) return [];

  const idByWorkflow = new Map<string, string>();
  if (fs.existsSync(manifestDir)) {
    for (const file of fs.readdirSync(manifestDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(manifestDir, file), 'utf8')) as {
          id?: string;
          workflow?: string;
        };
        if (parsed.id && parsed.workflow) {
          idByWorkflow.set(parsed.workflow, parsed.id);
        }
      } catch {
        // Ignore malformed manifest entries; workflow filename prefix fallback applies
      }
    }
  }

  return fs
    .readdirSync(apiDir)
    .filter((file) => file.endsWith('.api.json'))
    .map((file) => {
      const api = JSON.parse(fs.readFileSync(path.join(apiDir, file), 'utf8')) as Record<
        string,
        unknown
      >;
      const name = file.replace(/\.api\.json$/, '');
      const id = idByWorkflow.get(name) ?? name.split('-')[0] ?? name;
      const uiPath = path.join(uiDir, `${name}.json`);
      const ui = fs.existsSync(uiPath)
        ? (JSON.parse(fs.readFileSync(uiPath, 'utf8')) as Record<string, unknown>)
        : null;
      const canonical = JSON.stringify(ui ?? api);
      return {
        id,
        name,
        file: `${name}.json`,
        bytes: Buffer.byteLength(canonical, 'utf8'),
        sha256: crypto.createHash('sha256').update(canonical).digest('hex'),
        api,
        ui,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function loadBundleModels(bundleDir: string): BundleModelEntry[] {
  const manifestPath = path.join(bundleDir, 'models.txt');
  if (!fs.existsSync(manifestPath)) return [];
  return fs
    .readFileSync(manifestPath, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const [target = '', repo = '-', sourcePath = '', size = ''] = line.split('|');
      const cleanTarget = target.trim();
      const cleanRepo = repo.trim();
      const cleanSource = sourcePath.trim();
      const hasRepo = cleanRepo.length > 0 && cleanRepo !== '-';
      return {
        target: cleanTarget,
        repo: hasRepo ? cleanRepo : '-',
        sourcePath: hasRepo ? cleanSource : '',
        size: size.trim(),
        downloadable: hasRepo && cleanSource.length > 0 && cleanSource !== '-',
      };
    })
    .filter((entry) => entry.target.length > 0);
}

export function assertSafeModelRelPath(relPath: string): string {
  const trimmed = relPath.trim();
  if (!trimmed) {
    throw new Error('Model relative path cannot be empty.');
  }
  if (/[\u0000-\u001f]/.test(trimmed) || trimmed.startsWith('/') || trimmed.includes('\\')) {
    throw new Error(`Invalid model relative path: ${relPath}`);
  }
  const parts = trimmed.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new Error(`Path traversal detected in model path: ${relPath}`);
  }
  return trimmed;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildInstallCustomNodesCommand(bundleDir: string): string {
  const scriptPath = path.join(bundleDir, 'custom-nodes.sh');
  if (!fs.existsSync(scriptPath)) {
    throw new Error('Bundle is missing custom-nodes.sh.');
  }
  const script = fs.readFileSync(scriptPath, 'utf8');
  const b64 = Buffer.from(script, 'utf8').toString('base64');
  return [
    'set -e',
    'TMP_SCRIPT="/tmp/ad-custom-nodes.sh"',
    `printf '%s' '${b64}' | base64 -d > "$TMP_SCRIPT"`,
    'chmod +x "$TMP_SCRIPT"',
    'bash "$TMP_SCRIPT" "$(pwd)"',
    'rm -f "$TMP_SCRIPT"',
  ].join('\n');
}

export function buildInstallTelaCommand(agentDir: string): string {
  const scriptPath = path.join(agentDir, 'install_tela.sh');
  if (!fs.existsSync(scriptPath)) {
    throw new Error('Agent assets missing install_tela.sh.');
  }
  const script = fs.readFileSync(scriptPath, 'utf8');
  const b64 = Buffer.from(script, 'utf8').toString('base64');
  return [
    'set -euo pipefail',
    'TMP_SCRIPT="/tmp/ad-install-tela.sh"',
    `printf '%s' '${b64}' | base64 -d > "$TMP_SCRIPT"`,
    'chmod +x "$TMP_SCRIPT"',
    'bash "$TMP_SCRIPT"',
    'rm -f "$TMP_SCRIPT"',
  ].join('\n');
}

/**
 * Downloads a GitHub repository archive tarball locally (trying `main`, then `master`)
 * so the desktop host can push missing custom nodes to remote servers via Agent when
 * remote GitHub cloning fails or stalls.
 */
export async function downloadGitHubRepoTarball(
  repoUrl: string,
  timeoutMs = 120_000
): Promise<Buffer> {
  const cleanRepo = repoUrl.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  const candidates = [
    `${cleanRepo}/archive/refs/heads/main.tar.gz`,
    `${cleanRepo}/archive/refs/heads/master.tar.gz`,
  ];
  let lastErr = 'unknown error';
  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!res.ok) {
        lastErr = `HTTP ${res.status} (${url})`;
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      // Validate gzip magic bytes (0x1f 0x8b)
      if (buf.length < 32 || buf[0] !== 0x1f || buf[1] !== 0x8b) {
        lastErr = `invalid gzip payload (${buf.length} bytes from ${url})`;
        continue;
      }
      return buf;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`本机下载自定义节点归档失败 (${cleanRepo}): ${lastErr}`);
}

/**
 * Uploads a locally downloaded tarball via Agent `/api/files/upload` and extracts it into
 * `custom_nodes/<pack.name>`, killing any stale git clone process targeting the same directory.
 */
export async function deployCustomNodeViaAgent(
  pack: CustomNodePackSpec,
  agentClient: AgentClient,
  options?: {
    tarballBuffer?: Buffer;
    onLine?: (line: string) => void;
  }
): Promise<void> {
  if (!/^[A-Za-z0-9._-]+$/.test(pack.name)) {
    throw new Error(`Invalid custom node pack name: ${pack.name}`);
  }
  options?.onLine?.(`[local-fallback] 本机下载 ${pack.name} (${pack.repo})...`);
  const tarball = options?.tarballBuffer ?? (await downloadGitHubRepoTarball(pack.repo));
  const sha256 = crypto.createHash('sha256').update(tarball).digest('hex');
  const remoteTarRel = `custom_nodes/.${pack.name}.tar.gz`;

  options?.onLine?.(
    `[local-fallback] 通过 Agent 上传 ${pack.name} (${(tarball.byteLength / 1024 / 1024).toFixed(2)} MB)...`
  );
  await agentClient.uploadFile(remoteTarRel, tarball, { overwrite: true, sha256 });

  const targetDir = `custom_nodes/${pack.name}`;
  const extractCmd = [
    'set -euo pipefail',
    `DIR="$(pwd)/${targetDir}"`,
    `TAR="$(pwd)/${remoteTarRel}"`,
    `pkill -9 -f "git .*clone.*$DIR" 2>/dev/null || true`,
    'rm -rf "$DIR"',
    'mkdir -p "$DIR"',
    'tar -xzf "$TAR" -C "$DIR" --strip-components=1',
    'rm -f "$TAR"',
    'PY="python3"',
    'if [ -f /root/miniconda3/etc/profile.d/conda.sh ]; then . /root/miniconda3/etc/profile.d/conda.sh; conda activate comfyui >/dev/null 2>&1 || conda activate base >/dev/null 2>&1 || true; fi',
    'command -v python3 >/dev/null 2>&1 && PY=python3',
    'if [ -f "$DIR/requirements.txt" ]; then "$PY" -m pip install -q -i https://pypi.tuna.tsinghua.edu.cn/simple -r "$DIR/requirements.txt" 2>/dev/null || "$PY" -m pip install -q -r "$DIR/requirements.txt" || true; fi',
    `echo "[local-fallback] deployed: ${pack.name}"`,
  ].join('\n');

  const execRes = await agentClient.execStream(extractCmd, {
    timeoutSec: 300,
    onLine: options?.onLine,
  });
  if (execRes.code !== 0) {
    throw new Error(`通过 Agent 解压部署 ${pack.name} 失败（退出码 ${execRes.code}）`);
  }
}

function encodeUrlPath(filePath: string): string {
  return filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Builds a domestic resume-capable download command for a single model entry.
 * Unsets academic proxy env vars per ENGINE_DESIGN.md §3.2 so ModelScope / hf-mirror
 * downloads bypass proxy bottlenecks, and atomically renames `.part` on completion.
 */
export function buildModelDownloadCommand(
  entry: BundleModelEntry,
  mirror: WorkstationModelMirror = 'hf-mirror'
): string {
  if (!entry.downloadable) {
    throw new Error(`Model is not auto-downloadable: ${entry.target}`);
  }
  const safeTarget = assertSafeModelRelPath(entry.target);
  const encodedSource = encodeUrlPath(entry.sourcePath);
  const hfMirrorUrl = `https://hf-mirror.com/${entry.repo}/resolve/main/${encodedSource}`;
  const modelScopeUrl = `https://modelscope.cn/models/${entry.repo}/resolve/master/${encodedSource}`;
  const urls =
    mirror === 'modelscope' ? [modelScopeUrl, hfMirrorUrl] : [hfMirrorUrl, modelScopeUrl];

  const relDest = `models/${safeTarget}`;
  const relPart = `${relDest}.part`;

  return [
    'set -euo pipefail',
    'unset http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY',
    `DEST=${shellQuote(relDest)}`,
    `PART=${shellQuote(relPart)}`,
    'if [ -f "$DEST" ] && [ -s "$DEST" ]; then echo "[skip] already exists: $DEST"; exit 0; fi',
    'mkdir -p "$(dirname "$DEST")"',
    'ok=0',
    `for URL in ${urls.map(shellQuote).join(' ')}; do`,
    '  echo "[download] $DEST <- $URL"',
    '  if command -v curl >/dev/null 2>&1; then',
    '    if curl -fL --retry 3 --retry-delay 3 --connect-timeout 20 --speed-time 25 --speed-limit 204800 -C - -o "$PART" "$URL"; then ok=1; break; fi',
    '  elif command -v wget >/dev/null 2>&1; then',
    '    if wget -c --tries=3 --timeout=25 -O "$PART" "$URL"; then ok=1; break; fi',
    '  else',
    '    echo "[error] neither curl nor wget is available"; exit 1',
    '  fi',
    '  echo "[warn] source failed, trying next mirror..."',
    'done',
    'if [ "$ok" != "1" ]; then echo "[error] all mirrors failed for $DEST"; exit 1; fi',
    'mv -f "$PART" "$DEST"',
    'echo "[done] $DEST"',
  ].join('\n');
}

export interface InspectWorkstationResourcesOptions {
  workstationId: string;
  agentClient: AgentClient;
  comfyClient: ComfyClient;
  telaAdapter?: TelaEngineAdapter;
  bundleDir?: string;
}

/**
 * 4+1-dimensional resource inspection against the live remote workstation:
 * 1. Workflows (canonical JSON SHA-256 comparison against `user/default/workflows/<name>.json`)
 * 2. Custom node packs (`custom_nodes/` presence + ComfyUI `/object_info` registration)
 * 3. ComfyUI core H3 nodes (`/object_info` registration; never auto-updated)
 * 4. Models & storage health (`models.txt` stat + `/root/autodl-fs` availability)
 * 5. Tela bare-metal inference engine (`tela serve` status, binary, and available `/v1/models`)
 */
export async function inspectWorkstationResources(
  options: InspectWorkstationResourcesOptions
): Promise<WorkstationResourceInspection> {
  const bundleDir = options.bundleDir ?? resolveComfyBundleDir();
  const localWorkflows = loadBundleWorkflows(bundleDir);
  const localModels = loadBundleModels(bundleDir);

  const [remoteWorkflowRes, remoteNodesRes, objectInfoKeys, modelsMeta, modelStats, telaStatus] =
    await Promise.all([
      options.agentClient.listWorkflows(),
      options.agentClient.listNodes(),
      options.comfyClient.getObjectInfoKeys(15000),
      options.agentClient.listModels().catch(() => null),
      Promise.all(
        localModels.map(async (model): Promise<WorkstationInspectedModel> => {
          try {
            const safeTarget = assertSafeModelRelPath(model.target);
            const stat = await options.agentClient.statFile(`models/${safeTarget}`);
            const present = stat.exists === true && stat.type === 'file';
            return {
              path: model.target,
              repo: model.repo,
              sourcePath: model.sourcePath,
              sizeLabel: model.size,
              present,
              bytes: present ? (stat.size ?? null) : null,
              downloadable: model.downloadable,
            };
          } catch {
            return {
              path: model.target,
              repo: model.repo,
              sourcePath: model.sourcePath,
              sizeLabel: model.size,
              present: false,
              bytes: null,
              downloadable: model.downloadable,
            };
          }
        })
      ),
      options.agentClient.getTelaStatus().catch(() => null),
    ]);

  let tela: WorkstationInspectedTela | undefined;
  if (telaStatus && telaStatus.supported) {
    let availableModels: string[] = [];
    if (telaStatus.healthy && options.telaAdapter) {
      try {
        const cards = await options.telaAdapter.listModels();
        availableModels = cards.map((c) => c.id);
      } catch {
        // Non-fatal: models list can still be queried once Tela finishes loading
      }
    }
    tela = {
      installed: telaStatus.installed,
      binaryPath: telaStatus.binaryPath,
      version: telaStatus.version,
      running: telaStatus.running,
      healthy: telaStatus.healthy,
      port: telaStatus.port,
      modelsDir: telaStatus.modelsDir,
      availableModels,
      agentSupported: true,
    };
  } else if (options.telaAdapter) {
    const probe = await options.telaAdapter.probeStandalone().catch(() => null);
    let availableModels: string[] = [];
    if (probe?.reachable) {
      try {
        const cards = await options.telaAdapter.listModels();
        availableModels = cards.map((c) => c.id);
      } catch {
        // ignore
      }
    }
    tela = {
      installed: Boolean(probe?.reachable),
      binaryPath: null,
      version: null,
      running: Boolean(probe?.reachable),
      healthy: Boolean(probe?.reachable),
      port: 6009,
      availableModels,
      agentSupported: false,
      error: probe?.reachable ? undefined : '远端 Agent 尚未升级至支持 Tela 托管的版本，可先点击「在线升级 Agent」',
    };
  }

  const remoteWorkflowItems = remoteWorkflowRes.items;
  const workflows: WorkstationInspectedWorkflow[] = await Promise.all(
    localWorkflows.map(async (wf): Promise<WorkstationInspectedWorkflow> => {
      const remote = remoteWorkflowItems.find(
        (item) => item.name === wf.name || item.file === wf.file
      );
      const serverJson = remote ? await options.agentClient.getWorkflow(wf.name) : null;
      const shaMatch = Boolean(serverJson && canonicalJsonSha256(serverJson) === wf.sha256);
      return {
        id: wf.id,
        name: wf.name,
        file: wf.file,
        relPath: `user/default/workflows/${wf.file}`,
        bytes: wf.bytes,
        sha256: wf.sha256,
        present: Boolean(remote) && shaMatch,
        shaMatch,
        serverBytes: remote?.bytes ?? null,
      };
    })
  );

  const installedPackNames = new Set(remoteNodesRes.items.map((item) => item.name));
  const objectKeys = objectInfoKeys ?? new Set<string>();

  const customNodes: WorkstationInspectedNodePack[] = CUSTOM_NODES.map((pack) => {
    const installed = installedPackNames.has(pack.name);
    const nodeTypes: WorkstationInspectedNodeType[] = pack.nodes.map((nodeType) => ({
      name: nodeType,
      present: objectKeys.has(nodeType),
    }));
    const ok = installed && nodeTypes.every((nt) => nt.present);
    return {
      name: pack.name,
      repo: pack.repo,
      installed,
      nodeTypes,
      ok,
    };
  });

  const coreNodes: WorkstationInspectedNodeType[] = CORE_NODE_TYPES.map((nodeType) => ({
    name: nodeType,
    present: objectKeys.has(nodeType),
  }));

  const missing: string[] = [];
  for (const wf of workflows) {
    if (!wf.present) {
      missing.push(`工作流 ${wf.name}（缺失或版本不一致）`);
    }
  }
  for (const pack of customNodes) {
    if (!pack.installed) {
      missing.push(`自定义节点包 ${pack.name}（未安装）`);
    } else if (!pack.ok) {
      const missingTypes = pack.nodeTypes.filter((t) => !t.present).map((t) => t.name);
      missing.push(`自定义节点包 ${pack.name}（缺少已加载节点：${missingTypes.join(', ')}）`);
    }
  }
  for (const core of coreNodes) {
    if (!core.present) {
      missing.push(`ComfyUI 核心节点 ${core.name}（请升级 ComfyUI）`);
    }
  }
  for (const model of modelStats) {
    if (!model.present) {
      missing.push(`模型 ${model.path}`);
    }
  }

  const workflowsPresent = workflows.filter((w) => w.present).length;
  const customNodesPresent = customNodes.filter((n) => n.ok).length;
  const coreNodesPresent = coreNodes.filter((c) => c.present).length;
  const modelsPresent = modelStats.filter((m) => m.present).length;
  const downloadableMissing = modelStats.filter((m) => !m.present && m.downloadable).length;

  const autodlFsAvailable =
    typeof modelsMeta?.storage?.autodlFsAvailable === 'boolean'
      ? modelsMeta.storage.autodlFsAvailable
      : null;

  return {
    workstationId: options.workstationId,
    checkedAt: new Date().toISOString(),
    objectInfoReachable: objectInfoKeys !== null,
    autodlFsAvailable,
    modelsRealDir: typeof modelsMeta?.realDir === 'string' ? modelsMeta.realDir : undefined,
    workflows,
    customNodes,
    coreNodes,
    models: modelStats,
    ...(tela ? { tela } : {}),
    summary: {
      workflows: { present: workflowsPresent, total: workflows.length },
      customNodes: { present: customNodesPresent, total: customNodes.length },
      coreNodes: { present: coreNodesPresent, total: coreNodes.length },
      models: {
        present: modelsPresent,
        total: modelStats.length,
        downloadableMissing,
      },
      ...(tela
        ? {
            tela: {
              installed: tela.installed,
              healthy: tela.healthy,
              modelCount: tela.availableModels.length,
            },
          }
        : {}),
      inSync: missing.length === 0,
    },
    missing,
  };
}

export interface SyncWorkstationResourcesOptions {
  workstationId: string;
  agentClient: AgentClient;
  comfyClient: ComfyClient;
  telaAdapter?: TelaEngineAdapter;
  scopes: WorkstationProvisionScope[];
  restartOnNodes?: boolean;
  modelMirror?: WorkstationModelMirror;
  bundleDir?: string;
  agentDir?: string;
  onProgress?: (progress: WorkstationProvisionProgress) => void;
}

/**
 * Idempotent alignment of selected resource scopes (`workflows`, `nodes`, `models`):
 * - `workflows`: pushes UI-format workflows and verifies canonical SHA-256 readback;
 *   never deletes user-created custom workflows.
 * - `nodes`: runs `custom-nodes.sh` via `/api/exec` and restarts ComfyUI when requested.
 * - `models`: downloads missing downloadable models from `models.txt` via domestic mirrors.
 */
export async function syncWorkstationResources(
  options: SyncWorkstationResourcesOptions
): Promise<WorkstationProvisionSyncResult> {
  const bundleDir = options.bundleDir ?? resolveComfyBundleDir();
  const scopes = [...new Set(options.scopes)];
  const logLines: string[] = [];
  const pushLog = (
    stage: WorkstationProvisionProgress['stage'],
    message: string,
    extra?: Partial<WorkstationProvisionProgress>
  ): void => {
    if (extra?.logLine) {
      logLines.push(extra.logLine);
    } else {
      logLines.push(message);
    }
    options.onProgress?.({
      workstationId: options.workstationId,
      stage,
      message,
      ...extra,
    });
  };

  const workflowsPushed: string[] = [];
  let nodesUpdated = false;
  let restartedComfy = false;
  const modelsDownloaded: string[] = [];
  const modelsSkipped: string[] = [];
  let telaInstalled = false;
  let telaStarted = false;

  try {
    if (scopes.includes('workflows')) {
      const localWorkflows = loadBundleWorkflows(bundleDir);
      pushLog('workflows', `开始同步 ${localWorkflows.length} 个平台工作流...`, {
        scope: 'workflows',
        current: 0,
        total: localWorkflows.length,
      });

      for (let i = 0; i < localWorkflows.length; i++) {
        const wf = localWorkflows[i];
        const payload = wf.ui ?? wf.api;
        await options.agentClient.saveWorkflow(wf.name, payload);
        const readBack = await options.agentClient.getWorkflow(wf.name);
        if (!readBack || canonicalJsonSha256(readBack) !== wf.sha256) {
          throw new Error(`工作流写入后 SHA-256 校验失败：${wf.name}`);
        }
        workflowsPushed.push(wf.name);
        pushLog('workflows', `已同步并校验工作流 (${i + 1}/${localWorkflows.length})：${wf.name}`, {
          scope: 'workflows',
          current: i + 1,
          total: localWorkflows.length,
          logLine: `[workflow] synced & verified: ${wf.file}`,
        });
      }
    }

    if (scopes.includes('nodes')) {
      pushLog('nodes', '正在执行自定义节点安装/更新脚本 (custom-nodes.sh)...', {
        scope: 'nodes',
      });
      const cmd = buildInstallCustomNodesCommand(bundleDir);
      const execRes = await options.agentClient.execStream(cmd, {
        timeoutSec: 900,
        onLine: (line) => {
          logLines.push(line);
          options.onProgress?.({
            workstationId: options.workstationId,
            stage: 'nodes',
            scope: 'nodes',
            message: line.slice(0, 120),
            logLine: line,
          });
        },
      });
      if (execRes.code !== 0) {
        throw new Error(`custom-nodes.sh 执行失败（退出码 ${execRes.code}）`);
      }

      // Verify all required custom node packs exist after remote script; for any still-missing
      // pack (e.g. remote GitHub block or stalled clone), fall back to local download + Agent upload.
      const postNodesRes = await options.agentClient.listNodes().catch(() => null);
      if (postNodesRes) {
        const installedSet = new Set(postNodesRes.items.map((item) => item.name));
        const missingPacks = CUSTOM_NODES.filter((pack) => !installedSet.has(pack.name));
        for (const pack of missingPacks) {
          pushLog(
            'nodes',
            `远端未检出 ${pack.name}，自动切换为本机下载并通过 Agent 部署...`,
            { scope: 'nodes' }
          );
          await deployCustomNodeViaAgent(pack, options.agentClient, {
            onLine: (line) => {
              logLines.push(line);
              options.onProgress?.({
                workstationId: options.workstationId,
                stage: 'nodes',
                scope: 'nodes',
                message: line.slice(0, 120),
                logLine: line,
              });
            },
          });
        }
      }

      nodesUpdated = true;
      pushLog('nodes', `自定义节点安装/更新完成（耗时 ${Math.round(execRes.durationMs / 1000)}s）`, {
        scope: 'nodes',
      });

      if (options.restartOnNodes !== false) {
        pushLog('restart', '正在重启 ComfyUI 以加载新节点...', { scope: 'nodes' });
        restartedComfy = await options.agentClient.restartService();
        pushLog(
          'restart',
          restartedComfy
            ? 'ComfyUI 重启完成，准备重新巡检...'
            : 'ComfyUI 重启指令返回异常，请查看服务日志'
        );
      }
    }

    if (scopes.includes('models')) {
      const mirror: WorkstationModelMirror = options.modelMirror ?? 'hf-mirror';
      const localModels = loadBundleModels(bundleDir);
      const preInspect = await inspectWorkstationResources({
        workstationId: options.workstationId,
        agentClient: options.agentClient,
        comfyClient: options.comfyClient,
        bundleDir,
      });

      const missingPaths = new Set(
        preInspect.models.filter((m) => !m.present).map((m) => m.path)
      );
      const missingEntries = localModels.filter((m) => missingPaths.has(m.target));
      const downloadable = missingEntries.filter((m) => m.downloadable);
      const manualOnly = missingEntries.filter((m) => !m.downloadable);

      for (const m of manualOnly) {
        modelsSkipped.push(m.target);
        pushLog('models', `跳过需手动放置的模型：${m.target}`, {
          scope: 'models',
          logLine: `[model] manual-only (skipped): ${m.target}`,
        });
      }

      pushLog(
        'models',
        `发现 ${downloadable.length} 个可自动补齐的缺失模型（镜像源：${mirror}）`,
        {
          scope: 'models',
          current: 0,
          total: downloadable.length,
        }
      );

      for (let i = 0; i < downloadable.length; i++) {
        const entry = downloadable[i];
        pushLog(
          'models',
          `正在下载模型 (${i + 1}/${downloadable.length})：${entry.target} (${entry.size || '未知大小'})`,
          {
            scope: 'models',
            current: i + 1,
            total: downloadable.length,
          }
        );
        const cmd = buildModelDownloadCommand(entry, mirror);
        const execRes = await options.agentClient.execStream(cmd, {
          timeoutSec: 3600,
          onLine: (line) => {
            logLines.push(line);
            options.onProgress?.({
              workstationId: options.workstationId,
              stage: 'models',
              scope: 'models',
              current: i + 1,
              total: downloadable.length,
              message: line.slice(0, 120),
              logLine: line,
            });
          },
        });
        if (execRes.code !== 0) {
          throw new Error(`模型下载失败：${entry.target}（退出码 ${execRes.code}）`);
        }
        modelsDownloaded.push(entry.target);
      }
    }

    if (scopes.includes('tela')) {
      const agentDir = options.agentDir ?? resolveAgentAssetsDir();
      pushLog('tela', '正在停止旧版 Tela 进程（如有）并安装最新版 Tela (latest)...', {
        scope: 'tela',
      });
      await options.agentClient.stopTela().catch(() => false);
      const installCmd = buildInstallTelaCommand(agentDir);
      const execRes = await options.agentClient.execStream(installCmd, {
        timeoutSec: 900,
        onLine: (line) => {
          logLines.push(line);
          options.onProgress?.({
            workstationId: options.workstationId,
            stage: 'tela',
            scope: 'tela',
            message: line.slice(0, 120),
            logLine: line,
          });
        },
      });
      if (execRes.code !== 0) {
        throw new Error(`Tela 安装脚本执行失败（退出码 ${execRes.code}）`);
      }
      telaInstalled = true;
      pushLog('tela', 'Tela 二进制已就绪，正在拉起 tela serve (127.0.0.1:6009)...', {
        scope: 'tela',
      });

      const startRes = await options.agentClient.startTela();
      if (startRes.ok) {
        telaStarted = true;
        pushLog('tela', startRes.message, { scope: 'tela' });
      } else if (!startRes.supported) {
        throw new Error(
          'Tela 二进制已安装完成，但远端 Agent 尚未升级至支持 Tela 托管的版本；请点击工作站「在线升级 Agent」后再点击启动 Tela。'
        );
      } else {
        throw new Error(`Tela 服务启动失败：${startRes.message}`);
      }
    }

    pushLog('inspect', '正在执行最终资源巡检...');
    const finalInspection = await inspectWorkstationResources({
      workstationId: options.workstationId,
      agentClient: options.agentClient,
      comfyClient: options.comfyClient,
      telaAdapter: options.telaAdapter,
      bundleDir,
    });

    const summaryParts: string[] = [];
    if (workflowsPushed.length > 0) summaryParts.push(`工作流 ${workflowsPushed.length} 个`);
    if (nodesUpdated) summaryParts.push(restartedComfy ? '自定义节点已更新并重启' : '自定义节点已更新');
    if (modelsDownloaded.length > 0) summaryParts.push(`下载模型 ${modelsDownloaded.length} 个`);
    if (modelsSkipped.length > 0) summaryParts.push(`跳过手动模型 ${modelsSkipped.length} 个`);
    if (telaInstalled) summaryParts.push(telaStarted ? 'Tela 已部署并启动' : 'Tela 已部署');

    const message =
      summaryParts.length > 0 ? `对齐完成：${summaryParts.join(' · ')}` : '资源已对齐，无需变更';

    pushLog('done', message);

    return {
      ok: true,
      workstationId: options.workstationId,
      scopes,
      workflowsPushed,
      nodesUpdated,
      restartedComfy,
      modelsDownloaded,
      modelsSkipped,
      telaInstalled,
      telaStarted,
      log: logLines.join('\n'),
      inspection: finalInspection,
      message,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    pushLog('error', errMsg);
    return {
      ok: false,
      workstationId: options.workstationId,
      scopes,
      workflowsPushed,
      nodesUpdated,
      restartedComfy,
      modelsDownloaded,
      modelsSkipped,
      telaInstalled,
      telaStarted,
      log: logLines.join('\n'),
      inspection: null,
      message: errMsg,
    };
  }
}

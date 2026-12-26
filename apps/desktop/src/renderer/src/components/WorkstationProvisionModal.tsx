import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  HardDrive,
  Loader2,
  RefreshCw,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  WorkstationModelMirror,
  WorkstationProvisionProgress,
  WorkstationProvisionScope,
  WorkstationRecord,
  WorkstationResourceInspection,
} from '@airdirector/shared';
import { ModalDialog } from './ModalDialog';
import { SelectMenu } from './SelectMenu';

type DetailTab = 'workflows' | 'customNodes' | 'coreNodes' | 'models' | 'tela';

interface WorkstationProvisionModalProps {
  workstation: WorkstationRecord | null;
  onClose: () => void;
  zh: boolean;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes < 0) return '-';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function WorkstationProvisionModal({
  workstation,
  onClose,
  zh,
}: WorkstationProvisionModalProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<DetailTab>('workflows');
  const [inspecting, setInspecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [inspection, setInspection] = useState<WorkstationResourceInspection | null>(null);
  const [mirror, setMirror] = useState<WorkstationModelMirror>('hf-mirror');
  const [statusBanner, setStatusBanner] = useState<{
    type: 'ok' | 'err' | 'info';
    text: string;
  } | null>(null);
  const [liveStage, setLiveStage] = useState<string>('');
  const [logs, setLogs] = useState<string[]>([]);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const runInspect = useCallback(async (wsId: string) => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setInspecting(true);
    setStatusBanner(null);
    try {
      const result = await bridge.inspectWorkstationResources(wsId);
      setInspection(result);
    } catch (err) {
      setStatusBanner({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setInspecting(false);
    }
  }, []);

  useEffect(() => {
    if (!workstation) {
      setInspection(null);
      setLogs([]);
      setLiveStage('');
      setStatusBanner(null);
      return;
    }
    setActiveTab('workflows');
    setLogs([]);
    setLiveStage('');
    void runInspect(workstation.id);
  }, [workstation, runInspect]);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!workstation || !bridge) return;
    const unsubscribe = bridge.onWorkstationProvisionProgress(
      (progress: WorkstationProvisionProgress) => {
        if (progress.workstationId !== workstation.id) return;
        setLiveStage(progress.message);
        const line = progress.logLine ?? progress.message;
        if (line) {
          setLogs((prev) => {
            const next = [...prev, line];
            return next.length > 800 ? next.slice(next.length - 800) : next;
          });
        }
      }
    );
    return unsubscribe;
  }, [workstation]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs.length]);

  const handleSync = async (scopes: WorkstationProvisionScope[]): Promise<void> => {
    const bridge = window.airDirector;
    if (!workstation || !bridge || syncing) return;
    setSyncing(true);
    setStatusBanner({
      type: 'info',
      text: zh ? '正在执行远端资源对齐，请勿关闭窗口...' : 'Syncing remote resources...',
    });
    setLogs([]);
    setLiveStage('');
    try {
      const res = await bridge.syncWorkstationResources(workstation.id, {
        scopes,
        restartOnNodes: scopes.includes('nodes'),
        modelMirror: mirror,
      });
      if (res.inspection) {
        setInspection(res.inspection);
      }
      if (res.log && logs.length === 0) {
        setLogs(res.log.split('\n'));
      }
      setStatusBanner({
        type: res.ok ? 'ok' : 'err',
        text: res.message,
      });
    } catch (err) {
      setStatusBanner({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncing(false);
    }
  };

  const summary = inspection?.summary;
  const busy = inspecting || syncing;

  return (
    <ModalDialog
      open={Boolean(workstation)}
      onClose={() => {
        if (!syncing) onClose();
      }}
      closeLabel={zh ? '关闭' : 'Close'}
      zIndexClass="z-[60]"
      panelClassName="flex h-[min(680px,88vh)] max-w-4xl flex-col"
      bodyClassName="flex flex-1 min-h-0 flex-col gap-3 p-4 overflow-hidden"
      title={
        <div className="flex items-center gap-2 min-w-0">
          <Wrench className="h-4 w-4 shrink-0 text-blue-400" />
          <span className="truncate text-xs font-semibold text-slate-100">
            {workstation
              ? zh
                ? `${workstation.name} · 资源巡检与一键对齐`
                : `${workstation.name} · Resource Inspection & Sync`
              : ''}
          </span>
          {summary && (
            <span
              className={`mono rounded border px-1.5 py-0.5 text-[10px] ${
                summary.inSync
                  ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
              }`}
            >
              {summary.inSync
                ? zh
                  ? '已全量对齐'
                  : 'In Sync'
                : zh
                  ? `缺失 ${inspection.missing.length} 项`
                  : `${inspection.missing.length} Missing`}
            </span>
          )}
        </div>
      }
    >
      {/* Top 4+1 dimensional summary cards */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <button
          type="button"
          onClick={() => setActiveTab('workflows')}
          className={`rounded-lg border p-2.5 text-left transition ${
            activeTab === 'workflows'
              ? 'border-blue-500/60 bg-blue-500/10'
              : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1">
              <FileCode2 className="h-3.5 w-3.5 text-blue-400" />
              {zh ? '工作流' : 'Workflows'}
            </span>
            {summary &&
              (summary.workflows.present === summary.workflows.total ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              ))}
          </div>
          <div className="mono mt-1 text-sm font-semibold text-slate-100">
            {summary ? `${summary.workflows.present} / ${summary.workflows.total}` : '--'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('customNodes')}
          className={`rounded-lg border p-2.5 text-left transition ${
            activeTab === 'customNodes'
              ? 'border-blue-500/60 bg-blue-500/10'
              : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1">
              <Boxes className="h-3.5 w-3.5 text-violet-400" />
              {zh ? '自定义节点' : 'Custom Nodes'}
            </span>
            {summary &&
              (summary.customNodes.present === summary.customNodes.total ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-red-400" />
              ))}
          </div>
          <div className="mono mt-1 text-sm font-semibold text-slate-100">
            {summary ? `${summary.customNodes.present} / ${summary.customNodes.total}` : '--'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('coreNodes')}
          className={`rounded-lg border p-2.5 text-left transition ${
            activeTab === 'coreNodes'
              ? 'border-blue-500/60 bg-blue-500/10'
              : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1">
              <Cpu className="h-3.5 w-3.5 text-cyan-400" />
              {zh ? 'ComfyUI 核心' : 'Core Nodes'}
            </span>
            {summary &&
              (summary.coreNodes.present === summary.coreNodes.total ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-red-400" />
              ))}
          </div>
          <div className="mono mt-1 text-sm font-semibold text-slate-100">
            {summary ? `${summary.coreNodes.present} / ${summary.coreNodes.total}` : '--'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('models')}
          className={`rounded-lg border p-2.5 text-left transition ${
            activeTab === 'models'
              ? 'border-blue-500/60 bg-blue-500/10'
              : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1">
              <HardDrive className="h-3.5 w-3.5 text-amber-400" />
              {zh ? '模型权重' : 'Models'}
            </span>
            {summary &&
              (summary.models.present === summary.models.total ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              ))}
          </div>
          <div className="mono mt-1 text-sm font-semibold text-slate-100">
            {summary ? `${summary.models.present} / ${summary.models.total}` : '--'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('tela')}
          className={`rounded-lg border p-2.5 text-left transition ${
            activeTab === 'tela'
              ? 'border-emerald-500/60 bg-emerald-500/10'
              : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1">
              <Zap className="h-3.5 w-3.5 text-emerald-400" />
              {zh ? 'Tela 引擎' : 'Tela Engine'}
            </span>
            {inspection?.tela &&
              (inspection.tela.healthy ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : inspection.tela.installed ? (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-slate-500" />
              ))}
          </div>
          <div className="mono mt-1 text-sm font-semibold text-slate-100">
            {inspection?.tela
              ? inspection.tela.healthy
                ? zh
                  ? '在线'
                  : 'Online'
                : inspection.tela.installed
                  ? zh
                    ? '未启动'
                    : 'Stopped'
                  : zh
                    ? '未安装'
                    : 'Not Installed'
              : '--'}
          </div>
        </button>
      </div>

      {/* Action toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy || !workstation}
            onClick={() => workstation && void runInspect(workstation.id)}
            className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38] disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${inspecting ? 'animate-spin' : ''}`} />
            <span>{zh ? '重新巡检' : 'Re-inspect'}</span>
          </button>

          <button
            type="button"
            disabled={busy || !workstation}
            onClick={() => void handleSync(['workflows', 'nodes'])}
            className="flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {syncing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wrench className="h-3 w-3" />}
            <span>{zh ? '一键对齐工作流 + 节点' : 'Sync Workflows & Nodes'}</span>
          </button>

          <button
            type="button"
            disabled={busy || !workstation}
            onClick={() => void handleSync(['workflows'])}
            className="rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38] disabled:opacity-50"
          >
            {zh ? '仅同步工作流' : 'Workflows Only'}
          </button>

          <button
            type="button"
            disabled={busy || !workstation}
            onClick={() => void handleSync(['nodes'])}
            className="rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38] disabled:opacity-50"
          >
            {zh ? '仅更新节点并重启' : 'Nodes & Restart'}
          </button>

          <button
            type="button"
            disabled={busy || !workstation}
            onClick={() => void handleSync(['tela'])}
            className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
          >
            <Zap className="h-3 w-3" />
            <span>{zh ? '部署并启动 Tela' : 'Deploy & Start Tela'}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <SelectMenu
            value={mirror}
            disabled={busy}
            onChange={(val) => setMirror(val as WorkstationModelMirror)}
            ariaLabel={zh ? '模型下载镜像源' : 'Model Mirror'}
            align="right"
            minMenuWidth={132}
            triggerClassName="rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-200 hover:border-white/20"
            options={[
              { value: 'hf-mirror', label: 'hf-mirror' },
              { value: 'modelscope', label: 'ModelScope' },
            ]}
          />
          <button
            type="button"
            disabled={busy || !workstation || (summary?.models.downloadableMissing ?? 0) === 0}
            onClick={() => void handleSync(['models'])}
            className="flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-45"
          >
            <Download className="h-3 w-3" />
            <span>
              {zh
                ? `补齐缺失模型 (${summary?.models.downloadableMissing ?? 0})`
                : `Download Models (${summary?.models.downloadableMissing ?? 0})`}
            </span>
          </button>
        </div>
      </div>

      {/* Diagnostic banners */}
      {inspection && !inspection.objectInfoReachable && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            {zh
              ? 'ComfyUI (:6006) 当前未响应 /object_info，节点加载状态需待 ComfyUI 启动后才能完整核验。'
              : 'ComfyUI (:6006) /object_info is unreachable; start ComfyUI to verify loaded node types.'}
          </span>
        </div>
      )}

      {inspection && inspection.autodlFsAvailable === false && (
        <div className="flex items-center gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-200">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          <span>
            {zh
              ? '未检测到 /root/autodl-fs 文件存储挂载！新实例请确认已在 AutoDL 控制台绑定原区域文件存储，避免模型目录软链悬空。'
              : '/root/autodl-fs is not mounted. Verify AutoDL persistent storage binding to avoid dangling model symlinks.'}
          </span>
        </div>
      )}

      {statusBanner && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[11px] ${
            statusBanner.type === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : statusBanner.type === 'err'
                ? 'border-red-500/35 bg-red-500/10 text-red-300'
                : 'border-blue-500/35 bg-blue-500/10 text-blue-200'
          }`}
        >
          {statusBanner.type === 'ok' ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : statusBanner.type === 'err' ? (
            <XCircle className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          )}
          <span className="truncate">{liveStage && syncing ? liveStage : statusBanner.text}</span>
        </div>
      )}

      {/* Main detail list */}
      <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-white/10 bg-[#0d1016] p-2.5">
        {inspecting && !inspection ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
            <span>{zh ? '正在并发巡检工作流、节点与模型...' : 'Inspecting remote resources...'}</span>
          </div>
        ) : !inspection ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">
            {zh ? '暂无巡检数据' : 'No inspection data.'}
          </div>
        ) : activeTab === 'workflows' ? (
          <div className="space-y-1.5">
            {inspection.workflows.map((wf) => (
              <div
                key={wf.name}
                className="flex items-center justify-between gap-2 rounded-md border border-white/5 bg-white/[0.02] px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="mono rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300">
                      {wf.id}
                    </span>
                    <span className="truncate font-medium text-slate-200">{wf.name}</span>
                  </div>
                  <div className="mono mt-0.5 truncate text-[10px] text-slate-500">
                    {wf.relPath} · {formatBytes(wf.bytes)}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded border px-2 py-0.5 text-[10px] ${
                    wf.present
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                      : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {wf.present
                    ? zh
                      ? 'SHA-256 一致'
                      : 'Synced'
                    : wf.serverBytes !== null
                      ? zh
                        ? '版本不一致'
                        : 'Outdated'
                      : zh
                        ? '缺失'
                        : 'Missing'}
                </span>
              </div>
            ))}
          </div>
        ) : activeTab === 'customNodes' ? (
          <div className="space-y-2">
            {inspection.customNodes.map((pack) => (
              <div
                key={pack.name}
                className="rounded-md border border-white/5 bg-white/[0.02] p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="mono font-medium text-slate-200">{pack.name}</span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] ${
                      pack.ok
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                        : 'border-red-500/35 bg-red-500/15 text-red-300'
                    }`}
                  >
                    {pack.ok
                      ? zh
                        ? '目录与节点均正常'
                        : 'Ready'
                      : !pack.installed
                        ? zh
                          ? '未安装目录'
                          : 'Not Installed'
                        : zh
                          ? '节点未全部加载'
                          : 'Missing Node Types'}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {pack.nodeTypes.map((nt) => (
                    <span
                      key={nt.name}
                      className={`mono rounded px-1.5 py-0.5 text-[10px] ${
                        nt.present
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-red-500/15 text-red-300'
                      }`}
                    >
                      {nt.present ? '✓' : '✗'} {nt.name}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : activeTab === 'coreNodes' ? (
          <div className="space-y-2">
            <div className="rounded-md border border-white/10 bg-white/[0.02] px-2.5 py-2 text-[11px] text-slate-400">
              {zh
                ? '以下节点由 ComfyUI 核心提供（H3 视频与 RelayVSR 链路）。若标红，请先在服务器升级 ComfyUI 核心版本（≥ 0.45/0.48），不会通过一键对齐自动执行 git pull。'
                : 'Provided by ComfyUI core. If missing, upgrade ComfyUI core manually (never auto-pulled).'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {inspection.coreNodes.map((cn) => (
                <span
                  key={cn.name}
                  className={`mono rounded border px-2 py-1 text-[11px] ${
                    cn.present
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-red-500/35 bg-red-500/15 text-red-300'
                  }`}
                >
                  {cn.present ? '✓' : '✗'} {cn.name}
                </span>
              ))}
            </div>
          </div>
        ) : activeTab === 'tela' ? (
          <div className="space-y-2.5">
            {inspection.tela ? (
              <>
                <div className="rounded-md border border-white/10 bg-white/[0.02] p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200">
                      {zh ? 'Tela 裸金属推理服务 (127.0.0.1:' : 'Tela Bare-Metal Daemon (127.0.0.1:'}
                      {inspection.tela.port})
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] ${
                        inspection.tela.healthy
                          ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                          : inspection.tela.installed
                            ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                            : 'border-slate-500/35 bg-slate-500/15 text-slate-300'
                      }`}
                    >
                      {inspection.tela.healthy
                        ? zh
                          ? '运行中 · Agent 中转就绪'
                          : 'Healthy · Agent Relay Ready'
                        : inspection.tela.installed
                          ? zh
                            ? '已安装 · 待启动'
                            : 'Installed · Stopped'
                          : zh
                            ? '未安装'
                            : 'Not Installed'}
                    </span>
                  </div>
                  <div className="mono text-[10px] text-slate-400 space-y-0.5">
                    <div>
                      {zh ? '二进制路径：' : 'Binary: '}
                      {inspection.tela.binaryPath ?? (zh ? '未检测到' : 'Not detected')}
                    </div>
                    {inspection.tela.version && (
                      <div>
                        {zh ? '版本：' : 'Version: '}
                        {inspection.tela.version}
                      </div>
                    )}
                    {inspection.tela.modelsDir && (
                      <div>
                        {zh ? '共享模型盘：' : 'Shared models dir: '}
                        {inspection.tela.modelsDir}
                      </div>
                    )}
                  </div>
                  {inspection.tela.error && (
                    <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200">
                      {inspection.tela.error}
                    </div>
                  )}
                </div>

                {inspection.tela.availableModels.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-slate-400">
                      {zh
                        ? `Tela 已识别权重 (${inspection.tela.availableModels.length})`
                        : `Detected Tela Checkpoints (${inspection.tela.availableModels.length})`}
                    </div>
                    {inspection.tela.availableModels.map((modelId) => (
                      <div
                        key={modelId}
                        className="mono rounded border border-white/5 bg-white/[0.02] px-2.5 py-1 text-[11px] text-emerald-300"
                      >
                        ✓ {modelId}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-md border border-white/10 bg-white/[0.02] p-3 text-xs text-slate-400">
                {zh
                  ? '尚未获取到 Tela 状态。请先点击「在线升级 Agent」，再点击上方「部署并启动 Tela」。'
                  : 'No Tela status yet. Upgrade Agent first, then click "Deploy & Start Tela".'}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            {inspection.modelsRealDir && (
              <div className="mono rounded-md border border-white/10 bg-white/[0.02] px-2.5 py-1.5 text-[10px] text-slate-400">
                {zh ? '远端模型实体目录：' : 'Remote models dir: '}
                {inspection.modelsRealDir}
                {inspection.autodlFsAvailable !== null && (
                  <span className="ml-2 text-emerald-300">
                    (autodl-fs: {inspection.autodlFsAvailable ? 'OK' : 'N/A'})
                  </span>
                )}
              </div>
            )}
            {inspection.models.map((m) => (
              <div
                key={m.path}
                className="flex items-center justify-between gap-2 rounded-md border border-white/5 bg-white/[0.02] px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="mono truncate text-[11px] text-slate-200">{m.path}</div>
                  <div className="mono text-[10px] text-slate-500">
                    {m.sizeLabel || formatBytes(m.bytes)}
                    {m.present && m.bytes !== null ? ` · 实测 ${formatBytes(m.bytes)}` : ''}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded border px-2 py-0.5 text-[10px] ${
                    m.present
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                      : m.downloadable
                        ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                        : 'border-slate-500/35 bg-slate-500/15 text-slate-300'
                  }`}
                >
                  {m.present
                    ? zh
                      ? '已就绪'
                      : 'Present'
                    : m.downloadable
                      ? zh
                        ? '缺失 · 可自动补齐'
                        : 'Missing · Auto'
                      : zh
                        ? '缺失 · 需手动放置'
                        : 'Missing · Manual'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live streaming sync logs */}
      {logs.length > 0 && (
        <div className="flex h-36 shrink-0 flex-col rounded-lg border border-white/10 bg-[#080a0f]">
          <div className="border-b border-white/10 px-2.5 py-1 text-[10px] font-medium text-slate-400">
            {zh ? '同步实时日志' : 'Sync Output'}
          </div>
          <pre className="mono flex-1 overflow-auto p-2 text-[10px] leading-relaxed text-slate-300">
            {logs.join('\n')}
            <div ref={logEndRef} />
          </pre>
        </div>
      )}
    </ModalDialog>
  );
}

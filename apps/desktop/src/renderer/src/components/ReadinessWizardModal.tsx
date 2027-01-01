import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Cpu,
  FolderCheck,
  Loader2,
  Mic,
  RefreshCw,
  Server,
  Settings,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import type { SystemReadinessReport } from '@airdirector/shared';
import { ModalDialog } from './ModalDialog';
import { useAppStore } from '../stores/useAppStore';

interface ReadinessWizardModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
}

export function ReadinessWizardModal({
  open,
  onClose,
  onOpenSettings,
}: ReadinessWizardModalProps): React.JSX.Element | null {
  const language = useAppStore((s) => s.language);
  const isZh = language === 'zh';

  const [report, setReport] = useState<SystemReadinessReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runProbe = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge?.getSystemReadiness) return;
    setLoading(true);
    setError(null);
    try {
      const res = await bridge.getSystemReadiness();
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void runProbe();
    }
  }, [open, runProbe]);

  const statusIcon = (ok: boolean, warnOnly = false) =>
    ok ? (
      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
    ) : warnOnly ? (
      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
    ) : (
      <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
    );

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={isZh ? '工作站环境就绪自检向导' : 'Workstation Readiness Check'}
      subtitle={
        isZh
          ? '一键检查本地 FFmpeg 硬件编码、AutoDL 5090 集群、AI 剧本智能体与本地语音转写状态'
          : 'Check local FFmpeg acceleration, 5090 cluster nodes, AI agents, and local Whisper ASR'
      }
      panelClassName="max-w-xl w-full"
    >
      <div className="space-y-3 p-4">
        {loading && !report && (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
            <span>{isZh ? '正在探测本地引擎与远程 5090 节点...' : 'Probing local tools & 5090 cluster...'}</span>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {report && (
          <div className="space-y-2.5">
            {/* 1. Local FFmpeg & VideoToolbox */}
            <div className="flex items-start justify-between gap-3 rounded-lg border border-white/10 bg-[#121621] p-3">
              <div className="flex items-start gap-2.5">
                <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
                <div>
                  <div className="text-xs font-semibold text-slate-100">
                    {isZh ? '本地后期渲染引擎（FFmpeg + VideoToolbox）' : 'Local Mastering Engine (FFmpeg)'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {report.ffmpeg.available
                      ? report.ffmpeg.videoToolbox
                        ? isZh
                          ? '已就绪 · 支持 Apple VideoToolbox 硬件加速（1080p24 / 4K60 HEVC）'
                          : 'Ready · Apple VideoToolbox hardware acceleration enabled'
                        : isZh
                          ? '已就绪 · 将使用软件编码（libx264 / libx265）'
                          : 'Ready · Software encoding mode'
                      : isZh
                        ? '未检测到 FFmpeg，建议运行 brew install ffmpeg 以启用本地导出与代理生成。'
                        : 'FFmpeg not found. Install via brew install ffmpeg.'}
                  </div>
                </div>
              </div>
              {statusIcon(report.ffmpeg.available)}
            </div>

            {/* 2. AutoDL 5090 Cluster */}
            <div className="flex items-start justify-between gap-3 rounded-lg border border-white/10 bg-[#121621] p-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Server className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100">
                    {isZh ? 'AutoDL RTX 5090 算力集群' : 'AutoDL RTX 5090 Cluster'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {report.workstations.totalConfigured === 0
                      ? isZh
                        ? '尚未配置算力节点。请在「设置 → 算力节点」添加 AutoDL 5090 节点以开启多机并行出图/出片。'
                        : 'No GPU nodes configured yet. Add AutoDL 5090 nodes in Settings.'
                      : isZh
                        ? `已配置 ${report.workstations.totalConfigured} 台节点，当前在线 ${report.workstations.onlineCount} 台`
                        : `${report.workstations.onlineCount}/${report.workstations.totalConfigured} nodes online`}
                  </div>
                  {report.workstations.nodes.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {report.workstations.nodes.map((n) => (
                        <span
                          key={n.id}
                          className={`mono inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                            n.online
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-white/5 text-slate-400 border border-white/10'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${n.online ? 'bg-emerald-400' : 'bg-slate-500'}`}
                          />
                          {n.name}
                          {n.gpuName ? ` · ${n.gpuName}` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              {statusIcon(report.workstations.onlineCount > 0, report.workstations.totalConfigured > 0)}
            </div>

            {/* 3. AI CLI Agents */}
            <div className="flex items-start justify-between gap-3 rounded-lg border border-white/10 bg-[#121621] p-3">
              <div className="flex items-start gap-2.5">
                <Bot className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                <div>
                  <div className="text-xs font-semibold text-slate-100">
                    {isZh ? 'AI 剧本与分镜智能体 CLI' : 'AI Script & Storyboard CLI Agents'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {report.agents.installedCount > 0
                      ? isZh
                        ? `已检测到 ${report.agents.installedIds.join(', ')}（默认：${report.agents.defaultAgentId}）`
                        : `Detected: ${report.agents.installedIds.join(', ')} (default: ${report.agents.defaultAgentId})`
                      : isZh
                        ? '未检测到本地 CLI 智能体（dsh / claude / gemini / codex），请在「设置 → 智能体」配置。'
                        : 'No CLI agent detected. Configure in Settings → Agents.'}
                  </div>
                </div>
              </div>
              {statusIcon(report.agents.installedCount > 0, true)}
            </div>

            {/* 4. Local Whisper ASR */}
            <div className="flex items-start justify-between gap-3 rounded-lg border border-white/10 bg-[#121621] p-3">
              <div className="flex items-start gap-2.5">
                <Mic className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <div className="text-xs font-semibold text-slate-100">
                    {isZh ? '播客 / 口播本地语音转写（Whisper CLI）' : 'Local Whisper ASR (Podcast / Vlog)'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {report.whisperAsr.available
                      ? isZh
                        ? `已检测到 ${report.whisperAsr.executable}，可直接本地离线转字幕并检出 B-Roll 空窗。`
                        : `Detected ${report.whisperAsr.executable} for offline transcription & B-Roll gap detection.`
                      : isZh
                        ? '可选组件未安装（可用 brew install whisper-cpp 安装；未安装时仍可直接导入 SRT 字幕检测空窗）。'
                        : 'Optional. Install via brew install whisper-cpp, or import SRT files directly.'}
                  </div>
                </div>
              </div>
              {statusIcon(report.whisperAsr.available, true)}
            </div>

            {/* 5. Workspace Path */}
            <div className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#0e121a] px-3 py-2 text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5 truncate">
                <FolderCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="mono truncate">{report.workspaceDir}</span>
              </span>
              <span className="mono shrink-0 text-[10px] text-slate-500">
                {new Date(report.checkedAt).toLocaleTimeString()}
              </span>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-3">
          <button
            type="button"
            disabled={loading}
            onClick={() => void runProbe()}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isZh ? '重新检测' : 'Re-check'}</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/40 bg-blue-500/15 px-3 py-1.5 text-xs font-medium text-blue-200 hover:bg-blue-500/25"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>{isZh ? '前往设置配置' : 'Open Settings'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
            >
              {isZh ? '完成' : 'Done'}
            </button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}

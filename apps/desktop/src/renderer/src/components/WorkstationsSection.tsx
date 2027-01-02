import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  KeyRound,
  Lock,
  MemoryStick,
  Pencil,
  Play,
  Plus,
  PlugZap,
  RotateCw,
  Server,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Wrench,
} from 'lucide-react';
import type {
  AgentStatusInfo,
  BundledProbeVersionInfo,
  ComfyExternalAccessStatus,
  RemoteServiceAction,
  WorkstationInput,
  WorkstationProvider,
  WorkstationRecord,
  WorkstationSecuritySettings,
} from '@airdirector/shared';
import { isProbeUpdateAvailable } from './AboutSection';
import { FloatingToast } from './FloatingToast';
import { ModalDialog } from './ModalDialog';
import { WorkstationProvisionModal } from './WorkstationProvisionModal';
import { useAppStore } from '../stores/useAppStore';

interface FormState {
  id?: string;
  name: string;
  agentUrl: string;
  baseUrl: string;
  useAgentBridge: boolean;
  authToken: string;
  hasExistingToken: boolean;
  clearAuthToken: boolean;
}

const EMPTY_FORM: FormState = {
  name: '',
  agentUrl: '',
  baseUrl: '',
  useAgentBridge: true,
  authToken: '',
  hasExistingToken: false,
  clearAuthToken: false,
};

function generateRandomTokenHex(byteLen = 24): string {
  const bytes = new Uint8Array(byteLen);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const PROVIDER_LABELS: Record<WorkstationProvider, string> = {
  autodl: 'AutoDL',
  runpod: 'RunPod',
  local: 'Local GPU',
  custom: 'Custom',
};

export function WorkstationsSection(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const zh = language === 'zh';

  const [items, setItems] = useState<WorkstationRecord[]>([]);
  const [security, setSecurity] = useState<WorkstationSecuritySettings>({
    allowDirectComfyFallback: true,
  });
  const [savingSecurity, setSavingSecurity] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [bundledProbe, setBundledProbe] = useState<BundledProbeVersionInfo | null>(null);
  const [agentStatuses, setAgentStatuses] = useState<Record<string, AgentStatusInfo | null>>({});
  const [comfyExtMap, setComfyExtMap] = useState<
    Record<string, ComfyExternalAccessStatus | null>
  >({});
  const [togglingExtId, setTogglingExtId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [logsModal, setLogsModal] = useState<{ title: string; content: string } | null>(null);
  const [provisionWs, setProvisionWs] = useState<WorkstationRecord | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleCopy = async (key: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      setFeedback({ type: 'err', text: zh ? '复制失败，请手动选中复制' : 'Failed to copy URL.' });
    }
  };

  const loadAgentVersions = useCallback(async (list: WorkstationRecord[]) => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const withAgent = list.filter((ws) => Boolean(ws.agentUrl));
    if (withAgent.length === 0) return;
    await Promise.all(
      withAgent.map(async (ws) => {
        try {
          const [st, ext] = await Promise.all([
            bridge.getWorkstationAgentStatus(ws.id).catch(() => null),
            bridge.getWorkstationComfyExternalAccess?.(ws.id).catch(() => null) ??
              Promise.resolve(null),
          ]);
          setAgentStatuses((prev) => ({ ...prev, [ws.id]: st }));
          setComfyExtMap((prev) => ({ ...prev, [ws.id]: ext }));
        } catch {
          setAgentStatuses((prev) => ({ ...prev, [ws.id]: null }));
          setComfyExtMap((prev) => ({ ...prev, [ws.id]: null }));
        }
      })
    );
  }, []);

  const load = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) {
      setLoading(false);
      return;
    }
    try {
      const [list, verInfo, secInfo] = await Promise.all([
        bridge.listWorkstations(),
        bridge.getAppVersionInfo().catch(() => null),
        bridge.getWorkstationSecuritySettings().catch(() => ({ allowDirectComfyFallback: true })),
      ]);
      setItems(list);
      setSecurity(secInfo);
      if (verInfo) {
        setBundledProbe(verInfo.bundledProbe);
      }
      void loadAgentVersions(list);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  }, [loadAgentVersions]);

  const handleToggleDirectFallback = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || savingSecurity) return;
    setSavingSecurity(true);
    setFeedback(null);
    try {
      const next = await bridge.setWorkstationSecuritySettings({
        allowDirectComfyFallback: !security.allowDirectComfyFallback,
      });
      setSecurity(next);
      setFeedback({
        type: 'ok',
        text: next.allowDirectComfyFallback
          ? zh
            ? '已开启 ComfyUI (:6008) 外网直连兼容'
            : 'Direct ComfyUI (:6008) fallback enabled.'
          : zh
            ? '已关闭直连兼容：全部 API 强制经 Agent (:6006) Token 鉴权通道访问'
            : 'Direct :6008 fallback disabled: all traffic requires authenticated Agent (:6006).',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingSecurity(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const handleEdit = (ws: WorkstationRecord): void => {
    setFeedback(null);
    setShowToken(false);
    setEditing({
      id: ws.id,
      name: ws.name,
      agentUrl: ws.agentUrl,
      baseUrl: ws.baseUrl,
      useAgentBridge: ws.useAgentBridge !== false,
      authToken: '',
      hasExistingToken: Boolean(ws.hasAuthToken),
      clearAuthToken: false,
    });
  };

  const handleSave = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!editing) return;
    setFeedback(null);
    const bridge = window.airDirector;
    if (!bridge) {
      setFeedback({
        type: 'err',
        text: zh ? '请在 Electron 桌面端中保存工作站配置' : 'Run inside Electron desktop app to save.',
      });
      return;
    }

    const effectiveBridge = !security.allowDirectComfyFallback ? true : editing.useAgentBridge;
    const payload: WorkstationInput = {
      id: editing.id,
      name: editing.name.trim(),
      agentUrl: editing.agentUrl.trim(),
      baseUrl: editing.baseUrl.trim(),
      useAgentBridge: effectiveBridge,
      ...(editing.clearAuthToken
        ? { authToken: '' }
        : editing.authToken.trim()
          ? { authToken: editing.authToken.trim() }
          : {}),
    };

    setSaving(true);
    try {
      const saved = await bridge.upsertWorkstation(payload);
      setEditing(null);
      await load();
      setFeedback({
        type: 'ok',
        text: zh ? '工作站已保存，正在自动探测节点信息...' : 'Workstation saved. Auto-probing node specs...',
      });
      setBusyId(saved.id);
      try {
        const res = await bridge.testWorkstation(saved.id);
        await load();
        setFeedback({
          type: res.online ? 'ok' : 'err',
          text: `${zh ? '已保存 · ' : 'Saved · '}${res.message}${res.latencyMs ? ` · ${res.latencyMs} ms` : ''}`,
        });
      } finally {
        setBusyId(null);
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleComfyExternalAccess = async (ws: WorkstationRecord): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge?.setWorkstationComfyExternalAccess || togglingExtId) return;
    const currentEnabled = Boolean(comfyExtMap[ws.id]?.enabled);
    const nextEnabled = !currentEnabled;
    setTogglingExtId(ws.id);
    setFeedback(null);
    try {
      const updated = await bridge.setWorkstationComfyExternalAccess(ws.id, nextEnabled);
      setComfyExtMap((prev) => ({ ...prev, [ws.id]: updated }));
      setFeedback({
        type: 'ok',
        text: updated.enabled
          ? zh
            ? `已开启 ${ws.name} 的 ComfyUI (:${updated.port}) 对外访问（0.0.0.0）${updated.restarted ? '，已自动重启生效' : ''}`
            : `Enabled ComfyUI (:${updated.port}) external access (0.0.0.0)${updated.restarted ? ' & restarted' : ''}`
          : zh
            ? `已关闭 ${ws.name} 的 ComfyUI (:${updated.port}) 对外访问（仅本机 127.0.0.1）${updated.restarted ? '，已自动重启生效' : ''}`
            : `Disabled ComfyUI (:${updated.port}) external access (loopback 127.0.0.1)${updated.restarted ? ' & restarted' : ''}`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTogglingExtId(null);
    }
  };

  const handleOpenComfyConsole = async (ws: WorkstationRecord): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge?.openWorkstationComfyConsole) return;
    setBusyId(ws.id);
    try {
      const res = await bridge.openWorkstationComfyConsole(ws.id);
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: zh
            ? `已在浏览器中打开 ComfyUI 控制台：${res.url ?? ''}`
            : `Opened ComfyUI console: ${res.url ?? ''}`,
        });
      } else {
        setFeedback({
          type: 'err',
          text: res.error || (zh ? '打开 ComfyUI 控制台失败' : 'Failed to open ComfyUI console'),
        });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setFeedback(null);
    await bridge.deleteWorkstation(id);
    await load();
  };

  const handleTest = async (id: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setFeedback(null);
    setBusyId(id);
    try {
      const res = await bridge.testWorkstation(id);
      await load();
      setFeedback({
        type: res.online ? 'ok' : 'err',
        text: `${res.message}${res.latencyMs ? ` · ${res.latencyMs} ms` : ''}`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleAction = async (id: string, action: RemoteServiceAction): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setFeedback(null);
    setBusyId(id);
    try {
      const res = await bridge.workstationServiceAction(id, action);
      await load();
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleLogs = async (ws: WorkstationRecord): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setBusyId(ws.id);
    try {
      const content = await bridge.getWorkstationLogs(ws.id, 200);
      setLogsModal({ title: `${ws.name} · Agent Logs (tail 200)`, content });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateAgent = async (ws: WorkstationRecord): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setFeedback(null);
    setBusyId(ws.id);
    try {
      const res = await bridge.updateWorkstationAgent(ws.id);
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
      if (res.ok) {
        window.setTimeout(() => {
          void loadAgentVersions([ws]);
        }, 3500);
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleRollbackAgent = async (ws: WorkstationRecord): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setFeedback(null);
    setBusyId(ws.id);
    try {
      const res = await bridge.rollbackWorkstationAgent(ws.id);
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
      if (res.ok) {
        window.setTimeout(() => {
          void loadAgentVersions([ws]);
        }, 3500);
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Global Agent Bridge & Legacy Direct Security Control */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
        style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          {security.allowDirectComfyFallback ? (
            <ShieldOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          ) : (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-100">
              <span>
                {zh ? '允许客户端直连 ComfyUI (:6008)' : 'Allow Direct ComfyUI (:6008) Fallback'}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  security.allowDirectComfyFallback
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {security.allowDirectComfyFallback
                  ? zh
                    ? '兼容开启'
                    : 'Fallback On'
                  : zh
                    ? '仅 Agent 通道'
                    : 'Agent-Only'}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {security.allowDirectComfyFallback
                ? zh
                  ? 'Agent 运行在 AutoDL 主映射端口 (:6006，Header Token 鉴权)；ComfyUI 运行在 :6008，可在各节点卡片通过开关控制是否对外开放 :6008。'
                  : 'Agent runs on :6006 with Header Token auth; ComfyUI runs on :6008 with per-node external access switch.'
                : zh
                  ? '已强制全部 API 流量走 Agent (:6006) Token 鉴权桥接，不直接调用 :6008。'
                  : 'All API traffic is strictly routed through authenticated Agent (:6006).'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            role="switch"
            aria-checked={security.allowDirectComfyFallback}
            disabled={savingSecurity}
            onClick={() => void handleToggleDirectFallback()}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
              security.allowDirectComfyFallback ? 'bg-amber-500/70' : 'bg-emerald-600/80'
            }`}
            title={
              zh
                ? '切换是否允许直连 ComfyUI (:6008)'
                : 'Toggle direct ComfyUI (:6008) fallback'
            }
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                security.allowDirectComfyFallback ? 'translate-x-4.5' : 'translate-x-0.5'
              }`}
            />
          </button>

          {!editing && (
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setShowToken(false);
                setEditing({ ...EMPTY_FORM });
              }}
              className="flex shrink-0 items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{zh ? '添加工作站' : 'Add Workstation'}</span>
            </button>
          )}
        </div>
      </div>

      <FloatingToast
        message={feedback ? { tone: feedback.type, text: feedback.text } : null}
        onDismiss={() => setFeedback(null)}
      />

      {editing && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="space-y-3 rounded-lg border p-4"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-strong)' }}
        >
          <div className="text-xs font-semibold text-slate-100">
            {editing.id
              ? zh
                ? '编辑算力工作站'
                : 'Edit Workstation'
              : zh
                ? '新增算力工作站'
                : 'New Workstation'}
          </div>

          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? '名称 *' : 'Name *'}
              </label>
              <input
                type="text"
                required
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder={zh ? '北京B区服务器' : 'Beijing-B GPU Server'}
                className="w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh
                  ? `Agent 统一通道地址 (:6006，AutoDL 主映射)${!security.allowDirectComfyFallback || editing.useAgentBridge ? ' *' : '（推荐）'}`
                  : `Agent Gateway URL (:6006)${!security.allowDirectComfyFallback || editing.useAgentBridge ? ' *' : ' (Recommended)'}`}
              </label>
              <input
                type="url"
                required={!security.allowDirectComfyFallback || editing.useAgentBridge}
                value={editing.agentUrl}
                onChange={(e) => setEditing({ ...editing, agentUrl: e.target.value })}
                placeholder="https://uu126024-xxxx.bjb2.seetacloud.com:8443"
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
              <p className="mt-1 text-[10px] text-slate-500">
                {zh
                  ? '单端口入口：自动桥接服务器资源监控、ComfyUI API/WS、Tela 推理及后续无头 Blender 等扩展服务。'
                  : 'Single-port gateway: bridges telemetry, ComfyUI API/WS, Tela inference, and registered extension services.'}
              </p>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <KeyRound className="h-3 w-3 text-slate-400" />
                  <span>{zh ? 'Agent 访问令牌 (Bearer Auth Token)' : 'Agent Auth Token (Bearer)'}</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const tok = generateRandomTokenHex(24);
                      setShowToken(true);
                      setEditing({ ...editing, authToken: tok, clearAuthToken: false });
                    }}
                    className="flex items-center gap-1 text-[10px] text-blue-400 hover:text-blue-300"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>{zh ? '生成随机令牌' : 'Generate Token'}</span>
                  </button>
                  {editing.hasExistingToken && !editing.clearAuthToken && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditing({ ...editing, authToken: '', clearAuthToken: true })
                      }
                      className="text-[10px] text-rose-400 hover:text-rose-300"
                    >
                      {zh ? '清除已存令牌' : 'Clear Saved'}
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={editing.authToken}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      authToken: e.target.value,
                      clearAuthToken: false,
                    })
                  }
                  placeholder={
                    editing.clearAuthToken
                      ? zh
                        ? '保存后将清空认证令牌（关闭鉴权）'
                        : 'Saved token will be cleared on save'
                      : editing.hasExistingToken
                        ? zh
                          ? '已加密存储（留空保持不变）'
                          : 'Stored encrypted (leave blank to keep)'
                        : zh
                          ? '与远端 agent_config.json 中 auth_token 一致（留空则不带令牌）'
                          : 'Matches auth_token in remote agent_config.json (optional)'
                  }
                  className="mono min-w-0 flex-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  title={showToken ? (zh ? '隐藏' : 'Hide') : zh ? '显示' : 'Show'}
                  className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38]"
                >
                  {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
                {editing.authToken.trim() && (
                  <button
                    type="button"
                    onClick={() => void handleCopy('editing:token', editing.authToken.trim())}
                    title={zh ? '复制令牌（同步粘贴到远端 agent_config.json）' : 'Copy Token'}
                    className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38]"
                  >
                    {copiedKey === 'editing:token' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {security.allowDirectComfyFallback && (
              <div className="space-y-2.5 rounded-md border border-white/8 bg-white/[0.02] p-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={editing.useAgentBridge}
                    onChange={(e) =>
                      setEditing({ ...editing, useAgentBridge: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-white/20 bg-[#11141b] accent-blue-500"
                  />
                  <span>
                    {zh
                      ? '通过 Agent (:6006) 鉴权桥接 ComfyUI（推荐，:6008 关闭对外访问也能正常出片）'
                      : 'Bridge ComfyUI through Agent (:6006) (works even when :6008 external access is OFF)'}
                  </span>
                </label>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {zh
                      ? `ComfyUI 外网映射地址 (:6008)${editing.useAgentBridge ? '（可选，需开启对外访问开关）' : ' *'}`
                      : `ComfyUI External URL (:6008)${editing.useAgentBridge ? ' (Optional)' : ' *'}`}
                  </label>
                  <input
                    type="url"
                    required={!editing.useAgentBridge}
                    value={editing.baseUrl}
                    onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
                    placeholder="https://u126024-xxxx.bjb2.seetacloud.com:8443"
                    className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-md border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              {zh ? '取消' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {saving ? (zh ? '保存中...' : 'Saving...') : zh ? '保存配置' : 'Save'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="rounded-lg border border-white/10 p-6 text-center text-xs text-slate-500">
          {zh ? '加载中...' : 'Loading...'}
        </div>
      ) : items.length === 0 && !editing ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-white/15 p-8 text-center">
          <Server className="mb-2 h-6 w-6 text-slate-500" />
          <div className="text-xs font-medium text-slate-300">
            {zh ? '尚未配置任何算力工作站' : 'No workstations configured yet'}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {zh
              ? '点击「添加工作站」录入名称、Agent 地址与 ComfyUI API 地址即可。'
              : 'Click "Add Workstation" to enter Name, Agent URL, and ComfyUI API URL.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((ws) => (
            <div
              key={ws.id}
              className="overflow-hidden rounded-lg border transition-colors"
              style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
            >
              {/* Row 1: Identity, Specs & Primary Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      ws.lastStatus === 'online'
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]'
                        : ws.lastStatus === 'offline'
                          ? 'bg-red-400'
                          : 'bg-slate-500'
                    }`}
                  />
                  <span className="text-sm font-semibold text-slate-100">{ws.name}</span>
                  <span className="mono rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                    {PROVIDER_LABELS[ws.provider]}
                    {ws.gpuModel ? ` · ${ws.gpuModel}` : zh ? ' · 待探测' : ' · Auto-detect'}
                  </span>
                  {(() => {
                    const viaBridge =
                      Boolean(ws.agentUrl) &&
                      (ws.useAgentBridge !== false || !security.allowDirectComfyFallback);
                    const blocked = !ws.agentUrl && !security.allowDirectComfyFallback;
                    return (
                      <span
                        className={`mono rounded-md border px-2 py-0.5 text-[11px] ${
                          blocked
                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                            : viaBridge
                              ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                              : 'border-amber-500/35 bg-amber-500/12 text-amber-300'
                        }`}
                      >
                        {blocked
                          ? zh
                            ? '已拦截（需 Agent）'
                            : 'Blocked (Agent Req)'
                          : viaBridge
                            ? zh
                              ? 'Agent 桥接'
                              : 'Agent Bridge'
                            : zh
                              ? '直连 :6008'
                              : 'Direct :6008'}
                      </span>
                    );
                  })()}
                  {ws.hasAuthToken && (
                    <span
                      title={zh ? '已配置加密访问令牌' : 'Encrypted Auth Token configured'}
                      className="inline-flex items-center gap-1 rounded-md border border-cyan-500/35 bg-cyan-500/12 px-2 py-0.5 text-[11px] text-cyan-300"
                    >
                      <Lock className="h-3 w-3" />
                      <span>{zh ? '已鉴权' : 'Auth'}</span>
                    </span>
                  )}
                  <span className="mono rounded-md border border-blue-500/35 bg-blue-500/12 px-2 py-0.5 text-[11px] text-blue-300">
                    {ws.telaMode === 'standalone'
                      ? zh
                        ? 'Tela: Agent 中转'
                        : 'Tela: Agent Relay'
                      : zh
                        ? 'Tela: 内嵌'
                        : 'Tela: Embedded'}
                  </span>
                  {ws.agentUrl &&
                    (() => {
                      const st = agentStatuses[ws.id];
                      if (!st) return null;
                      const diff = isProbeUpdateAvailable(
                        st,
                        bundledProbe?.agentVersion,
                        bundledProbe?.bridgeVersion
                      );
                      const verText = st.agentVersion
                        ? `v${st.agentVersion}`
                        : st.agent;
                      const tip = [
                        `Agent: ${st.agent}`,
                        `Tela Bridge: ${
                          st.telaBridgeVersion
                            ? `v${st.telaBridgeVersion}`
                            : st.telaVersion
                              ? zh
                                ? '原生直连'
                                : 'native'
                              : zh
                                ? '未运行'
                                : 'idle'
                        }`,
                        bundledProbe
                          ? `${zh ? '本地内置' : 'Bundled'}: v${bundledProbe.agentVersion}`
                          : '',
                        st.lastUpdateAt ? `${zh ? '最近升级' : 'Updated'}: ${st.lastUpdateAt}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <span
                          title={tip}
                          className={`mono rounded-md border px-2 py-0.5 text-[11px] ${
                            diff.needsUpdate
                              ? 'border-amber-500/40 bg-amber-500/12 text-amber-300'
                              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          }`}
                        >
                          {zh ? `探针 ${verText}` : `Probe ${verText}`}
                          {diff.needsUpdate && bundledProbe
                            ? zh
                              ? ` · 可升 v${bundledProbe.agentVersion}`
                              : ` → v${bundledProbe.agentVersion}`
                            : ''}
                        </span>
                      );
                    })()}
                  {ws.hourlyRateCny > 0 && (
                    <span className="mono rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-300">
                      ¥{ws.hourlyRateCny.toFixed(2)}/h
                    </span>
                  )}
                  {ws.lastLatencyMs !== null && (
                    <span className="mono text-[11px] text-slate-400">{ws.lastLatencyMs} ms</span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyId === ws.id}
                    onClick={() => void handleTest(ws.id)}
                    className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-[#242a38] disabled:opacity-50"
                  >
                    <PlugZap className="h-3.5 w-3.5 text-blue-400" />
                    <span>{zh ? '测试' : 'Test'}</span>
                  </button>
                  {ws.agentUrl && (
                    <button
                      type="button"
                      disabled={busyId === ws.id}
                      onClick={() => setProvisionWs(ws)}
                      title={
                        zh
                          ? '巡检并一键对齐工作流、自定义节点与模型'
                          : 'Inspect & Sync Workflows, Nodes & Models'
                      }
                      className="flex items-center gap-1.5 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-50"
                    >
                      <Wrench className="h-3.5 w-3.5 text-blue-400" />
                      <span>{zh ? '巡检/对齐' : 'Inspect/Sync'}</span>
                    </button>
                  )}
                  <div className="ml-0.5 flex items-center overflow-hidden rounded-lg border border-white/10 bg-[#1d222e]">
                    <button
                      type="button"
                      onClick={() => handleEdit(ws)}
                      title={zh ? '编辑工作站' : 'Edit'}
                      className="p-1.5 text-slate-300 transition hover:bg-[#242a38] hover:text-slate-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <span className="h-3.5 w-px bg-white/10" />
                    <button
                      type="button"
                      onClick={() => void handleDelete(ws.id)}
                      title={zh ? '删除工作站' : 'Delete'}
                      className="p-1.5 text-red-400 transition hover:bg-red-500/15"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Row 2: Compact Side-by-Side Endpoints */}
              <div
                className={`grid gap-2 px-4 pb-3 ${
                  ws.agentUrl && ws.baseUrl && security.allowDirectComfyFallback
                    ? 'grid-cols-1 md:grid-cols-2'
                    : 'grid-cols-1'
                }`}
              >
                {ws.agentUrl && (
                  <div className="flex min-w-0 items-center gap-2 rounded-lg border border-white/8 bg-white/[0.03] px-2.5 py-1.5">
                    <span className="mono shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      Agent :6006
                    </span>
                    <span
                      title={ws.agentUrl}
                      className="mono min-w-0 flex-1 truncate select-all text-[11px] text-slate-300"
                    >
                      {ws.agentUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(`${ws.id}:agent`, ws.agentUrl)}
                      title={zh ? '复制 Agent 地址' : 'Copy Agent URL'}
                      className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
                    >
                      {copiedKey === `${ws.id}:agent` ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                )}

                {ws.baseUrl && (security.allowDirectComfyFallback || !ws.agentUrl) && (
                  <div className="flex min-w-0 items-center gap-2 rounded-lg border border-white/8 bg-white/[0.03] px-2.5 py-1.5">
                    <span className="mono shrink-0 rounded bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                      ComfyUI :6008
                    </span>
                    <span
                      title={ws.baseUrl}
                      className="mono min-w-0 flex-1 truncate select-all text-[11px] text-slate-300"
                    >
                      {ws.baseUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(`${ws.id}:comfy`, ws.baseUrl)}
                      title={zh ? '复制 ComfyUI 地址' : 'Copy ComfyUI URL'}
                      className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
                    >
                      {copiedKey === `${ws.id}:comfy` ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Row 3: Grouped Service & Agent Operations Strip */}
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2"
                style={{
                  background: 'var(--bg-strip)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  {ws.agentUrl && (
                    <div className="inline-flex items-center overflow-hidden rounded-lg border border-white/10 bg-[#1d222e]">
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleAction(ws.id, 'start')}
                        title={zh ? '启动服务' : 'Start'}
                        className="flex items-center gap-1 px-2 py-1 text-[11px] text-emerald-400 transition hover:bg-[#242a38] disabled:opacity-50"
                      >
                        <Play className="h-3 w-3" />
                        <span>{zh ? '启动' : 'Start'}</span>
                      </button>
                      <span className="h-3.5 w-px bg-white/10" />
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleAction(ws.id, 'restart')}
                        title={zh ? '重启服务' : 'Restart'}
                        className="flex items-center gap-1 px-2 py-1 text-[11px] text-amber-400 transition hover:bg-[#242a38] disabled:opacity-50"
                      >
                        <RotateCw className="h-3 w-3" />
                        <span>{zh ? '重启' : 'Restart'}</span>
                      </button>
                      <span className="h-3.5 w-px bg-white/10" />
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleAction(ws.id, 'stop')}
                        title={zh ? '停止服务' : 'Stop'}
                        className="flex items-center gap-1 px-2 py-1 text-[11px] text-red-400 transition hover:bg-[#242a38] disabled:opacity-50"
                      >
                        <Square className="h-3 w-3" />
                        <span>{zh ? '停止' : 'Stop'}</span>
                      </button>
                    </div>
                  )}

                  {ws.agentUrl && (
                    <button
                      type="button"
                      disabled={busyId === ws.id || togglingExtId === ws.id}
                      onClick={() => void handleToggleComfyExternalAccess(ws)}
                      title={
                        comfyExtMap[ws.id]?.enabled
                          ? zh
                            ? '当前 ComfyUI (:6008) 允许对外访问（0.0.0.0），点击关闭为仅本机回环（127.0.0.1）'
                            : 'ComfyUI (:6008) external access ON (0.0.0.0). Click to restrict to 127.0.0.1.'
                          : zh
                            ? '当前 ComfyUI (:6008) 已关闭对外访问（仅本机 127.0.0.1），点击开启对外访问（0.0.0.0）'
                            : 'ComfyUI (:6008) external access OFF (127.0.0.1). Click to enable external access.'
                      }
                      className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                        comfyExtMap[ws.id]?.enabled
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                          : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20'
                      }`}
                    >
                      {comfyExtMap[ws.id]?.enabled ? (
                        <Globe className="h-3 w-3" />
                      ) : (
                        <Lock className="h-3 w-3" />
                      )}
                      <span>
                        {togglingExtId === ws.id
                          ? zh
                            ? '切换中...'
                            : 'Switching...'
                          : comfyExtMap[ws.id]?.enabled
                            ? zh
                              ? '6008 对外: 开'
                              : ':6008 Public: ON'
                            : zh
                              ? '6008 对外: 关'
                              : ':6008 Public: OFF'}
                      </span>
                    </button>
                  )}

                  {ws.agentUrl && (
                    <button
                      type="button"
                      disabled={busyId === ws.id}
                      onClick={() => void handleOpenComfyConsole(ws)}
                      title={
                        comfyExtMap[ws.id]?.enabled && ws.baseUrl
                          ? zh
                            ? `打开 ComfyUI 外网映射控制台：${ws.baseUrl}`
                            : `Open ComfyUI external console: ${ws.baseUrl}`
                          : zh
                            ? `经 Agent (:6006) 鉴权反向代理打开控制台：${ws.agentUrl.replace(/\/+$/, '')}/comfyui/`
                            : `Open ComfyUI console via Agent (:6006) reverse proxy`
                      }
                      className="flex items-center gap-1 rounded-lg border border-blue-500/35 bg-blue-500/15 px-2 py-1 text-[11px] font-medium text-blue-300 transition hover:bg-blue-500/25 disabled:opacity-50"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>{zh ? 'ComfyUI 控制台' : 'ComfyUI UI'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyId === ws.id}
                    onClick={() => void handleAction(ws.id, 'free_vram')}
                    title={zh ? '释放显存 (ComfyUI + Tela /free)' : 'Free VRAM (ComfyUI + Tela)'}
                    className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#1d222e] px-2 py-1 text-[11px] text-slate-300 transition hover:bg-[#242a38] disabled:opacity-50"
                  >
                    <MemoryStick className="h-3 w-3 text-slate-400" />
                    <span>{zh ? '释放显存' : 'Free VRAM'}</span>
                  </button>

                  {ws.agentUrl && (
                    <button
                      type="button"
                      disabled={busyId === ws.id}
                      onClick={() => void handleLogs(ws)}
                      title={zh ? '查看服务日志' : 'View Logs'}
                      className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#1d222e] px-2 py-1 text-[11px] text-slate-300 transition hover:bg-[#242a38] disabled:opacity-50"
                    >
                      <FileText className="h-3 w-3 text-slate-400" />
                      <span>{zh ? '日志' : 'Logs'}</span>
                    </button>
                  )}
                </div>

                {ws.agentUrl && (() => {
                  const st = agentStatuses[ws.id];
                  const diff = isProbeUpdateAvailable(
                    st,
                    bundledProbe?.agentVersion,
                    bundledProbe?.bridgeVersion
                  );
                  return (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleUpdateAgent(ws)}
                        title={
                          bundledProbe
                            ? zh
                              ? `打包并在线升级探针至 v${bundledProbe.agentVersion}`
                              : `Online Update Probe to v${bundledProbe.agentVersion}`
                            : zh
                              ? '打包并在线升级 Agent'
                              : 'Online Update Agent'
                        }
                        className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition disabled:opacity-50 ${
                          diff.needsUpdate
                            ? 'border-amber-500/45 bg-amber-500/15 font-medium text-amber-200 hover:bg-amber-500/25'
                            : 'border-white/10 bg-[#1d222e] text-blue-300 hover:bg-blue-500/15'
                        }`}
                      >
                        <ArrowUpCircle className="h-3 w-3" />
                        <span>
                          {diff.needsUpdate && bundledProbe
                            ? zh
                              ? `升级探针 v${bundledProbe.agentVersion}`
                              : `Update Probe v${bundledProbe.agentVersion}`
                            : zh
                              ? '升级探针'
                              : 'Update Probe'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleRollbackAgent(ws)}
                        title={zh ? '回滚探针到上一版本' : 'Rollback Probe'}
                        className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#1d222e] px-2 py-1 text-[11px] text-amber-300 transition hover:bg-amber-500/15 disabled:opacity-50"
                      >
                        <Undo2 className="h-3 w-3" />
                        <span>{zh ? '回滚' : 'Rollback'}</span>
                      </button>
                    </div>
                  );
                })()}
              </div>
            </div>
          ))}
        </div>
      )}

      <WorkstationProvisionModal
        workstation={provisionWs}
        onClose={() => setProvisionWs(null)}
        zh={zh}
      />

      <ModalDialog
        open={Boolean(logsModal)}
        onClose={() => setLogsModal(null)}
        closeLabel={zh ? '关闭' : 'Close'}
        zIndexClass="z-[60]"
        panelClassName="flex h-[min(520px,80vh)] max-w-3xl flex-col"
        bodyClassName="flex flex-1 min-h-0 flex-col p-4"
        title={
          <span className="mono truncate text-xs font-semibold text-slate-100">
            {logsModal?.title ?? ''}
          </span>
        }
      >
        <pre className="mono flex-1 overflow-auto rounded-lg bg-[#0b0d12] p-3 text-[11px] leading-relaxed text-slate-300">
          {logsModal?.content || (zh ? '（日志为空）' : '(empty log)')}
        </pre>
      </ModalDialog>
    </div>
  );
}

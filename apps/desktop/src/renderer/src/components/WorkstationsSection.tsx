import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  FileText,
  MemoryStick,
  Pencil,
  Play,
  Plus,
  PlugZap,
  RotateCw,
  Server,
  Square,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';
import type {
  RemoteServiceAction,
  TelaMode,
  WorkstationInput,
  WorkstationProvider,
  WorkstationRecord,
  WorkstationServiceType,
} from '@airdirector/shared';
import { useAppStore } from '../stores/useAppStore';
import { SelectMenu } from './SelectMenu';

interface FormState {
  id?: string;
  name: string;
  provider: WorkstationProvider;
  serviceType: WorkstationServiceType;
  baseUrl: string;
  agentUrl: string;
  telaUrl: string;
  telaMode: TelaMode;
  gpuModel: string;
  hourlyRateCny: string;
  maxConcurrentPerNode: string;
  authToken: string;
  enabled: boolean;
  isDefault: boolean;
  notes: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  provider: 'autodl',
  serviceType: 'comfyui',
  baseUrl: 'https://',
  agentUrl: '',
  telaUrl: '',
  telaMode: 'embedded',
  gpuModel: 'RTX 5090 32GB',
  hourlyRateCny: '2.50',
  maxConcurrentPerNode: '1',
  authToken: '',
  enabled: true,
  isDefault: false,
  notes: '',
};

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
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [logsModal, setLogsModal] = useState<{ title: string; content: string } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) {
      setLoading(false);
      return;
    }
    try {
      const list = await bridge.listWorkstations();
      setItems(list);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleEdit = (ws: WorkstationRecord): void => {
    setFeedback(null);
    setEditing({
      id: ws.id,
      name: ws.name,
      provider: ws.provider,
      serviceType: ws.serviceType,
      baseUrl: ws.baseUrl,
      agentUrl: ws.agentUrl,
      telaUrl: ws.telaUrl,
      telaMode: ws.telaMode,
      gpuModel: ws.gpuModel,
      hourlyRateCny: String(ws.hourlyRateCny),
      maxConcurrentPerNode: String(ws.maxConcurrentPerNode),
      authToken: ws.authToken,
      enabled: ws.enabled,
      isDefault: ws.isDefault,
      notes: ws.notes,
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

    const payload: WorkstationInput = {
      id: editing.id,
      name: editing.name.trim(),
      provider: editing.provider,
      serviceType: editing.serviceType,
      baseUrl: editing.baseUrl.trim(),
      agentUrl: editing.agentUrl.trim(),
      telaUrl: editing.telaUrl.trim(),
      telaMode: editing.telaMode,
      gpuModel: editing.gpuModel.trim() || 'RTX 5090 32GB',
      hourlyRateCny: Math.max(0, Number(editing.hourlyRateCny) || 0),
      maxConcurrentPerNode: Math.max(1, Math.min(4, Math.round(Number(editing.maxConcurrentPerNode) || 1))),
      serviceStatus: 'unknown',
      sshHost: '',
      sshPort: null,
      authToken: editing.authToken,
      enabled: editing.enabled,
      isDefault: editing.isDefault,
      notes: editing.notes.trim(),
    };

    setSaving(true);
    try {
      await bridge.upsertWorkstation(payload);
      setEditing(null);
      await load();
      setFeedback({
        type: 'ok',
        text: zh
          ? '双通道工作站配置已保存至本地 settings.db（SQLite WAL）。'
          : 'Workstation saved to local settings.db.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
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
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-400">
          {zh
            ? '管理面 Agent (:6008) + 数据面 ComfyUI (:6006) + Tela 双引擎直连架构（零 SSH 依赖），配置保存于本地 settings.db。'
            : 'Dual-channel HTTP/WS architecture: Control-plane Agent (:6008) + Data-plane ComfyUI (:6006) + Tela (zero SSH).'}
        </p>
        {!editing && (
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setEditing({ ...EMPTY_FORM });
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{zh ? '添加工作站' : 'Add Workstation'}</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-red-500/35 bg-red-500/10 text-red-300'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {editing && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="space-y-3 rounded-xl border p-4"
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? '节点名称' : 'Name'}
              </label>
              <input
                type="text"
                required
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder="AutoDL-RTX5090-主节点"
                className="w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  {zh ? '服务商' : 'Provider'}
                </label>
                <SelectMenu
                  value={editing.provider}
                  onChange={(val) =>
                    setEditing({ ...editing, provider: val as WorkstationProvider })
                  }
                  ariaLabel={zh ? '服务商' : 'Provider'}
                  className="w-full"
                  triggerClassName="rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 hover:border-blue-500/50"
                  options={[
                    { value: 'autodl', label: 'AutoDL' },
                    { value: 'runpod', label: 'RunPod' },
                    { value: 'local', label: zh ? '本地 GPU' : 'Local GPU' },
                    { value: 'custom', label: zh ? '自定义' : 'Custom' },
                  ]}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  {zh ? 'GPU 规格' : 'GPU Model'}
                </label>
                <input
                  type="text"
                  value={editing.gpuModel}
                  onChange={(e) => setEditing({ ...editing, gpuModel: e.target.value })}
                  placeholder="RTX 5090 32GB"
                  className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? '管理面 Agent URL (:6008)' : 'Control-plane Agent URL (:6008)'}
              </label>
              <input
                type="url"
                value={editing.agentUrl}
                onChange={(e) => setEditing({ ...editing, agentUrl: e.target.value })}
                placeholder="https://u12345-xxxx.seetacloud.com:6008"
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? '数据面 ComfyUI URL (:6006) *' : 'Data-plane ComfyUI URL (:6006) *'}
              </label>
              <input
                type="url"
                required
                value={editing.baseUrl}
                onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
                placeholder="https://u12345-xxxx.seetacloud.com:6006"
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? 'Tela 接入模式' : 'Tela Engine Mode'}
              </label>
              <SelectMenu
                value={editing.telaMode}
                onChange={(val) => setEditing({ ...editing, telaMode: val as TelaMode })}
                ariaLabel={zh ? 'Tela 接入模式' : 'Tela Engine Mode'}
                className="w-full"
                triggerClassName="rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 hover:border-blue-500/50"
                options={[
                  {
                    value: 'embedded',
                    label: zh ? '模式 A：ComfyUI 内嵌节点' : 'Mode A: Embedded (:6006)',
                  },
                  {
                    value: 'standalone',
                    label: zh ? '模式 B：独立服务 (:6009)' : 'Mode B: Standalone (:6009)',
                  },
                ]}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? 'Tela 独立服务 URL (:6009，模式 B 必填)' : 'Tela Standalone URL (:6009)'}
              </label>
              <input
                type="url"
                disabled={editing.telaMode === 'embedded'}
                value={editing.telaUrl}
                onChange={(e) => setEditing({ ...editing, telaUrl: e.target.value })}
                placeholder="https://u12345-xxxx.seetacloud.com:6009"
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500 disabled:opacity-40"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? '机时费率 (¥/小时)' : 'Hourly Rate (CNY/h)'}
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={editing.hourlyRateCny}
                onChange={(e) => setEditing({ ...editing, hourlyRateCny: e.target.value })}
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? '单卡并发上限（推荐 1）' : 'Max Concurrent / GPU'}
              </label>
              <input
                type="number"
                min={1}
                max={4}
                value={editing.maxConcurrentPerNode}
                onChange={(e) => setEditing({ ...editing, maxConcurrentPerNode: e.target.value })}
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? '鉴权令牌（可选）' : 'Auth Token (optional)'}
              </label>
              <input
                type="password"
                value={editing.authToken}
                onChange={(e) => setEditing({ ...editing, authToken: e.target.value })}
                placeholder="Bearer token"
                autoComplete="off"
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-300">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={editing.enabled}
                onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })}
                className="accent-blue-500"
              />
              <span>{zh ? '启用该工作站' : 'Enabled'}</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={editing.isDefault}
                onChange={(e) => setEditing({ ...editing, isDefault: e.target.checked })}
                className="accent-blue-500"
              />
              <span>{zh ? '设为默认算力节点' : 'Set as default node'}</span>
            </label>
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
        <div className="rounded-xl border border-white/10 p-6 text-center text-xs text-slate-500">
          {zh ? '加载中...' : 'Loading...'}
        </div>
      ) : items.length === 0 && !editing ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/15 p-8 text-center">
          <Server className="mb-2 h-6 w-6 text-slate-500" />
          <div className="text-xs font-medium text-slate-300">
            {zh ? '尚未配置任何算力工作站' : 'No workstations configured yet'}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {zh
              ? '点击「添加工作站」录入 AutoDL 实例的 Agent (:6008) 与 ComfyUI (:6006) 地址。'
              : 'Click "Add Workstation" to add AutoDL Agent (:6008) and ComfyUI (:6006) endpoints.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((ws) => (
            <div
              key={ws.id}
              className="space-y-2.5 rounded-xl border p-3.5"
              style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      ws.lastStatus === 'online'
                        ? 'bg-emerald-400'
                        : ws.lastStatus === 'offline'
                          ? 'bg-red-400'
                          : 'bg-slate-500'
                    }`}
                  />
                  <span className="text-xs font-semibold text-slate-100">{ws.name}</span>
                  <span className="mono rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300">
                    {PROVIDER_LABELS[ws.provider]} · {ws.gpuModel}
                  </span>
                  <span className="mono rounded border border-blue-500/35 bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300">
                    Tela: {ws.telaMode}
                  </span>
                  {ws.hourlyRateCny > 0 && (
                    <span className="mono text-[10px] text-amber-300">
                      ¥{ws.hourlyRateCny.toFixed(2)}/h
                    </span>
                  )}
                  {ws.lastLatencyMs !== null && (
                    <span className="mono text-[10px] text-slate-400">{ws.lastLatencyMs} ms</span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={busyId === ws.id}
                    onClick={() => void handleTest(ws.id)}
                    className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[11px] text-slate-200 hover:bg-[#242a38] disabled:opacity-50"
                  >
                    <PlugZap className="h-3 w-3 text-blue-400" />
                    <span>{zh ? '测试' : 'Test'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === ws.id}
                    onClick={() => void handleAction(ws.id, 'free_vram')}
                    title={zh ? '释放显存 (/free)' : 'Free VRAM'}
                    className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38] disabled:opacity-50"
                  >
                    <MemoryStick className="h-3 w-3" />
                  </button>
                  {ws.agentUrl && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleAction(ws.id, 'start')}
                        title={zh ? '启动服务' : 'Start'}
                        className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-emerald-400 hover:bg-[#242a38] disabled:opacity-50"
                      >
                        <Play className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleAction(ws.id, 'restart')}
                        title={zh ? '重启服务' : 'Restart'}
                        className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-amber-400 hover:bg-[#242a38] disabled:opacity-50"
                      >
                        <RotateCw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleAction(ws.id, 'stop')}
                        title={zh ? '停止服务' : 'Stop'}
                        className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-red-400 hover:bg-[#242a38] disabled:opacity-50"
                      >
                        <Square className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleLogs(ws)}
                        title={zh ? '查看日志' : 'Logs'}
                        className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38] disabled:opacity-50"
                      >
                        <FileText className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleUpdateAgent(ws)}
                        title={zh ? '打包并在线升级 Agent' : 'Online Update Agent'}
                        className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-blue-400 hover:bg-blue-500/15 disabled:opacity-50"
                      >
                        <ArrowUpCircle className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ws.id}
                        onClick={() => void handleRollbackAgent(ws)}
                        title={zh ? '回滚 Agent 到上一版本' : 'Rollback Agent'}
                        className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-amber-300 hover:bg-amber-500/15 disabled:opacity-50"
                      >
                        <Undo2 className="h-3 w-3" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => handleEdit(ws)}
                    title={zh ? '编辑' : 'Edit'}
                    className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38]"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(ws.id)}
                    title={zh ? '删除' : 'Delete'}
                    className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-red-400 hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="mono space-y-0.5 text-[10px] text-slate-400">
                <div>ComfyUI (:6006): {ws.baseUrl}</div>
                {ws.agentUrl && <div>Agent (:6008): {ws.agentUrl}</div>}
                {ws.telaMode === 'standalone' && ws.telaUrl && <div>Tela (:6009): {ws.telaUrl}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {logsModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 p-6">
          <div
            className="flex h-[min(520px,80vh)] w-full max-w-3xl flex-col rounded-xl border p-4"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <span className="mono text-xs font-semibold text-slate-100">{logsModal.title}</span>
              <button
                type="button"
                onClick={() => setLogsModal(null)}
                className="rounded px-2 py-0.5 text-xs text-slate-300 hover:bg-white/10"
              >
                {zh ? '关闭' : 'Close'}
              </button>
            </div>
            <pre className="mono mt-3 flex-1 overflow-auto rounded-lg bg-[#0b0d12] p-3 text-[11px] leading-relaxed text-slate-300">
              {logsModal.content || (zh ? '（日志为空）' : '(empty log)')}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Pencil, Plus, PlugZap, Server, Trash2, XCircle } from 'lucide-react';
import type {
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
  sshHost: string;
  sshPort: string;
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
  sshHost: '',
  sshPort: '',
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

const SERVICE_LABELS: Record<WorkstationServiceType, string> = {
  comfyui: 'ComfyUI',
  tela: 'Tela',
  custom: 'Custom',
};

export function WorkstationsSection(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const zh = language === 'zh';

  const [items, setItems] = useState<WorkstationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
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
      sshHost: ws.sshHost,
      sshPort: ws.sshPort ? String(ws.sshPort) : '',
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

    const sshPort = editing.sshPort.trim() ? Number(editing.sshPort.trim()) : null;
    if (sshPort !== null && (Number.isNaN(sshPort) || sshPort < 1 || sshPort > 65535)) {
      setFeedback({ type: 'err', text: zh ? 'SSH 端口需在 1–65535 之间' : 'SSH port must be 1–65535.' });
      return;
    }

    const payload: WorkstationInput = {
      id: editing.id,
      name: editing.name.trim(),
      provider: editing.provider,
      serviceType: editing.serviceType,
      baseUrl: editing.baseUrl.trim(),
      sshHost: editing.sshHost.trim(),
      sshPort,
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
        text: zh ? '工作站连接配置已保存至本地 SQLite。' : 'Workstation saved to local SQLite.',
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
    setTestingId(id);
    try {
      const res = await bridge.testWorkstation(id);
      await load();
      setFeedback({
        type: res.online ? 'ok' : 'err',
        text: `${res.message} · ${res.latencyMs} ms`,
      });
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-400">
          {zh
            ? '配置 AutoDL 等算力服务器（运行 ComfyUI、Tela 等服务），保存于本地 settings.db（SQLite WAL）。'
            : 'Configure AutoDL or remote GPU workstations running ComfyUI, Tela, or custom services. Stored in local settings.db.'}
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
                ? '编辑工作站'
                : 'Edit Workstation'
              : zh
                ? '新增工作站'
                : 'New Workstation'}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? '名称' : 'Name'}
              </label>
              <input
                type="text"
                required
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder="AutoDL-4090-ComfyUI"
                className="w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  {zh ? '服务商' : 'Provider'}
                </label>
                <SelectMenu
                  className="w-full"
                  value={editing.provider}
                  onChange={(val) =>
                    setEditing({ ...editing, provider: val as WorkstationProvider })
                  }
                  ariaLabel={zh ? '服务商' : 'Provider'}
                  minMenuWidth={130}
                  options={[
                    { value: 'autodl', label: 'AutoDL' },
                    { value: 'runpod', label: 'RunPod' },
                    { value: 'local', label: 'Local GPU' },
                    { value: 'custom', label: 'Custom' },
                  ]}
                  triggerClassName="rounded-md border border-white/10 bg-[#11141b] px-2 py-1.5 text-xs text-slate-100 hover:border-white/20 focus:border-blue-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  {zh ? '服务类型' : 'Service'}
                </label>
                <SelectMenu
                  className="w-full"
                  value={editing.serviceType}
                  onChange={(val) =>
                    setEditing({
                      ...editing,
                      serviceType: val as WorkstationServiceType,
                    })
                  }
                  ariaLabel={zh ? '服务类型' : 'Service'}
                  minMenuWidth={130}
                  options={[
                    { value: 'comfyui', label: 'ComfyUI' },
                    { value: 'tela', label: 'Tela' },
                    { value: 'custom', label: 'Custom' },
                  ]}
                  triggerClassName="rounded-md border border-white/10 bg-[#11141b] px-2 py-1.5 text-xs text-slate-100 hover:border-white/20 focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-slate-400">
              {zh ? '服务地址 (Base URL)' : 'Base URL'}
            </label>
            <input
              type="url"
              required
              value={editing.baseUrl}
              onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
              placeholder="https://u12345-xxxx.westb.seetacloud.com:8443"
              className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? 'SSH 主机（可选）' : 'SSH Host (optional)'}
              </label>
              <input
                type="text"
                value={editing.sshHost}
                onChange={(e) => setEditing({ ...editing, sshHost: e.target.value })}
                placeholder="connect.westb.seetacloud.com"
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                {zh ? 'SSH 端口' : 'SSH Port'}
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                value={editing.sshPort}
                onChange={(e) => setEditing({ ...editing, sshPort: e.target.value })}
                placeholder="22345"
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-slate-400">
              {zh ? '访问令牌 / API Key（可选）' : 'Auth Token / API Key (optional)'}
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

          <div>
            <label className="mb-1 block text-[11px] text-slate-400">
              {zh ? '备注（可选）' : 'Notes (optional)'}
            </label>
            <input
              type="text"
              value={editing.notes}
              onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
              placeholder={zh ? '如：RTX 4090 24G · 仅用于 H3/ComfyUI 补镜' : 'e.g. RTX 4090 24G'}
              className="w-full rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
            />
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
              <span>{zh ? '设为该类型默认节点' : 'Set as default for service'}</span>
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
              ? '点击右上角「添加工作站」录入 AutoDL / ComfyUI / Tela 连接参数。'
              : 'Click "Add Workstation" to configure AutoDL, ComfyUI, or Tela endpoints.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((ws) => (
            <div
              key={ws.id}
              className="flex flex-col gap-2.5 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between"
              style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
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
                    {PROVIDER_LABELS[ws.provider]}
                  </span>
                  <span className="mono rounded border border-blue-500/35 bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300">
                    {SERVICE_LABELS[ws.serviceType]}
                  </span>
                  {ws.isDefault && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                      {zh ? '默认' : 'Default'}
                    </span>
                  )}
                  {ws.lastLatencyMs !== null && (
                    <span className="mono text-[10px] text-slate-400">{ws.lastLatencyMs} ms</span>
                  )}
                </div>
                <div className="mono truncate text-[11px] text-slate-400">{ws.baseUrl}</div>
                {ws.sshHost && (
                  <div className="mono text-[10px] text-slate-500">
                    SSH: {ws.sshHost}
                    {ws.sshPort ? `:${ws.sshPort}` : ''}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={testingId === ws.id}
                  onClick={() => void handleTest(ws.id)}
                  className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38] disabled:opacity-50"
                >
                  <PlugZap className="h-3.5 w-3.5 text-blue-400" />
                  <span>
                    {testingId === ws.id
                      ? zh
                        ? '测试中...'
                        : 'Testing...'
                      : zh
                        ? '测试连接'
                        : 'Test'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleEdit(ws)}
                  title={zh ? '编辑' : 'Edit'}
                  className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(ws.id)}
                  title={zh ? '删除' : 'Delete'}
                  className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-red-400 hover:bg-red-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

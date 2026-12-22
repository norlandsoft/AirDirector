import { useState } from 'react';
import { FolderPlus, X } from 'lucide-react';
import { GENRE_PRESETS, type PresetId, type ProjectSummary } from '@airdirector/shared';

interface NewProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (summary: ProjectSummary) => void;
}

function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'untitled';
}

export function NewProjectModal({
  open,
  onClose,
  onCreated,
}: NewProjectModalProps): React.JSX.Element | null {
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [preset, setPreset] = useState<PresetId>('film');
  const [dailyLimitCny, setDailyLimitCny] = useState('50');
  const [sessionLimitCny, setSessionLimitCny] = useState('30');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const selectedPreset = GENRE_PRESETS[preset];
  const effectiveSlug = slug.trim() || slugify(title);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError('请输入项目标题');
      return;
    }
    if (!/^[a-z0-9-]+$/.test(effectiveSlug)) {
      setError('项目目录 Slug 仅允许小写字母、数字和连字符 (-)');
      return;
    }

    const daily = Number(dailyLimitCny);
    const session = Number(sessionLimitCny);
    if (Number.isNaN(daily) || daily < 0 || Number.isNaN(session) || session < 0) {
      setError('预算上限必须为非负数字');
      return;
    }

    setSubmitting(true);
    try {
      const bridge = window.airDirector;
      if (!bridge) {
        throw new Error('当前处于浏览器预览模式，请在 Electron 桌面端创建真实项目目录');
      }
      const created = await bridge.createProject({
        title: title.trim(),
        preset,
        slug: effectiveSlug,
        dailyLimitCny: daily,
        sessionLimitCny: session,
      });
      setTitle('');
      setSlug('');
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
      <div
        className="w-full max-w-2xl rounded-xl border p-5 shadow-2xl"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <FolderPlus className="h-4 w-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-100">新建独立项目空间</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-300">
                项目名称
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：京都雨夜"
                className="w-full rounded-md border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-300">
                目录 Slug（自动隔离于独立目录）
              </label>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder={slugify(title)}
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
              选择题材预设（6 大预设）
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(Object.keys(GENRE_PRESETS) as PresetId[]).map((id) => {
                const p = GENRE_PRESETS[id];
                const active = preset === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPreset(id)}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      active
                        ? 'border-blue-500 bg-blue-500/15'
                        : 'border-white/10 bg-[#11141b] hover:border-white/25'
                    }`}
                  >
                    <div className="text-xs font-medium text-slate-100">{p.label}</div>
                    <div className="mono mt-0.5 text-[10px] text-slate-400">
                      {p.width}×{p.height} · {p.fps}fps
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-300">
                每日预算上限 (CNY)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={dailyLimitCny}
                onChange={(e) => setDailyLimitCny(e.target.value)}
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-300">
                单次会话预算上限 (CNY)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={sessionLimitCny}
                onChange={(e) => setSessionLimitCny(e.target.value)}
                className="mono w-full rounded-md border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="mono rounded-md border border-white/8 bg-[#11141b] px-3 py-2 text-[10px] text-slate-400">
            将原子创建：<span className="text-slate-200">{preset}-YYYYMMDD-{effectiveSlug}/</span>
            （01_brief / 02_takes / 03_edit / 04_out / archive + project.json + project.db WAL）
            · 默认导出 {selectedPreset.defaultExportProfile}
          </div>

          {error && (
            <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {submitting ? '创建中...' : '创建并进入项目'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

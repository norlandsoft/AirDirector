import { useEffect, useState } from 'react';
import { FolderOpen, FolderPlus, RotateCcw, X } from 'lucide-react';
import { GENRE_PRESETS, type PresetId, type ProjectSummary } from '@airdirector/shared';

interface NewProjectModalProps {
  open: boolean;
  initialPreset?: PresetId;
  onClose: () => void;
  onCreated: (summary: ProjectSummary) => void;
}

function generateSlug(title: string): string {
  const ascii = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (ascii.length >= 2) return ascii;
  const suffix = Date.now().toString(36).slice(-6);
  return `proj-${suffix}`;
}

export function NewProjectModal({
  open,
  initialPreset,
  onClose,
  onCreated,
}: NewProjectModalProps): React.JSX.Element | null {
  const preset: PresetId = initialPreset ?? 'film';
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [defaultDir, setDefaultDir] = useState('/opt/AirDirector/projects');
  const [parentDir, setParentDir] = useState('/opt/AirDirector/projects');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const bridge = window.airDirector;
    if (!bridge) return;
    void bridge.getDefaultProjectsDir().then((dir) => {
      if (dir) {
        setDefaultDir(dir);
        setParentDir((prev) => prev || dir);
      }
    });
  }, [open]);

  if (!open) return null;

  const selectedPreset = GENRE_PRESETS[preset];
  const isCustomDir = parentDir.trim() !== defaultDir.trim();
  const folderSlugPreview = title.trim() ? generateSlug(title) : 'proj-xxxxxx';
  const folderNamePreview = `${preset}-YYYYMMDD-${folderSlugPreview}`;

  const handleChooseDirectory = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) {
      setError('当前处于浏览器预览模式，请在 Electron 桌面端选择本地目录');
      return;
    }
    const chosen = await bridge.selectDirectory();
    if (chosen) {
      setParentDir(chosen);
      setError(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError('请输入项目名称');
      return;
    }
    if (!parentDir.trim()) {
      setError('请指定项目存储位置');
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
        ...(description.trim() ? { description: description.trim() } : {}),
        preset,
        slug: generateSlug(title),
        parentDir: parentDir.trim(),
      });
      setTitle('');
      setDescription('');
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-xl rounded-2xl border p-6 shadow-2xl"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2.5">
            <FolderPlus className="h-4 w-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-100">新建项目</h2>
            <span className="rounded-full border border-blue-500/35 bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-medium text-blue-300">
              {selectedPreset.label} · {selectedPreset.height >= 2160 ? '4K' : '1080p'} {selectedPreset.fps}fps
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          {/* 1. 项目名称 */}
          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
              项目名称 <span className="text-red-400">*</span>
            </label>
            <input
              type="text"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：京都雨夜"
              className="w-full rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
            />
          </div>

          {/* 2. 项目描述 */}
          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
              项目描述
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简要描述本项目的主题、风格或创作目标（可选）"
              className="w-full resize-none rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
            />
          </div>

          {/* 3. 存储位置 */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-[11px] font-medium text-slate-300">
                存储位置 <span className="text-red-400">*</span>
              </label>
              {isCustomDir && (
                <button
                  type="button"
                  onClick={() => setParentDir(defaultDir)}
                  className="flex items-center gap-1 text-[10px] text-blue-400 hover:underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>恢复默认工作目录</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={parentDir}
                onChange={(e) => setParentDir(e.target.value)}
                placeholder={defaultDir}
                className="mono flex-1 min-w-0 rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() => void handleChooseDirectory()}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-2 text-xs text-slate-200 transition hover:bg-[#242a38]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-blue-400" />
                <span>选择目录</span>
              </button>
            </div>
            <div className="mt-1.5 text-[10px] text-slate-500">
              {isCustomDir
                ? '将在所选目录下自动创建独立的规范化项目子目录。'
                : '默认使用平台预设工作目录，并在其中创建独立子目录保存全部设置与资产。'}
            </div>
          </div>

          {/* Standardized directory preview */}
          <div className="mono rounded-lg border border-white/8 bg-[#11141b] px-3.5 py-2.5 text-[10px] leading-relaxed text-slate-400">
            <div className="text-slate-300">
              {parentDir.replace(/\/+$/, '')}/{folderNamePreview}/
            </div>
            <div className="mt-1 text-slate-500">
              ├── 01_brief/ · 02_takes/ · 03_edit/ (proxies, segment_cache) · 04_out/ · archive/
            </div>
            <div className="text-slate-500">
              └── project.json + project.db (SQLite WAL · 纯相对路径)
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/10 bg-[#1d222e] px-3.5 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {submitting ? '创建中...' : '创建并进入项目'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

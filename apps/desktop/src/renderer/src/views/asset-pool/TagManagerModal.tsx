import { useEffect, useState } from 'react';
import { Check, Hash, Pencil, Plus, Tag, Trash2, X } from 'lucide-react';
import type { AssetTagCount } from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';

export interface TagChangeEvent {
  type: 'create' | 'rename' | 'delete';
  tag?: string;
  oldTag?: string;
  newTag?: string;
  updatedAssets?: number;
}

interface TagManagerModalProps {
  open: boolean;
  onClose: () => void;
  scope: 'global' | 'project';
  tagCounts: AssetTagCount[];
  isZh: boolean;
  onChanged: (event: TagChangeEvent) => Promise<void> | void;
}

export function TagManagerModal({
  open,
  onClose,
  scope,
  tagCounts,
  isZh,
  onChanged,
}: TagManagerModalProps): React.JSX.Element | null {
  const [newTagName, setNewTagName] = useState('');
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [confirmDeleteTag, setConfirmDeleteTag] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setNewTagName('');
      setEditingTag(null);
      setEditingValue('');
      setConfirmDeleteTag(null);
      setErrorMsg(null);
    }
  }, [open]);

  if (!open) return null;

  const normalizeInput = (raw: string): string => raw.replace(/^#+/, '').trim().toLowerCase();

  const handleCreate = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || busy) return;
    const normalized = normalizeInput(newTagName);
    if (!normalized) {
      setErrorMsg(isZh ? '请输入标签名称' : 'Please enter a tag name');
      return;
    }
    if (tagCounts.some((t) => t.tag === normalized)) {
      setErrorMsg(isZh ? `标签「#${normalized}」已存在` : `Tag "#${normalized}" already exists`);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await bridge.createAssetTag(scope, normalized);
      setNewTagName('');
      await onChanged({ type: 'create', tag: res.tag });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : isZh ? '添加标签失败' : 'Failed to create tag'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleStartEdit = (tag: string): void => {
    setConfirmDeleteTag(null);
    setErrorMsg(null);
    setEditingTag(tag);
    setEditingValue(tag);
  };

  const handleConfirmRename = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !editingTag || busy) return;
    const next = normalizeInput(editingValue);
    if (!next) {
      setErrorMsg(isZh ? '标签名称不能为空' : 'Tag name cannot be empty');
      return;
    }
    if (next === editingTag) {
      setEditingTag(null);
      setEditingValue('');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await bridge.renameAssetTag(scope, editingTag, next);
      setEditingTag(null);
      setEditingValue('');
      await onChanged({
        type: 'rename',
        oldTag: res.oldTag,
        newTag: res.newTag,
        updatedAssets: res.updatedAssets,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : isZh ? '重命名标签失败' : 'Failed to rename tag'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async (tag: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await bridge.deleteAssetTag(scope, tag);
      setConfirmDeleteTag(null);
      await onChanged({
        type: 'delete',
        tag: res.tag,
        updatedAssets: res.updatedAssets,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : isZh ? '删除标签失败' : 'Failed to delete tag'
      );
    } finally {
      setBusy(false);
    }
  };

  const scopeLabel =
    scope === 'global'
      ? isZh
        ? '全局素材库'
        : 'Global Library'
      : isZh
        ? '当前项目资产库'
        : 'Project Assets';

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={isZh ? '标签管理' : 'Manage Tags'}
      subtitle={
        isZh
          ? `${scopeLabel} · 集中新增、重命名或删除资产标签，修改将自动同步到所有关联资产`
          : `${scopeLabel} · Create, rename, or delete tags across all assets`
      }
      icon={<Tag className="h-4 w-4 text-blue-400" />}
      panelClassName="w-full max-w-lg"
      bodyClassName="p-5"
      footer={
        <div className="flex w-full items-center justify-between border-t border-white/10 px-5 py-3.5">
          <span className="text-[11px] text-slate-400">
            {isZh ? `共 ${tagCounts.length} 个标签` : `${tagCounts.length} tags`}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 bg-[#1d222e] px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#242a38]"
          >
            {isZh ? '完成' : 'Done'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Add New Tag */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Hash className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={newTagName}
              disabled={busy}
              onChange={(e) => {
                setNewTagName(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreate();
                }
              }}
              placeholder={isZh ? '输入新标签名称，按回车添加...' : 'Enter new tag name...'}
              className="w-full rounded-lg border border-white/10 bg-[#12161f] py-1.5 pr-3 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={busy || !newTagName.trim()}
            onClick={() => void handleCreate()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isZh ? '添加' : 'Add'}</span>
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Existing Tags List */}
        {tagCounts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/10 py-10 text-center text-xs text-slate-500">
            <Tag className="mb-2 h-6 w-6 opacity-40" />
            <p>{isZh ? '暂无标签，可在上方输入名称新建常用标签' : 'No tags yet. Add one above.'}</p>
          </div>
        ) : (
          <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
            {tagCounts.map(({ tag, count }) => {
              const isEditing = editingTag === tag;
              const isConfirmingDelete = confirmDeleteTag === tag;

              return (
                <div
                  key={tag}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#12161f] px-3 py-2 transition hover:border-white/15"
                >
                  {isEditing ? (
                    <>
                      <div className="relative flex-1">
                        <Hash className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-slate-500" />
                        <input
                          type="text"
                          autoFocus
                          value={editingValue}
                          disabled={busy}
                          onChange={(e) => {
                            setEditingValue(e.target.value);
                            if (errorMsg) setErrorMsg(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleConfirmRename();
                            } else if (e.key === 'Escape') {
                              setEditingTag(null);
                              setEditingValue('');
                            }
                          }}
                          className="w-full rounded-md border border-blue-500/60 bg-[#0d1017] py-1 pr-2 pl-6 text-xs text-slate-100 focus:outline-none"
                        />
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmRename()}
                          title={isZh ? '保存' : 'Save'}
                          className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-600 text-white transition hover:bg-blue-500 disabled:opacity-40"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setEditingTag(null);
                            setEditingValue('');
                          }}
                          title={isZh ? '取消' : 'Cancel'}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-400 transition hover:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </>
                  ) : isConfirmingDelete ? (
                    <>
                      <div className="min-w-0 flex-1 text-xs text-rose-300">
                        <span className="font-medium">#{tag}</span>
                        <span className="ml-2 text-[11px] opacity-85">
                          {count > 0
                            ? isZh
                              ? `将从 ${count} 个资产中移除`
                              : `Will detach from ${count} assets`
                            : isZh
                              ? '确认删除该标签？'
                              : 'Delete this tag?'}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmDelete(tag)}
                          className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-rose-500 disabled:opacity-40"
                        >
                          {isZh ? '确认删除' : 'Delete'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeleteTag(null)}
                          className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300 transition hover:bg-white/10"
                        >
                          {isZh ? '取消' : 'Cancel'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-slate-200">
                          <Hash className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                          <span className="truncate">{tag}</span>
                        </span>
                        <span className="mono shrink-0 rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-slate-400">
                          {count > 0
                            ? isZh
                              ? `${count} 个资产`
                              : `${count} assets`
                            : isZh
                              ? '未使用'
                              : 'Unused'}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStartEdit(tag)}
                          title={isZh ? '重命名标签' : 'Rename tag'}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-400 transition hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-300"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setEditingTag(null);
                            setConfirmDeleteTag(tag);
                          }}
                          title={isZh ? '删除标签' : 'Delete tag'}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}

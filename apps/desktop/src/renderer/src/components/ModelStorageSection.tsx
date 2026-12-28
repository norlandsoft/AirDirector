import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  ArrowUpAZ,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Database,
  FileBox,
  Folder,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  Server,
  Trash2,
  X,
} from 'lucide-react';
import type {
  RemoteModelFile,
  RemoteModelStorageInfo,
  WorkstationRecord,
} from '@airdirector/shared';
import { useAppStore } from '../stores/useAppStore';
import { FloatingToast, type FloatingToastMessage } from './FloatingToast';
import { SelectMenu } from './SelectMenu';
import { Tree, type TreeNode } from './Tree';

type SortMode = 'size' | 'name';

interface FolderTreeMeta {
  count: number;
  bytes: number;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function ModelStorageSection(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const zh = language === 'zh';

  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [selectedWsId, setSelectedWsId] = useState<string>('');
  const [loadingWs, setLoadingWs] = useState(true);

  const [data, setData] = useState<RemoteModelStorageInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedFolder, setSelectedFolder] = useState<string>('__all__');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortMode>('size');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<string | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<FloatingToastMessage | null>(null);

  const loadWorkstations = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setLoadingWs(true);
    try {
      const list = await bridge.listWorkstations();
      const withAgent = list.filter((w) => Boolean(w.agentUrl));
      setWorkstations(withAgent);
      setSelectedWsId((prev) => {
        if (prev && withAgent.some((w) => w.id === prev)) return prev;
        const def = withAgent.find((w) => w.enabled && w.isDefault) ?? withAgent.find((w) => w.enabled) ?? withAgent[0];
        return def?.id ?? '';
      });
    } catch (err) {
      setToast({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoadingWs(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkstations();
  }, [loadWorkstations]);

  const loadModels = useCallback(
    async (wsId: string) => {
      const bridge = window.airDirector;
      if (!bridge || !wsId) {
        setData(null);
        return;
      }
      setLoading(true);
      setConfirmDeletePath(null);
      setConfirmDeleteFolder(null);
      try {
        const res = await bridge.listWorkstationModels(wsId);
        setData(res);
      } catch (err) {
        setData(null);
        setToast({
          tone: 'err',
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (selectedWsId) {
      setSelectedFolder('__all__');
      setCollapsedFolders(new Set());
      void loadModels(selectedWsId);
    } else {
      setData(null);
    }
  }, [selectedWsId, loadModels]);

  // Compute folder tree stats (recursive file count & bytes per folder)
  const folderStats = useMemo(() => {
    const map = new Map<string, { count: number; bytes: number }>();
    if (!data) return map;

    for (const folder of data.folders) {
      map.set(folder, { count: 0, bytes: 0 });
    }
    for (const item of data.items) {
      if (!item.folder) continue;
      const parts = item.folder.split('/');
      let acc = '';
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        const cur = map.get(acc) ?? { count: 0, bytes: 0 };
        cur.count += 1;
        cur.bytes += item.bytes;
        map.set(acc, cur);
      }
    }
    return map;
  }, [data]);

  const sortedFolders = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>(data.folders);
    for (const item of data.items) {
      if (item.folder) set.add(item.folder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [data]);

  const { folderTree, expandableFolderIds } = useMemo(() => {
    const nodeMap = new Map<string, TreeNode<FolderTreeMeta>>();
    const roots: TreeNode<FolderTreeMeta>[] = [];

    const ensureNode = (fullPath: string): TreeNode<FolderTreeMeta> => {
      const existing = nodeMap.get(fullPath);
      if (existing) return existing;

      const segments = fullPath.split('/');
      const label = segments[segments.length - 1] ?? fullPath;
      const stat = folderStats.get(fullPath) ?? { count: 0, bytes: 0 };
      const node: TreeNode<FolderTreeMeta> = {
        id: fullPath,
        label,
        title: fullPath,
        children: [],
        data: stat,
      };
      nodeMap.set(fullPath, node);

      if (segments.length > 1) {
        const parentPath = segments.slice(0, -1).join('/');
        const parent = ensureNode(parentPath);
        parent.children!.push(node);
      } else {
        roots.push(node);
      }
      return node;
    };

    for (const folder of sortedFolders) {
      ensureNode(folder);
    }

    const expandable: string[] = [];
    const sortRecursive = (list: TreeNode<FolderTreeMeta>[]): void => {
      list.sort((a, b) => a.label.localeCompare(b.label));
      for (const node of list) {
        if (node.children && node.children.length > 0) {
          expandable.push(node.id);
          sortRecursive(node.children);
        }
      }
    };
    sortRecursive(roots);

    return { folderTree: roots, expandableFolderIds: expandable };
  }, [sortedFolders, folderStats]);

  const expandedFolders = useMemo(() => {
    const set = new Set<string>();
    for (const id of expandableFolderIds) {
      if (!collapsedFolders.has(id)) set.add(id);
    }
    return set;
  }, [expandableFolderIds, collapsedFolders]);

  const allFoldersExpanded =
    expandableFolderIds.length > 0 && expandableFolderIds.every((id) => !collapsedFolders.has(id));

  const toggleFolderExpand = useCallback((folderId: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }, []);

  const toggleExpandAllFolders = useCallback(() => {
    if (allFoldersExpanded) {
      setCollapsedFolders(new Set(expandableFolderIds));
    } else {
      setCollapsedFolders(new Set());
    }
  }, [allFoldersExpanded, expandableFolderIds]);

  const visibleItems = useMemo<RemoteModelFile[]>(() => {
    if (!data) return [];
    let list = data.items;
    if (selectedFolder !== '__all__') {
      list = list.filter(
        (it) => it.folder === selectedFolder || it.folder.startsWith(`${selectedFolder}/`)
      );
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (it) =>
          it.filename.toLowerCase().includes(q) ||
          it.relPath.toLowerCase().includes(q)
      );
    }
    return [...list].sort((a, b) => {
      if (sortBy === 'size') return b.bytes - a.bytes || a.relPath.localeCompare(b.relPath);
      return a.relPath.localeCompare(b.relPath);
    });
  }, [data, selectedFolder, search, sortBy]);

  const handleCopyPath = async (relPath: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(relPath);
      setCopiedPath(relPath);
      window.setTimeout(() => {
        setCopiedPath((prev) => (prev === relPath ? null : prev));
      }, 1500);
    } catch {
      setToast({ tone: 'err', text: zh ? '复制失败' : 'Copy failed' });
    }
  };

  const handleDeleteModel = async (relPath: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !selectedWsId) return;
    setDeletingPath(relPath);
    try {
      const res = await bridge.deleteWorkstationModel(selectedWsId, relPath);
      if (!res.ok) {
        setToast({ tone: 'err', text: res.message });
      } else {
        setToast({
          tone: 'ok',
          text: zh ? `已删除模型：${relPath}` : `Deleted model: ${relPath}`,
        });
        setConfirmDeletePath(null);
        await loadModels(selectedWsId);
      }
    } catch (err) {
      setToast({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setDeletingPath(null);
    }
  };

  const handleDeleteFolder = async (folderPath: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !selectedWsId) return;
    setDeletingFolder(folderPath);
    try {
      const res = await bridge.deleteWorkstationModel(selectedWsId, folderPath);
      if (!res.ok) {
        setToast({ tone: 'err', text: res.message });
      } else {
        setToast({
          tone: 'ok',
          text: zh ? `已删除空文件夹：${folderPath}` : `Deleted empty folder: ${folderPath}`,
        });
        setConfirmDeleteFolder(null);
        setSelectedFolder((prev) =>
          prev === folderPath || prev.startsWith(`${folderPath}/`) ? '__all__' : prev
        );
        await loadModels(selectedWsId);
      }
    } catch (err) {
      setToast({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setDeletingFolder(null);
    }
  };

  if (loadingWs) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
        <span>{zh ? '正在加载工作站列表…' : 'Loading workstations…'}</span>
      </div>
    );
  }

  if (workstations.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/15 p-10 text-center">
        <Server className="mb-2.5 h-6 w-6 text-slate-500" />
        <div className="text-xs font-medium text-slate-200">
          {zh ? '暂无已配置 Agent (:6008) 的远程工作站' : 'No workstation with Agent (:6008) configured'}
        </div>
        <p className="mt-1 max-w-md text-[11px] text-slate-400">
          {zh
            ? '请先在左侧「工作站」页面添加远程算力节点并填写 Agent (:6008) 地址，即可查看并管理服务器端模型存储。'
            : 'Add a remote workstation with an Agent (:6008) URL in the Workstations section first.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col space-y-3.5">
      <FloatingToast message={toast} onDismiss={() => setToast(null)} />

      {/* Top Toolbar: Workstation Selector + Refresh + Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="w-[420px] max-w-full min-w-0">
            <SelectMenu
              value={selectedWsId}
              onChange={setSelectedWsId}
              className="block w-full"
              triggerClassName="w-full justify-between rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 transition hover:border-white/20"
              options={workstations.map((w) => ({
                value: w.id,
                label: `${w.name}${w.gpuModel ? ` · ${w.gpuModel}` : ''}`,
                leading: <Server className="h-3.5 w-3.5 text-blue-400" />,
              }))}
            />
          </div>
          <button
            type="button"
            disabled={loading || !selectedWsId}
            onClick={() => void loadModels(selectedWsId)}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#242a38] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{zh ? '刷新' : 'Refresh'}</span>
          </button>
        </div>

        {data && (
          <div className="mono flex items-center gap-3 text-[11px] text-slate-400">
            <span>
              {data.items.length} {zh ? '个模型' : 'models'}
            </span>
            <span>·</span>
            <span>
              {sortedFolders.length} {zh ? '个目录' : 'folders'}
            </span>
            <span>·</span>
            <span className="font-semibold text-blue-300">{formatBytes(data.totalBytes)}</span>
          </div>
        )}
      </div>

      {/* Storage Mount & Disk Overview Card */}
      {data && (
        <div
          className="space-y-2.5 rounded-xl border p-3.5"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px]">
              <Database className="h-3.5 w-3.5 shrink-0 text-blue-400" />
              <span className="mono text-slate-200">{data.dir}</span>
              {data.storage.modelsLink && (
                <span className="mono inline-flex items-center gap-1 rounded bg-blue-500/12 px-1.5 py-0.5 text-[10px] text-blue-300">
                  <Link2 className="h-3 w-3" />
                  <span>{data.storage.modelsLink}</span>
                </span>
              )}
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                data.storage.modelsExists
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-rose-500/15 text-rose-300'
              }`}
            >
              {data.storage.modelsExists
                ? zh
                  ? '存储已挂载'
                  : 'Mounted'
                : zh
                  ? '目录不可用'
                  : 'Unavailable'}
            </span>
          </div>

          {data.disks && data.disks.length > 0 && (() => {
            const visibleDisks = data.disks.filter(
              (d) => d.mount !== '/root/ComfyUI/models' && d.mount !== data.dir
            );
            if (visibleDisks.length === 0) return null;
            return (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {visibleDisks.map((d) => {
                const usedGb = Math.max(0, Number((d.totalGb - d.freeGb).toFixed(1)));
                const pct = d.totalGb > 0 ? Math.min(100, Math.round((usedGb / d.totalGb) * 100)) : 0;
                const warn = pct >= 88;
                return (
                  <div
                    key={d.mount}
                    className="rounded-lg border border-white/8 bg-white/[0.03] px-2.5 py-1.5"
                  >
                    <div className="mono flex items-center justify-between text-[10px]">
                      <span className="flex items-center gap-1 truncate text-slate-300">
                        <HardDrive className="h-3 w-3 shrink-0 text-slate-400" />
                        <span className="truncate">{d.mount}</span>
                      </span>
                      <span className={warn ? 'text-amber-300' : 'text-slate-400'}>
                        {zh ? `余 ${d.freeGb} GB` : `${d.freeGb} GB free`}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full rounded-full transition-all ${
                          warn ? 'bg-amber-500' : 'bg-blue-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            );
          })()}

          {data.storage.hint && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{data.storage.hint}</span>
            </div>
          )}
        </div>
      )}

      {/* Split Directory Structure + Model Files */}
      {loading && !data ? (
        <div className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/10 py-14 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
          <span>{zh ? '正在通过 Agent 读取模型存储结构…' : 'Fetching remote model storage via Agent…'}</span>
        </div>
      ) : data ? (
        <div
          className="grid min-h-[340px] flex-1 grid-cols-1 overflow-hidden rounded-xl border lg:grid-cols-[268px_1fr]"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          {/* Left: Directory Tree */}
          <div
            className="flex flex-col border-b lg:border-r lg:border-b-0"
            style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="flex items-center justify-between border-b px-3 py-2 text-[10px] font-semibold tracking-wider text-slate-400 uppercase"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span>{zh ? '模型目录结构' : 'DIRECTORIES'}</span>
              <div className="flex items-center gap-1.5">
                {expandableFolderIds.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleExpandAllFolders}
                    title={
                      allFoldersExpanded
                        ? zh
                          ? '全部折叠'
                          : 'Collapse all'
                        : zh
                          ? '全部展开'
                          : 'Expand all'
                    }
                    className="rounded p-0.5 text-slate-400 transition hover:bg-white/10 hover:text-slate-200"
                  >
                    {allFoldersExpanded ? (
                      <ChevronsDownUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronsUpDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
                <span className="mono">{sortedFolders.length}</span>
              </div>
            </div>
            <div className="max-h-[380px] flex-1 space-y-0.5 overflow-y-auto p-2">
              <button
                type="button"
                onClick={() => setSelectedFolder('__all__')}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                  selectedFolder === '__all__'
                    ? 'border border-blue-500/35 bg-blue-500/15 font-medium text-blue-300'
                    : 'border border-transparent text-slate-300 hover:bg-white/5'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{zh ? '全部目录' : 'All Folders'}</span>
                </span>
                <span className="mono shrink-0 text-[10px] opacity-75">{data.items.length}</span>
              </button>

              <Tree<FolderTreeMeta>
                nodes={folderTree}
                selectedId={selectedFolder === '__all__' ? undefined : selectedFolder}
                expandedIds={expandedFolders}
                onSelect={(node) => setSelectedFolder(node.id)}
                onToggleExpand={toggleFolderExpand}
                getRowClassName={(node, state) => {
                  const count = node.data?.count ?? 0;
                  if (state.selected) {
                    return 'border border-blue-500/35 bg-blue-500/15 font-medium text-blue-300';
                  }
                  if (count === 0) {
                    return 'border border-transparent text-slate-500 hover:bg-white/5';
                  }
                  return 'border border-transparent text-slate-300 hover:bg-white/5';
                }}
                renderIcon={(_node, state) =>
                  state.selected || state.expanded ? (
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  )
                }
                renderLabel={(node) => (
                  <span className="mono block truncate text-[11px]">{node.label}</span>
                )}
                renderActions={(node, state) => {
                  const count = node.data?.count ?? 0;
                  const canDelete = count === 0 && !state.hasChildren;
                  const isConfirming = confirmDeleteFolder === node.id;
                  const isDeleting = deletingFolder === node.id;

                  if (isConfirming) {
                    return (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleDeleteFolder(node.id)}
                          className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                        >
                          {isDeleting ? '…' : zh ? '确认' : 'OK'}
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteFolder(null)}
                          className="rounded border border-white/10 px-1 py-0.5 text-[10px] text-slate-300 hover:bg-white/5"
                        >
                          {zh ? '取消' : 'No'}
                        </button>
                      </div>
                    );
                  }

                  return (
                    <>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteFolder(node.id)}
                          title={zh ? '删除空文件夹' : 'Delete empty folder'}
                          className="rounded p-0.5 text-slate-500 opacity-50 transition hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                      <span className="mono shrink-0 text-[10px] opacity-75">
                        {count > 0 ? `${count}` : '0'}
                      </span>
                    </>
                  );
                }}
              />
            </div>
          </div>

          {/* Right: File List */}
          <div className="flex min-w-0 flex-col">
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="relative min-w-[160px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={zh ? '筛选模型文件名或路径…' : 'Filter model files…'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] py-1 pl-8 pr-7 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSortBy('size')}
                  className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
                    sortBy === 'size'
                      ? 'border-blue-500/40 bg-blue-500/15 font-medium text-blue-300'
                      : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ArrowDownWideNarrow className="h-3 w-3" />
                  <span>{zh ? '按体积' : 'Size'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSortBy('name')}
                  className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
                    sortBy === 'name'
                      ? 'border-blue-500/40 bg-blue-500/15 font-medium text-blue-300'
                      : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ArrowUpAZ className="h-3 w-3" />
                  <span>{zh ? '按名称' : 'Name'}</span>
                </button>
              </div>
            </div>

            <div className="max-h-[380px] flex-1 divide-y overflow-y-auto">
              {visibleItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  {zh ? '当前目录下暂无模型文件（>1 MB）' : 'No model files (>1 MB) in this folder'}
                </div>
              ) : (
                visibleItems.map((item) => {
                  const isConfirming = confirmDeletePath === item.relPath;
                  const isDeleting = deletingPath === item.relPath;
                  return (
                    <div
                      key={item.relPath}
                      className="flex items-center justify-between gap-3 px-3.5 py-2 transition hover:bg-white/[0.03]"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <FileBox className="h-4 w-4 shrink-0 text-blue-400/80" />
                        <div className="min-w-0 flex-1">
                          <div
                            className="mono truncate text-xs font-medium text-slate-100"
                            title={item.filename}
                          >
                            {item.filename}
                          </div>
                          {item.folder && (
                            <div className="mono truncate text-[10px] text-slate-500">
                              {item.folder}/
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="mono rounded bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                          {formatBytes(item.bytes)}
                        </span>

                        <button
                          type="button"
                          onClick={() => void handleCopyPath(item.relPath)}
                          title={zh ? '复制相对路径' : 'Copy relative path'}
                          className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
                        >
                          {copiedPath === item.relPath ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>

                        {isConfirming ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleDeleteModel(item.relPath)}
                              className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                            >
                              {isDeleting ? (zh ? '删除中…' : 'Deleting…') : zh ? '确认' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeletePath(null)}
                              className="rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/5"
                            >
                              {zh ? '取消' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePath(item.relPath)}
                            title={zh ? '删除该模型文件' : 'Delete model file'}
                            className="rounded p-1 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-white/15 py-12 text-center text-xs text-slate-400">
          <span>{zh ? '无法读取该工作站的模型存储信息，请确认 Agent (:6008) 在线后重试。' : 'Failed to fetch model storage. Check Agent (:6008) and retry.'}</span>
        </div>
      )}
    </div>
  );
}
